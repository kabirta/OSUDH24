import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createApp} from './app.mjs';
import {openStorage} from './storage.mjs';
import {products} from './catalog.mjs';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'osudh-detail-api-'));
  const databasePath = join(directory, 'test.sqlite');
  const db = await openStorage({databasePath});
  const picture = '3c054d12-9b2d-4ba4-9fd4-29eaaee7c2a9';
  await db.transaction(async () => {
    for (let id = 10; id <= 70; id += 1) await db.prepare('INSERT INTO products(id,data) VALUES (?,?)')
      .run(id, JSON.stringify({...products[0], id, name: `Fixture medicine ${id}`}));
    await db.prepare('INSERT INTO products(id,data) VALUES (?,?)').run(500, JSON.stringify({...products[0], id: 500,
      name: 'Cart product outside bootstrap', imageId: picture, imageUrl: `/api/product-images/${picture}`, imageAlt: 'Package photograph'}));
    await db.prepare('INSERT INTO products(id,data) VALUES (?,?)').run(501, JSON.stringify({...products[0], id: 501, archived: true}));
  });
  await db.close();
  const clock = {value: Date.now()};
  const app = createApp({databasePath, now: () => clock.value, serveFrontend: false, authProviders: {}, searchEngine: {configured: false}});
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  t.after(async () => {await app.close(); await rm(directory, {recursive: true, force: true});});
  const base = `http://127.0.0.1:${app.server.address().port}`;
  return {clock, async request(path, {method = 'GET', body, headers = {}} = {}) {
    const response = await fetch(base + path, {method, headers: {...(body === undefined ? {} : {'Content-Type': 'application/json'}), ...headers},
      body: body === undefined ? undefined : JSON.stringify(body)});
    return {status: response.status, headers: response.headers, data: await response.json()};
  }};
}

test('public detail remains session-free, hydrates public image references and hides missing/archived products', async t => {
  const f = await fixture(t);
  const valid = await f.request('/api/products/500');
  assert.equal(valid.status, 200);
  assert.equal(valid.headers.get('set-cookie'), null);
  assert.deepEqual(Object.keys(valid.data).sort(), ['images', 'product']);
  assert.equal(valid.data.product.id, 500);
  assert.match(valid.data.product.imageUrl, /^\/api\/product-images\//);
  assert.equal(valid.data.product.imageAlt, 'Package photograph');
  for (const id of ['501', '999999', 'abc', '-1', '9007199254740992']) {
    const missing = await f.request(`/api/products/${id}`);
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('set-cookie'), null);
    assert.deepEqual(Object.keys(missing.data), ['error']);
  }
});

test('public detail request limits are bounded and recover when the fixed window expires', async t => {
  const f = await fixture(t);
  for (let index = 0; index < 120; index += 1) assert.equal((await f.request('/api/products/1')).status, 200);
  const limited = await f.request('/api/products/1');
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '60');
  assert.equal(limited.headers.get('set-cookie'), null);
  f.clock.value += 60_001;
  assert.equal((await f.request('/api/products/1')).status, 200);
});

test('native bootstrap retains complete cart products outside its bounded first catalog page', async t => {
  const f = await fixture(t);
  const created = await f.request('/api/mobile/session', {method: 'POST', body: {}});
  assert.equal(created.status, 201);
  assert.equal(created.data.state.products.some(product => product.id === 500), false);
  const headers = {Authorization: `Bearer ${created.data.token}`, 'X-Account-Id': 'guest'};
  const added = await f.request('/api/cart/items/500', {method: 'PUT', body: {quantity: 2}, headers});
  assert.equal(added.status, 200);
  assert.equal(added.data.state.cart[500], 2);
  assert.equal(added.data.state.products.filter(product => product.id === 500).length, 1);
  const restored = await f.request('/api/bootstrap', {headers});
  assert.equal(restored.status, 200);
  assert.equal(restored.data.cart[500], 2);
  assert.equal(restored.data.products.find(product => product.id === 500).imageAlt, 'Package photograph');
});
