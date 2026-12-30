import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {openStorage} from '../server/storage.mjs';
import {importTataCatalog} from './import-tata-catalog.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'osudh-local-import-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await mkdir(join(root, 'data', 'images'), {recursive: true});
  const target = join(root, 'data', 'app.sqlite');
  const app = await openStorage({databasePath: target});
  const owner = (await app.prepare('INSERT INTO sessions(token_hash,expires_at) VALUES (?,?)').run('fixture-hash', 2_000_000_000)).lastInsertRowid;
  await app.prepare('INSERT INTO users(id,owner_id,name,created_at) VALUES (?,?,?,?)').run('fixture-user', owner, 'Fixture', 1);
  await app.prepare('INSERT INTO cart(session_id,product_id,quantity) VALUES (?,?,?)').run(owner, 1, 2);
  await app.prepare('INSERT INTO orders(id,session_id,idempotency_key,request_hash,data,created_at) VALUES (?,?,?,?,?,?)').run('fixture-order', owner, 'fixture-key', 'fixture-request', '{}', '2026-12-29T09:00:00Z');
  const original = await app.prepare('SELECT id,data FROM products ORDER BY id').all();
  await app.close();
  const metadataPath = join(root, 'data', 'metadata.sqlite');
  const source = new DatabaseSync(metadataPath);
  source.exec('CREATE TABLE products(sequence INTEGER PRIMARY KEY,source_url TEXT,source_id TEXT,category TEXT,status TEXT,record_json TEXT)');
  const records = [
    {sourceProductId: '1234', sourceUrl: 'https://www.1mg.com/drugs/test-tablet-1234', productName: 'Test Tablet', mrp: 123.45, salePrice: 100.12},
    {sourceProductId: '5678', sourceUrl: 'https://www.1mg.com/drugs/test-vaccine-5678', productName: 'Test Vaccine', mrp: null, salePrice: null},
  ].map(record => ({...record, canonicalUrl: record.sourceUrl, category: 'drugs', currency: 'INR', sourceCheckedAt: '2026-12-29T09:00:00Z', availability: 'in_stock', packSize: '10 tablets', manufacturer: 'Fixture Labs', brand: 'Fixture', composition: 'Ingredient 1mg + Other 2mg', description: 'A factual catalog description.', locationCity: 'Gurgaon', locationPincode: null, prescriptionRequired: true}));
  const grouped = [], ledger = [];
  const bytes = await sharp({create: {width: 12, height: 12, channels: 3, background: '#1188bb'}}).avif().toBuffer();
  for (const [index, record] of records.entries()) {
    source.prepare('INSERT INTO products VALUES (?,?,?,?,?,?)').run(index + 1, record.sourceUrl, record.sourceProductId, record.category, 'matched', JSON.stringify(record));
    const imageId = (index ? 'b' : 'a').repeat(64);
    const image = {imageId, imageUrl: `https://images.example/${imageId}.avif`, productUrl: record.sourceUrl, title: record.productName,
      file: `images/${imageId.slice(0, 2)}/1mg-${imageId}.avif`, mime: 'image/avif', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex')};
    await mkdir(join(root, 'data', 'images', imageId.slice(0, 2)), {recursive: true});
    await writeFile(join(root, 'data', image.file), bytes);
    grouped.push({productUrl: record.sourceUrl, sourceProductId: record.sourceProductId, category: record.category, title: `${record.productName} original title`, images: [{imageId, imageUrl: image.imageUrl, file: image.file, bytes: image.bytes}]});
    ledger.push(image);
  }
  source.prepare('INSERT INTO products VALUES (?,?,?,?,?,?)').run(3, 'https://www.1mg.com/drugs/pending-9999', '9999', 'drugs', 'pending', null);
  source.close();
  await writeFile(join(root, 'data', 'grouped.jsonl'), grouped.map(row => JSON.stringify(row)).join('\n') + '\n');
  await writeFile(join(root, 'data', 'ledger.jsonl'), ledger.map(row => JSON.stringify(row)).join('\n') + '\n');
  const options = {projectRoot: root, databasePath: target, metadataPath, groupedPath: 'data/grouped.jsonl', ledgerPath: 'data/ledger.jsonl', imageRoot: 'data/images'};
  return {root, target, options, records, original, ledger};
}

test('local import is read-only by default, stable on rerun, and preserves account/order/cart and local edits', async t => {
  const {root, target, options, original, records} = await fixture(t);
  const dry = await importTataCatalog(options);
  assert.equal(dry.mode, 'dry-run');
  assert.equal(dry.collected, 2);
  assert.equal(dry.ready, 2);
  assert.equal(dry.uniqueImages, 2);
  let db = new DatabaseSync(target, {readOnly: true});
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM products').get().n, 4);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='catalog_import_sources'").get().n, 0);
  db.close();
  const applied = await importTataCatalog({...options, apply: true});
  assert.equal(applied.inserted, 2);
  assert.equal(applied.totalProducts, 6);
  assert.deepEqual(applied.preservedCounts, {users: 1, sessions: 1, orders: 1, cart: 1});
  db = new DatabaseSync(target);
  assert.deepEqual(db.prepare('SELECT id,data FROM products WHERE id<=4 ORDER BY id').all(), original);
  const product = JSON.parse(db.prepare('SELECT data FROM products WHERE id=5').get().data);
  assert.equal(product.price, 100.12);
  assert.equal(product.old, 123.45);
  assert.equal(product.orderable, false);
  assert.equal(product.source.productId, '1234');
  assert.deepEqual(product.composition, ['Ingredient 1mg', 'Other 2mg']);
  const unavailable = JSON.parse(db.prepare('SELECT data FROM products WHERE id=6').get().data);
  assert.equal(unavailable.price, null);
  assert.equal(unavailable.old, null);
  assert.equal(unavailable.source.priceKind, 'unavailable');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM catalog_import_images').get().n, 2);
  assert.deepEqual(JSON.parse(db.prepare('SELECT source_json FROM catalog_import_sources WHERE product_id=5').get().source_json), records[0]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM catalog_search_documents WHERE pending=1').get().n, 2);
  db.close();
  const again = await importTataCatalog({...options, apply: true});
  assert.equal(again.inserted, 0);
  assert.equal(again.updated, 0);
  assert.equal(again.unchanged, 2);
  assert.equal(again.totalProducts, 6);
  db = new DatabaseSync(target);
  db.prepare('UPDATE products SET data=? WHERE id=5').run(JSON.stringify({...product, description: 'My local edit', price: 101.25, orderable: true}));
  db.close();
  const edited = await importTataCatalog({...options, apply: true});
  assert.equal(edited.localEditsPreserved, 1);
  db = new DatabaseSync(target, {readOnly: true});
  assert.equal(JSON.parse(db.prepare('SELECT data FROM products WHERE id=5').get().data).price, 101.25);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cart').get().n, 1);
  db.close();
  const backup = new DatabaseSync(join(root, applied.backup), {readOnly: true});
  assert.equal(backup.prepare('SELECT COUNT(*) AS n FROM products').get().n, 4);
  backup.close();
});

test('bounded imports read exact live image associations and preserve other batches', async t => {
  const {root, target, options, records, ledger} = await fixture(t);
  const imageCatalogPath = join(root, 'data', 'images.sqlite');
  const catalog = new DatabaseSync(imageCatalogPath);
  catalog.exec(`CREATE TABLE images(id TEXT PRIMARY KEY,url TEXT,path TEXT,mime TEXT,bytes INTEGER,sha256 TEXT,status TEXT);
    CREATE TABLE image_sources(image_id TEXT,product_url TEXT,title TEXT)`);
  for (const [index, image] of ledger.entries()) {
    catalog.prepare('INSERT INTO images VALUES (?,?,?,?,?,?,?)').run(image.imageId, image.imageUrl, image.file, image.mime, image.bytes, image.sha256, 'downloaded');
    catalog.prepare('INSERT INTO image_sources VALUES (?,?,?)').run(image.imageId, records[index].sourceUrl, records[index].productName);
  }
  // One physical asset is legitimately shared by two independently verified source SKUs.
  catalog.prepare('INSERT INTO image_sources VALUES (?,?,?)').run(ledger[0].imageId, records[1].sourceUrl, records[1].productName);
  catalog.close();
  const first = await importTataCatalog({...options, imageCatalogPath, sourceKeys: ['tata1mg:drugs:1234'], apply: true});
  assert.equal(first.inserted, 1);
  assert.equal(first.totalProducts, 5);
  const db = new DatabaseSync(target);
  const preserved = db.prepare('SELECT data FROM products WHERE id=5').get().data;
  db.close();
  const second = await importTataCatalog({...options, imageCatalogPath, sourceKeys: ['tata1mg:drugs:5678'], backupPath: first.backup, apply: true});
  assert.equal(second.inserted, 1);
  assert.equal(second.totalProducts, 6);
  assert.equal(second.importedSources, 2);
  assert.equal(second.uniqueImages, 2);
  const check = new DatabaseSync(target, {readOnly: true});
  assert.equal(check.prepare('SELECT data FROM products WHERE id=5').get().data, preserved);
  assert.equal(check.prepare('SELECT COUNT(*) AS n FROM catalog_import_images WHERE product_id=6').get().n, 2);
  check.close();
  const rerun = await importTataCatalog({...options, imageCatalogPath, sourceKeys: ['tata1mg:drugs:5678'], backupPath: first.backup, apply: true});
  assert.equal(rerun.unchanged, 1);
  await assert.rejects(importTataCatalog({...options, sourceKeys: ['tata1mg:drugs:9999']}), /matched metadata/);
});

test('corrupt/mismatched image associations are excluded while verified factual products still import', async t => {
  const {options, root, ledger} = await fixture(t);
  const wrong = {...ledger[0], productUrl: ledger[1].productUrl};
  await writeFile(join(root, 'data', 'ledger.jsonl'), [wrong, {...ledger[1], sha256: '0'.repeat(64)}].map(row => JSON.stringify(row)).join('\n') + '\n');
  const report = await importTataCatalog(options);
  assert.equal(report.ready, 2);
  assert.equal(report.images, 0);
  assert.equal(report.skippedImages, 2);
  assert.equal(report.issues['Image ledger does not match exact product association'], 1);
  assert.equal(report.issues['Archive image checksum mismatch'], 1);
  const saved = JSON.parse(await readFile(join(root, 'data', 'local-catalog-import', 'dry-run.json'), 'utf8'));
  assert.equal(saved.rejected, 0);
});

test('target checks reject external databases and inconsistent source IDs before writing', async t => {
  const {options, root} = await fixture(t);
  await assert.rejects(importTataCatalog({...options, databasePath: options.metadataPath}), /Target is not an existing|Source and target/);
  const db = new DatabaseSync(options.metadataPath);
  db.prepare('UPDATE products SET source_id=? WHERE sequence=1').run('99999');
  db.close();
  await assert.rejects(importTataCatalog(options), /identity disagrees/);
  const target = new DatabaseSync(join(root, 'data', 'app.sqlite'), {readOnly: true});
  assert.equal(target.prepare('SELECT COUNT(*) AS n FROM products').get().n, 4);
  target.close();
});
