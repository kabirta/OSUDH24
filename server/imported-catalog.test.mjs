import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, mkdir, writeFile, symlink, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {openStorage, snapshotAsync} from './storage.mjs';
import {createImportedCatalog, initializeImportedCatalog, validMoney} from './imported-catalog.mjs';
import {catalogItem} from './admin.mjs';
import {products} from './catalog.mjs';
import {createCatalogSearch, parseBrandParams, parseSearchParams} from './catalog-search.mjs';

const imageId = 'a'.repeat(64);
const source = {provider: 'tata1mg', productId: '1234', category: 'drugs', url: 'https://www.1mg.com/drugs/example-1234', checkedAt: '2026-12-29T09:00:00Z', city: 'Gurgaon', pincode: null, availability: 'in_stock', mrp: 12.34, salePrice: null, currency: 'INR', prescriptionRequired: true, priceKind: 'mrp'};
const imported = (id = 5, extra = {}) => ({...products[0], id, name: `Source medicine ${id}`, price: 12.34, old: 12.34, orderable: false, description: 'Original factual description.', source, sourceImageId: imageId, sourceImageUrl: `/api/catalog-images/${imageId}`, sourceImageAlt: 'Exact package', ...extra});

test('INR validation preserves paise and admin edits keep source facts and invalidate mismatched photos', () => {
  for (const value of [0, 0.1, 12.34, 10_000_000]) assert.equal(validMoney(value), true);
  for (const value of [null, NaN, Infinity, -1, 0.001, 10_000_001, '12.34']) assert.equal(validMoney(value), false);
  const original = imported();
  const {source: ignoredSource, description: ignoredDescription, sourceImageId: ignoredImage, sourceImageUrl: ignoredUrl, sourceImageAlt: ignoredAlt, ...legacyBody} = original;
  const priceEdit = catalogItem('products', {...legacyBody, price: 11.25, orderable: true}, 5, original);
  assert.deepEqual(priceEdit.source, source);
  assert.equal(priceEdit.description, original.description);
  assert.equal(priceEdit.sourceImageId, imageId);
  assert.equal(priceEdit.orderable, true);
  assert.equal(priceEdit.price, 11.25);
  assert.equal(catalogItem('products', {...legacyBody, description: 'An edited local description.'}, 5, original).description, 'An edited local description.');
  assert.throws(() => catalogItem('products', {...legacyBody, source: {...source, salePrice: 1}}, 5, original), error => error.status === 422);
  assert.throws(() => catalogItem('products', {...legacyBody, orderable: 'yes'}, 5, original), error => error.status === 422);
  const renamed = catalogItem('products', {...legacyBody, name: 'A different medicine'}, 5, original);
  assert.equal(renamed.sourceImageId, undefined);
  assert.equal(renamed.sourceImageUrl, undefined);
  assert.equal(renamed.sourceImageAlt, undefined);
  assert.deepEqual(renamed.source, source);
  const unpriced = imported(6, {price: null, old: null, source: {...source, mrp: null, salePrice: null, priceKind: 'unavailable'}});
  const {price: ignoredPrice, old: ignoredOld, source: ignoredUnavailableSource, ...unpricedEdit} = unpriced;
  const retained = catalogItem('products', unpricedEdit, 6, unpriced);
  assert.equal(retained.price, null);
  assert.equal(retained.old, null);
  assert.equal(retained.orderable, false);
  assert.throws(() => catalogItem('products', {...unpricedEdit, orderable: true}, 6, unpriced), error => error.status === 422);
  const locallyPriced = catalogItem('products', {...unpricedEdit, price: 10.25, old: 11.5, orderable: true}, 6, unpriced);
  assert.equal(locallyPriced.price, 10.25);
  assert.equal(locallyPriced.source.priceKind, 'unavailable');
  assert.equal(locallyPriced.source.mrp, null);
  assert.throws(() => catalogItem('products', {...products[0], price: null, old: null}, 10), error => error.status === 422);
});

test('registered catalog AVIFs stay within the physical image root and shared owners remain valid', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'osudh-import-assets-'));
  const root = join(directory, 'images');
  await mkdir(join(root, 'aa'), {recursive: true});
  const db = await openStorage({databasePath: ':memory:'});
  t.after(async () => {await db.close(); await rm(directory, {recursive: true, force: true});});
  const catalog = await createImportedCatalog({db, imageRoot: root});
  const bytes = await sharp({create: {width: 16, height: 16, channels: 3, background: '#337755'}}).avif().toBuffer();
  const sha = createHash('sha256').update(bytes).digest('hex');
  await writeFile(join(root, 'aa', `1mg-${imageId}.avif`), bytes);
  for (const id of [5, 6]) {
    await db.prepare('INSERT INTO products(id,data) VALUES (?,?)').run(id, JSON.stringify(imported(id)));
    await db.prepare('INSERT INTO catalog_import_images(image_id,product_id,relative_path,mime,size,sha256,position,alt) VALUES (?,?,?,?,?,?,?,?)')
      .run(imageId, id, `aa/1mg-${imageId}.avif`, 'image/avif', bytes.length, sha, 0, 'Exact package');
  }
  await db.prepare('INSERT INTO catalog_import_sources(source_key,product_id,provider,source_json) VALUES (?,?,?,?)').run('tata1mg:drugs:1234', 5, 'tata1mg', JSON.stringify({privateCapture: 'must stay private'}));
  const detail = await catalog.detail(5);
  assert.deepEqual(detail.images, [{id: imageId, url: `/api/catalog-images/${imageId}`, alt: 'Exact package'}]);
  assert.equal(JSON.stringify(detail).includes('privateCapture'), false);
  assert.equal(JSON.stringify(detail).includes(directory), false);
  const asset = await catalog.asset(imageId);
  assert.equal(asset.mime, 'image/avif');
  assert.equal(asset.size, bytes.length);
  await asset.handle.close();
  await assert.rejects(catalog.asset('b'.repeat(64)), error => error.status === 404);
  await assert.rejects(catalog.asset('../private'), error => error.status === 404);
  await db.prepare('UPDATE products SET data = ? WHERE id = 5').run(JSON.stringify(imported(5, {archived: true})));
  const shared = await catalog.asset(imageId);
  await shared.handle.close();
  await db.prepare('UPDATE products SET data = ? WHERE id = 6').run(JSON.stringify({...products[0], id: 6}));
  await assert.rejects(catalog.asset(imageId), error => error.status === 404);
  assert.deepEqual((await catalog.detail(6)).images, []);
  await db.prepare('UPDATE products SET data = ? WHERE id = 6').run(JSON.stringify(imported(6)));
  await db.prepare('UPDATE catalog_import_images SET relative_path = ? WHERE product_id = 6').run('../outside.avif');
  await assert.rejects(catalog.asset(imageId), error => error.status === 404);
  await db.prepare('UPDATE catalog_import_images SET relative_path = ? WHERE product_id = 6').run(`aa/1mg-${imageId}.avif`);
  await rm(join(root, 'aa', `1mg-${imageId}.avif`));
  await writeFile(join(directory, 'outside.avif'), bytes);
  await symlink(join(directory, 'outside.avif'), join(root, 'aa', `1mg-${imageId}.avif`));
  await assert.rejects(catalog.asset(imageId), error => error.status === 404);
});

test('legacy image tables receive the nullable object URL column idempotently without changing registered assets', async t => {
  const db = await openStorage({databasePath: ':memory:'});
  t.after(() => db.close());
  await db.exec(`CREATE TABLE catalog_import_images (
    image_id TEXT NOT NULL, product_id INTEGER NOT NULL REFERENCES products(id),
    relative_path TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT,
    position INTEGER NOT NULL, alt TEXT, PRIMARY KEY(product_id,image_id), UNIQUE(product_id,position)
  )`);
  await db.prepare('INSERT INTO products(id,data) VALUES (?,?)').run(5, JSON.stringify(imported()));
  await db.prepare('INSERT INTO catalog_import_images(image_id,product_id,relative_path,mime,size,position) VALUES (?,?,?,?,?,?)')
    .run(imageId, 5, `aa/1mg-${imageId}.avif`, 'image/avif', 123, 0);
  await Promise.all([initializeImportedCatalog(db), initializeImportedCatalog(db)]);
  const columns = await db.prepare('PRAGMA table_info(catalog_import_images)').all();
  assert.equal(columns.filter(column => column.name === 'object_url').length, 1);
  assert.equal(columns.find(column => column.name === 'object_url').type, 'TEXT');
  const row = await db.prepare('SELECT * FROM catalog_import_images').get();
  assert.equal(row.image_id, imageId);
  assert.equal(row.relative_path, `aa/1mg-${imageId}.avif`);
  assert.equal(row.size, 123);
  assert.equal(row.object_url, null);
});

test('PostgreSQL initialization uses an idempotent column migration without SQLite-only queries', async () => {
  const statements = [];
  const db = {dialect: 'postgres', exec: async sql => statements.push(sql), transaction: async work => work(db)};
  await initializeImportedCatalog(db);
  await initializeImportedCatalog(db);
  assert.equal(statements.filter(sql => /^ALTER TABLE catalog_import_images ADD COLUMN IF NOT EXISTS object_url TEXT$/.test(sql)).length, 2);
  assert.equal(statements.some(sql => /PRAGMA/.test(sql)), false);
});

test('remote assets require a registered exact origin and hash path while active ownership still controls access', async t => {
  const db = await openStorage({databasePath: ':memory:'});
  t.after(() => db.close());
  const imageOrigin = 'https://catalog.example.test';
  const objectUrl = `${imageOrigin}/tata1mg/aa/1mg-${imageId}.avif`;
  const catalog = await createImportedCatalog({db, imageOrigin, imageRoot: '/not-a-local-image-root'});
  await db.prepare('INSERT INTO products(id,data) VALUES (?,?)').run(5, JSON.stringify(imported()));
  await db.prepare('INSERT INTO catalog_import_images(image_id,product_id,relative_path,mime,size,sha256,position,alt,object_url) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(imageId, 5, `aa/1mg-${imageId}.avif`, 'image/avif', 123, 'b'.repeat(64), 0, 'Exact package', objectUrl);
  assert.deepEqual(await catalog.asset(imageId), {redirectUrl: objectUrl, mime: 'image/avif', size: 123, etag: 'b'.repeat(64)});
  assert.equal(JSON.stringify(await catalog.detail(5)).includes(objectUrl), false);
  await assert.rejects(catalog.asset('b'.repeat(64)), error => error.status === 404);
  for (const object_url of [
    `https://other.example.test/tata1mg/aa/1mg-${imageId}.avif`,
    `http://catalog.example.test/tata1mg/aa/1mg-${imageId}.avif`,
    `https://user:pass@catalog.example.test/tata1mg/aa/1mg-${imageId}.avif`,
    `${objectUrl}?token=private`, `${objectUrl}#fragment`,
    `${imageOrigin}/tata1mg/bb/1mg-${imageId}.avif`,
    `${imageOrigin}/tata1mg/aa/1mg-${'b'.repeat(64)}.avif`,
    `${imageOrigin}/other/aa/1mg-${imageId}.avif`,
    `${imageOrigin}/tata1mg/aa/../aa/1mg-${imageId}.avif`,
    `${imageOrigin}/tata1mg/aa/1mg-${imageId}.avif/`,
    '',
  ]) {
    await db.prepare('UPDATE catalog_import_images SET object_url = ?').run(object_url);
    await assert.rejects(catalog.asset(imageId), error => error.status === 404);
  }
  await db.prepare('UPDATE catalog_import_images SET object_url = ?').run(objectUrl);
  for (const origin of [undefined, 'http://catalog.example.test', `${imageOrigin}/`, `${imageOrigin}/wrong`, `${imageOrigin}?token=private`]) {
    const unconfigured = await createImportedCatalog({db, imageOrigin: origin || ''});
    await assert.rejects(unconfigured.asset(imageId), error => error.status === 404);
  }
  await db.prepare('UPDATE products SET data = ? WHERE id = 5').run(JSON.stringify(imported(5, {archived: true})));
  await assert.rejects(catalog.asset(imageId), error => error.status === 404);
  await db.prepare('UPDATE products SET data = ? WHERE id = 5').run(JSON.stringify({...products[0], id: 5}));
  await assert.rejects(catalog.asset(imageId), error => error.status === 404);
});

test('large snapshots retain every cart product while SQL browsing and brands page independently', async t => {
  const db = await openStorage({databasePath: ':memory:'});
  t.after(() => db.close());
  await initializeImportedCatalog(db);
  const engine = {configured: false};
  const catalog = await createCatalogSearch({db, engine});
  for (let id = 5; id <= 120; id += 1) await db.prepare('INSERT INTO products(id,data) VALUES (?,?)').run(id, JSON.stringify(imported(id, {brand: `Brand ${String(id).padStart(3, '0')}`, archived: id === 119})));
  const owner = await db.prepare('INSERT INTO sessions(token_hash,expires_at) VALUES (?,?)').run('test-owner', 2_000_000_000);
  await db.prepare('INSERT INTO cart(session_id,product_id,quantity) VALUES (?,?,?)').run(owner.lastInsertRowid, 120, 2);
  const state = await snapshotAsync(db, owner.lastInsertRowid);
  assert.equal(state.products.length, 51);
  assert.equal(state.products.at(-1).id, 120);
  assert.equal(state.cart[120], 2);
  assert.equal(state.productCount, 119);
  assert.equal(typeof state.catalogVersion, 'string');
  await db.prepare('UPDATE products SET data = ? WHERE id = 120').run(JSON.stringify(imported(120, {brand: 'Brand 120', price: 11.34})));
  await catalog.queueProduct(120);
  assert.notEqual((await snapshotAsync(db, owner.lastInsertRowid)).catalogVersion, state.catalogVersion, 'same-length edits still advance the catalog revision hint');
  const page = await catalog.search({limit: 20, offset: 100});
  assert.equal(page.total, 119);
  assert.equal(page.products.length, 19);
  assert.equal(page.products[0].id, 101);
  assert.equal(page.products.some(item => item.id === 119), false);
  assert.equal((await catalog.search({limit: 20, offset: 2000})).products.length, 0);
  const brands = await catalog.brands({query: 'Brand 1', limit: 3, offset: 2});
  assert.equal(brands.total, 20);
  assert.equal(brands.limit, 3);
  assert.equal(brands.offset, 2);
  assert.deepEqual(brands.brands.map(item => item.name), ['Brand 102', 'Brand 103', 'Brand 104']);
  assert.throws(() => parseBrandParams(new URLSearchParams('q=x&q=y')), error => error.status === 422);
  assert.throws(() => parseSearchParams(new URLSearchParams('q=text&offset=1001')), error => error.status === 422);
  assert.equal(parseSearchParams(new URLSearchParams('offset=1000000')).offset, 1_000_000);
});
