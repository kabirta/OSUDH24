import {createHash} from 'node:crypto';
import {HttpError} from './errors.mjs';

export const MAX_PRODUCT_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_STORED_PRODUCT_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_INPUT_PIXELS = 20_000_000;
const IMAGE_FIELDS = ['imageId', 'imageUrl', 'imageAlt'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const TYPES = new Map([['image/jpeg', 'jpeg'], ['image/png', 'png'], ['image/webp', 'webp']]);

// This is a catalog review revision, not an authentication credential. Keep its
// canonical fields aligned with the browser's frozen medicine review snapshot.
export function productImageIdentity(product) {
  return createHash('sha256').update(JSON.stringify([
    Number(product.id), String(product.name || ''), String(product.type || ''), String(product.size || ''),
    String(product.brand || ''), String(product.manufacturer || ''), Array.isArray(product.composition) ? product.composition : [],
  ])).digest('hex');
}

function expectedProductIdentity(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/i.test(value)) throw new HttpError(422, 'Review the selected medicine before uploading or removing its image.');
  return value.toLowerCase();
}

function imageId(value, label = 'image upload identifier') {
  if (typeof value !== 'string' || !UUID.test(value)) throw new HttpError(422, `Enter a valid ${label}.`);
  return value.toLowerCase();
}

function productId(value) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new HttpError(422, 'Choose a valid product.');
  return value;
}

function expectedImage(value) {
  return value === 'none' ? null : imageId(value, 'current image identifier');
}

function filename(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 255 || CONTROL.test(value)
    || /[\\/]/.test(value) || /^[A-Za-z]:/.test(value) || ['.', '..'].includes(value.trim())) {
    throw new HttpError(422, 'Choose an image with a valid filename of up to 255 characters.');
  }
  return value.trim();
}

function altText(value, fallback) {
  if (value === undefined || value === '') return String(fallback).trim().slice(0, 240);
  if (typeof value !== 'string' || value.length > 240 || CONTROL.test(value)) throw new HttpError(422, 'Image descriptions can contain up to 240 characters.');
  return value.trim() || String(fallback).trim().slice(0, 240);
}

function mimeType(value) {
  const type = typeof value === 'string' ? value.split(';', 1)[0].trim().toLowerCase() : '';
  if (!TYPES.has(type)) throw new HttpError(415, 'Upload a JPG, PNG or WebP product image.');
  return type;
}

function sniffFormat(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

async function normalizedImage(input, contentType) {
  const type = mimeType(contentType);
  if (!(input instanceof Uint8Array) || !input.byteLength) throw new HttpError(422, 'Choose a non-empty product image.');
  if (input.byteLength > MAX_PRODUCT_IMAGE_BYTES) throw new HttpError(413, 'Each product image must be 4 MB or smaller.');
  const bytes = Buffer.from(input);
  const format = sniffFormat(bytes);
  if (!format || format !== TYPES.get(type)) throw new HttpError(415, 'The image contents must match its JPG, PNG or WebP file type.');
  try {
    const {default: sharp} = await import('sharp');
    const source = sharp(bytes, {limitInputPixels: MAX_INPUT_PIXELS, failOn: 'warning', animated: false});
    const metadata = await source.metadata();
    if (metadata.format !== format || !Number.isInteger(metadata.width) || !Number.isInteger(metadata.height)
      || metadata.width <= 0 || metadata.height <= 0 || metadata.width * metadata.height > MAX_INPUT_PIXELS
      || (metadata.pages || 1) > 1) throw new Error('Unsupported image.');
    // Sharp strips EXIF and other input metadata unless explicitly retained.
    const {data, info} = await source.rotate().resize({width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true})
      .webp({quality: 85, effort: 4}).timeout({seconds: 10}).toBuffer({resolveWithObject: true});
    if (!data.length || data.length > MAX_STORED_PRODUCT_IMAGE_BYTES) throw new HttpError(413, 'This image remains too large after optimization. Choose a smaller image.');
    return {bytes: data, mime: 'image/webp', width: info.width, height: info.height, size: data.length, sha256: createHash('sha256').update(data).digest('hex')};
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(422, 'This image could not be read. Upload a still JPG, PNG or WebP image of up to 20 megapixels.');
  }
}

/** Only the upload endpoint may set image references; normal edits retain them. */
export function preserveProductImage(body, previous = {}, next = previous) {
  for (const key of IMAGE_FIELDS) {
    if (Object.hasOwn(body, key) && body[key] !== previous[key]) throw new HttpError(422, 'Use the product image importer to change product images.');
  }
  if (productImageIdentity(next) !== productImageIdentity(previous)) return {};
  if (typeof previous.imageId !== 'string' || !UUID.test(previous.imageId)
    || previous.imageUrl !== `/api/product-images/${previous.imageId}` || typeof previous.imageAlt !== 'string') return {};
  return Object.fromEntries(IMAGE_FIELDS.map(key => [key, previous[key]]));
}

export function decodeProductImageHeader(value, fallback = '') {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || value.length > 4096) throw new HttpError(422, 'Enter valid product image details.');
  try {return decodeURIComponent(value);} catch {throw new HttpError(422, 'Enter valid product image details.');}
}

export async function createProductImages({db, onProductChanged, now = Date.now}) {
  await db.transaction(async tx => {
    await tx.exec(`CREATE TABLE IF NOT EXISTS product_images (
      id TEXT PRIMARY KEY,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      data ${db.dialect === 'postgres' ? 'BYTEA' : 'BLOB'},
      mime TEXT NOT NULL,
      size INTEGER NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      filename TEXT NOT NULL,
      alt TEXT NOT NULL,
      created_at TEXT NOT NULL,
      created_by TEXT NOT NULL
    );`);
  });

  async function readProduct(id, tx = db) {
    const row = await tx.prepare('SELECT data FROM products WHERE id = ?').get(id);
    const item = row ? JSON.parse(row.data) : null;
    if (!item || item.archived) throw new HttpError(404, 'Active product not found.');
    return item;
  }

  const conflict = () => new HttpError(409, 'The medicine details or image changed. Refresh the catalog and review the medicine before retrying.');
  const currentId = item => typeof item.imageId === 'string' ? item.imageId : null;

  async function put({productId: rawProductId, bytes, contentType, filename: rawFilename, alt, uploadId, expectedImageId, expectedProductIdentity: rawIdentity, adminId}) {
    const id = productId(rawProductId);
    const key = imageId(uploadId);
    const expected = expectedImage(expectedImageId);
    const identity = expectedProductIdentity(rawIdentity);
    const name = filename(rawFilename);
    const before = await readProduct(id);
    if (productImageIdentity(before) !== identity) throw conflict();
    const description = altText(alt, before.name);
    if (currentId(before) !== expected && currentId(before) !== key) throw conflict();
    const used = await db.prepare('SELECT product_id,filename,alt FROM product_images WHERE id = ?').get(key);
    if (used && (Number(used.product_id) !== id || used.filename !== name || used.alt !== description)) throw conflict();
    const normalized = await normalizedImage(bytes, contentType);
    return db.transaction(async tx => {
      const item = await readProduct(id, tx);
      if (productImageIdentity(item) !== identity) throw conflict();
      const receipt = await tx.prepare('SELECT product_id,sha256,filename,alt FROM product_images WHERE id = ?').get(key);
      if (receipt) {
        if (Number(receipt.product_id) !== id || receipt.sha256 !== normalized.sha256 || receipt.filename !== name || receipt.alt !== description || currentId(item) !== key) throw conflict();
        return {item};
      }
      if (currentId(item) !== expected) throw conflict();
      await tx.prepare(`INSERT INTO product_images(id,product_id,data,mime,size,width,height,sha256,filename,alt,created_at,created_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(key, id, normalized.bytes, normalized.mime, normalized.size, normalized.width, normalized.height,
        normalized.sha256, name, description, new Date(now()).toISOString(), typeof adminId === 'string' ? adminId.slice(0, 200) : 'administrator');
      // Keep tiny receipts to reject stale/reused upload IDs, and release old bytes.
      if (currentId(item)) await tx.prepare('UPDATE product_images SET data = NULL WHERE id = ? AND product_id = ?').run(currentId(item), id);
      const updated = {...item, imageId: key, imageUrl: `/api/product-images/${key}`, imageAlt: description};
      await tx.prepare('UPDATE products SET data = ? WHERE id = ?').run(JSON.stringify(updated), id);
      await onProductChanged?.(id, tx);
      return {item: updated};
    });
  }

  async function remove({productId: rawProductId, expectedImageId, expectedProductIdentity: rawIdentity}) {
    const id = productId(rawProductId);
    const expected = expectedImage(expectedImageId);
    const identity = expectedProductIdentity(rawIdentity);
    return db.transaction(async tx => {
      const item = await readProduct(id, tx);
      if (productImageIdentity(item) !== identity) throw conflict();
      if (currentId(item) !== expected) {
        const removed = expected && !currentId(item) ? await tx.prepare('SELECT product_id,data FROM product_images WHERE id = ?').get(expected) : null;
        if (removed && Number(removed.product_id) === id && removed.data === null) return {item};
        throw conflict();
      }
      if (!currentId(item)) return {item};
      await tx.prepare('UPDATE product_images SET data = NULL WHERE id = ? AND product_id = ?').run(currentId(item), id);
      const updated = {...item};
      for (const field of IMAGE_FIELDS) delete updated[field];
      await tx.prepare('UPDATE products SET data = ? WHERE id = ?').run(JSON.stringify(updated), id);
      await onProductChanged?.(id, tx);
      return {item: updated};
    });
  }

  async function get(rawId) {
    if (typeof rawId !== 'string' || !UUID.test(rawId)) return null;
    const row = await db.prepare(`SELECT i.data,i.mime,i.size,i.width,i.height,i.sha256,p.data AS product_json
      FROM product_images i JOIN products p ON p.id = i.product_id WHERE i.id = ?`).get(rawId.toLowerCase());
    if (!row?.data) return null;
    const item = JSON.parse(row.product_json);
    if (item.archived || currentId(item) !== rawId.toLowerCase()) return null;
    return {bytes: Buffer.from(row.data), mime: row.mime, size: Number(row.size), width: Number(row.width), height: Number(row.height), etag: row.sha256};
  }

  return {put, remove, get};
}
