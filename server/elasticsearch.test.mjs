import assert from 'node:assert/strict';
import test from 'node:test';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {catalogIndexDefinition, catalogSearchRequest, createElasticsearch, ElasticsearchError} from './elasticsearch.mjs';

const INDEX = 'osudh24-products-tests-v1';
const KEY = 'test-only-api-key';
const mapping = () => ({[INDEX]: {mappings: catalogIndexDefinition().mappings}});
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json', ...headers}});
const item = (id = 1, overrides = {}) => ({
  id, name: 'Sample paracetamol 500mg', type: 'Sample medicines', size: '10 tablets',
  brand: 'Example Brand', manufacturer: 'Example Manufacturer', composition: ['Paracetamol 500 mg'],
  aliases: ['acetaminophen'], price: 25, old: 30, ...overrides,
});
const matches = (products = [item()]) => ({
  timed_out: false, _shards: {failed: 0},
  hits: {total: {value: products.length, relation: 'eq'}, hits: products.map(product => ({_id: String(product.id), _source: {id: product.id, name: product.name}}))},
});
const setup = fetchImpl => createElasticsearch({url: 'https://search.example.test/', apiKey: KEY, index: INDEX, fetchImpl});
const quantityGate = request => request.query.bool.filter.find(filter => filter.bool?.should)?.bool;
const terms = request => [
  ...request.query.bool.filter,
  ...(quantityGate(request)?.should[1].bool.filter || []),
].filter(filter => filter.term).map(filter => filter.term);

test('missing and unsafe configuration keeps construction safe and makes no requests', async () => {
  let calls = 0;
  const fetchImpl = async () => {calls += 1; throw new Error('must not fetch');};
  for (const options of [
    {url: '', apiKey: ''},
    {url: 'http://search.example.test', apiKey: KEY},
    {url: 'https://user:password@search.example.test', apiKey: KEY},
    {url: 'https://search.example.test/?token=private', apiKey: KEY},
    {url: 'https://search.example.test', apiKey: 'key\r\nExtra: header'},
    {url: 'https://search.example.test', apiKey: KEY, index: '*'},
    {url: 'https://search.example.test', apiKey: KEY, index: '../other'},
  ]) {
    const client = createElasticsearch({...options, fetchImpl});
    assert.equal(client.configured, false);
    assert.equal(client.identity, null);
    await assert.rejects(client.ensureIndex(), error => error instanceof ElasticsearchError && error.status === 503 && error.code === 'NOT_CONFIGURED');
    await assert.rejects(client.search({query: 'vitamin'}), error => error.status === 503);
  }
  assert.equal(calls, 0);
});

test('default index names isolate local, preview and production catalogs', () => {
  const previous = {index: process.env.ELASTICSEARCH_INDEX, environment: process.env.VERCEL_ENV};
  try {
    delete process.env.ELASTICSEARCH_INDEX;
    for (const [environment, name] of [['production', 'production'], ['preview', 'preview'], ['development', 'local']]) {
      process.env.VERCEL_ENV = environment;
      const client = createElasticsearch({url: 'https://search.example.test', apiKey: KEY});
      assert.equal(client.index, `osudh24-products-${name}-v1`);
      assert.equal(client.identity, `https://search.example.test/osudh24-products-${name}-v1`);
      assert.equal(client.identity.includes(KEY), false);
    }
  } finally {
    if (previous.index === undefined) delete process.env.ELASTICSEARCH_INDEX; else process.env.ELASTICSEARCH_INDEX = previous.index;
    if (previous.environment === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = previous.environment;
  }
});

test('index setup creates a strict public-catalog schema and coalesces simultaneous setup', async () => {
  const requests = [];
  const client = setup(async (url, options) => {
    requests.push({url, options});
    if (options.method === 'GET') return json({error: {type: 'index_not_found_exception'}}, 404);
    return json({acknowledged: true});
  });
  const results = await Promise.all([client.ensureIndex(), client.ensureIndex()]);
  assert.deepEqual(results, [{created: true}, {created: true}]);
  assert.equal(requests.length, 2);
  const create = requests[1];
  assert.equal(create.url, `https://search.example.test/${INDEX}`);
  assert.equal(create.options.method, 'PUT');
  assert.equal(create.options.headers.Authorization, `ApiKey ${KEY}`);
  assert.equal(create.options.redirect, 'error');
  const body = JSON.parse(create.options.body);
  assert.equal(body.mappings.dynamic, 'strict');
  assert.equal(body.mappings._meta.osudh24_catalog_schema, 1);
  assert.equal(body.mappings.properties.searchText.type, 'search_as_you_type');
  assert.equal(body.settings.number_of_shards, undefined, 'serverless owns shard sizing');
  assert.equal(body.settings.analysis.normalizer.catalog_keyword.filter.includes('lowercase'), true);
});

test('existing managed indexes are preserved, missing indexes can be recreated and foreign indexes are refused', async () => {
  let missing = false, creates = 0;
  const client = setup(async (_, options) => {
    if (options.method === 'PUT') {creates += 1; missing = false; return json({acknowledged: true});}
    return missing ? json({error: {type: 'index_not_found_exception'}}, 404) : json(mapping());
  });
  assert.deepEqual(await client.ensureIndex(), {created: false});
  missing = true;
  assert.deepEqual(await client.ensureIndex(), {created: true});
  assert.equal(creates, 1);
  const foreign = setup(async () => json({[INDEX]: {mappings: {properties: {private: {type: 'text'}}}}}));
  await assert.rejects(foreign.ensureIndex(), error => error.code === 'INDEX_SCHEMA_MISMATCH');
});

test('index creation races verify the winning schema instead of accepting an arbitrary index', async () => {
  let count = 0;
  const client = setup(async () => {
    count += 1;
    if (count === 1) return json({error: {type: 'index_not_found_exception'}}, 404);
    if (count === 2) return json({error: {type: 'resource_already_exists_exception'}}, 400);
    return json(mapping());
  });
  assert.deepEqual(await client.ensureIndex(), {created: false});
  assert.equal(count, 3);
});

test('typos and prefixes are structured lexical queries, never executable query-string syntax', () => {
  const query = catalogSearchRequest({query: 'paracetmaol 500mg', brand: 'EXAMPLE BRAND', category: 'Ayurveda & wellness', limit: 10, offset: 20});
  assert.equal(query.from, 20);
  assert.equal(query.size, 10);
  assert.equal(query.track_total_hits, true);
  assert.deepEqual(query._source, ['id', 'name']);
  const fuzzy = query.query.bool.must[0].bool.should[0].multi_match;
  assert.equal(fuzzy.query, 'paracetmaol');
  assert.equal(fuzzy.fuzziness, 'AUTO');
  assert.equal(fuzzy.fuzzy_transpositions, true);
  assert.equal(fuzzy.max_expansions, 25);
  assert.equal(fuzzy.fields.includes('composition^7'), true);
  assert.equal(query.query.bool.must.at(-1).bool.should.some(clause => clause.multi_match?.type === 'bool_prefix'), true);
  assert.deepEqual(terms(query), [
    {archived: false}, {'brand.raw': 'example brand'}, {category: 'skin & personal care'},
    {numericTokens: '500'}, {measurementTokens: '500:mg'},
  ]);
  const literal = JSON.stringify(catalogSearchRequest({query: 'name:* OR brand:*'}));
  assert.equal(literal.includes('query_string'), false);
  assert.equal(literal.includes('"script"'), false);
  assert.deepEqual(catalogSearchRequest({query: '***'}).query.bool.must, [{match_none: {}}]);
});

test('numeric strengths, unit pairs and decimal numerals stay exact rather than fuzzy', () => {
  for (const query of ['paracetmol 500mg', 'paracetmol 500 mg', 'paracetmol ৫০০mg', 'paracetmol ५००mg']) {
    const filters = terms(catalogSearchRequest({query}));
    assert.equal(filters.some(filter => filter.numericTokens === '500'), true);
    assert.equal(filters.some(filter => filter.measurementTokens === '500:mg'), true);
    assert.equal(filters.some(filter => filter.numericTokens === '650'), false);
  }
  const decimal = terms(catalogSearchRequest({query: 'sample 02.500 mg'}));
  assert.equal(decimal.some(filter => filter.measurementTokens === '2.5:mg'), true);
  const numericOnly = catalogSearchRequest({query: '500mg'});
  assert.equal(numericOnly.query.bool.must.length, 1, 'unit is searched while the quantity remains exact');
});

test('complete numeric brand names bypass quantity constraints without weakening medication dose filters', () => {
  const matchesFilter = (clause, document) => {
    if (clause.term) return Object.entries(clause.term).every(([field, value]) => {
      const actual = document[field];
      return Array.isArray(actual) ? actual.includes(value) : actual === value;
    });
    const {filter = [], should = [], minimum_should_match = 0} = clause.bool;
    return filter.every(child => matchesFilter(child, document))
      && should.filter(child => matchesFilter(child, document)).length >= minimum_should_match;
  };
  const allowed = (request, document) => request.query.bool.filter.every(clause => matchesFilter(clause, document));
  const document = {'brand.raw': 'example24', archived: false, category: 'sample medicines', numericTokens: [], measurementTokens: []};
  for (const brand of ['3M', '1mg', 'Example24']) {
    const request = catalogSearchRequest({query: brand});
    assert.deepEqual(quantityGate(request).should[0], {term: {'brand.raw': brand.toLowerCase()}});
    assert.equal(allowed(request, {...document, 'brand.raw': brand.toLowerCase()}), true);
    assert.equal(allowed(request, {...document, 'brand.raw': `other ${brand.toLowerCase()}`}), false, 'a partial brand cannot bypass quantities');
  }
  const medicine = catalogSearchRequest({query: 'paracetmol 500mg'});
  assert.equal(allowed(medicine, {...document, numericTokens: ['500'], measurementTokens: ['500:mg']}), true);
  assert.equal(allowed(medicine, {...document, numericTokens: ['500', '650'], measurementTokens: ['650:mg']}), false, '500 tablets cannot make a 650mg medicine match 500mg');
  assert.equal(allowed(medicine, {...document, 'brand.raw': '1mg', numericTokens: ['650'], measurementTokens: ['650:mg']}), false);
  const filtered = catalogSearchRequest({query: 'Example24', brand: 'Other Brand', category: 'Sample medicines'});
  assert.equal(allowed(filtered, document), false, 'exact brand query still obeys a selected brand');
  const categoryFiltered = catalogSearchRequest({query: 'Example24', category: 'Other category'});
  assert.equal(allowed(categoryFiltered, document), false);
  assert.equal(allowed(catalogSearchRequest({query: 'Example24'}), {...document, archived: true}), false);
});

test('bad query sizes, control characters and pagination are rejected before HTTP requests', async () => {
  let calls = 0;
  const client = setup(async () => {calls += 1; return json(matches());});
  for (const options of [
    {query: 'x'.repeat(121)}, {query: 'sample\nmedicine'}, {query: null},
    {query: Array(18).fill('word').join(' ')}, {brand: 'b'.repeat(201)},
    {limit: 0}, {limit: 51}, {limit: '20'}, {offset: -1}, {offset: 1001},
  ]) await assert.rejects(client.search(options), error => error.status === 422);
  assert.equal(calls, 0);
});

test('bulk indexing projects only public fields and external revisions never enter document source', async () => {
  let recorded;
  const client = setup(async (url, options) => {
    recorded = {url, options};
    return json({errors: false, items: [{index: {_id: '1', status: 201}}, {delete: {_id: '2', status: 404, result: 'not_found'}}]});
  });
  assert.deepEqual(await client.upsertProducts([
    item(1, {_searchVersion: 7, profile: {name: 'not public'}, privateToken: 'private-value', phone: 'private-phone'}),
    {id: 2, archived: true, _searchVersion: 8},
  ]), {indexed: 1, deleted: 1, stale: 0});
  assert.equal(recorded.url, `https://search.example.test/${INDEX}/_bulk?refresh=wait_for`);
  assert.equal(recorded.options.headers['Content-Type'], 'application/x-ndjson');
  assert.equal(recorded.options.body.endsWith('\n'), true);
  const lines = recorded.options.body.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(lines[0], {index: {_id: '1', version: 7, version_type: 'external_gte'}});
  assert.deepEqual(lines[2], {delete: {_id: '2', version: 8, version_type: 'external_gte'}});
  assert.deepEqual(lines[1].numericTokens, ['500', '10']);
  assert.deepEqual(lines[1].measurementTokens, ['500:mg']);
  assert.equal(lines[1].brand, 'Example Brand');
  for (const field of ['profile', 'privateToken', 'phone', '_searchVersion']) assert.equal(field in lines[1], false);
  assert.equal(recorded.options.body.includes('private-value'), false);
});

test('explicit reindex bulk writes and final refresh stay scoped to the configured index', async () => {
  const calls = [];
  const client = setup(async (url, options) => {
    calls.push({url, method: options.method});
    return url.endsWith('/_refresh')
      ? json({_shards: {total: 2, successful: 1, failed: 0}})
      : json({errors: false, items: [{index: {_id: '1', status: 201}}]});
  });
  await client.upsertProducts([item(1, {_searchVersion: 1})], {refresh: false});
  await client.refresh();
  await client.upsertProducts([item(1, {_searchVersion: 2})]);
  assert.deepEqual(calls, [
    {url: `https://search.example.test/${INDEX}/_bulk?refresh=false`, method: 'POST'},
    {url: `https://search.example.test/${INDEX}/_refresh`, method: 'POST'},
    {url: `https://search.example.test/${INDEX}/_bulk?refresh=wait_for`, method: 'POST'},
  ]);
  await assert.rejects(client.upsertProducts([item()], {refresh: 'false'}), error => error.status === 422);
  assert.equal(calls.length, 3, 'invalid refresh options make no network request');
});

test('refresh failures and incomplete shard responses cannot be reported as a completed index refresh', async () => {
  for (const body of [{}, {_shards: {total: 2, successful: 1, failed: 1}}, {_shards: {total: 1, successful: 2, failed: 0}}]) {
    const client = setup(async () => json(body));
    await assert.rejects(client.refresh(), error => error.status === 503 && error.code === 'INCOMPLETE_REFRESH');
  }
  const client = setup(async () => {throw new Error('private-provider-url-and-key');});
  await assert.rejects(client.refresh(), error => error.status === 503 && !error.message.includes('private'));
});

test('bulk partial failures are rejected and only an external revision conflict is stale-success', async () => {
  const stale = setup(async () => json({errors: true, items: [{index: {_id: '1', status: 409, error: {type: 'version_conflict_engine_exception'}}}]}));
  assert.deepEqual(await stale.upsertProducts([item(1, {_searchVersion: 3})]), {indexed: 0, deleted: 0, stale: 1});
  await assert.rejects(stale.upsertProducts([item()]), error => error.code === 'BULK_ITEM_FAILURE');
  for (const body of [
    {errors: true, items: [{index: {status: 400, error: {type: 'mapper_parsing_exception', reason: 'secret provider detail'}}}]},
    {errors: true, items: [{index: {status: 409, error: {type: 'some_other_conflict'}}}]},
    {errors: false, items: []},
    {errors: false, items: [{index: {status: 201, _id: '2'}}]},
  ]) {
    const client = setup(async () => json(body));
    await assert.rejects(client.upsertProducts([item(1, {_searchVersion: 4})]), error => error.status === 503 && !error.message.includes('secret'));
  }
});

test('legacy integer search mappings omit fractional and absent prices without changing catalog money', async () => {
  let body;
  const client = setup(async (url, options) => {
    body = options.body;
    return json({errors: false, items: [{index: {_id: '1', status: 201}}]});
  });
  const product = item(1, {price: 12.34, old: null});
  await client.upsertProducts([product]);
  const document = JSON.parse(body.trim().split('\n')[1]);
  assert.equal(Object.hasOwn(document, 'price'), false);
  assert.equal(Object.hasOwn(document, 'old'), false);
  assert.equal(product.price, 12.34);
  assert.equal(product.old, null);
});

test('invalid indexing batches do not make partial outbound writes', async () => {
  let calls = 0;
  const client = setup(async () => {calls += 1; return json({});});
  for (const products of [[item(0)], [item(1, {_searchVersion: 0})], [item(1, {name: ''})], Array(501).fill(item()), null]) {
    await assert.rejects(client.upsertProducts(products), error => error.status === 422);
  }
  assert.deepEqual(await client.upsertProducts([]), {indexed: 0, deleted: 0, stale: 0});
  assert.equal(calls, 0);
});

test('search returns only product IDs, total and bounded public-name suggestions', async () => {
  let request;
  const client = setup(async (url, options) => {request = {url, options}; return json(matches([item(2), item(1)]));});
  assert.deepEqual(await client.search({query: 'paracetmaol'}), {ids: [2, 1], total: 2, suggestions: ['Sample paracetamol 500mg']});
  assert.equal(request.url, `https://search.example.test/${INDEX}/_search`);
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.credentials, 'omit');
  const vendorJson = setup(async () => json(matches(), 200, {'Content-Type': 'application/vnd.elasticsearch+json; compatible-with=9'}));
  assert.deepEqual((await vendorJson.search({query: 'sample'})).ids, [1]);
});

test('incomplete, malformed and mismatched search responses never become empty successful searches', async () => {
  for (const body of [
    {...matches(), timed_out: true}, {...matches(), _shards: {failed: 1}}, {},
    {hits: {total: {value: 10000, relation: 'gte'}, hits: []}},
    {hits: {total: {value: 1, relation: 'eq'}, hits: [{_id: '1 OR 1=1'}]}},
    {hits: {total: {value: 1, relation: 'eq'}, hits: [{_id: '1', _source: {id: 2}}]}},
    {hits: {total: {value: -1, relation: 'eq'}, hits: []}},
  ]) {
    const client = setup(async () => json(body));
    await assert.rejects(client.search({query: 'sample'}), error => error.status === 503);
  }
});

test('network failures, redirects and provider errors cannot disclose endpoint credentials', async () => {
  for (const fetchImpl of [
    async () => {throw new Error(`private endpoint https://private.test / key ${KEY}`);},
    async () => json({error: {reason: `provider private key ${KEY}`}}, 401),
    async () => new Response(`provider secret ${KEY}`, {status: 200, headers: {'Content-Type': 'text/html'}}),
    async () => new Response('{bad JSON', {headers: {'Content-Type': 'application/json'}}),
    async () => json(matches(), 200, {'Content-Length': String(2 * 1024 * 1024 + 1)}),
  ]) {
    const client = setup(fetchImpl);
    await assert.rejects(client.search({query: 'sample'}), error => error instanceof ElasticsearchError && !error.message.includes(KEY) && !error.message.includes('private.test'));
  }
});

test('request and response-body stalls have a bounded deadline even if fetch ignores abort', async () => {
  for (const fetchImpl of [
    () => new Promise(() => undefined),
    async () => new Response(new ReadableStream({start() {}}), {headers: {'Content-Type': 'application/json'}}),
  ]) {
    const client = createElasticsearch({url: 'https://search.example.test', apiKey: KEY, index: INDEX, fetchImpl, timeoutMs: 15});
    const started = Date.now();
    await assert.rejects(client.search({query: 'sample'}), error => error.code === 'TIMEOUT');
    assert.ok(Date.now() - started < 1000);
  }
});

test('native HTTP requests use index-scoped endpoints and round-trip search/bulk contracts', async t => {
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({path: req.url, method: req.method, authorization: req.headers.authorization, body: Buffer.concat(chunks).toString('utf8')});
    res.setHeader('Content-Type', 'application/json');
    if (req.url.endsWith('/_mapping')) res.end(JSON.stringify(mapping()));
    else if (req.url.includes('/_bulk')) res.end(JSON.stringify({errors: false, items: [{index: {_id: '1', status: 200}}]}));
    else res.end(JSON.stringify(matches()));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const client = createElasticsearch({url: `http://127.0.0.1:${server.address().port}`, apiKey: KEY, index: INDEX});
  assert.equal(client.configured, true);
  assert.deepEqual(await client.ensureIndex(), {created: false});
  assert.deepEqual(await client.upsertProducts([item(1, {_searchVersion: 1})]), {indexed: 1, deleted: 0, stale: 0});
  assert.deepEqual((await client.search({query: 'paracetmaol 500mg'})).ids, [1]);
  assert.deepEqual(requests.map(request => request.path), [`/${INDEX}/_mapping`, `/${INDEX}/_bulk?refresh=wait_for`, `/${INDEX}/_search`]);
  assert.equal(requests.every(request => request.authorization === `ApiKey ${KEY}`), true);
  assert.equal(JSON.parse(requests[2].body).query.bool.must[0].bool.should[0].multi_match.query, 'paracetmaol');
});
