import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes} from 'node:crypto';
import {acknowledgeCatalogRows} from './catalog-search.mjs';
import {translateSql} from './storage.mjs';

test('Postgres acknowledges a 500-document receipt batch with one parameterized mutation', async () => {
  const calls = [];
  const tx = {dialect: 'postgres', prepare: sql => ({run: async (...values) => {calls.push({sql, values}); return {changes: 500};}})};
  const db = {transaction: async operation => operation(tx)};
  const receipts = Array.from({length: 500}, (_, index) => ({id: index + 1, revision: index + 5}));
  await acknowledgeCatalogRows(db, receipts);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].values.length, 1);
  assert.deepEqual(JSON.parse(calls[0].values[0]), receipts.map(row => ({product_id: row.id, revision: row.revision})));
  assert.match(calls[0].sql, /jsonb_to_recordset\(\?::jsonb\)/);
  assert.match(calls[0].sql, /documents\.product_id = receipts\.product_id AND documents\.revision = receipts\.revision/);
  await acknowledgeCatalogRows(db, []);
  assert.equal(calls.length, 1, 'an empty receipt set does not open a transaction or run an update');
});

test('hosted Postgres bulk acknowledgements keep a concurrently advanced revision pending', {skip: !process.env.TEST_DATABASE_URL}, async t => {
  const {default: pg} = await import('pg');
  const client = new pg.Client({connectionString: process.env.TEST_DATABASE_URL, connectionTimeoutMillis: 15_000});
  await client.connect();
  const schema = `catalog_ack_${randomBytes(8).toString('hex')}`;
  t.after(async () => {try {await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);} finally {await client.end();}});
  await client.query(`CREATE SCHEMA ${schema}`);
  await client.query(`SET search_path TO ${schema}`);
  await client.query('CREATE TABLE catalog_search_documents(product_id INTEGER PRIMARY KEY,revision INTEGER NOT NULL,pending INTEGER NOT NULL)');
  await client.query('INSERT INTO catalog_search_documents(product_id,revision,pending) VALUES (1,2,1),(2,1,1),(3,8,1)');
  const receipts = [{id: 1, revision: 2}, {id: 2, revision: 1}, {id: 3, revision: 8}];
  await client.query('UPDATE catalog_search_documents SET revision = 2,pending = 1 WHERE product_id = 2');
  const mutations = [];
  const adapter = {dialect: 'postgres', prepare: sql => ({run: async (...values) => {
    mutations.push({sql, values});
    const result = await client.query(translateSql(sql), values);
    return {changes: result.rowCount};
  }}), transaction: async operation => {
    await client.query('BEGIN');
    try {const result = await operation(adapter); await client.query('COMMIT'); return result;}
    catch (error) {await client.query('ROLLBACK'); throw error;}
  }};
  await acknowledgeCatalogRows(adapter, receipts);
  assert.equal(mutations.length, 1);
  assert.deepEqual((await client.query('SELECT product_id,revision,pending FROM catalog_search_documents ORDER BY product_id')).rows,
    [{product_id: 1, revision: 2, pending: 0}, {product_id: 2, revision: 2, pending: 1}, {product_id: 3, revision: 8, pending: 0}]);
  await acknowledgeCatalogRows(adapter, [{id: 2, revision: 2}]);
  assert.equal((await client.query('SELECT pending FROM catalog_search_documents WHERE product_id = 2')).rows[0].pending, 0);
});
