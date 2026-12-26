import assert from 'node:assert/strict';
import test from 'node:test';
import {normalizeCatalogMetadata} from './catalog-metadata.mjs';
import {catalogItem, handleAdmin} from './admin.mjs';
import {products, doctors} from './catalog.mjs';
import {openStorage} from './storage.mjs';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

const details = {
  brand: '  Example   Brand ',
  manufacturer: ' Example Manufacturer ',
  composition: [' Test ingredient 500 mg ', 'test   ingredient 500 mg', 'Second ingredient'],
  aliases: ['Common name', ' common NAME ', 'Alternative spelling'],
};
const expected = {
  brand: 'Example Brand',
  manufacturer: 'Example Manufacturer',
  composition: ['Test ingredient 500 mg', 'Second ingredient'],
  aliases: ['Common name', 'Alternative spelling'],
};

test('catalog metadata normalizes public search fields without inventing missing values', () => {
  assert.deepEqual(normalizeCatalogMetadata({}), {brand: '', manufacturer: '', composition: [], aliases: []});
  assert.deepEqual(normalizeCatalogMetadata(details), expected);
  assert.deepEqual(normalizeCatalogMetadata({}, expected), expected);
  assert.deepEqual(normalizeCatalogMetadata({brand: '', composition: []}, expected), {
    ...expected, brand: '', composition: [],
  });
  const product = catalogItem('products', {...products[0], ...details}, 7);
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(product[key], value);
  const updated = catalogItem('products', {...products[0], price: 250}, 7, product);
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(updated[key], value, 'legacy updates preserve metadata');
  const doctor = catalogItem('doctors', {...doctors[0], ...details}, 'doctor');
  for (const key of Object.keys(expected)) assert.equal(Object.hasOwn(doctor, key), false, 'product fields do not change doctor records');
});

test('catalog metadata rejects invalid types, oversized fields, and control characters', () => {
  const invalid = [
    {brand: null}, {brand: 1}, {brand: 'x'.repeat(121)}, {brand: 'Bad\nbrand'},
    {manufacturer: {}}, {manufacturer: 'x'.repeat(161)}, {manufacturer: 'Bad\u007fmaker'},
    {composition: 'Ingredient'}, {composition: null}, {composition: ['']},
    {composition: [1]}, {composition: ['x'.repeat(121)]}, {composition: ['Bad\u0085ingredient']},
    {composition: Array(21).fill('Ingredient')},
    {aliases: {}}, {aliases: [false]}, {aliases: ['Bad\talias']},
    {aliases: Array.from({length: 21}, (_, index) => `Alias ${index}`)},
  ];
  for (const body of invalid) {
    assert.throws(() => normalizeCatalogMetadata(body), error => error.status === 422);
  }
  const maximum = normalizeCatalogMetadata({
    brand: 'x'.repeat(120), manufacturer: 'x'.repeat(160),
    composition: Array.from({length: 20}, (_, index) => `${index}`.padEnd(120, 'x')),
    aliases: Array.from({length: 20}, (_, index) => `Alias ${index}`),
  });
  assert.equal(maximum.composition.length, 20);
  assert.equal(maximum.aliases.length, 20);
});

test('admin metadata editor preserves commas and quotes when products are reopened and saved', async () => {
  const source = await readFile(new URL('../src/components/admin.tsx', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
  }).outputText;
  const exports = {};
  const context = {exports, module: {exports}, Error, require: () => ({})};
  vm.runInNewContext(`${compiled}\nglobalThis.metadataConversion = {metadataListText, metadataListValues, catalogEditor, catalogPayload};`, context);
  const conversion = context.metadataConversion;
  const original = {
    ...products[0], brand: 'Example brand',
    composition: ['Ingredient, with qualifier 500 mg', 'A "quoted" ingredient'],
    aliases: ['Common name', '5" device alias', 'Alias, two words'],
  };
  const editing = conversion.catalogEditor(original, true);
  assert.equal(typeof editing.composition, 'string');
  const payload = conversion.catalogPayload(editing, true);
  assert.deepEqual(Array.from(payload.composition), original.composition);
  assert.deepEqual(Array.from(payload.aliases), original.aliases);
  assert.deepEqual(Array.from(conversion.metadataListValues(' First , Second, , ')), ['First', 'Second']);
  assert.throws(() => conversion.metadataListValues('"Unfinished entry'), /Close the double quote/);
  assert.throws(() => conversion.metadataListValues('"Entry" extra'), /Separate composition/);
  const legacy = conversion.catalogEditor(products[0], true);
  assert.equal(legacy.brand, '');
  assert.equal(legacy.composition, '');
  assert.deepEqual(Array.from(conversion.catalogPayload(legacy, true).composition), []);
});

test('admin product metadata persists and change hooks share the catalog transaction', async t => {
  const db = await openStorage({databasePath: ':memory:'});
  t.after(() => db.close());
  await db.exec('CREATE TABLE test_search_changes (product_id INTEGER PRIMARY KEY, revision INTEGER NOT NULL)');
  let failHook = false, hookCalls = 0;
  const changed = async (id, transactionDb) => {
    assert.equal(transactionDb, db);
    hookCalls += 1;
    await transactionDb.prepare('INSERT INTO test_search_changes(product_id,revision) VALUES (?,1) ON CONFLICT(product_id) DO UPDATE SET revision = revision + 1').run(id);
    if (failHook) throw new Error('Test outbox write failed');
  };
  async function request(pathname, method, body) {
    let result;
    await handleAdmin({
      req: {method}, res: {}, pathname, db,
      auth: {requireAuthenticated: async () => undefined},
      browser: {userId: 'test-admin'}, adminUserIds: ['test-admin'],
      readJson: async () => body,
      json: (_res, status, data) => {result = {status, data};},
      onProductChanged: changed,
    });
    return result;
  }
  const created = await request('/api/admin/products', 'POST', {...products[0], ...details});
  assert.equal(created.status, 201);
  const id = created.data.item.id;
  assert.equal(hookCalls, 1);
  assert.deepEqual(JSON.parse((await db.prepare('SELECT data FROM products WHERE id = ?').get(id)).data), created.data.item);
  assert.equal((await db.prepare('SELECT revision FROM test_search_changes WHERE product_id = ?').get(id)).revision, 1);

  const legacyUpdate = await request(`/api/admin/products/${id}`, 'PUT', {...products[0], price: 200});
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(legacyUpdate.data.item[key], value);
  assert.equal(legacyUpdate.data.item.price, 200);
  assert.equal((await db.prepare('SELECT revision FROM test_search_changes WHERE product_id = ?').get(id)).revision, 2);

  await assert.rejects(request(`/api/admin/products/${id}`, 'PUT', {...legacyUpdate.data.item, aliases: [null]}), error => error.status === 422);
  assert.equal(hookCalls, 2, 'invalid metadata cannot schedule a search update');
  assert.deepEqual(JSON.parse((await db.prepare('SELECT data FROM products WHERE id = ?').get(id)).data), legacyUpdate.data.item);

  const owner = (await db.prepare('INSERT INTO sessions(token_hash,expires_at) VALUES (?,?)').run('metadata-test-owner', 9999999999)).lastInsertRowid;
  await db.prepare('INSERT INTO cart(session_id,product_id,quantity) VALUES (?,?,?)').run(owner, id, 1);
  failHook = true;
  await assert.rejects(request(`/api/admin/products/${id}`, 'PUT', {...legacyUpdate.data.item, archived: true}), /outbox write failed/);
  assert.deepEqual(JSON.parse((await db.prepare('SELECT data FROM products WHERE id = ?').get(id)).data), legacyUpdate.data.item, 'failed change recording rolls back product archival');
  assert.equal((await db.prepare('SELECT quantity FROM cart WHERE session_id = ? AND product_id = ?').get(owner, id)).quantity, 1, 'the same transaction also restores cart rows');
  assert.equal((await db.prepare('SELECT revision FROM test_search_changes WHERE product_id = ?').get(id)).revision, 2, 'failed outbox write does not leave a committed revision');

  failHook = false;
  const cleared = await request(`/api/admin/products/${id}`, 'PUT', {...legacyUpdate.data.item, brand: '', manufacturer: '', composition: [], aliases: []});
  assert.deepEqual(normalizeCatalogMetadata(cleared.data.item), {brand: '', manufacturer: '', composition: [], aliases: []});
  const beforeDoctor = hookCalls;
  await request('/api/admin/doctors', 'POST', doctors[0]);
  assert.equal(hookCalls, beforeDoctor, 'doctor edits do not schedule product-index updates');
});
