import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {openStorage} from './storage.mjs';
import {createProductImages, productImageIdentity} from './product-images.mjs';
import {createCatalogSearch} from './catalog-search.mjs';

test('Postgres persists managed product images and revision updates in an isolated disposable schema', {
  skip: !process.env.TEST_DATABASE_URL && 'Set TEST_DATABASE_URL for the isolated hosted product image test',
}, async t => {
  const {Pool} = await import('pg');
  const databaseUrl = process.env.TEST_DATABASE_URL;
  const schema = `osudh24_image_test_${randomUUID().replaceAll('-', '')}`;
  const control = new Pool({connectionString: databaseUrl, max: 1});
  let db;
  t.after(async () => {
    await db?.close();
    try {await control.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);}
    finally {await control.end();}
  });
  await control.query(`CREATE SCHEMA "${schema}"`);
  db = await openStorage({databaseUrl, schema});
  const catalog = await createCatalogSearch({db, engine: {configured: false}});
  const images = await createProductImages({db, onProductChanged: (id, tx) => catalog.queueProduct(id, tx)});
  const bytes = await sharp({create: {width: 64, height: 48, channels: 3, background: '#c8daef'}}).png().toBuffer();
  const original = JSON.parse((await db.prepare('SELECT data FROM products WHERE id = ?').get(1)).data);
  const request = {productId: 1, bytes, contentType: 'image/png', filename: 'product-1.png', alt: 'Synthetic test product image', expectedImageId: 'none', expectedProductIdentity: productImageIdentity(original), adminId: 'test-administrator'};
  const first = randomUUID();
  const second = randomUUID();
  const results = await Promise.allSettled([images.put({...request, uploadId: first}), images.put({...request, uploadId: second})]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.status, 409);
  const item = results.find(result => result.status === 'fulfilled').value.item;
  const asset = await images.get(item.imageId);
  assert.equal(asset.mime, 'image/webp');
  assert.equal((await sharp(asset.bytes).metadata()).width, 64);
  assert.equal((await db.prepare('SELECT pending FROM catalog_search_documents WHERE product_id = ?').get(1)).pending, 1);
  await images.remove({productId: 1, expectedImageId: item.imageId, expectedProductIdentity: productImageIdentity(item)});
  assert.equal(await images.get(item.imageId), null);
  const receipt = await db.prepare('SELECT data FROM product_images WHERE id = ?').get(item.imageId);
  assert.equal(receipt.data, null);
  assert.equal(JSON.parse((await db.prepare('SELECT data FROM products WHERE id = ?').get(1)).data).imageId, undefined);
});
