import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {openStorage} from './storage.mjs';
import {createCatalogSearch, parseSearchParams} from './catalog-search.mjs';

const product = (id, extra = {}) => ({id, name: `Example product ${id}`, price: 100, old: 120, type: 'Medicines', size: '1 pack', ...extra});

async function fixture(t, items = [product(1)]) {
  const db = await openStorage({databasePath: ':memory:'});
  t.after(() => db.close());
  await db.prepare('DELETE FROM products').run();
  for (const item of items) await db.prepare('INSERT INTO products(id,data) VALUES (?,?)').run(item.id, JSON.stringify(item));
  let transactionDepth = 0;
  const transaction = db.transaction.bind(db);
  db.transaction = operation => transaction(async tx => {
    transactionDepth += 1;
    try {return await operation(tx);} finally {transactionDepth -= 1;}
  });
  const engine = fakeEngine(() => assert.equal(transactionDepth, 0, 'network work must run outside database transactions'));
  const catalog = await createCatalogSearch({db, engine});
  return {db, engine, catalog};
}

function fakeEngine(beforeNetwork = () => {}) {
  return {
    configured: true, identity: 'https://search.example.test/catalog-v1', created: true,
    ensures: 0, batches: [], bulkOptions: [], refreshes: 0, stored: new Map(), result: {ids: [1], total: 1, suggestions: ['Example product 1']},
    async ensureIndex() {
      beforeNetwork(); this.ensures += 1;
      const created = this.created; this.created = false;
      return {created};
    },
    async upsertProducts(documents, options) {
      beforeNetwork(); this.batches.push(structuredClone(documents));
      this.bulkOptions.push(structuredClone(options));
      await this.beforeWrite?.(documents);
      if (this.failure) throw this.failure;
      const counts = {indexed: 0, deleted: 0, stale: 0};
      for (const item of documents) {
        if ((this.stored.get(item.id)?._searchVersion || 0) > item._searchVersion) counts.stale += 1;
        else {this.stored.set(item.id, structuredClone(item)); counts[item.archived ? 'deleted' : 'indexed'] += 1;}
      }
      return counts;
    },
    async refresh() {
      beforeNetwork(); this.refreshes += 1;
      await this.beforeRefresh?.();
      if (this.refreshFailure) throw this.refreshFailure;
    },
    async search(options) {beforeNetwork(); this.options = options; return this.result;},
  };
}

test('search parameters reject ambiguous, excessive, malformed, and control-character input', () => {
  assert.deepEqual(parseSearchParams(new URLSearchParams()), {query: '', brand: '', category: '', limit: 20, offset: 0});
  assert.deepEqual(parseSearchParams(new URLSearchParams({q: '  Example  item ', brand: ' Alpha  Labs ', category: 'All', limit: '50', offset: '1000'})), {
    query: 'Example item', brand: 'Alpha Labs', category: '', limit: 50, offset: 1000,
  });
  assert.equal(parseSearchParams(new URLSearchParams({category: 'Ayurveda & wellness'})).category, 'Skin & personal care');
  const invalid = [
    null, {}, 'q=item', new URLSearchParams('q=a&q=b'), new URLSearchParams('offset=1&offset=2'), new URLSearchParams('extra=value'),
    ...[{q: 'x'.repeat(121)}, {brand: 'x'.repeat(121)}, {category: 'x'.repeat(101)}, {q: 'bad\nquery'}, {brand: 'bad\u007fbrand'},
      {category: 'bad\u0085category'}, {limit: '0'}, {limit: '51'}, {limit: '2.5'}, {limit: ''}, {offset: '-1'}, {offset: '1000001'}, {q: 'text', offset: '1001'},
      {offset: '01'}, {limit: ' 2 '}, {offset: '1e2'}, {offset: '99999999999999999'}].map(value => new URLSearchParams(value)),
  ];
  for (const value of invalid) assert.throws(() => parseSearchParams(value), error => error.status === 422);
});

test('empty searches and brand directories use active catalog data without Elasticsearch', async t => {
  const {db, engine} = await fixture(t, [
    product(1, {brand: '  Alpha   Labs '}), product(2, {brand: 'alpha labs'}), product(3),
    product(4, {brand: 'Beta', type: 'Ayurveda & wellness'}), product(5, {brand: 'Hidden', archived: true}),
  ]);
  engine.configured = false;
  const catalog = await createCatalogSearch({db, engine});
  assert.deepEqual(await catalog.brands(), {brands: [{name: 'Alpha Labs', count: 2}, {name: 'Beta', count: 1}], total: 2, limit: 200, offset: 0});
  const filtered = await catalog.search({brand: 'ALPHA labs', limit: 1, offset: 1});
  assert.equal(filtered.engine, 'catalog');
  assert.equal(filtered.total, 2);
  assert.deepEqual(filtered.products.map(item => item.id), [2]);
  assert.deepEqual((await catalog.search({category: 'Skin & personal care'})).products.map(item => item.id), [4]);
  assert.equal((await catalog.search({category: 'All'})).total, 4);
  await assert.rejects(catalog.search({query: 'item'}), error => error.status === 503 && !error.message.includes('example.test'));
  await assert.rejects(catalog.search({query: []}), error => error.status === 422);
  assert.equal(engine.ensures, 0);
  assert.equal(engine.batches.length, 0);
});

test('index initialization is durable per identity, requeues recreated indexes, and indexes only public fields', async t => {
  const {db, engine, catalog} = await fixture(t, [product(1, {brand: 'Alpha', secretKey: 'private', user: {email: 'private@example.test'}}), product(2, {archived: true})]);
  const result = await catalog.search({query: 'example'});
  assert.equal(result.engine, 'elasticsearch');
  assert.equal(engine.batches.length, 1);
  assert.equal(engine.batches[0][0]._searchVersion, 1);
  assert.equal(engine.batches[0][0].secretKey, undefined);
  assert.equal(engine.batches[0][0].user, undefined);
  assert.deepEqual(engine.batches[0][1], {id: 2, archived: true, _searchVersion: 1});
  const marker = (await db.prepare('SELECT index_key FROM catalog_search_indexes').all())[0].index_key;
  assert.match(marker, /^[a-f0-9]{64}$/);
  assert.equal(marker.includes('example'), false);
  const restarted = await createCatalogSearch({db, engine});
  await restarted.search({query: 'example'});
  assert.equal(engine.batches.length, 1, 'a new coordinator does not requeue an already initialized index');
  engine.created = true;
  await restarted.search({query: 'example'});
  assert.equal(engine.batches[1][0]._searchVersion, 2, 'recreated index gets a fresh complete catalog');
  const replacement = fakeEngine(); replacement.identity = 'https://other.example.test/catalog-v2'; replacement.created = false;
  await (await createCatalogSearch({db, engine: replacement})).search({query: 'example'});
  assert.equal(replacement.batches[0][0]._searchVersion, 3, 'a different existing index also gets a complete catalog');
});

test('failed indexing persists pending changes across storage reopen and hides provider diagnostics', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'osudh-search-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const databasePath = join(directory, 'catalog.sqlite');
  let db = await openStorage({databasePath});
  const engine = fakeEngine(); engine.failure = new Error('https://private.example.test?apiKey=private-secret');
  const catalog = await createCatalogSearch({db, engine});
  await assert.rejects(catalog.search({query: 'example'}), error => error.status === 503 && !error.message.includes('private'));
  const before = await db.prepare('SELECT revision,pending FROM catalog_search_documents WHERE product_id = 1').get();
  assert.equal(before.pending, 1);
  await db.close();
  db = await openStorage({databasePath});
  t.after(() => db.close());
  engine.failure = null;
  const restarted = await createCatalogSearch({db, engine});
  await restarted.search({query: 'example'});
  const after = await db.prepare('SELECT revision,pending FROM catalog_search_documents WHERE product_id = 1').get();
  assert.equal(after.revision, before.revision);
  assert.equal(after.pending, 0);
});

test('catalog changes and queue revisions commit atomically and newer changes survive batch acknowledgement', async t => {
  const {db, engine, catalog} = await fixture(t);
  await catalog.search({query: 'example'});
  await assert.rejects(db.transaction(async tx => {
    await tx.prepare('UPDATE products SET data = ? WHERE id = 1').run(JSON.stringify(product(1, {price: 200})));
    await catalog.queueProduct(1, tx);
    throw new Error('rollback');
  }), /rollback/);
  assert.equal(JSON.parse((await db.prepare('SELECT data FROM products WHERE id = 1').get()).data).price, 100);
  assert.equal((await db.prepare('SELECT revision FROM catalog_search_documents WHERE product_id = 1').get()).revision, 1);
  await db.transaction(async tx => {
    await tx.prepare('UPDATE products SET data = ? WHERE id = 1').run(JSON.stringify(product(1, {price: 200})));
    await catalog.queueProduct(1, tx);
  });
  engine.beforeWrite = async documents => {
    assert.equal(documents[0]._searchVersion, 2);
    engine.beforeWrite = null;
    await db.transaction(async tx => {
      await tx.prepare('UPDATE products SET data = ? WHERE id = 1').run(JSON.stringify(product(1, {price: 300})));
      await catalog.queueProduct(1, tx);
    });
  };
  assert.equal((await catalog.search({query: 'example'})).products[0].price, 300, 'hydration uses the current catalog price');
  const pending = await db.prepare('SELECT revision,pending FROM catalog_search_documents WHERE product_id = 1').get();
  assert.deepEqual({...pending}, {revision: 3, pending: 1});
  await catalog.search({query: 'example'});
  assert.equal(engine.stored.get(1)._searchVersion, 3);
  assert.equal(engine.stored.get(1).price, 300);
  assert.equal((await db.prepare('SELECT pending FROM catalog_search_documents WHERE product_id = 1').get()).pending, 0);
});

test('stale Elasticsearch hits cannot reveal archived, missing, wrong-brand, or wrong-category products or suggestions', async t => {
  const {db, engine, catalog} = await fixture(t, [
    product(1, {name: 'Current name', price: 500, brand: 'Alpha'}), product(2, {name: 'Archived name', archived: true, brand: 'Alpha'}),
    product(4, {name: 'Other brand', brand: 'Beta'}), product(5, {name: 'Other category', brand: 'Alpha', type: 'Health devices'}),
  ]);
  engine.result = {ids: [1, 2, 3, 4, 5], total: 5, suggestions: ['Archived name', 'Missing name', 'Old name', 'Current name', 'private@example.test']};
  const result = await catalog.search({query: 'example', brand: 'alpha', category: 'Medicines'});
  assert.deepEqual(result.products.map(item => item.id), [1]);
  assert.equal(result.products[0].price, 500);
  assert.equal(result.total, 1);
  assert.deepEqual(result.suggestions, ['Current name']);
  await db.transaction(async tx => {await tx.prepare('DELETE FROM products WHERE id = 1').run(); await catalog.queueProduct(1, tx);});
  assert.deepEqual((await catalog.search({query: 'example'})).products.map(item => item.id), [4, 5]);
  assert.equal(engine.stored.get(1).archived, true);
  assert.equal((await db.prepare('SELECT revision FROM catalog_search_documents WHERE product_id = 1').get()).revision, 2, 'missing-product history remains durable');
});

test('reindex drains bounded batches, preserves revisions, and rejects malformed provider IDs', async t => {
  const {db, engine, catalog} = await fixture(t, Array.from({length: 205}, (_, index) => product(index + 1)));
  const partial = await catalog.reindex({maxBatches: 1});
  assert.deepEqual(partial, {queued: 205, processed: 100, indexed: 100, deleted: 0, stale: 0, batches: 1, pending: 105, complete: false});
  const complete = await catalog.reindex({maxBatches: 3});
  assert.equal(complete.processed, 205);
  assert.equal(complete.batches, 3);
  assert.equal(complete.pending, 0);
  assert.equal(complete.complete, true);
  assert.equal(engine.refreshes, 2, 'each explicit bounded reindex refreshes once');
  assert.ok(engine.bulkOptions.every(options => options.refresh === false));
  assert.ok(engine.batches.every(batch => batch.length <= 100));
  assert.equal((await db.prepare('SELECT revision FROM catalog_search_documents WHERE product_id = 1').get()).revision, 2);
  await assert.rejects(catalog.reindex({maxBatches: 0}), error => error.status === 422);
  for (const ids of [[1, 1], ['1'], [Number.MAX_SAFE_INTEGER + 1], Array(21).fill(1)]) {
    engine.result = {ids, total: 100, suggestions: []};
    await assert.rejects(catalog.search({query: 'example'}), error => error.status === 503);
  }
});

test('incremental indexing drains only pending changes and retains clean revisions', async t => {
  const {db, engine, catalog} = await fixture(t, Array.from({length: 205}, (_, index) => product(index + 1)));
  const initial = await catalog.reindex({maxBatches: 3, pendingOnly: true});
  assert.equal(initial.processed, 205, 'new indexes still queue the complete catalog');
  await catalog.queueProduct(1);
  const result = await catalog.reindex({pendingOnly: true});
  assert.equal(result.queued, 1);
  assert.equal(result.processed, 1);
  assert.equal(result.pending, 0);
  assert.equal((await db.prepare('SELECT revision FROM catalog_search_documents WHERE product_id=2').get()).revision, 1);
  assert.equal((await db.prepare('SELECT revision FROM catalog_search_documents WHERE product_id=1').get()).revision, 2);
  assert.equal((await catalog.reindex({pendingOnly: true})).processed, 0);
  assert.equal(engine.refreshes, 3);
});

test('reindex keeps outbox receipts pending until its final refresh and retries failed refreshes', async t => {
  const {db, engine, catalog} = await fixture(t, Array.from({length: 205}, (_, index) => product(index + 1)));
  engine.refreshFailure = new Error('private provider URL and key must stay private');
  engine.beforeRefresh = async () => {
    assert.equal(Number((await db.prepare('SELECT COUNT(*) AS count FROM catalog_search_documents WHERE pending = 1').get()).count), 205);
  };
  await assert.rejects(catalog.reindex({maxBatches: 3}), error => error.status === 503 && !error.message.includes('private'));
  assert.equal(engine.batches.length, 3);
  assert.equal(engine.refreshes, 1);
  assert.equal(Number((await db.prepare('SELECT COUNT(*) AS count FROM catalog_search_documents WHERE pending = 1').get()).count), 205);
  engine.refreshFailure = null;
  const retry = await catalog.reindex({maxBatches: 3});
  assert.equal(retry.complete, true);
  assert.equal(retry.pending, 0);
  assert.equal(retry.processed, 205);
  assert.equal(engine.refreshes, 2);
  await catalog.queueProduct(1);
  await catalog.search({query: 'example'});
  assert.equal(engine.bulkOptions.at(-1).refresh, true, 'ordinary live search retains wait_for behavior');
  assert.equal(engine.refreshes, 2, 'ordinary search does not trigger the explicit reindex refresh');
});

test('explicit large-catalog reindex uses bounded 500-product batches and one final refresh', async t => {
  const {db, engine, catalog} = await fixture(t, Array.from({length: 23_500}, (_, index) => product(index + 1)));
  const result = await catalog.reindex({batchSize: 500, maxBatches: 47});
  assert.deepEqual(result, {queued: 23_500, processed: 23_500, indexed: 23_500, deleted: 0, stale: 0, batches: 47, pending: 0, complete: true});
  assert.equal(engine.refreshes, 1);
  assert.equal(engine.batches.length, 47);
  assert.ok(engine.batches.every(batch => batch.length === 500));
  assert.ok(engine.bulkOptions.every(options => options.refresh === false));
  assert.equal(Number((await db.prepare('SELECT COUNT(*) AS count FROM catalog_search_documents WHERE pending = 1').get()).count), 0);
});

test('invalid explicit reindex batch sizes fail before provider setup or database queue changes', async t => {
  const {db, engine, catalog} = await fixture(t);
  for (const batchSize of [0, -1, 501, 1.5, '500', null, Infinity]) await assert.rejects(catalog.reindex({batchSize}), error => error.status === 422);
  assert.equal(engine.ensures, 0);
  assert.equal(Number((await db.prepare('SELECT COUNT(*) AS count FROM catalog_search_documents').get()).count), 0);
});

test('edits made while the final refresh runs retain their newer pending revision', async t => {
  const {db, engine, catalog} = await fixture(t);
  engine.beforeRefresh = async () => {
    engine.beforeRefresh = null;
    await db.transaction(async tx => {
      await tx.prepare('UPDATE products SET data = ? WHERE id = 1').run(JSON.stringify(product(1, {price: 300})));
      await catalog.queueProduct(1, tx);
    });
  };
  const result = await catalog.reindex({maxBatches: 1});
  assert.equal(result.complete, false);
  assert.equal(result.pending, 1);
  assert.deepEqual({...await db.prepare('SELECT revision,pending FROM catalog_search_documents WHERE product_id = 1').get()}, {revision: 2, pending: 1});
  assert.equal((await catalog.reindex({maxBatches: 1})).complete, true);
  assert.equal(engine.stored.get(1).price, 300);
});

test('reindex CLI rejects invalid arguments and missing configuration before opening a database', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'osudh-search-cli-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const script = fileURLToPath(new URL('../scripts/reindex-search.mjs', import.meta.url));
  const run = promisify(execFile);
  const env = {...process.env, ELASTICSEARCH_URL: '', ELASTICSEARCH_API_KEY: '', ELASTICSEARCH_INDEX: '', DATABASE_URL: 'private-should-not-be-read'};
  await assert.rejects(run(process.execPath, [script, '--max-batches', '0'], {cwd: directory, env}), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /between 1 and 100000/);
    assert.equal(error.stderr.includes('private-should-not-be-read'), false);
    return true;
  });
  for (const batchSize of ['0', '501', '1.5']) await assert.rejects(run(process.execPath, [script, '--batch-size', batchSize], {cwd: directory, env}), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /between 1 and 500/);
    assert.equal(error.stderr.includes('private-should-not-be-read'), false);
    return true;
  });
  await assert.rejects(run(process.execPath, [script], {cwd: directory, env}), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /Set ELASTICSEARCH_URL and ELASTICSEARCH_API_KEY/);
    assert.equal(error.stderr.includes('private-should-not-be-read'), false);
    return true;
  });
  const {readdir} = await import('node:fs/promises');
  assert.deepEqual(await readdir(directory), [], 'an unconfigured indexing run does not initialize a local or remote database');
});
