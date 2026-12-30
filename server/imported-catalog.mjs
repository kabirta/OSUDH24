import {open, realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {resolve, sep} from 'node:path';
import {HttpError} from './errors.mjs';

const HASH = /^[a-f0-9]{64}$/;
const IMAGE_FIELDS = ['sourceImageId', 'sourceImageUrl', 'sourceImageAlt'];
const hasSourceImage = product => HASH.test(product?.sourceImageId || '') && product.sourceImageUrl === `/api/catalog-images/${product.sourceImageId}`;

export async function initializeImportedCatalog(db) {
  await db.transaction(async tx => {
    await tx.exec(`CREATE TABLE IF NOT EXISTS catalog_import_sources (
    source_key TEXT PRIMARY KEY, product_id INTEGER NOT NULL UNIQUE REFERENCES products(id),
    provider TEXT NOT NULL, category TEXT, source_product_id TEXT, source_url TEXT UNIQUE,
    source_checked_at TEXT, source_json TEXT, imported_at TEXT, last_import_json TEXT
  );
  CREATE TABLE IF NOT EXISTS catalog_import_images (
    image_id TEXT NOT NULL, product_id INTEGER NOT NULL REFERENCES products(id),
    relative_path TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT,
    position INTEGER NOT NULL, alt TEXT, object_url TEXT, PRIMARY KEY(product_id,image_id), UNIQUE(product_id,position)
  );
  CREATE INDEX IF NOT EXISTS catalog_import_images_product ON catalog_import_images(product_id);
  CREATE INDEX IF NOT EXISTS catalog_import_images_id ON catalog_import_images(image_id);`);
    if (tx.dialect === 'postgres') await tx.exec('ALTER TABLE catalog_import_images ADD COLUMN IF NOT EXISTS object_url TEXT');
    else {
      const columns = await tx.prepare('PRAGMA table_info(catalog_import_images)').all();
      if (!columns.some(column => column.name === 'object_url')) await tx.exec('ALTER TABLE catalog_import_images ADD COLUMN object_url TEXT');
    }
  });
}

// Both supported stores keep the catalog JSON in a text column.
export function catalogJsonText(db, field, column = 'data') {
  if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(field) || !/^(?:[a-z]+\.)?data$/.test(column)) throw new Error('Invalid catalog field.');
  return db.dialect === 'postgres' ? `(${column}::jsonb ->> '${field}')` : `CAST(json_extract(${column}, '$.${field}') AS TEXT)`;
}

export function activeCatalogSql(db, column = 'data') {
  return `COALESCE(${catalogJsonText(db, 'archived', column)},'false') NOT IN ('true','1')`;
}

export function validMoney(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10_000_000
    && Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;
}

export function productOrderable(product) {
  return product.orderable !== false && validMoney(product.price);
}

export function preserveImportedProduct(body, previous, identityUnchanged) {
  const result = {};
  for (const field of ['source', ...IMAGE_FIELDS]) {
    if (Object.hasOwn(body, field) && JSON.stringify(body[field]) !== JSON.stringify(previous[field])) {
      throw new HttpError(422, 'Imported source details and images are read-only.');
    }
    if (previous[field] !== undefined && (!IMAGE_FIELDS.includes(field) || identityUnchanged)) result[field] = previous[field];
  }
  if (body.description !== undefined) {
    if (typeof body.description !== 'string' || body.description.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body.description)) throw new HttpError(422, 'Enter a description of up to 1000 characters.');
    result.description = body.description.trim();
  } else if (previous.description !== undefined) result.description = previous.description;
  if (body.orderable !== undefined && typeof body.orderable !== 'boolean') throw new HttpError(422, 'Choose whether demo ordering is enabled.');
  if (body.orderable !== undefined || previous.orderable !== undefined) result.orderable = body.orderable ?? previous.orderable;
  return result;
}

export async function createImportedCatalog({db, imageRoot = 'data/reference/1mg/images', imageOrigin = process.env.CATALOG_IMAGE_ORIGIN}) {
  await initializeImportedCatalog(db);
  let allowedOrigin = null;
  try {
    const parsed = new URL(imageOrigin);
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password && parsed.origin === imageOrigin) allowedOrigin = parsed.origin;
  } catch { /* A remote image requires an explicitly configured HTTPS origin. */ }
  async function detail(id) {
    const row = await db.prepare('SELECT id,data FROM products WHERE id = ?').get(id);
    const product = row ? {...JSON.parse(row.data), id: Number(row.id)} : null;
    if (!product || product.archived) throw new HttpError(404, 'Product not found.');
    const rows = hasSourceImage(product) ? await db.prepare('SELECT image_id,alt FROM catalog_import_images WHERE product_id = ? ORDER BY position LIMIT 100').all(id) : [];
    const images = rows.some(image => image.image_id === product.sourceImageId) ? rows
      .map(image => ({id: image.image_id, url: `/api/catalog-images/${image.image_id}`, alt: image.alt || product.name})) : [];
    return {product, images};
  }
  async function asset(id) {
    if (!HASH.test(id)) throw new HttpError(404, 'Catalog image not found.');
    const owners = await db.prepare(`SELECT i.*,p.data FROM catalog_import_images i JOIN products p ON p.id = i.product_id WHERE i.image_id = ?`).all(id);
    let row;
    for (const owner of owners) {
      const item = JSON.parse(owner.data);
      if (!item.archived && hasSourceImage(item)
        && await db.prepare('SELECT image_id FROM catalog_import_images WHERE product_id = ? AND image_id = ?').get(owner.product_id, item.sourceImageId)) {row = owner; break;}
    }
    const product = row ? JSON.parse(row.data) : null;
    const match = /^([a-f0-9]{2})\/1mg-([a-f0-9]{64})\.avif$/.exec(row?.relative_path || '');
    if (!row || !product || product.archived || !hasSourceImage(product)
      || !match || match[1] !== id.slice(0, 2) || match[2] !== id || row.mime !== 'image/avif'
      || !Number.isSafeInteger(Number(row.size)) || row.size <= 0 || row.size > 8 * 1024 * 1024
      || (row.sha256 && !HASH.test(row.sha256))) throw new HttpError(404, 'Catalog image not found.');
    if (row.object_url !== null && row.object_url !== undefined) {
      if (!allowedOrigin || row.object_url !== `${allowedOrigin}/tata1mg/${id.slice(0, 2)}/1mg-${id}.avif`) throw new HttpError(404, 'Catalog image not found.');
      return {redirectUrl: row.object_url, mime: row.mime, size: Number(row.size), etag: row.sha256 || id};
    }
    let handle;
    try {
      const root = await realpath(resolve(imageRoot));
      const path = await realpath(resolve(root, match[1], `1mg-${id}.avif`));
      if (!path.startsWith(root + sep)) throw new Error('Image outside catalog.');
      handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
      const metadata = await handle.stat();
      const header = Buffer.alloc(64);
      const {bytesRead} = await handle.read(header, 0, header.length, 0);
      if (!metadata.isFile() || metadata.size !== Number(row.size) || bytesRead < 16
        || header.toString('ascii', 4, 8) !== 'ftyp' || !/avif|avis/.test(header.toString('ascii', 8, bytesRead))) throw new Error('Invalid catalog image.');
      return {handle, mime: row.mime, size: metadata.size, etag: row.sha256 || id};
    } catch {
      await handle?.close();
      throw new HttpError(404, 'Catalog image not found.');
    }
  }
  return {detail, asset};
}
