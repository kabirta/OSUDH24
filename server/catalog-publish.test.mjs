import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash, randomBytes} from 'node:crypto';
import {openStorage} from './storage.mjs';
import {initializeImportedCatalog} from './imported-catalog.mjs';
import {products} from './catalog.mjs';
import {importedProduct} from './tata-catalog-import.mjs';
import {canonicalCatalogJson, catalogHash, catalogPublishSourceKeys, readLocalCatalog, inspectPublishTarget, planCatalogPublish, publishCatalog, uploadedImageManifest} from './catalog-publish.mjs';
import {catalogPublishArguments} from '../scripts/publish-tata-catalog.mjs';

const origin = 'https://catalog-test.public.blob.vercel-storage.com';
const imageId = 'a'.repeat(64), checksum = 'b'.repeat(64);
const image = (id = imageId, position = 0) => ({image_id: id, relative_path: `${id.slice(0, 2)}/1mg-${id}.avif`, mime: 'image/avif', size: 1234, sha256: checksum, position, alt: 'Exact package', object_url: `${origin}/tata1mg/${id.slice(0, 2)}/1mg-${id}.avif`});

function entry(localId = 5, remoteId = '12345', images = [image()]) {
  const url = `https://www.1mg.com/drugs/example-${remoteId}`;
  const record = {sourceUrl: url, canonicalUrl: url, sourceProductId: remoteId, category: 'drugs', productName: "Example'); DROP TABLE users; --", mrp: 92.81, salePrice: 86.7, currency: 'INR', sourceCheckedAt: '2026-12-29T09:00:00Z', packSize: '10 tablets', composition: 'Example ingredient (200mg)', manufacturer: null, brand: 'Example', availability: 'out_of_stock', locationCity: 'Gurgaon', locationPincode: null, prescriptionRequired: true, description: 'Original factual description.'};
  const product = importedProduct(record, {productUrl: url, sourceProductId: remoteId, category: 'drugs', title: record.productName}, localId);
  if (images.length) Object.assign(product, {sourceImageId: images[0].image_id, sourceImageUrl: `/api/catalog-images/${images[0].image_id}`, sourceImageAlt: images[0].alt});
  return {key: `tata1mg:drugs:${remoteId}`, localId, product, provider: 'tata1mg', category: 'drugs', sourceProductId: remoteId, sourceUrl: url, checkedAt: record.sourceCheckedAt, sourceJson: record, images};
}
function snapshot(entries = [entry()]) {
  return {version: 1, entries, hash: catalogHash(entries), products: entries.length, images: entries.reduce((total, item) => total + item.images.length, 0), uniqueImages: new Set(entries.flatMap(item => item.images.map(image => image.image_id))).size};
}

class FakePostgres {
  constructor() {
    this.connectionParameters = {host: 'isolated-review-branch.example.test'};
    this.state = {products: new Map([[1, JSON.stringify(products[0])], [10, JSON.stringify({...products[1], id: 10, name: 'Existing production product'})]]), sources: new Map(), receipts: new Map(), outbox: new Map(), images: [],
      tables: {sources: false, images: false, receipts: false, objectUrl: false}, privateData: {users: ['production-user'], orders: ['production-order'], cart: ['production-cart'], auth: ['production-auth']}};
    this.statements = [];
  }
  async query(sql, values = []) {
    const statement = sql.trim().replace(/\s+/g, ' ');
    this.statements.push({sql: statement, values});
    const rows = result => ({rows: result, rowCount: result.length});
    if (statement.startsWith('BEGIN')) {assert.equal(this.before, undefined); this.before = structuredClone(this.state); return rows([]);}
    if (statement === 'ROLLBACK') {if (this.before) this.state = this.before; this.before = undefined; return rows([]);}
    if (statement === 'COMMIT') {this.before = undefined; return rows([]);}
    if (/^(SET LOCAL|LOCK TABLE|SELECT pg_advisory_xact_lock)/.test(statement)) return rows([]);
    if (statement.startsWith('SELECT current_database()')) return rows([{database: 'osudh24', schema: 'public'}]);
    if (statement.includes("to_regclass('products')")) return rows([{products: 'products', sources: this.state.tables.sources ? 'catalog_import_sources' : null, images: this.state.tables.images ? 'catalog_import_images' : null, receipts: this.state.tables.receipts ? 'catalog_publish_receipts' : null}]);
    if (statement.startsWith("SELECT to_regclass('catalog_import_sources')")) return rows([{sources: this.state.tables.sources ? 'catalog_import_sources' : null, images: this.state.tables.images ? 'catalog_import_images' : null, receipts: this.state.tables.receipts ? 'catalog_publish_receipts' : null}]);
    if (statement === 'SELECT id,data FROM products ORDER BY id') return rows([...this.state.products].sort(([a], [b]) => a - b).map(([id, data]) => ({id, data})));
    if (statement.startsWith('SELECT id,data FROM products WHERE id = ANY')) return rows([...this.state.products].filter(([id]) => values[0].includes(id)).sort(([a], [b]) => a - b).map(([id, data]) => ({id, data})));
    if (statement.startsWith('SELECT source_key,product_id,provider')) return rows([...this.state.sources.values()].filter(row => !statement.includes('WHERE source_key') || values[0].includes(row.source_key)).sort((a, b) => a.source_key.localeCompare(b.source_key)));
    if (statement.startsWith('SELECT 1 AS present FROM information_schema.columns')) return rows(this.state.tables.objectUrl ? [{present: 1}] : []);
    if (statement.startsWith('SELECT image_id,product_id,relative_path')) return rows([...this.state.images].filter(row => !statement.includes('WHERE product_id') || values[0].includes(row.product_id) || values[1].includes(row.image_id)).sort((a, b) => a.product_id - b.product_id || a.position - b.position));
    if (statement.startsWith('SELECT source_key,product_hash')) return rows([...this.state.receipts.values()].filter(row => !statement.includes('WHERE source_key') || values[0].includes(row.source_key)).sort((a, b) => a.source_key.localeCompare(b.source_key)));
    if (statement.startsWith('CREATE TABLE IF NOT EXISTS catalog_import_sources')) {this.state.tables.sources = true; this.state.tables.images = true; this.state.tables.objectUrl = true; return rows([]);}
    if (statement.startsWith('ALTER TABLE catalog_import_images')) {this.state.tables.objectUrl = true; return rows([]);}
    if (statement.startsWith('CREATE TABLE IF NOT EXISTS catalog_publish_receipts')) {this.state.tables.receipts = true; return rows([]);}
    if (statement.startsWith('WITH incoming AS')) {
      const batch = JSON.parse(values[0]);
      for (const row of batch) {
        this.state.products.set(row.id, row.data);
        this.state.sources.set(row.source_key, {source_key: row.source_key, product_id: row.id, provider: row.provider, category: row.category, source_product_id: row.source_product_id, source_url: row.source_url, source_checked_at: row.source_checked_at, source_json: row.source_json, imported_at: row.imported_at, last_import_json: row.last_import_json});
        this.state.receipts.set(row.source_key, {source_key: row.source_key, product_hash: row.product_hash, source_hash: row.source_hash, images_hash: row.images_hash, snapshot_hash: row.snapshot_hash, published_at: row.imported_at});
        this.state.outbox.set(row.id, {revision: (this.state.outbox.get(row.id)?.revision || 0) + 1, pending: 1});
      }
      return {rows: [], rowCount: batch.length};
    }
    if (statement.startsWith('DELETE FROM catalog_import_images')) {const ids = new Set(values[0]); this.state.images = this.state.images.filter(image => !ids.has(image.product_id)); return rows([]);}
    if (statement.startsWith('INSERT INTO catalog_import_images')) {
      if (this.failImages) throw Object.assign(new Error('private connection string and bound catalog values'), {code: 'XX000'});
      const batch = JSON.parse(values[0]); this.state.images.push(...batch); return {rows: [], rowCount: batch.length};
    }
    if (statement.startsWith('SELECT (SELECT COUNT(*) FROM products)')) return rows([{products: this.state.products.size, sources: this.state.sources.size, images: this.state.images.length,
      maximum: Math.max(0, ...this.state.products.keys()), originals: [...this.state.products.keys()].filter(id => ![...this.state.sources.values()].some(source => source.product_id === id)).length}]);
    throw new Error(`Unhandled fixture statement: ${statement}`);
  }
}

test('local snapshot reads only imported catalog rows and binds every image to its verified upload', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'osudh-publish-local-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const databasePath = join(directory, 'local.sqlite');
  const db = await openStorage({databasePath});
  await initializeImportedCatalog(db);
  for (const item of [entry(), entry(6, '12346')]) {
    await db.prepare('INSERT INTO products(id,data) VALUES (?,?)').run(item.localId, JSON.stringify({...item.product, profile: {name: 'must not publish'}}));
    await db.prepare('INSERT INTO catalog_import_sources(source_key,product_id,provider,category,source_product_id,source_url,source_checked_at,source_json,last_import_json) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(item.key, item.localId, 'tata1mg', item.category, item.sourceProductId, item.sourceUrl, item.checkedAt, JSON.stringify(item.sourceJson), JSON.stringify(item.product));
    const image = item.images[0];
    await db.prepare('INSERT INTO catalog_import_images(image_id,product_id,relative_path,mime,size,sha256,position,alt) VALUES (?,?,?,?,?,?,?,?)')
      .run(image.image_id, item.localId, image.relative_path, image.mime, image.size, image.sha256, image.position, image.alt);
  }
  await db.close();
  const manifest = {images: [{imageId, objectUrl: image().object_url, sha256: checksum, size: 1234}]};
  const result = readLocalCatalog({databasePath, manifest, imageOrigin: origin});
  assert.equal(result.products, 2);
  assert.equal(result.images, 2);
  assert.equal(result.uniqueImages, 1);
  assert.equal(result.entries.some(item => item.localId <= 4), false);
  assert.equal(JSON.stringify(result).includes('must not publish'), false);
  assert.equal(result.entries[0].product.price, 86.7);
  assert.equal(result.entries[0].product.source.availability, 'out_of_stock');
  const scoped = readLocalCatalog({databasePath, manifest, imageOrigin: origin, sourceKeys: ['tata1mg:drugs:12346']});
  assert.equal(scoped.products, 1);
  assert.equal(scoped.entries[0].key, 'tata1mg:drugs:12346');
  assert.deepEqual(scoped.sourceKeys, ['tata1mg:drugs:12346']);
  assert.throws(() => readLocalCatalog({databasePath, manifest, imageOrigin: origin, sourceKeys: ['tata1mg:drugs:99999']}), error => error.code === 'EMPTY_LOCAL_CATALOG');
  assert.throws(() => readLocalCatalog({databasePath, manifest: [], imageOrigin: origin}), error => error.code === 'IMAGE_MANIFEST_MISMATCH');
  assert.throws(() => uploadedImageManifest([{...manifest.images[0], sha256: '0'.repeat(64)}, {...manifest.images[0]}], origin), error => error.code === 'DUPLICATE_IMAGE_MANIFEST');
  assert.throws(() => uploadedImageManifest([{...manifest.images[0], objectUrl: 'https://other.example.test/tata1mg/aa/1mg-' + imageId + '.avif'}], origin), error => error.code === 'INVALID_IMAGE_URL');
  assert.throws(() => uploadedImageManifest([{...manifest.images[0], objectUrl: image().object_url + '?secret=hidden'}], origin), error => error.code === 'INVALID_IMAGE_URL');
});

test('incremental hashes retain canonical ordering and bytes without joining a catalog-sized string', () => {
  const cases = [null, 1, 'Unicode \ud83d\udc8a', {z: [1, undefined, 'x'], a: {missing: undefined, okay: true}}, snapshot().entries];
  for (const value of cases) assert.equal(catalogHash(value), createHash('sha256').update(canonicalCatalogJson(value)).digest('hex'));
  const repeated = Array.from({length: 15000}, (_, id) => ({id, name: 'A'.repeat(1000)}));
  const expected = createHash('sha256').update('[');
  for (const [index, value] of repeated.entries()) {if (index) expected.update(','); expected.update(canonicalCatalogJson(value));}
  expected.update(']');
  assert.equal(catalogHash(repeated), expected.digest('hex'));
});

test('scoped publication allocates global IDs while reading and changing only its selected cohort', async () => {
  const client = new FakePostgres();
  for (let id = 100; id <= 2100; id++) client.state.products.set(id, JSON.stringify({...products[0], id, name: `Unrelated product ${id}`}));
  const local = {...snapshot(), sourceKeys: ['tata1mg:drugs:12345']};
  const beforeCount = client.state.products.size;
  const review = await publishCatalog({client, snapshot: local});
  assert.equal(review.targetProductsBefore, beforeCount);
  assert.equal(review.preservedOriginalProducts, beforeCount);
  assert.equal(review.mappingSample[0].productId, 2101);
  assert.equal(client.statements.some(row => row.sql === 'SELECT id,data FROM products ORDER BY id'), false);
  assert.equal(client.statements.some(row => row.sql.startsWith('SELECT id,data FROM products WHERE id = ANY')), true);
  const unrelated = {...JSON.parse(client.state.products.get(100)), price: 123};
  client.state.products.set(100, JSON.stringify(unrelated));
  const applied = await publishCatalog({client, snapshot: local, apply: true, expectedBaseline: review.baselineHash, expectedSnapshotHash: local.hash});
  assert.equal(applied.targetProductsAfter, beforeCount + 1);
  assert.equal(JSON.parse(client.state.products.get(100)).price, 123);
  assert.equal(client.state.sources.get(local.entries[0].key).product_id, 2101);
  const again = await publishCatalog({client, snapshot: local});
  assert.equal(again.unchanged, 1);
  assert.equal(again.targetImagesBefore, 1);
  client.state.products.set(2101, JSON.stringify({...JSON.parse(client.state.products.get(2101)), description: 'Manual production description'}));
  const changed = await publishCatalog({client, snapshot: local});
  assert.equal(changed.conflicts[0].reason, 'manually_edited_product');
});

test('scoped target inspection still checks image owners outside the selected source cohort', async () => {
  const client = new FakePostgres();
  const first = {...snapshot(), sourceKeys: ['tata1mg:drugs:12345']};
  const review = await publishCatalog({client, snapshot: first});
  await publishCatalog({client, snapshot: first, apply: true, expectedBaseline: review.baselineHash, expectedSnapshotHash: first.hash});
  const other = entry(6, '12346', [{...image(), sha256: 'c'.repeat(64)}]);
  const second = {...snapshot([other]), sourceKeys: [other.key]};
  const conflict = await publishCatalog({client, snapshot: second});
  assert.deepEqual(conflict.conflicts, [{sourceKey: other.key, reason: 'registered_image_conflict'}]);
  assert.equal(conflict.targetProductsBefore, 3);
  assert.equal(conflict.targetImagesBefore, 1);
  for (const invalid of [[], ['bad'], [other.key, other.key], Array.from({length: 1001}, (_, index) => `tata1mg:drugs:${index + 1}`)]) assert.throws(() => catalogPublishSourceKeys(invalid));
  await assert.rejects(publishCatalog({client, snapshot: second, sourceKeys: [first.entries[0].key]}), error => error.code === 'INVALID_SNAPSHOT_SCOPE');
});

test('dry run and atomic publication remap IDs while preserving production originals and private records', async () => {
  const client = new FakePostgres();
  const initial = structuredClone(client.state);
  const local = snapshot([entry(), entry(6, '12346')]);
  const review = await publishCatalog({client, snapshot: local});
  assert.equal(review.mode, 'dry-run');
  assert.equal(review.inserted, 2);
  assert.equal(review.preservedOriginalProducts, 2);
  assert.deepEqual(review.mappingSample.map(row => row.productId), [11, 12]);
  assert.deepEqual(client.state, initial, 'dry-run makes no catalog or schema changes');
  assert.equal(client.statements.some(row => /^(CREATE|ALTER|INSERT|UPDATE|DELETE)/.test(row.sql)), false);
  const applied = await publishCatalog({client, snapshot: local, apply: true, expectedBaseline: review.baselineHash, expectedSnapshotHash: review.snapshotHash});
  assert.equal(applied.targetProductsAfter, 4);
  assert.equal(applied.targetImagesAfter, 2);
  assert.equal(JSON.parse(client.state.products.get(11)).id, 11);
  assert.equal(JSON.parse(client.state.products.get(11)).source.productId, '12345');
  assert.deepEqual(client.state.images.map(row => row.product_id), [11, 12]);
  assert.equal(client.state.sources.get('tata1mg:drugs:12345').product_id, 11);
  assert.equal(JSON.parse(client.state.sources.get('tata1mg:drugs:12345').last_import_json).id, 11);
  assert.equal(client.state.outbox.get(11).pending, 1);
  assert.equal(client.state.receipts.get('tata1mg:drugs:12345').product_hash, catalogHash(JSON.parse(client.state.products.get(11))));
  assert.equal(client.state.products.get(1), initial.products.get(1));
  assert.equal(client.state.products.get(10), initial.products.get(10));
  assert.deepEqual(client.state.privateData, initial.privateData);
  for (const query of client.statements) assert.doesNotMatch(query.sql, /\b(?:users|orders|cart|auth_identities|sessions|browser_sessions|doctors)\b/i);
  const writes = client.statements.filter(row => row.sql.startsWith('WITH incoming AS'));
  assert.equal(writes.length, 1);
  assert.doesNotMatch(writes[0].sql, /DROP TABLE users/);
  assert.match(writes[0].values[0], /DROP TABLE users/);
  const again = await publishCatalog({client, snapshot: local});
  assert.equal(again.unchanged, 2);
  assert.equal(again.inserted, 0);
  const repeated = await publishCatalog({client, snapshot: local, apply: true, expectedBaseline: again.baselineHash, expectedSnapshotHash: again.snapshotHash});
  assert.equal(repeated.statements, 0);
  assert.equal(client.state.outbox.get(11).revision, 1);
});

test('baseline changes, source changes and manual production edits are preserved or rejected before publication', async () => {
  const client = new FakePostgres(), local = snapshot();
  const review = await publishCatalog({client, snapshot: local});
  client.state.products.set(20, JSON.stringify({...products[0], id: 20, name: 'A new production product'}));
  await assert.rejects(publishCatalog({client, snapshot: local, apply: true, expectedBaseline: review.baselineHash, expectedSnapshotHash: local.hash}), error => error.code === 'TARGET_BASELINE_CHANGED');
  assert.equal(client.state.sources.size, 0);
  const fresh = await publishCatalog({client, snapshot: local});
  await publishCatalog({client, snapshot: local, apply: true, expectedBaseline: fresh.baselineHash, expectedSnapshotHash: fresh.snapshotHash});
  const id = client.state.sources.get(local.entries[0].key).product_id;
  const edited = {...JSON.parse(client.state.products.get(id)), price: 80.25};
  client.state.products.set(id, JSON.stringify(edited));
  const conflict = await publishCatalog({client, snapshot: local});
  assert.deepEqual(conflict.conflicts, [{sourceKey: local.entries[0].key, reason: 'manually_edited_product'}]);
  await publishCatalog({client, snapshot: local, apply: true, expectedBaseline: conflict.baselineHash, expectedSnapshotHash: conflict.snapshotHash});
  assert.equal(JSON.parse(client.state.products.get(id)).price, 80.25);
  await assert.rejects(publishCatalog({client, snapshot: local, conflictMode: 'error'}), error => error.code === 'EXISTING_SOURCE_CONFLICT');
  const changed = structuredClone(local); changed.entries[0].product.name = 'Unreviewed local change';
  await assert.rejects(publishCatalog({client, snapshot: changed, apply: true, expectedBaseline: conflict.baselineHash, expectedSnapshotHash: local.hash}), error => error.code === 'INVALID_SNAPSHOT');
});

test('image-write failures roll back every catalog, schema and outbox mutation', async () => {
  const client = new FakePostgres(), local = snapshot();
  const initial = structuredClone(client.state);
  const review = await publishCatalog({client, snapshot: local});
  client.failImages = true;
  await assert.rejects(publishCatalog({client, snapshot: local, apply: true, expectedBaseline: review.baselineHash, expectedSnapshotHash: review.snapshotHash}), error => error.code === 'XX000' && !error.message.includes('private'));
  assert.deepEqual(client.state, initial);
  assert.equal(client.statements.at(-1).sql, 'ROLLBACK');
});

test('production source and gallery edits retain their stored hash conflicts', async () => {
  for (const changed of ['source', 'images']) {
    const client = new FakePostgres(), local = snapshot();
    const review = await publishCatalog({client, snapshot: local});
    await publishCatalog({client, snapshot: local, apply: true, expectedBaseline: review.baselineHash, expectedSnapshotHash: review.snapshotHash});
    if (changed === 'source') client.state.sources.get(local.entries[0].key).source_json = JSON.stringify({...local.entries[0].sourceJson, description: 'A manual production source edit'});
    else client.state.images[0].alt = 'A manual production gallery edit';
    const result = await publishCatalog({client, snapshot: local});
    assert.deepEqual(result.conflicts, [{sourceKey: local.entries[0].key, reason: changed === 'source' ? 'manually_edited_source' : 'manually_edited_images'}]);
  }
});

test('legacy mappings without hash receipts require exact source and gallery agreement before adoption', async () => {
  const client = new FakePostgres(), local = snapshot();
  const review = await publishCatalog({client, snapshot: local});
  await publishCatalog({client, snapshot: local, apply: true, expectedBaseline: review.baselineHash, expectedSnapshotHash: review.snapshotHash});
  client.state.receipts.clear();
  const exact = await publishCatalog({client, snapshot: local});
  assert.equal(exact.updated, 1, 'an exact legacy match may add its missing receipt');
  assert.equal(exact.skipped, 0);
  const oldSource = client.state.sources.get(local.entries[0].key).source_json;
  client.state.sources.get(local.entries[0].key).source_json = JSON.stringify({...local.entries[0].sourceJson, description: 'A preserved legacy source edit'});
  assert.deepEqual((await publishCatalog({client, snapshot: local})).conflicts, [{sourceKey: local.entries[0].key, reason: 'legacy_source_without_receipt'}]);
  client.state.sources.get(local.entries[0].key).source_json = oldSource;
  client.state.images[0].alt = 'A preserved legacy gallery edit';
  assert.deepEqual((await publishCatalog({client, snapshot: local})).conflicts, [{sourceKey: local.entries[0].key, reason: 'legacy_source_without_receipt'}]);
});

test('23,260 products and 71,709 image references use bounded bulk statements', async () => {
  const entries = Array.from({length: 23_260}, (_, index) => {
    const images = Array.from({length: index < 1929 ? 4 : 3}, (_, position) => image(createHash('sha256').update(`${index}:${position}`).digest('hex'), position));
    return entry(index + 5, String(100_000 + index), images);
  });
  const local = snapshot(entries), client = new FakePostgres();
  assert.equal(local.images, 71_709);
  const review = await publishCatalog({client, snapshot: local});
  const report = await publishCatalog({client, snapshot: local, apply: true, expectedBaseline: review.baselineHash, expectedSnapshotHash: review.snapshotHash});
  assert.equal(report.inserted, 23_260);
  assert.equal(report.targetImagesAfter, 71_709);
  assert.equal(report.statements, 47 + 1 + 72);
  assert.ok(client.statements.filter(query => query.sql.startsWith('WITH incoming AS')).every(query => JSON.parse(query.values[0]).length <= 500));
  assert.ok(client.statements.filter(query => query.sql.startsWith('INSERT INTO catalog_import_images')).every(query => JSON.parse(query.values[0]).length <= 1000));
  assert.equal(client.state.products.size, 23_262);
  assert.equal(client.state.outbox.size, 23_260);
});

test('publication CLI defaults to a dry run and requires explicit direct target and review hashes', () => {
  const env = {PUBLISH_DATABASE_URL: 'postgresql://fixture:secret@direct.example.test/osudh24'};
  const args = ['--manifest', 'uploads.json', '--image-origin', origin];
  assert.equal(catalogPublishArguments(args, env).apply, false);
  assert.throws(() => catalogPublishArguments([...args, '--apply'], env), /REVIEW_REQUIRED/);
  assert.throws(() => catalogPublishArguments(args, {}), /PUBLISH_DATABASE_REQUIRED/);
  assert.throws(() => catalogPublishArguments(args, {PUBLISH_DATABASE_URL: 'postgresql://fixture:secret@direct-pooler.example.test/osudh24'}), /DIRECT_DATABASE_REQUIRED/);
  assert.equal(catalogPublishArguments([...args, '--apply', '--baseline', 'a'.repeat(64), '--source-hash', 'b'.repeat(64)], env).apply, true);
});

test('PostgreSQL publishes and rolls back catalog-only batches in an isolated temporary schema', {skip: !process.env.TEST_DATABASE_URL}, async t => {
  const {default: pg} = await import('pg');
  const client = new pg.Client({connectionString: process.env.TEST_DATABASE_URL, connectionTimeoutMillis: 15_000});
  await client.connect();
  const schema = `catalog_publish_${randomBytes(8).toString('hex')}`;
  t.after(async () => {try {await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);} finally {await client.end();}});
  await client.query(`CREATE SCHEMA ${schema}`);
  await client.query(`SET search_path TO ${schema}`);
  await client.query('CREATE TABLE products(id INTEGER PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT NOT NULL)');
  await client.query('INSERT INTO products(id,data) VALUES ($1,$2),($3,$4)', [1, JSON.stringify(products[0]), 10, JSON.stringify({...products[1], id: 10})]);
  await client.query('INSERT INTO users(id,name) VALUES ($1,$2)', ['private-test-id', 'Private fixture remains unchanged']);
  const local = snapshot([entry(), entry(6, '12346')]);
  const review = await publishCatalog({client, snapshot: local});
  const result = await publishCatalog({client, snapshot: local, apply: true, expectedBaseline: review.baselineHash, expectedSnapshotHash: review.snapshotHash});
  assert.equal(result.targetProductsAfter, 4);
  assert.equal(result.targetImagesAfter, 2);
  assert.equal((await client.query('SELECT product_id FROM catalog_import_sources WHERE source_key = $1', [local.entries[0].key])).rows[0].product_id, 11);
  assert.deepEqual((await client.query('SELECT product_id,revision,pending FROM catalog_search_documents ORDER BY product_id')).rows, [{product_id: 11, revision: 1, pending: 1}, {product_id: 12, revision: 1, pending: 1}]);
  assert.deepEqual((await client.query('SELECT id,name FROM users')).rows, [{id: 'private-test-id', name: 'Private fixture remains unchanged'}]);
  const repeated = await publishCatalog({client, snapshot: local});
  assert.equal(repeated.unchanged, 2);
  await client.query('ALTER TABLE catalog_import_images ADD CONSTRAINT reject_test_images CHECK(size < 0) NOT VALID');
  const replacement = snapshot([entry(7, '12347')]);
  const beforeFailure = await publishCatalog({client, snapshot: replacement});
  await assert.rejects(publishCatalog({client, snapshot: replacement, apply: true, expectedBaseline: beforeFailure.baselineHash, expectedSnapshotHash: beforeFailure.snapshotHash}), error => error.code === '23514');
  assert.equal(Number((await client.query('SELECT COUNT(*) AS count FROM products')).rows[0].count), 4);
  assert.equal(Number((await client.query('SELECT COUNT(*) AS count FROM catalog_import_sources')).rows[0].count), 2);
  assert.equal(Number((await client.query('SELECT COUNT(*) AS count FROM catalog_search_documents')).rows[0].count), 2);
  await client.query('ALTER TABLE catalog_import_images DROP CONSTRAINT reject_test_images');
  const recovered = await publishCatalog({client, snapshot: replacement});
  assert.equal((await publishCatalog({client, snapshot: replacement, apply: true, expectedBaseline: recovered.baselineHash, expectedSnapshotHash: recovered.snapshotHash})).inserted, 1);
});
