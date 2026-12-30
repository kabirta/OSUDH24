import assert from 'node:assert/strict';
import test from 'node:test';
import {withReindexRetries} from './reindex-search.mjs';

const transient = (code = 'TIMEOUT') => Object.assign(new Error('private endpoint, credentials and document data'), {code});

test('reindex retries transient setup, bulk and refresh failures with bounded sanitized backoff', async () => {
  for (const method of ['ensureIndex', 'upsertProducts', 'refresh']) {
    const calls = [], delays = [], messages = [];
    const engine = {configured: true, identity: 'unchanged-index-identity', index: 'same-index',
      async [method](...args) {
        calls.push(args);
        if (calls.length < 4) throw transient(calls.length === 2 ? 'UPSTREAM_FAILURE' : 'TIMEOUT');
        return {successful: true};
      },
    };
    const wrapped = withReindexRetries(engine, {sleep: async delay => delays.push(delay), log: message => messages.push(message)});
    const args = method === 'upsertProducts' ? [[{id: 1, _searchVersion: 7}], {refresh: false}] : [];
    assert.deepEqual(await wrapped[method](...args), {successful: true});
    assert.equal(calls.length, 4);
    assert.ok(calls.every(call => JSON.stringify(call) === JSON.stringify(args)), 'every retry preserves the versioned request and refresh mode');
    assert.deepEqual(delays, [250, 500, 1000]);
    assert.deepEqual(messages, ['Search indexing retry 1/3 (TIMEOUT).', 'Search indexing retry 2/3 (UPSTREAM_FAILURE).', 'Search indexing retry 3/3 (TIMEOUT).']);
    assert.doesNotMatch(messages.join(' '), /private|credentials|endpoint|documents/);
    assert.equal(wrapped.identity, engine.identity);
    assert.equal(wrapped.index, engine.index);
  }
});

test('reindex exhausts four transient attempts and immediately rejects permanent failures', async () => {
  let calls = 0;
  const delays = [];
  const error = transient();
  const wrapped = withReindexRetries({async refresh() {calls += 1; throw error;}}, {sleep: async delay => delays.push(delay), log() {}});
  await assert.rejects(wrapped.refresh(), actual => actual === error);
  assert.equal(calls, 4);
  assert.deepEqual(delays, [250, 500, 1000]);
  for (const code of ['INDEX_SCHEMA_MISMATCH', 'BULK_ITEM_FAILURE', 'INVALID_BULK_RESPONSE', 'INCOMPLETE_REFRESH', undefined]) {
    let permanentCalls = 0;
    const permanent = Object.assign(new Error('private details'), {code, status: 422});
    const engine = withReindexRetries({async upsertProducts() {permanentCalls += 1; throw permanent;}}, {sleep: async () => assert.fail('permanent errors must not wait'), log: () => assert.fail('permanent errors must not log provider diagnostics')});
    await assert.rejects(engine.upsertProducts([]), actual => actual === permanent);
    assert.equal(permanentCalls, 1);
  }
});
