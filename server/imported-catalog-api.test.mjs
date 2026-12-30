import assert from 'node:assert/strict';
import test from 'node:test';
import {once} from 'node:events';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {createApp} from './app.mjs';
import {openStorage} from './storage.mjs';
import {initializeImportedCatalog} from './imported-catalog.mjs';
import {products} from './catalog.mjs';

test('public imported details and AVIFs preserve provenance while demo checkout requires explicit local availability', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'osudh-import-api-'));
  const databasePath = join(directory, 'store.sqlite');
  const catalogImageRoot = join(directory, 'images');
  const imageId = 'c'.repeat(64);
  await mkdir(join(catalogImageRoot, 'cc'), {recursive: true});
  const bytes = await sharp({create: {width: 16, height: 16, channels: 3, background: '#226699'}}).avif().toBuffer();
  await writeFile(join(catalogImageRoot, 'cc', `1mg-${imageId}.avif`), bytes);
  const product = {...products[0], id: 5, name: 'Imported medicine', price: 12.34, old: 12.34, orderable: false, description: 'Factual source description.',
    source: {provider: 'tata1mg', productId: '1234', category: 'drugs', url: 'https://www.1mg.com/drugs/example-1234', checkedAt: '2026-12-29T09:00:00Z', city: 'Gurgaon', pincode: null, availability: 'in_stock', mrp: 12.34, salePrice: null, currency: 'INR', prescriptionRequired: true, priceKind: 'mrp'},
    sourceImageId: imageId, sourceImageUrl: `/api/catalog-images/${imageId}`, sourceImageAlt: 'Exact package'};
  const db = await openStorage({databasePath});
  await initializeImportedCatalog(db);
  await db.prepare('INSERT INTO products(id,data) VALUES (?,?)').run(5, JSON.stringify(product));
  const unpriced = {...products[0], id: 6, name: 'Source price unavailable', price: null, old: null, orderable: false,
    source: {...product.source, productId: '1235', url: 'https://www.1mg.com/drugs/unpriced-1235', mrp: null, salePrice: null, priceKind: 'unavailable'}};
  await db.prepare('INSERT INTO products(id,data) VALUES (?,?)').run(6, JSON.stringify(unpriced));
  await db.prepare('INSERT INTO catalog_import_sources(source_key,product_id,provider,source_json) VALUES (?,?,?,?)').run('tata1mg:drugs:1234', 5, 'tata1mg', '{"privateCapture":"hidden"}');
  await db.prepare('INSERT INTO catalog_import_images(image_id,product_id,relative_path,mime,size,sha256,position,alt) VALUES (?,?,?,?,?,?,?,?)').run(imageId, 5, `cc/1mg-${imageId}.avif`, 'image/avif', bytes.length, createHash('sha256').update(bytes).digest('hex'), 0, 'Exact package');
  await db.close();
  const app = createApp({databasePath, catalogImageRoot, serveFrontend: false, adminGoogleEmails: ['owner@example.test'],
    authProviders: {google: {verifyIdToken: async uid => ({uid, name: uid, email: `${uid}@example.test`, email_verified: true, auth_time: Math.floor(Date.now() / 1000), firebase: {sign_in_provider: 'google.com'}})}},
    searchEngine: {configured: false},
  });
  t.after(async () => {await app.close(); await rm(directory, {recursive: true, force: true});});
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const base = `http://127.0.0.1:${app.server.address().port}`;
  function client() {
    let cookie;
    return async (path, {method = 'GET', body, headers = {}} = {}) => {
      const response = await fetch(base + path, {method, headers: {...(cookie ? {Cookie: cookie} : {}), ...(body ? {'Content-Type': 'application/json'} : {}), ...headers}, body: body ? JSON.stringify(body) : undefined});
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      const data = response.headers.get('content-type')?.includes('application/json') && method !== 'HEAD' ? await response.json() : Buffer.from(await response.arrayBuffer());
      return {status: response.status, headers: response.headers, data};
    };
  }
  const guest = client(), admin = client(), customer = client();
  const detail = await guest('/api/products/5');
  assert.equal(detail.status, 200);
  assert.equal(detail.headers.get('set-cookie'), null);
  assert.deepEqual(Object.keys(detail.data).sort(), ['images', 'product']);
  assert.equal(detail.data.product.price, 12.34);
  assert.equal(detail.data.product.source.salePrice, null);
  assert.equal(detail.data.product.source.city, 'Gurgaon');
  const unavailable = await guest('/api/products/6');
  assert.equal(unavailable.data.product.price, null);
  assert.equal(unavailable.data.product.old, null);
  assert.equal(unavailable.data.product.source.priceKind, 'unavailable');
  assert.equal((await guest('/api/cart/items/6', {method: 'PUT', body: {quantity: 1}})).status, 409);
  assert.equal(JSON.stringify(detail.data).includes('privateCapture'), false);
  assert.equal(JSON.stringify(detail.data).includes(directory), false);
  const asset = await guest(product.sourceImageUrl);
  assert.equal(asset.status, 200);
  assert.deepEqual(asset.data, bytes);
  assert.equal(asset.headers.get('content-type'), 'image/avif');
  assert.equal(asset.headers.get('set-cookie'), null);
  assert.equal((await guest(product.sourceImageUrl, {method: 'HEAD'})).data.length, 0);
  assert.equal((await guest(product.sourceImageUrl, {headers: {'If-None-Match': asset.headers.get('etag')}})).status, 304);
  assert.equal((await guest(`/api/catalog-images/${'d'.repeat(64)}`)).status, 404);
  assert.equal((await guest('/api/cart/items/5', {method: 'PUT', body: {quantity: 1}})).status, 409, 'source stock cannot authorize local demo ordering');
  await admin('/api/auth/google', {method: 'POST', body: {idToken: 'owner', mode: 'login'}});
  const unpricedEdit = await admin('/api/admin/products/6', {method: 'PUT', body: {...unpriced, description: 'Updated local note.'}});
  assert.equal(unpricedEdit.status, 200);
  assert.equal(unpricedEdit.data.item.price, null);
  assert.equal((await admin('/api/admin/products/6', {method: 'PUT', body: {...unpriced, orderable: true}})).status, 422);
  const enabled = await admin('/api/admin/products/5', {method: 'PUT', body: {...product, orderable: true}});
  assert.equal(enabled.status, 200);
  assert.equal(enabled.data.item.source.salePrice, null, 'MRP remains identified honestly after explicit enablement');
  await customer('/api/auth/google', {method: 'POST', body: {idToken: 'customer', mode: 'login'}});
  assert.equal((await customer('/api/cart/items/5', {method: 'PUT', body: {quantity: 3}})).status, 200);
  await admin('/api/admin/products/5', {method: 'PUT', body: {...enabled.data.item, orderable: false}});
  const profile = {name: 'Customer', email: 'customer@example.test', phone: '9876543210', address: '123 Sample Road', city: 'Kolkata', pin: '700001'};
  assert.equal((await customer('/api/orders', {method: 'POST', headers: {'Idempotency-Key': 'blocked-imported-order'}, body: {profile, coupon: ''}})).status, 409);
  assert.equal((await customer('/api/cart/items/5', {method: 'PUT', body: {quantity: 0}})).status, 200, 'reference-only items can still be removed');
  await admin('/api/admin/products/5', {method: 'PUT', body: enabled.data.item});
  await customer('/api/cart/items/5', {method: 'PUT', body: {quantity: 3}});
  const checkout = await customer('/api/orders', {method: 'POST', headers: {'Idempotency-Key': 'decimal-imported-order'}, body: {profile, coupon: 'WELCOME10'}});
  assert.equal(checkout.status, 201);
  assert.equal(checkout.data.order.subtotal, 37.02);
  assert.equal(checkout.data.order.discount, 4, 'existing whole-rupee coupon policy is unchanged');
  assert.equal(checkout.data.order.total, 82.02);
  const renamed = await admin('/api/admin/products/5', {method: 'PUT', body: {...enabled.data.item, name: 'Different medicine'}});
  assert.equal(renamed.status, 200);
  assert.deepEqual((await guest('/api/products/5')).data.images, []);
  assert.equal((await guest(product.sourceImageUrl)).status, 404);
});
