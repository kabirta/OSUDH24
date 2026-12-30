import assert from 'node:assert/strict';
import test from 'node:test';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {createApp} from './app.mjs';
import {products} from './catalog.mjs';
import {productImageIdentity} from './product-images.mjs';

test('admin image import persists photos, protects replacements and serves managed images publicly', async t => {
  const indexed = [];
  const app = createApp({
    databasePath: ':memory:', adminGoogleEmails: ['owner@example.test'],
    authProviders: {google: {verifyIdToken: async uid => ({uid, name: uid, email: `${uid}@example.test`, email_verified: true, auth_time: Math.floor(Date.now() / 1000), firebase: {sign_in_provider: 'google.com'}})}},
    searchEngine: {configured: true, identity: 'image-api-test-index', ensureIndex: async () => ({created: false}), upsertProducts: async documents => {indexed.push(...documents); return {indexed: documents.length};}, search: async () => ({ids: [1], total: 1, suggestions: []})},
  });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}`;
  function client() {
    let cookie;
    return async (path, {method = 'GET', body, headers = {}} = {}) => {
      const response = await fetch(base + path, {method, headers: {...(cookie ? {Cookie: cookie} : {}), ...(body && !Buffer.isBuffer(body) ? {'Content-Type': 'application/json'} : {}), ...headers}, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body)});
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      const data = response.headers.get('content-type')?.includes('application/json') && method !== 'HEAD' ? await response.json() : Buffer.from(await response.arrayBuffer());
      return {status: response.status, headers: response.headers, data};
    };
  }
  const admin = client(), customer = client(), guest = client();
  const png = await sharp({create: {width: 80, height: 60, channels: 3, background: '#4b7fa0'}}).png().toBuffer();
  let reviewedProduct = {...products[0]};
  const uploadId = randomUUID();
  const imageHeaders = (id, expected = 'none') => ({'Content-Type': 'image/png', 'X-Image-Upload-Id': id, 'X-Expected-Image-Id': expected, 'X-Expected-Product-Identity': productImageIdentity(reviewedProduct), 'X-Image-Filename': encodeURIComponent('product-1.png'), 'X-Image-Alt': encodeURIComponent('Sample package front')});
  const put = (request, id = uploadId, expected = 'none', extra = {}) => request('/api/admin/products/1/image', {method: 'PUT', body: png, headers: {...imageHeaders(id, expected), ...extra}});
  assert.equal((await put(guest)).status, 401);
  const owner = await admin('/api/auth/google', {method: 'POST', body: {idToken: 'owner', mode: 'login'}});
  assert.equal(owner.status, 200);
  await customer('/api/auth/google', {method: 'POST', body: {idToken: 'customer', mode: 'login'}});
  assert.equal((await put(customer)).status, 403);
  assert.equal((await put(admin, uploadId, 'none', {'X-Account-Id': 'another-account'})).status, 401);
  const saved = await put(admin);
  assert.ok([200, 201].includes(saved.status));
  assert.equal(saved.data.item.imageId, uploadId);
  assert.equal(saved.data.item.imageUrl, `/api/product-images/${uploadId}`);
  assert.equal(saved.data.item.imageAlt, 'Sample package front');
  const repeated = await put(admin);
  assert.ok([200, 201].includes(repeated.status));
  assert.equal(repeated.data.item.imageId, uploadId);
  const asset = await guest(saved.data.item.imageUrl);
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get('content-type'), 'image/webp');
  assert.equal(asset.headers.get('set-cookie'), null);
  assert.match(asset.headers.get('cache-control'), /public.*immutable/);
  assert.equal((await sharp(asset.data).metadata()).format, 'webp');
  assert.equal((await guest(saved.data.item.imageUrl, {method: 'HEAD'})).data.length, 0);
  assert.equal((await guest(saved.data.item.imageUrl, {headers: {'If-None-Match': asset.headers.get('etag')}})).status, 304);
  const priceEdit = await admin('/api/admin/products/1', {method: 'PUT', body: {...products[0], price: products[0].price + 1}});
  assert.equal(priceEdit.data.item.imageId, uploadId);
  reviewedProduct = priceEdit.data.item;
  const search = await guest('/api/search?q=sample');
  assert.equal(search.status, 200);
  assert.equal(search.data.products[0].imageUrl, saved.data.item.imageUrl);
  assert.equal(JSON.stringify(indexed).includes('/api/product-images/'), false, 'image bytes and asset references stay outside the search index');
  assert.equal((await put(admin, randomUUID(), 'none')).status, 409);
  const replacementId = randomUUID();
  const replaced = await put(admin, replacementId, uploadId);
  assert.ok([200, 201].includes(replaced.status));
  assert.equal((await guest(saved.data.item.imageUrl)).status, 404);
  assert.equal((await guest(replaced.data.item.imageUrl)).status, 200);
  const staleDelete = await admin('/api/admin/products/1/image', {method: 'DELETE', headers: {'X-Expected-Image-Id': uploadId, 'X-Expected-Product-Identity': productImageIdentity(reviewedProduct)}});
  assert.equal(staleDelete.status, 409);
  const deleted = await admin('/api/admin/products/1/image', {method: 'DELETE', headers: {'X-Expected-Image-Id': replacementId, 'X-Expected-Product-Identity': productImageIdentity(reviewedProduct)}});
  assert.equal(deleted.status, 200);
  assert.equal(deleted.data.item.imageId, undefined);
  assert.equal((await guest(replaced.data.item.imageUrl)).status, 404);
  assert.equal((await guest('/api/product-images/not-a-managed-id')).status, 404);
  const renamed = await admin('/api/admin/products/1', {method: 'PUT', body: {...reviewedProduct, imageId: undefined, imageUrl: undefined, imageAlt: undefined, name: 'Reviewed medicine 500 mg'}});
  assert.equal(renamed.status, 200);
  assert.equal((await put(admin, randomUUID())).status, 409, 'a medicine identity change invalidates the earlier review even with no existing photo');
  reviewedProduct = renamed.data.item;
  const finalImage = await put(admin, randomUUID());
  assert.ok([200, 201].includes(finalImage.status));
  const physicalEdit = await admin('/api/admin/products/1', {method: 'PUT', body: {...finalImage.data.item, composition: ['Example ingredient 650 mg']}});
  assert.equal(physicalEdit.status, 200);
  assert.equal(physicalEdit.data.item.imageId, undefined, 'a changed strength cannot silently retain the old package photo');
  assert.equal((await guest(finalImage.data.item.imageUrl)).status, 404);
});
