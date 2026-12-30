import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {initializeImportedCatalog, validMoney} from './imported-catalog.mjs';
import {tataIdentity} from './tata-catalog-import.mjs';

const HASH = /^[a-f0-9]{64}$/;
const MAX_ID = 2_147_483_647;
const PRODUCT_FIELDS = ['id', 'name', 'type', 'size', 'price', 'old', 'color', 'label', 'sub', 'brand', 'manufacturer', 'composition', 'aliases', 'description', 'orderable', 'archived', 'source', 'sourceImageId', 'sourceImageUrl', 'sourceImageAlt'];
const SOURCE_FIELDS = ['provider', 'productId', 'category', 'url', 'checkedAt', 'city', 'pincode', 'availability', 'mrp', 'salePrice', 'currency', 'prescriptionRequired', 'priceKind'];
const has = (object, key) => Object.hasOwn(object, key);
const chunks = function* (values, size) {for (let offset = 0; offset < values.length; offset += size) yield values.slice(offset, offset + size);};

export class CatalogPublishError extends Error {
  constructor(code, message) {super(message); this.name = 'CatalogPublishError'; this.code = code;}
}
const fail = (code, message) => {throw new CatalogPublishError(code, message);};
export function canonicalCatalogJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalCatalogJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalCatalogJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function* canonicalChunks(value, context = 'root') {
  if (Array.isArray(value)) {
    yield '[';
    for (let index = 0; index < value.length; index++) {if (index) yield ','; yield* canonicalChunks(value[index], 'array');}
    yield ']';
  } else if (value && typeof value === 'object') {
    yield '{';
    let index = 0;
    for (const key of Object.keys(value).sort()) {if (index++) yield ','; yield JSON.stringify(key); yield ':'; yield* canonicalChunks(value[key], 'object');}
    yield '}';
  } else {
    const encoded = JSON.stringify(value);
    if (encoded !== undefined) yield encoded;
    else if (context === 'object') yield 'undefined';
    else if (context === 'root') throw new TypeError('Catalog hashes require a serializable value.');
  }
}
export function catalogHash(value) {
  const digest = createHash('sha256');
  for (const chunk of canonicalChunks(value)) digest.update(chunk);
  return digest.digest('hex');
}
const same = (left, right) => canonicalCatalogJson(left) === canonicalCatalogJson(right);
const json = (value, label) => {
  try {const parsed = typeof value === 'string' ? JSON.parse(value) : value; if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(); return parsed;}
  catch {fail('INVALID_CATALOG_JSON', `Invalid ${label} catalog JSON.`);}
};
const idNumber = value => {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0 || number > MAX_ID) fail('INVALID_PRODUCT_ID', 'Catalog product identifiers must fit PostgreSQL INTEGER.');
  return number;
};
const imageComparable = row => ({image_id: row.image_id, relative_path: row.relative_path, mime: row.mime, size: Number(row.size), sha256: row.sha256, position: Number(row.position), alt: row.alt ?? '', object_url: row.object_url ?? null});
const sortedImages = rows => rows.map(imageComparable).sort((left, right) => left.position - right.position || left.image_id.localeCompare(right.image_id));

export function catalogPublishSourceKeys(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.length || value.length > 1000 || value.some(key => typeof key !== 'string' || !/^tata1mg:(drugs|otc):[1-9][0-9]{0,19}$/.test(key))
    || new Set(value).size !== value.length) fail('INVALID_SOURCE_KEYS', 'Choose between 1 and 1000 distinct source identities.');
  return [...value].sort();
}

export function publicCatalogObjectUrl(value, imageId, imageOrigin) {
  let origin, url;
  try {origin = new URL(imageOrigin); url = new URL(value);} catch {fail('INVALID_IMAGE_URL', 'Catalog image URLs require an explicit HTTPS object origin.');}
  if (!HASH.test(imageId || '') || origin.protocol !== 'https:' || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/'
    || url.origin !== origin.origin || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
    || url.pathname !== `/tata1mg/${imageId.slice(0, 2)}/1mg-${imageId}.avif`
    || value !== `${origin.origin}${url.pathname}`) fail('INVALID_IMAGE_URL', 'Catalog image URL does not match its configured origin and image identifier.');
  return value;
}

export function uploadedImageManifest(manifest, imageOrigin) {
  const rows = Array.isArray(manifest) ? manifest : manifest?.images;
  if (!Array.isArray(rows)) fail('INVALID_IMAGE_MANIFEST', 'Provide an array of verified uploaded image records.');
  const images = new Map();
  for (const row of rows) {
    const id = row?.imageId ?? row?.id;
    const size = row?.size ?? row?.bytes;
    const url = row?.objectUrl ?? row?.url;
    if (!HASH.test(id || '') || !HASH.test(row?.sha256 || '') || !Number.isSafeInteger(size) || size <= 0 || size > 8 * 1024 * 1024) fail('INVALID_IMAGE_MANIFEST', 'Uploaded image records require a hash, verified checksum and byte size.');
    const value = {id, sha256: row.sha256, size, url: publicCatalogObjectUrl(url, id, imageOrigin)};
    if (images.has(id)) fail('DUPLICATE_IMAGE_MANIFEST', 'An image identifier appears more than once in the upload manifest.');
    images.set(id, value);
  }
  return images;
}

function cleanProduct(value, sourceRow) {
  const product = json(value, 'product');
  const id = idNumber(sourceRow.product_id);
  const identity = tataIdentity(sourceRow.source_url);
  if (product.id !== id || sourceRow.source_key !== identity.key || sourceRow.provider !== 'tata1mg'
    || sourceRow.category !== identity.category || String(sourceRow.source_product_id) !== identity.id
    || product.source?.provider !== 'tata1mg' || product.source.productId !== identity.id
    || product.source.category !== identity.category || product.source.url !== sourceRow.source_url) fail('SOURCE_IDENTITY_MISMATCH', 'A local source mapping does not match its catalog product.');
  if (product.orderable !== false) fail('LOCAL_ORDERING_ENABLED', 'Publish reference products with demo ordering disabled.');
  if (product.imageId || product.imageUrl) fail('LOCAL_MANAGED_IMAGE', 'Local administrator image uploads need a separate publish workflow.');
  const source = product.source;
  const unavailable = source.priceKind === 'unavailable' && source.mrp === null && source.salePrice === null;
  if (source.currency !== 'INR' || (![null, undefined].includes(source.mrp) && !validMoney(source.mrp))
    || (![null, undefined].includes(source.salePrice) && !validMoney(source.salePrice))
    || (!unavailable && (!validMoney(source.mrp) || source.mrp <= 0))
    || (source.priceKind === 'discounted' && !validMoney(source.salePrice))
    || !['discounted', 'mrp', 'unavailable'].includes(source.priceKind)
    || (!(unavailable && product.price === null && product.old === null) && (!validMoney(product.price) || !validMoney(product.old) || product.old < product.price))) fail('INVALID_CATALOG_PRICE', 'Catalog prices must retain verified INR amounts or explicit unavailable values.');
  if (source.salePrice !== null && source.salePrice !== undefined && source.salePrice > source.mrp) fail('INVALID_CATALOG_PRICE', 'A source sale price exceeds the verified MRP.');
  for (const field of ['name', 'type', 'size', 'color', 'label', 'sub']) if (typeof product[field] !== 'string' || product[field].length > 1000) fail('INVALID_CATALOG_PRODUCT', 'A listing field is missing or exceeds its supported length.');
  if (!product.name.trim()) fail('INVALID_CATALOG_PRODUCT', 'A catalog product requires a name.');
  const cleaned = Object.fromEntries(PRODUCT_FIELDS.filter(field => has(product, field)).map(field => [field, product[field]]));
  cleaned.source = Object.fromEntries(SOURCE_FIELDS.filter(field => has(source, field)).map(field => [field, source[field]]));
  if (cleaned.sourceImageId && (!HASH.test(cleaned.sourceImageId) || cleaned.sourceImageUrl !== `/api/catalog-images/${cleaned.sourceImageId}`)) fail('INVALID_IMAGE_IDENTITY', 'A local product image reference does not match its identifier.');
  return cleaned;
}

export function readLocalCatalog({databasePath, manifest, imageOrigin, sourceKeys}) {
  sourceKeys = catalogPublishSourceKeys(sourceKeys);
  const uploaded = uploadedImageManifest(manifest, imageOrigin);
  const db = new DatabaseSync(databasePath, {readOnly: true});
  try {
    db.exec('BEGIN');
    const scope = sourceKeys ? ` AND s.source_key IN (${sourceKeys.map(() => '?').join(',')})` : '';
    const rows = db.prepare(`SELECT s.*,p.data FROM catalog_import_sources s JOIN products p ON p.id = s.product_id WHERE s.provider = 'tata1mg'${scope} ORDER BY s.source_key`).all(...(sourceKeys || []));
    if (!rows.length) fail('EMPTY_LOCAL_CATALOG', 'No imported Tata 1mg products were found in the local catalog.');
    if (sourceKeys && rows.length !== sourceKeys.length) fail('UNKNOWN_SOURCE_KEY', 'A selected source identity is missing from the local catalog.');
    const images = db.prepare(`SELECT i.* FROM catalog_import_images i JOIN catalog_import_sources s ON s.product_id = i.product_id WHERE s.provider = 'tata1mg'${scope} ORDER BY i.product_id,i.position`).all(...(sourceKeys || []));
    const byProduct = new Map();
    const physical = new Map();
    for (const row of images) {
      const id = idNumber(row.product_id);
      const upload = uploaded.get(row.image_id);
      if (!HASH.test(row.image_id || '') || row.relative_path !== `${row.image_id.slice(0, 2)}/1mg-${row.image_id}.avif`
        || row.mime !== 'image/avif' || !HASH.test(row.sha256 || '') || !Number.isSafeInteger(Number(row.size)) || Number(row.size) <= 0
        || !Number.isSafeInteger(Number(row.position)) || Number(row.position) < 0
        || !upload || upload.size !== Number(row.size) || upload.sha256 !== row.sha256) fail('IMAGE_MANIFEST_MISMATCH', 'A local image is missing a matching verified upload.');
      const image = imageComparable({...row, object_url: upload.url});
      const metadata = {relative_path: image.relative_path, mime: image.mime, size: image.size, sha256: image.sha256, object_url: image.object_url};
      if (physical.has(image.image_id) && !same(physical.get(image.image_id), metadata)) fail('IMAGE_IDENTITY_CONFLICT', 'Shared image identifiers must describe the same uploaded bytes.');
      physical.set(image.image_id, metadata);
      const list = byProduct.get(id) || [];
      if (list.some(item => item.image_id === image.image_id || item.position === image.position)) fail('IMAGE_IDENTITY_CONFLICT', 'A product contains duplicate image positions or identifiers.');
      list.push(image); byProduct.set(id, list);
    }
    const entries = rows.map(row => {
      const product = cleanProduct(row.data, row);
      const sourceJson = json(row.source_json, 'source');
      if (String(sourceJson.sourceProductId) !== row.source_product_id || sourceJson.sourceUrl !== row.source_url || sourceJson.category !== row.category) fail('SOURCE_IDENTITY_MISMATCH', 'A stored source record disagrees with its mapping.');
      const attached = sortedImages(byProduct.get(product.id) || []);
      if (product.sourceImageId && !attached.some(image => image.image_id === product.sourceImageId)) fail('INVALID_IMAGE_IDENTITY', 'A local primary image has no registered upload.');
      return {key: row.source_key, localId: product.id, product, provider: 'tata1mg', category: row.category, sourceProductId: row.source_product_id,
        sourceUrl: row.source_url, checkedAt: row.source_checked_at, sourceJson, images: attached};
    });
    if (new Set(entries.map(entry => entry.key)).size !== entries.length || new Set(entries.map(entry => entry.localId)).size !== entries.length) fail('SOURCE_IDENTITY_MISMATCH', 'The local source mapping is not unique.');
    db.exec('COMMIT');
    return {version: 1, entries, hash: catalogHash(entries), products: entries.length, images: images.length, uniqueImages: physical.size, ...(sourceKeys ? {sourceKeys} : {})};
  } finally {db.close();}
}

export async function inspectPublishTarget(client, {targetIdentity = client.connectionParameters?.host || 'explicit-client', sourceKeys, imageIds = []} = {}) {
  sourceKeys = catalogPublishSourceKeys(sourceKeys);
  if (sourceKeys && (imageIds.some(id => !HASH.test(id || '')) || new Set(imageIds).size !== imageIds.length)) fail('INVALID_IMAGE_IDENTITY', 'Selected images require distinct hash identifiers.');
  const {rows: [identity]} = await client.query('SELECT current_database() AS database,current_schema() AS schema');
  const {rows: [tables]} = await client.query(`SELECT to_regclass('products') AS products,to_regclass('catalog_import_sources') AS sources,
    to_regclass('catalog_import_images') AS images,to_regclass('catalog_publish_receipts') AS receipts`);
  if (!tables.products) fail('INVALID_TARGET', 'The target must already contain the Osudh24 products table.');
  let summary;
  if (sourceKeys) {
    const {rows: [counts]} = await client.query(`SELECT (SELECT COUNT(*) FROM products) AS products,(SELECT COALESCE(MAX(id),0) FROM products) AS maximum,
      ${tables.sources ? '(SELECT COUNT(*) FROM catalog_import_sources)' : '0'} AS sources,
      ${tables.images ? '(SELECT COUNT(*) FROM catalog_import_images)' : '0'} AS images,
      ${tables.sources ? '(SELECT COUNT(*) FROM products p WHERE NOT EXISTS (SELECT 1 FROM catalog_import_sources s WHERE s.product_id=p.id))' : '(SELECT COUNT(*) FROM products)'} AS originals`);
    summary = Object.fromEntries(['products', 'maximum', 'sources', 'images', 'originals'].map(key => [key, Number(counts[key])]));
    if (Object.values(summary).some(value => !Number.isSafeInteger(value) || value < 0) || summary.maximum > MAX_ID) fail('INVALID_TARGET', 'The target catalog summary is invalid.');
  }
  const sources = tables.sources ? (await client.query(`SELECT source_key,product_id,provider,category,source_product_id,source_url,source_checked_at,source_json,imported_at,last_import_json FROM catalog_import_sources${sourceKeys ? ' WHERE source_key = ANY($1::TEXT[])' : ''} ORDER BY source_key`, sourceKeys ? [sourceKeys] : [])).rows.map(row => ({...row, product_id: idNumber(row.product_id)})) : [];
  const selectedIds = sources.map(row => row.product_id);
  const products = (await client.query(`SELECT id,data FROM products${sourceKeys ? ' WHERE id = ANY($1::INTEGER[])' : ''} ORDER BY id`, sourceKeys ? [selectedIds] : [])).rows.map(row => ({id: idNumber(row.id), data: row.data, product: json(row.data, 'target product')}));
  let objectUrl = false;
  if (tables.images) objectUrl = (await client.query("SELECT 1 AS present FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'catalog_import_images' AND column_name = 'object_url'")).rows.length > 0;
  const images = tables.images ? (await client.query(`SELECT image_id,product_id,relative_path,mime,size,sha256,position,alt,${objectUrl ? 'object_url' : 'NULL::TEXT AS object_url'} FROM catalog_import_images${sourceKeys ? ' WHERE product_id = ANY($1::INTEGER[]) OR image_id = ANY($2::TEXT[])' : ''} ORDER BY product_id,position`, sourceKeys ? [selectedIds, imageIds] : [])).rows.map(row => ({...imageComparable(row), product_id: idNumber(row.product_id)})) : [];
  const receipts = tables.receipts ? (await client.query(`SELECT source_key,product_hash,source_hash,images_hash,snapshot_hash,published_at FROM catalog_publish_receipts${sourceKeys ? ' WHERE source_key = ANY($1::TEXT[])' : ''} ORDER BY source_key`, sourceKeys ? [sourceKeys] : [])).rows : [];
  const state = {identity: {...identity, targetIdentity}, schema: {sources: !!tables.sources, images: !!tables.images, objectUrl, receipts: !!tables.receipts}, products, sources, images, receipts,
    ...(sourceKeys ? {summary, scope: {sourceKeys, imageIds: [...imageIds].sort()}} : {})};
  return {...state, hash: catalogHash(state)};
}

export function planCatalogPublish(snapshot, target, {conflictMode = 'skip'} = {}) {
  if (!['skip', 'error'].includes(conflictMode)) fail('INVALID_CONFLICT_MODE', 'Choose skip or error for existing source conflicts.');
  if (!snapshot?.entries?.length || !HASH.test(snapshot.hash || '') || snapshot.hash !== catalogHash(snapshot.entries)) fail('INVALID_SNAPSHOT', 'The local catalog snapshot hash does not match its records.');
  const products = new Map(target.products.map(row => [row.id, row]));
  const sources = new Map(target.sources.map(row => [row.source_key, row]));
  const receipts = new Map(target.receipts.map(row => [row.source_key, row]));
  const targetImages = new Map();
  const existingImageMetadata = new Map();
  for (const row of target.images) {
    const list = targetImages.get(row.product_id) || []; list.push(row); targetImages.set(row.product_id, list);
    const owners = existingImageMetadata.get(row.image_id) || [];
    owners.push(row); existingImageMetadata.set(row.image_id, owners);
  }
  let nextId = target.summary?.maximum || 0;
  for (const row of target.products) nextId = Math.max(nextId, row.id);
  const changes = [], conflicts = [], mappings = [];
  let unchanged = 0;
  const mappedIds = new Set(target.sources.map(row => row.product_id));
  const report = {version: 1, baselineHash: target.hash, snapshotHash: snapshot.hash, sourceProducts: snapshot.entries.length,
    sourceImages: snapshot.images, uniqueImages: snapshot.uniqueImages, inserted: 0, updated: 0, unchanged: 0, skipped: 0,
    preservedOriginalProducts: target.summary?.originals ?? target.products.filter(row => !mappedIds.has(row.id)).length, conflicts};
  for (const entry of snapshot.entries) {
    const previous = sources.get(entry.key);
    const existing = previous ? products.get(previous.product_id) : null;
    let reason;
    if (previous && (!existing || previous.provider !== 'tata1mg' || previous.category !== entry.category || previous.source_product_id !== entry.sourceProductId)) reason = 'source_mapping_conflict';
    const receipt = receipts.get(entry.key);
    if (previous && !reason) {
      try {
        if (!previous.last_import_json || !same(existing.product, json(previous.last_import_json, 'last import'))) reason = 'manually_edited_product';
        else if (receipt && receipt.source_hash !== catalogHash(json(previous.source_json, 'target source'))) reason = 'manually_edited_source';
        else if (receipt && receipt.images_hash !== catalogHash(sortedImages(targetImages.get(previous.product_id) || []))) reason = 'manually_edited_images';
        else if (!receipt && (!same(json(previous.source_json, 'target source'), entry.sourceJson)
          || !same(sortedImages(targetImages.get(previous.product_id) || []), sortedImages(entry.images)))) reason = 'legacy_source_without_receipt';
      } catch {reason = 'invalid_existing_source_receipt';}
    }
    if (!reason && entry.images.some(image => (existingImageMetadata.get(image.image_id) || []).some(owner => owner.relative_path !== image.relative_path
      || owner.mime !== image.mime || Number(owner.size) !== image.size || owner.sha256 !== image.sha256
      || (owner.object_url && owner.object_url !== image.object_url)))) reason = 'registered_image_conflict';
    if (reason) {conflicts.push({sourceKey: entry.key, reason}); continue;}
    const id = previous ? previous.product_id : idNumber(++nextId);
    const product = {...entry.product, id};
    const images = sortedImages(entry.images);
    const hashes = {product_hash: catalogHash(product), source_hash: catalogHash(entry.sourceJson), images_hash: catalogHash(images)};
    mappings.push({sourceKey: entry.key, localId: entry.localId, productId: id});
    const matches = previous && same(existing.product, product) && same(json(previous.source_json, 'target source'), entry.sourceJson)
      && same(sortedImages(targetImages.get(id) || []), images) && receipt
      && receipt.product_hash === hashes.product_hash && receipt.source_hash === hashes.source_hash && receipt.images_hash === hashes.images_hash;
    if (matches) {unchanged += 1; continue;}
    const state = previous ? 'updated' : 'inserted';
    changes.push({...entry, product, images, hashes, state});
    report[state] += 1;
  }
  report.unchanged = unchanged; report.skipped = conflicts.length;
  if (conflictMode === 'error' && conflicts.length) fail('EXISTING_SOURCE_CONFLICT', 'Existing production source edits require review.');
  return {changes, mappings, report};
}

const writeBatchSql = `WITH incoming AS (
  SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(id INTEGER,data TEXT,source_key TEXT,provider TEXT,category TEXT,source_product_id TEXT,
    source_url TEXT,source_checked_at TEXT,source_json TEXT,imported_at TEXT,last_import_json TEXT,product_hash TEXT,source_hash TEXT,images_hash TEXT,snapshot_hash TEXT)
), saved_products AS (
  INSERT INTO products(id,data) SELECT id,data FROM incoming ON CONFLICT(id) DO UPDATE SET data = EXCLUDED.data RETURNING id
), saved_sources AS (
  INSERT INTO catalog_import_sources(source_key,product_id,provider,category,source_product_id,source_url,source_checked_at,source_json,imported_at,last_import_json)
  SELECT i.source_key,i.id,i.provider,i.category,i.source_product_id,i.source_url,i.source_checked_at,i.source_json,i.imported_at,i.last_import_json
  FROM incoming i JOIN saved_products p ON p.id = i.id
  ON CONFLICT(source_key) DO UPDATE SET source_url = EXCLUDED.source_url,source_checked_at = EXCLUDED.source_checked_at,
    source_json = EXCLUDED.source_json,imported_at = EXCLUDED.imported_at,last_import_json = EXCLUDED.last_import_json RETURNING source_key
), saved_receipts AS (
  INSERT INTO catalog_publish_receipts(source_key,product_hash,source_hash,images_hash,snapshot_hash,published_at)
  SELECT i.source_key,i.product_hash,i.source_hash,i.images_hash,i.snapshot_hash,i.imported_at FROM incoming i JOIN saved_sources s USING(source_key)
  ON CONFLICT(source_key) DO UPDATE SET product_hash = EXCLUDED.product_hash,source_hash = EXCLUDED.source_hash,images_hash = EXCLUDED.images_hash,
    snapshot_hash = EXCLUDED.snapshot_hash,published_at = EXCLUDED.published_at RETURNING source_key
)
INSERT INTO catalog_search_documents(product_id,revision,pending)
SELECT i.id,1,1 FROM incoming i JOIN saved_receipts r USING(source_key)
ON CONFLICT(product_id) DO UPDATE SET revision = catalog_search_documents.revision + 1,pending = 1`;

async function initializePublishTables(client) {
  const adapter = {dialect: 'postgres', exec: sql => client.query(sql), prepare: sql => ({get: async (...values) => (await client.query(sql, values)).rows[0]}), transaction: async operation => operation(adapter)};
  await initializeImportedCatalog(adapter);
  await client.query(`CREATE TABLE IF NOT EXISTS catalog_publish_receipts (
    source_key TEXT PRIMARY KEY REFERENCES catalog_import_sources(source_key),product_hash TEXT NOT NULL,source_hash TEXT NOT NULL,
    images_hash TEXT NOT NULL,snapshot_hash TEXT NOT NULL,published_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS catalog_search_documents (product_id INTEGER PRIMARY KEY,revision INTEGER NOT NULL CHECK(revision > 0),pending INTEGER NOT NULL CHECK(pending IN (0,1)));
  CREATE TABLE IF NOT EXISTS catalog_search_indexes (index_key TEXT PRIMARY KEY);`);
}

export async function publishCatalog({client, snapshot, sourceKeys, apply = false, expectedBaseline, expectedSnapshotHash, targetIdentity,
  conflictMode = 'skip', batchSize = 500, imageBatchSize = 1000, now = () => new Date().toISOString(), log = () => {}}) {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 1000 || !Number.isSafeInteger(imageBatchSize) || imageBatchSize < 1 || imageBatchSize > 2000) fail('INVALID_BATCH_SIZE', 'Choose bounded catalog publication batches.');
  if (apply && (!HASH.test(expectedBaseline || '') || !HASH.test(expectedSnapshotHash || '') || snapshot.hash !== expectedSnapshotHash)) fail('REVIEW_REQUIRED', 'Apply requires matching target and source hashes from the dry run.');
  sourceKeys = catalogPublishSourceKeys(sourceKeys ?? snapshot.sourceKeys);
  if (sourceKeys && !same(sourceKeys, snapshot.entries.map(entry => entry.key).sort())) fail('INVALID_SNAPSHOT_SCOPE', 'The selected source identities do not match the reviewed snapshot.');
  let started = false;
  try {
    await client.query(apply ? 'BEGIN ISOLATION LEVEL SERIALIZABLE' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); started = true;
    if (apply) {
      await client.query("SET LOCAL lock_timeout = '10s'");
      await client.query('SELECT pg_advisory_xact_lock(hashtext(current_schema()),7802401)');
      await client.query('LOCK TABLE products IN SHARE ROW EXCLUSIVE MODE');
      const {rows: [tables]} = await client.query(`SELECT to_regclass('catalog_import_sources') AS sources,to_regclass('catalog_import_images') AS images,to_regclass('catalog_publish_receipts') AS receipts`);
      for (const table of ['sources', 'images', 'receipts']) if (tables[table]) await client.query(`LOCK TABLE ${table === 'sources' ? 'catalog_import_sources' : table === 'images' ? 'catalog_import_images' : 'catalog_publish_receipts'} IN SHARE ROW EXCLUSIVE MODE`);
    }
    const target = await inspectPublishTarget(client, {targetIdentity, sourceKeys, imageIds: sourceKeys ? [...new Set(snapshot.entries.flatMap(entry => entry.images.map(image => image.image_id)))] : []});
    if (apply && target.hash !== expectedBaseline) fail('TARGET_BASELINE_CHANGED', 'The target catalog changed after the dry run.');
    const plan = planCatalogPublish(snapshot, target, {conflictMode});
    const totalProducts = target.summary?.products ?? target.products.length, totalImages = target.summary?.images ?? target.images.length, totalSources = target.summary?.sources ?? target.sources.length;
    const report = {...plan.report, mode: apply ? 'apply' : 'dry-run', targetProductsBefore: totalProducts, targetImagesBefore: totalImages,
      targetProductsAfter: totalProducts + plan.report.inserted, statements: 0, mappingSample: plan.mappings.slice(0, 20)};
    if (!apply) {await client.query('ROLLBACK'); started = false; return report;}
    if (plan.changes.length) {
      await initializePublishTables(client);
      const stamp = now();
      for (const batch of chunks(plan.changes, batchSize)) {
        const rows = batch.map(entry => ({id: entry.product.id, data: JSON.stringify(entry.product), source_key: entry.key, provider: 'tata1mg', category: entry.category,
          source_product_id: entry.sourceProductId, source_url: entry.sourceUrl, source_checked_at: entry.checkedAt, source_json: JSON.stringify(entry.sourceJson),
          imported_at: stamp, last_import_json: JSON.stringify(entry.product), ...entry.hashes, snapshot_hash: snapshot.hash}));
        const result = await client.query(writeBatchSql, [JSON.stringify(rows)]);
        if (result.rowCount !== rows.length) fail('CATALOG_WRITE_MISMATCH', 'A catalog batch did not enqueue every published product.');
        report.statements += 1;
        log({productsWritten: Math.min(report.statements * batchSize, plan.changes.length), totalProducts: plan.changes.length});
      }
      const changedIds = plan.changes.map(entry => entry.product.id);
      await client.query('DELETE FROM catalog_import_images WHERE product_id = ANY($1::INTEGER[])', [changedIds]); report.statements += 1;
      const images = plan.changes.flatMap(entry => entry.images.map(image => ({...image, product_id: entry.product.id})));
      for (const batch of chunks(images, imageBatchSize)) {
        await client.query(`INSERT INTO catalog_import_images(image_id,product_id,relative_path,mime,size,sha256,position,alt,object_url)
          SELECT image_id,product_id,relative_path,mime,size,sha256,position,alt,object_url FROM jsonb_to_recordset($1::jsonb)
          AS r(image_id TEXT,product_id INTEGER,relative_path TEXT,mime TEXT,size INTEGER,sha256 TEXT,position INTEGER,alt TEXT,object_url TEXT)`, [JSON.stringify(batch)]);
        report.statements += 1;
      }
      const {rows: [counts]} = await client.query('SELECT (SELECT COUNT(*) FROM products) AS products,(SELECT COUNT(*) FROM catalog_import_sources) AS sources,(SELECT COUNT(*) FROM catalog_import_images) AS images');
      const changedIdSet = new Set(changedIds);
      const replacedImages = target.images.filter(image => changedIdSet.has(image.product_id)).length;
      if (Number(counts.products) !== report.targetProductsAfter || Number(counts.sources) !== totalSources + report.inserted
        || Number(counts.images) !== totalImages - replacedImages + images.length) fail('CATALOG_WRITE_MISMATCH', 'Published catalog counts did not match the reviewed plan.');
      report.targetImagesAfter = Number(counts.images);
    } else report.targetImagesAfter = totalImages;
    await client.query('COMMIT'); started = false;
    return report;
  } catch (error) {
    if (started) await client.query('ROLLBACK').catch(() => {});
    if (error instanceof CatalogPublishError) throw error;
    const code = /^[A-Z0-9_]{1,48}$/.test(error?.code || '') ? error.code : 'PUBLISH_FAILED';
    throw new CatalogPublishError(code, 'Catalog publication failed and its transaction was rolled back.');
  }
}
