import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {createElasticsearch} from './elasticsearch.mjs';

// Explicitly opt in to a disposable loopback Elasticsearch instance. Never use
// application ELASTICSEARCH_* settings or the production catalog in this test.
test('real Elasticsearch ranks typos, compositions, aliases and brands while preserving strengths', {
  skip: !process.env.TEST_ELASTICSEARCH_URL && 'Set TEST_ELASTICSEARCH_URL to a disposable loopback Elasticsearch instance',
}, async t => {
  const endpoint = new URL(process.env.TEST_ELASTICSEARCH_URL);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname));
  assert.equal(endpoint.username + endpoint.password + endpoint.search + endpoint.hash, '');
  const apiKey = process.env.TEST_ELASTICSEARCH_API_KEY || 'local-test-only';
  const index = `osudh24-products-local-test-${randomUUID()}`;
  const engine = createElasticsearch({url: endpoint.origin, apiKey, index, timeoutMs: 15_000});
  t.after(async () => {
    const response = await fetch(`${endpoint.origin}/${index}`, {
      method: 'DELETE', headers: {Authorization: `ApiKey ${apiKey}`}, redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    assert.ok([200, 404].includes(response.status), 'Only the randomly named disposable test index is removed');
    await response.body?.cancel();
  });
  assert.deepEqual(await engine.ensureIndex(), {created: true});
  const product = (id, name, overrides = {}) => ({id, name, type: 'Test catalog', size: '10 tablets', price: 10, old: 12, _searchVersion: 1, ...overrides});
  const fixtures = [
    product(101, 'Daily Multivitamin', {brand: 'Example Nutrition', composition: ['Vitamin C', 'Zinc'], aliases: ['daily vitamins']}),
    product(102, 'Sample One 500 mg', {brand: 'Example A', composition: ['Paracetamol 500 mg'], aliases: ['acetaminophen']}),
    product(103, 'Sample One 650 mg', {brand: 'Example A', composition: ['Paracetamol 650 mg']}),
    product(104, 'Sample Two 500 mg', {brand: 'Example B', composition: ['Paracetamol 500 mg'], aliases: ['acetaminophen']}),
    product(105, 'Sample Three 650 mg', {brand: 'Example B', size: '500 tablets', composition: ['Paracetamol 650 mg']}),
    product(106, 'Aloe Skin Gel', {brand: 'Élan', type: 'Ayurveda & wellness'}),
    product(107, 'Sample dressing', {brand: '3M'}),
    product(108, 'Sample wellness kit', {brand: '1mg'}),
    product(109, 'Sample care pack', {brand: 'Example24'}),
  ];
  assert.equal((await engine.upsertProducts(fixtures)).indexed, 9);
  const ids = async query => (await engine.search({query})).ids;
  assert.deepEqual(await ids('multivitmin'), [101]);
  assert.deepEqual(await ids('multiv'), [101]);
  assert.deepEqual(new Set(await ids('paracetmol 500mg')), new Set([102, 104]));
  assert.deepEqual(new Set(await ids('acetaminophn 500 mg')), new Set([102, 104]));
  assert.deepEqual((await engine.search({query: 'paracetmol 500 mg', brand: 'EXAMPLE B'})).ids, [104]);
  assert.deepEqual((await engine.search({query: 'aloe', brand: 'ÉLAN', category: 'Skin & personal care'})).ids, [106]);
  assert.deepEqual(new Set(await ids('example paracetmol 500mg')), new Set([102, 104]));
  assert.deepEqual(await ids('3M'), [107]);
  assert.deepEqual(await ids('1mg'), [108]);
  assert.deepEqual(await ids('example24'), [109]);
  assert.deepEqual(await ids('definitelyunlistedproduct'), []);
  // An older concurrent flush cannot replace a later catalog revision.
  assert.equal((await engine.upsertProducts([product(101, 'Daily Vitamin Refresh', {_searchVersion: 3})])).indexed, 1);
  assert.equal((await engine.upsertProducts([fixtures[0]])).stale, 1);
  assert.deepEqual(await ids('multivitmin'), []);
  assert.deepEqual(await ids('refresh'), [101]);
  assert.equal((await engine.upsertProducts([{id: 102, archived: true, _searchVersion: 2}])).deleted, 1);
  assert.deepEqual(await ids('paracetmol 500mg'), [104]);
});
