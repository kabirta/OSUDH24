import assert from 'node:assert/strict';
import {once} from 'node:events';
import test from 'node:test';
import {createApp} from './app.mjs';
import {products} from './catalog.mjs';

function fakeEngine() {
  return {
    configured: true,
    identity: 'https://catalog-search-api.example.test/catalog-v1',
    ensures: 0,
    batches: [],
    result: {ids: [1], total: 1, suggestions: [products[0].name]},
    async ensureIndex() {
      this.ensures += 1;
      if (this.failure) throw this.failure;
      return {created: false};
    },
    async upsertProducts(documents) {
      if (this.failure) throw this.failure;
      this.batches.push(structuredClone(documents));
      return {
        indexed: documents.filter(item => !item.archived).length,
        deleted: documents.filter(item => item.archived).length,
      };
    },
    async search(options) {
      if (this.failure) throw this.failure;
      this.options = structuredClone(options);
      return structuredClone(this.result);
    },
  };
}

async function fixture(t, engine) {
  const adminUserIds = [];
  const app = createApp({
    databasePath: ':memory:',
    serveFrontend: false,
    searchEngine: engine,
    adminUserIds,
    adminGoogleEmails: [],
    authProviders: {
      google: {
        verifyIdToken: async uid => ({
          uid,
          name: 'Search test administrator',
          email: `${uid}@example.test`,
          email_verified: true,
          auth_time: Math.floor(Date.now() / 1000),
          firebase: {sign_in_provider: 'google.com'},
        }),
      },
    },
  });
  t.after(() => app.close());
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const base = `http://127.0.0.1:${app.server.address().port}`;
  async function request(path, {method = 'GET', body, headers = {}} = {}) {
    const response = await fetch(base + path, {
      method,
      headers: {...(body === undefined ? {} : {'Content-Type': 'application/json'}), ...headers},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return {status: response.status, headers: response.headers, data: await response.json()};
  }
  async function signInAdmin() {
    const signedIn = await request('/api/auth/google', {
      method: 'POST', body: {idToken: 'search-api-admin', mode: 'login'},
    });
    assert.equal(signedIn.status, 200);
    adminUserIds.push(signedIn.data.state.auth.user.id);
    const cookie = signedIn.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie, 'the isolated administrator fixture receives a session');
    return {Cookie: cookie};
  }
  return {request, signInAdmin};
}

function assertPublic(response, keys) {
  assert.equal(response.headers.get('set-cookie'), null, 'public catalog requests must not create or refresh a session');
  assert.deepEqual(Object.keys(response.data).sort(), [...keys].sort());
  assert.doesNotMatch(JSON.stringify(response.data), /search-api-admin|example\.test|"(?:auth|profile|cart|orders|prescriptions|sessionId)"/);
}

const searchKeys = ['query', 'brand', 'category', 'limit', 'offset', 'products', 'total', 'engine', 'suggestions'];

test('public search routes stay session-free, validate HTTP input, and keep browsing available during search outages', async t => {
  const engine = fakeEngine();
  engine.failure = new Error('private-upstream-secret https://private-search.example.test?apiKey=hidden');
  const {request} = await fixture(t, engine);

  const browse = await request('/api/search?limit=2&offset=1');
  assert.equal(browse.status, 200);
  assertPublic(browse, searchKeys);
  assert.equal(browse.data.engine, 'catalog');
  assert.equal(browse.data.total, products.length);
  assert.deepEqual(browse.data.products.map(item => item.id), products.slice(1, 3).map(item => item.id));
  assert.deepEqual(browse.data.suggestions, []);

  const brands = await request('/api/brands');
  assert.equal(brands.status, 200);
  assertPublic(brands, ['brands', 'total', 'limit', 'offset']);
  assert.deepEqual(brands.data.brands, [], 'seed products must not acquire invented brand metadata');
  assert.equal(engine.ensures, 0, 'browse and brand routes must not call the unavailable provider');

  for (const parameters of ['q=one&q=two', 'limit=0', `q=${'a'.repeat(121)}`, 'unexpected=parameter']) {
    const invalid = await request(`/api/search?${parameters}`);
    assert.equal(invalid.status, 422, parameters);
    assertPublic(invalid, ['error']);
    assert.equal(typeof invalid.data.error, 'string');
  }
  assert.equal(engine.ensures, 0, 'invalid requests are rejected before contacting the provider');

  const unavailable = await request('/api/search?q=multivitmin');
  assert.equal(unavailable.status, 503);
  assertPublic(unavailable, ['error']);
  assert.match(unavailable.data.error, /search is currently unavailable/i);
  assert.doesNotMatch(JSON.stringify(unavailable.data), /private|apiKey|hidden|https:/);
  assert.equal(engine.ensures, 1);

  const filteredBrowse = await request(`/api/search?${new URLSearchParams({category: products[0].type, q: '   '})}`);
  assert.equal(filteredBrowse.status, 200);
  assertPublic(filteredBrowse, searchKeys);
  assert.deepEqual(filteredBrowse.data.products.map(item => item.id), [products[0].id]);
  assert.equal(engine.ensures, 1);
});

test('public browse sorting and price filters are global and reject unsupported text-search combinations', async t => {
  const engine = fakeEngine();
  engine.failure = new Error('private provider failure');
  const {request} = await fixture(t, engine);
  const response = await request('/api/search?sort=price-desc&minPrice=200.25&maxPrice=1500&availability=orderable&limit=2');
  assert.equal(response.status, 200);
  assertPublic(response, [...searchKeys, 'sort', 'minPrice', 'maxPrice', 'availability']);
  const expected = products.filter(item => item.price >= 200.25 && item.price <= 1500 && item.orderable !== false)
    .sort((a, b) => b.price - a.price || a.id - b.id);
  assert.equal(response.data.total, expected.length);
  assert.deepEqual(response.data.products.map(item => item.id), expected.slice(0, 2).map(item => item.id));
  assert.equal(response.data.engine, 'catalog');
  const discounted = await request('/api/search?sort=discount-desc&limit=2');
  assert.equal(discounted.status, 200);
  assertPublic(discounted, [...searchKeys, 'sort']);
  const byDiscount = [...products].sort((a, b) => {
    const discount = item => Math.max(0, Math.round(item.old * 100) - Math.round(item.price * 100)) / Math.round(item.old * 100);
    return discount(b) - discount(a) || a.id - b.id;
  });
  assert.deepEqual(discounted.data.products.map(item => item.id), byDiscount.slice(0, 2).map(item => item.id));
  for (const parameters of ['q=vitamin&sort=price-asc', 'q=vitamin&sort=discount-desc', 'q=vitamin&availability=orderable', 'minPrice=100&maxPrice=50', 'sort=unknown', 'maxPrice=1.001']) {
    const invalid = await request(`/api/search?${parameters}`);
    assert.equal(invalid.status, 422, parameters);
    assertPublic(invalid, ['error']);
  }
  assert.equal(engine.ensures, 0, 'browse controls and invalid combinations never call Elasticsearch');
});

test('admin metadata edits reach the index while public results use current catalog data and exclude archived products', async t => {
  const engine = fakeEngine();
  const {request, signInAdmin} = await fixture(t, engine);

  const initial = await request('/api/search?q=multivitmin');
  assert.equal(initial.status, 200);
  assertPublic(initial, searchKeys);
  assert.equal(initial.data.engine, 'elasticsearch');
  assert.equal(engine.batches.length, 1);
  const initialRevision = engine.batches[0].find(item => item.id === 1)._searchVersion;

  const adminHeaders = await signInAdmin();
  const edited = await request('/api/admin/products/1', {
    method: 'PUT', headers: adminHeaders,
    body: {
      ...products[0], price: 239,
      brand: 'Example Test Brand', manufacturer: 'Example Test Manufacturer',
      composition: ['Example test ingredient'], aliases: ['Example test alias'],
    },
  });
  assert.equal(edited.status, 200);
  assert.equal(engine.batches.length, 1, 'the administrator write queues indexing without making a provider request');

  // Deliberately retain stale ranking hits for another category and a removed id.
  // The response must hydrate and filter against the current database record.
  engine.result = {ids: [1, 2, 99999], total: 3, suggestions: [products[0].name, products[1].name, 'Invented suggestion']};
  const parameters = new URLSearchParams({q: 'example test ingredent', brand: 'Example Test Brand', category: products[0].type});
  const publicHeaders = {...adminHeaders, 'X-Account-Id': 'deliberately-unrelated-account'};
  const found = await request(`/api/search?${parameters}`, {headers: publicHeaders});
  assert.equal(found.status, 200, 'public search is independent of the signed-in account guard');
  assertPublic(found, searchKeys);
  assert.deepEqual(found.data.products, [edited.data.item]);
  assert.equal(found.data.products[0].price, 239, 'the current database price owns the response');
  assert.equal(found.data.total, 1);
  assert.deepEqual(found.data.suggestions, [products[0].name]);
  assert.deepEqual(engine.options, {query: 'example test ingredent', brand: 'Example Test Brand', category: products[0].type, limit: 20, offset: 0});
  assert.equal(engine.batches.length, 2, 'the admin product-change callback queues the changed product');
  assert.equal(engine.batches[1].length, 1);
  assert.deepEqual(engine.batches[1][0].composition, ['Example test ingredient']);
  assert.equal(engine.batches[1][0].brand, 'Example Test Brand');
  assert.equal(engine.batches[1][0].price, 239);
  assert.ok(engine.batches[1][0]._searchVersion > initialRevision);

  const brands = await request('/api/brands', {headers: publicHeaders});
  assert.equal(brands.status, 200);
  assertPublic(brands, ['brands', 'total', 'limit', 'offset']);
  assert.deepEqual(brands.data.brands, [{name: 'Example Test Brand', count: 1}]);

  engine.failure = new Error('private-upstream-secret');
  const archived = await request('/api/admin/products/1', {
    method: 'PUT', headers: adminHeaders, body: {...edited.data.item, archived: true},
  });
  assert.equal(archived.status, 200, 'provider outages must not block an administrator catalog write');
  const afterArchive = await request('/api/search');
  assert.equal(afterArchive.status, 200);
  assertPublic(afterArchive, searchKeys);
  assert.equal(afterArchive.data.products.some(item => item.id === 1), false);
  assert.deepEqual((await request('/api/brands')).data.brands, []);

  engine.failure = null;
  const staleHit = await request(`/api/search?${parameters}`);
  assert.equal(staleHit.status, 200);
  assertPublic(staleHit, searchKeys);
  assert.deepEqual(staleHit.data.products, []);
  assert.equal(staleHit.data.total, 0);
  assert.deepEqual(staleHit.data.suggestions, []);
  assert.equal(engine.batches.length, 3);
  assert.deepEqual(engine.batches[2], [{id: 1, archived: true, _searchVersion: engine.batches[2][0]._searchVersion}]);
  assert.ok(engine.batches[2][0]._searchVersion > engine.batches[1][0]._searchVersion);
});
