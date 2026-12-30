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

const imageId = 'a'.repeat(64);
const otherId = 'b'.repeat(64);
const imageOrigin = 'https://example.public.blob.vercel-storage.com';
const relativePath = `aa/1mg-${imageId}.avif`;
const objectUrl = `${imageOrigin}/tata1mg/${relativePath}`;
const requestFetch = globalThis.fetch;
const importedProduct = (id = 5, extra = {}) => ({
  ...products[0], id, name: `Imported medicine ${id}`, orderable: false,
  source: {provider: 'tata1mg', productId: '1234', category: 'drugs', url: 'https://www.1mg.com/drugs/example-1234', checkedAt: '2026-12-29T09:00:00Z', mrp: 399, salePrice: 299, currency: 'INR', prescriptionRequired: true, priceKind: 'discounted'},
  sourceImageId: imageId, sourceImageUrl: `/api/catalog-images/${imageId}`, sourceImageAlt: 'Exact medicine package',
  ...extra,
});

async function fixture(t, {origin = imageOrigin, registeredUrl = objectUrl} = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'osudh-remote-image-api-'));
  const databasePath = join(directory, 'store.sqlite');
  const catalogImageRoot = join(directory, 'images');
  await mkdir(join(catalogImageRoot, 'aa'), {recursive: true});
  const bytes = await sharp({create: {width: 16, height: 16, channels: 3, background: '#315577'}}).avif().toBuffer();
  await writeFile(join(catalogImageRoot, relativePath), bytes);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const db = await openStorage({databasePath});
  await initializeImportedCatalog(db);
  await db.prepare('INSERT INTO products(id,data) VALUES (?,?)').run(5, JSON.stringify(importedProduct()));
  await db.prepare('INSERT INTO catalog_import_sources(source_key,product_id,provider,source_json) VALUES (?,?,?,?)')
    .run('tata1mg:drugs:1234', 5, 'tata1mg', '{"privateCapture":"private-source-json-marker"}');
  await db.prepare('INSERT INTO catalog_import_images(image_id,product_id,relative_path,mime,size,sha256,position,alt,object_url) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(imageId, 5, relativePath, 'image/avif', bytes.length, sha, 0, 'Exact medicine package', registeredUrl);
  const app = createApp({databasePath, catalogImageRoot, catalogImageOrigin: origin, serveFrontend: false, authProviders: {}, searchEngine: {configured: false}});
  t.after(async () => {await app.close(); await db.close(); await rm(directory, {recursive: true, force: true});});
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const outboundAttempts = [];
  t.mock.method(globalThis, 'fetch', (...args) => {
    outboundAttempts.push(String(args[0]));
    throw new Error('Outbound network is forbidden in catalog image API tests.');
  });
  const request = async (path, {method = 'GET', headers = {}} = {}) => {
    const response = await requestFetch(base + path, {method, redirect: 'manual', headers});
    return {status: response.status, headers: response.headers, bytes: Buffer.from(await response.arrayBuffer())};
  };
  return {app, db, directory, bytes, sha, request, outboundAttempts};
}

test('public remote catalog image GET and HEAD redirect without sessions, image bytes or private metadata', async t => {
  const {request, bytes, sha, directory, outboundAttempts} = await fixture(t);
  for (const method of ['GET', 'HEAD']) {
    const response = await request(`/api/catalog-images/${imageId}`, {method, headers: {Cookie: 'osudh24_session=private-client-cookie'}});
    assert.equal(response.status, 307);
    assert.equal(response.headers.get('location'), objectUrl);
    assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(response.headers.get('etag'), `"${sha}"`);
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(response.headers.get('content-length'), null);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.bytes.length, 0);
    assert.notEqual(response.bytes.length, bytes.length);
  }
  const notModified = await request(`/api/catalog-images/${imageId}`, {headers: {'If-None-Match': `"${sha}"`}});
  assert.equal(notModified.status, 304);
  assert.equal(notModified.headers.get('location'), null);
  assert.equal(notModified.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(notModified.headers.get('set-cookie'), null);
  assert.equal(notModified.bytes.length, 0);
  const detail = await request('/api/products/5');
  assert.equal(detail.status, 200);
  assert.equal(detail.headers.get('set-cookie'), null);
  const data = JSON.parse(detail.bytes.toString());
  assert.deepEqual(data.images, [{id: imageId, url: `/api/catalog-images/${imageId}`, alt: 'Exact medicine package'}]);
  const text = detail.bytes.toString();
  for (const hidden of [objectUrl, 'object_url', 'relative_path', relativePath, directory, 'source_json', 'private-source-json-marker']) {
    assert.equal(text.includes(hidden), false, `public detail must not contain ${hidden}`);
  }
  assert.deepEqual(outboundAttempts, []);
});

test('catalog image redirects reject unregistered hashes and malformed remote destinations without outbound requests or local fallback', async t => {
  const {db, request, outboundAttempts} = await fixture(t);
  for (const invalid of [
    objectUrl.replace('https:', 'http:'),
    objectUrl.replace('example.public', 'other.public'),
    `${objectUrl}?token=private`,
    `${objectUrl}?`,
    `${objectUrl}#fragment`,
    `${objectUrl}#`,
    objectUrl.replace('https://', 'https://user:password@'),
    objectUrl.replace('/tata1mg/aa/', '/tata1mg/bb/'),
    objectUrl.replace(imageId, otherId),
    objectUrl.replace('/tata1mg/', '/other/'),
    `${objectUrl}/extra`,
    objectUrl.replace('/1mg-', '/%31mg-'),
  ]) {
    await db.prepare('UPDATE catalog_import_images SET object_url = ? WHERE product_id = 5').run(invalid);
    const response = await request(`/api/catalog-images/${imageId}`);
    assert.equal(response.status, 404, invalid);
    assert.equal(response.headers.get('location'), null);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(response.bytes.toString().includes(invalid), false);
  }
  await db.prepare('UPDATE catalog_import_images SET object_url = ? WHERE product_id = 5').run(objectUrl);
  for (const id of [otherId, 'bad-id']) {
    const response = await request(`/api/catalog-images/${id}`);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('location'), null);
    assert.equal(response.headers.get('set-cookie'), null);
  }
  assert.equal((await request(`/api/catalog-images/${imageId}`, {method: 'POST'})).status, 405);
  assert.deepEqual(outboundAttempts, []);
});

test('remote registrations require active linked ownership and null object URLs retain local AVIF serving', async t => {
  const {db, request, bytes, sha, outboundAttempts} = await fixture(t);
  await db.prepare('UPDATE products SET data = ? WHERE id = 5').run(JSON.stringify(importedProduct(5, {archived: true})));
  assert.equal((await request(`/api/catalog-images/${imageId}`)).status, 404);
  assert.equal((await request('/api/products/5')).status, 404);
  await db.prepare('INSERT INTO products(id,data) VALUES (?,?)').run(6, JSON.stringify(importedProduct(6)));
  await db.prepare('INSERT INTO catalog_import_images(image_id,product_id,relative_path,mime,size,sha256,position,alt,object_url) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(imageId, 6, relativePath, 'image/avif', bytes.length, sha, 0, 'Shared exact package', objectUrl);
  assert.equal((await request(`/api/catalog-images/${imageId}`)).status, 307, 'an active linked shared owner retains access');
  const cleared = {...products[0], id: 6};
  await db.prepare('UPDATE products SET data = ? WHERE id = 6').run(JSON.stringify(cleared));
  assert.equal((await request(`/api/catalog-images/${imageId}`)).status, 404);
  assert.deepEqual(JSON.parse((await request('/api/products/6')).bytes.toString()).images, []);
  await db.prepare('UPDATE products SET data = ? WHERE id = 6').run(JSON.stringify(importedProduct(6, {sourceImageId: otherId, sourceImageUrl: `/api/catalog-images/${otherId}`})));
  assert.equal((await request(`/api/catalog-images/${imageId}`)).status, 404, 'the current primary source image must remain registered to the owner');
  await db.prepare('UPDATE products SET data = ? WHERE id = 6').run(JSON.stringify(importedProduct(6)));
  await db.prepare('UPDATE catalog_import_images SET object_url = NULL WHERE product_id = 6').run();
  const local = await request(`/api/catalog-images/${imageId}`);
  assert.equal(local.status, 200);
  assert.equal(local.headers.get('location'), null);
  assert.equal(local.headers.get('content-type'), 'image/avif');
  assert.equal(local.headers.get('content-length'), String(bytes.length));
  assert.equal(local.headers.get('set-cookie'), null);
  assert.deepEqual(local.bytes, bytes);
  assert.deepEqual(outboundAttempts, []);
});

test('registered remote images fail closed when no allowed image origin is configured', async t => {
  const {request, outboundAttempts} = await fixture(t, {origin: ''});
  const response = await request(`/api/catalog-images/${imageId}`);
  assert.equal(response.status, 404);
  assert.equal(response.headers.get('location'), null);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.deepEqual(outboundAttempts, []);
});
