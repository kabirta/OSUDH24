import assert from 'node:assert/strict';
import test from 'node:test';
import {adminProductPage, handleAdmin} from './admin.mjs';
import {products} from './catalog.mjs';
import {HttpError} from './errors.mjs';
import {openStorage} from './storage.mjs';

async function catalog(t) {
  const db = await openStorage({databasePath: ':memory:'});
  t.after(() => db.close());
  await db.exec('CREATE TABLE prescription_reviews(prescription_id TEXT PRIMARY KEY,status TEXT,notes TEXT)');
  await db.prepare('DELETE FROM products').run();
  await db.transaction(async () => {
    for (let id = 1; id <= 231; id += 1) {
      const product = {...products[0], id, name: `Catalog product ${String(id).padStart(3, '0')}`,
        description: 'Product facts. '.repeat(60)};
      if (id === 213) Object.assign(product, {name: 'Special medicine', brand: 'Rare & Lab',
        composition: ['L-Lysine', 'Vitamin C, slow release'], source: {productId: '00987654'}});
      if (id === 214) Object.assign(product, {name: 'Archived medicine', archived: true});
      if (id === 222) product.name = '100% C_ medicine';
      if (id === 223) product.name = '100 percent C medicine';
      if (id === 224) product.name = 'Back\\slash medicine';
      await db.prepare('INSERT INTO products(id,data) VALUES (?,?)').run(id, JSON.stringify(product));
    }
  });
  return db;
}

test('admin products are bounded, ordered and paginated through the final record', async t => {
  const db = await catalog(t);
  const first = await adminProductPage(db);
  assert.equal(first.products.length, 100);
  assert.deepEqual(first.productPagination, {page: 1, pageSize: 100, total: 231, totalPages: 3,
    hasPrevious: false, hasNext: true, query: ''});
  assert.equal(first.totalProducts, 231);
  assert.equal(first.products[0].id, 1);
  assert.equal(first.products.at(-1).id, 100);
  const second = await adminProductPage(db, '/api/admin?page=2');
  assert.deepEqual(second.products.map(item => item.id), Array.from({length: 100}, (_, index) => index + 101));
  const last = await adminProductPage(db, '/api/admin?page=999');
  assert.equal(last.productPagination.page, 3);
  assert.equal(last.productPagination.hasNext, false);
  assert.equal(last.productPagination.hasPrevious, true);
  assert.equal(last.products.length, 31);
  assert.equal(last.products.at(-1).id, 231);
  const capped = await adminProductPage(db, '/api/admin?pageSize=9999');
  assert.equal(capped.products.length, 200);
  assert.equal(capped.productPagination.pageSize, 200);
});

test('admin search reaches products outside the first page and keeps overall counts', async t => {
  const db = await catalog(t);
  for (const [query, id] of [['SPECIAL medicine', 213], ['rare & lab', 213], ['l-lysine', 213],
    ['00987654', 213], ['231', 231], ['Archived medicine', 214]]) {
    const result = await adminProductPage(db, `/api/admin?page=9&q=${encodeURIComponent(query)}`);
    assert.deepEqual(result.products.map(item => item.id), [id], query);
    assert.equal(result.productPagination.total, 1);
    assert.equal(result.productPagination.page, 1);
    assert.equal(result.totalProducts, 231);
  }
  const empty = await adminProductPage(db, '/api/admin?page=9&q=no-such-product');
  assert.deepEqual(empty.products, []);
  assert.deepEqual(empty.productPagination, {page: 1, pageSize: 100, total: 0, totalPages: 1,
    hasPrevious: false, hasNext: false, query: 'no-such-product'});
});

test('admin SQL search treats wildcard and quote input as literal text', async t => {
  const db = await catalog(t);
  for (const [query, ids] of [['%', [222]], ['_', [222]], ['\\', [224]], ["' OR 1=1 --", []]]) {
    const result = await adminProductPage(db, `/api/admin?q=${encodeURIComponent(query)}`);
    assert.deepEqual(result.products.map(item => item.id), ids, query);
  }
  assert.equal((await adminProductPage(db)).totalProducts, 231);
});

test('admin rejects invalid pagination and oversized search before a product query', async () => {
  const db = {prepare() {throw new Error('Invalid request must not query products');}};
  for (const suffix of ['?page=0', '?page=-1', '?page=1.5', '?page=Infinity', '?page=9007199254740992',
    '?pageSize=0', '?pageSize=nope', '?q=' + 'a'.repeat(201), '?q=bad%00query']) {
    await assert.rejects(adminProductPage(db, '/api/admin' + suffix), error => error instanceof HttpError && error.status === 422);
  }
});

test('PostgreSQL search binds all query text and pagination with native JSON expressions', async () => {
  const calls = [];
  const db = {dialect: 'postgres', prepare(sql) {
    return {
      async get(...values) {calls.push({sql, values}); return {count: sql.includes(' WHERE ') ? '201' : '501'};},
      async all(...values) {calls.push({sql, values}); return [];},
    };
  }};
  const query = "test%' OR 1=1 --";
  const result = await adminProductPage(db, `/api/admin?q=${encodeURIComponent(query)}&page=2&pageSize=80`);
  assert.equal(result.totalProducts, 501);
  assert.equal(result.productPagination.total, 201);
  assert.equal(result.productPagination.page, 2);
  for (const call of calls.filter(call => call.values.length)) {
    assert.doesNotMatch(call.sql, /json_extract|INSTR\(/);
    assert.match(call.sql, /STRPOS\(LOWER\(COALESCE/);
    assert.match(call.sql, /data::jsonb ->> 'name'/);
    assert.match(call.sql, /data::jsonb -> 'source' ->> 'productId'/);
    assert.equal(call.sql.includes(query), false);
    assert.deepEqual(call.values.slice(0, 5), Array(5).fill(query.toLowerCase()));
  }
  assert.match(calls.at(-1).sql, /ORDER BY id LIMIT \? OFFSET \?$/);
  assert.deepEqual(calls.at(-1).values.slice(-2), [80, 80]);
});

test('admin dashboard returns bounded products and global section metadata after authorization', async t => {
  const db = await catalog(t);
  const response = await handleAdmin({
    req: {method: 'GET', url: '/api/admin?page=2&pageSize=50', headers: {}}, res: {}, pathname: '/api/admin', db,
    auth: {requireAuthenticated: async () => {}}, browser: {userId: 'admin'}, adminUserIds: ['admin'],
    json: (_res, status, data) => ({status, data}),
  });
  assert.equal(response.status, 200);
  assert.equal(response.data.products.length, 50);
  assert.equal(response.data.products[0].id, 51);
  assert.equal(response.data.counts.products, 231);
  assert.equal(response.data.counts.doctors, response.data.doctors.length);
  assert.equal(response.data.counts.orders, response.data.orders.length);
  assert.equal(response.data.counts.appointments, response.data.appointments.length);
  assert.equal(response.data.counts.prescriptions, response.data.prescriptions.length);
  assert.equal(response.data.counts.deliveryAreas, response.data.deliveryAreas.length);
  assert.ok(Buffer.byteLength(JSON.stringify(response.data)) < 200_000);
  await assert.rejects(handleAdmin({
    req: {method: 'GET', url: '/api/admin', headers: {}}, res: {}, pathname: '/api/admin',
    db: {prepare() {throw new Error('Unauthorized product query');}},
    auth: {requireAuthenticated: async () => {}}, browser: {userId: 'customer'}, adminUserIds: ['admin'],
  }), error => error instanceof HttpError && error.status === 403);
});
