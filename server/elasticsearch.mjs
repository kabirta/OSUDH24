import {HttpError} from './errors.mjs';

const SCHEMA_VERSION = 1;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_BULK_BYTES = 2 * 1024 * 1024;
const MAX_BATCH = 500;
const SEARCH_UNAVAILABLE = 'Product search is currently unavailable. Please browse the catalog or try again later.';
const FIELD_WEIGHTS = ['name^8', 'composition^7', 'brand^5', 'aliases^4', 'manufacturer^2', 'type', 'size', 'searchText'];
const DECIMAL_DIGIT = /\p{Nd}/u;

export class ElasticsearchError extends HttpError {
  constructor(code = 'UPSTREAM_FAILURE') {
    super(503, SEARCH_UNAVAILABLE);
    this.code = code;
  }
}

const unavailable = code => new ElasticsearchError(code);
const text = (value, maximum = 1000) => typeof value === 'string'
  ? value.normalize('NFKC').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maximum)
  : '';
const strings = (value, maximum = 20) => Array.isArray(value)
  ? [...new Set(value.filter(item => typeof item === 'string').map(item => text(item, 200)).filter(Boolean))].slice(0, maximum)
  : [];

export function catalogSearchCategory(value) {
  const category = text(value);
  return category.toLowerCase() === 'ayurveda & wellness' ? 'Skin & personal care' : category;
}

function canonicalNumber(value) {
  const [whole = '', decimal = ''] = value.split('.');
  const integer = whole.replace(/^0+(?=\d)/, '') || '0';
  const fraction = decimal.replace(/0+$/, '');
  return fraction ? `${integer}.${fraction}` : integer;
}

function decimalDigits(value) {
  return value.replace(/\p{Nd}/gu, digit => {
    let start = digit.codePointAt(0);
    const code = start;
    // Decimal-digit blocks contain consecutive 0–9 sequences; math styles can
    // place several such sequences next to each other.
    while (start > 0 && code - start < 100 && DECIMAL_DIGIT.test(String.fromCodePoint(start - 1))) start -= 1;
    return String((code - start) % 10);
  });
}

function numericTokens(value) {
  return [...new Set((decimalDigits(value).match(/\d+(?:\.\d+)?|\.\d+/g) || []).map(canonicalNumber))];
}

function measurementTokens(value) {
  const matches = decimalDigits(value).matchAll(/(\d+(?:\.\d+)?|\.\d+)\s*(mcg|µg|μg|ug|mg|kg|ml|iu|units?|g|l|%)(?=$|[^\p{L}])/giu);
  return [...new Set([...matches].map(match => {
    const unit = match[2].toLowerCase().replace(/^[µμu]g$/, 'mcg').replace(/^units?$/, 'unit');
    return `${canonicalNumber(match[1])}:${unit}`;
  }))];
}

function searchText(value) {
  return decimalDigits(value.normalize('NFKC')).replace(/[µμ]g/giu, 'mcg')
    .replace(/([\p{L}\p{M}])(?=\p{N})|(\p{N})(?=[\p{L}\p{M}])/gu, '$1$2 ');
}

function productId(value) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new HttpError(422, 'Enter a valid product identifier.');
  return value;
}

function publicDocument(product) {
  const id = productId(product?.id);
  const name = text(product.name);
  if (!name) throw new HttpError(422, 'Enter a product name before indexing.');
  const type = text(product.type) || text(product.category);
  const size = text(product.size);
  const composition = strings(product.composition);
  const aliases = strings(product.aliases);
  const brand = text(product.brand, 200);
  const manufacturer = text(product.manufacturer, 200);
  const all = [name, type, size, brand, manufacturer, ...composition, ...aliases].join(' ');
  const numbers = [name, size, ...composition].join(' ');
  return {
    id, name, type, category: catalogSearchCategory(type), size, brand, manufacturer, composition, aliases,
    ...(Number.isSafeInteger(product.price) && product.price >= 0 ? {price: product.price} : {}),
    ...(Number.isSafeInteger(product.old) && product.old >= 0 ? {old: product.old} : {}),
    archived: false,
    searchText: searchText(all),
    numericTokens: numericTokens(numbers),
    measurementTokens: measurementTokens(numbers),
  };
}

const textMapping = () => ({type: 'text', analyzer: 'catalog_text', fields: {raw: {type: 'keyword', normalizer: 'catalog_keyword', ignore_above: 1000}}});

export function catalogIndexDefinition() {
  return {
    settings: {
      analysis: {
        char_filter: {
          catalog_letter_number: {
            type: 'pattern_replace',
            pattern: '(?<=\\p{L})(?=\\p{N})|(?<=\\p{N})(?=\\p{L})',
            replacement: ' ',
          },
        },
        analyzer: {catalog_text: {type: 'custom', tokenizer: 'standard', char_filter: ['catalog_letter_number'], filter: ['lowercase', 'asciifolding']}},
        normalizer: {catalog_keyword: {type: 'custom', filter: ['lowercase']}},
      },
    },
    mappings: {
      dynamic: 'strict',
      _meta: {osudh24_catalog_schema: SCHEMA_VERSION},
      properties: {
        id: {type: 'long'}, name: textMapping(), type: textMapping(), size: textMapping(),
        brand: textMapping(), manufacturer: textMapping(), composition: textMapping(), aliases: textMapping(),
        category: {type: 'keyword', normalizer: 'catalog_keyword'},
        price: {type: 'long'}, old: {type: 'long'}, archived: {type: 'boolean'},
        searchText: {type: 'search_as_you_type', analyzer: 'catalog_text', max_shingle_size: 3},
        numericTokens: {type: 'keyword'}, measurementTokens: {type: 'keyword'},
      },
    },
  };
}

function queryValue(value, maximum, label) {
  if (typeof value !== 'string' || value.length > maximum || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
    throw new HttpError(422, `Enter a valid ${label}.`);
  }
  const normalized = value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (normalized.length > maximum) throw new HttpError(422, `Enter a valid ${label}.`);
  return normalized;
}

export function catalogSearchRequest({query = '', brand = '', category = '', limit = 20, offset = 0} = {}) {
  const q = queryValue(query, 120, 'search of up to 120 characters');
  const selectedBrand = queryValue(brand, 200, 'brand');
  const selectedCategory = catalogSearchCategory(queryValue(category, 200, 'category'));
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 || !Number.isSafeInteger(offset) || offset < 0 || offset > 1000) {
    throw new HttpError(422, 'Choose a valid search page.');
  }
  const normalized = searchText(q);
  const words = normalized.match(/[\p{L}\p{M}]+/gu) || [];
  if (words.length > 16) throw new HttpError(422, 'Enter up to 16 search terms.');
  const numeric = numericTokens(q);
  if (numeric.length > 16) throw new HttpError(422, 'Enter up to 16 numeric search terms.');
  const filter = [{term: {archived: false}}];
  if (selectedBrand) filter.push({term: {'brand.raw': selectedBrand.toLowerCase()}});
  if (selectedCategory) filter.push({term: {category: selectedCategory.toLowerCase()}});
  if (numeric.length) {
    const quantities = [
      ...numeric.map(token => ({term: {numericTokens: token}})),
      ...measurementTokens(q).map(token => ({term: {measurementTokens: token}})),
    ];
    // Complete brands such as 3M and 1mg contain digits unrelated to a dose.
    // Only an exact whole-brand match can bypass the strict quantity branch.
    filter.push({bool: {
      should: [{term: {'brand.raw': q.toLowerCase()}}, {bool: {filter: quantities}}],
      minimum_should_match: 1,
    }});
  }

  const must = words.map((word, index) => {
    const should = [{multi_match: {
      query: word, fields: FIELD_WEIGHTS, type: 'best_fields', operator: 'and',
      fuzziness: 'AUTO', prefix_length: 0, max_expansions: 25, fuzzy_transpositions: true,
    }}];
    if (index === words.length - 1 && word.length >= 2) should.push({multi_match: {
      query: word, fields: ['searchText', 'searchText._2gram', 'searchText._3gram'], type: 'bool_prefix', boost: 0.5,
    }});
    return {bool: {should, minimum_should_match: 1}};
  });
  const should = q ? [
    {term: {'name.raw': {value: q.toLowerCase(), boost: 20}}},
    {term: {'brand.raw': {value: q.toLowerCase(), boost: 12}}},
    {term: {'composition.raw': {value: q.toLowerCase(), boost: 14}}},
    {multi_match: {query: normalized, fields: ['name^8', 'composition^7', 'brand^4', 'aliases^3'], type: 'phrase', boost: 3}},
  ] : [];
  return {
    from: offset, size: limit, track_total_hits: true, _source: ['id', 'name'],
    sort: [{_score: 'desc'}, {id: 'asc'}],
    query: {bool: {filter, must: must.length ? must : [q && !numeric.length ? {match_none: {}} : {match_all: {}}], ...(should.length ? {should} : {})}},
  };
}

async function responseBody(response) {
  const mediaType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (mediaType !== 'application/json' && mediaType !== 'application/vnd.elasticsearch+json') throw unavailable('INVALID_RESPONSE');
  if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) throw unavailable('INVALID_RESPONSE');
  let body;
  if (response.body) {
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_RESPONSE_BYTES) {
          void reader.cancel().catch(() => undefined);
          throw unavailable('INVALID_RESPONSE');
        }
        chunks.push(value);
      }
    } finally {reader.releaseLock();}
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.byteLength;}
    body = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  } else {
    body = await response.text();
    if (Buffer.byteLength(body) > MAX_RESPONSE_BYTES) throw unavailable('INVALID_RESPONSE');
  }
  const value = JSON.parse(body);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw unavailable('INVALID_RESPONSE');
  return value;
}

export function createElasticsearch({
  url = process.env.ELASTICSEARCH_URL,
  apiKey = process.env.ELASTICSEARCH_API_KEY,
  index = process.env.ELASTICSEARCH_INDEX || `osudh24-products-${['production', 'preview'].includes(process.env.VERCEL_ENV) ? process.env.VERCEL_ENV : 'local'}-v1`,
  fetchImpl = globalThis.fetch,
  timeoutMs = 10_000,
} = {}) {
  let endpoint;
  try {
    const parsed = new URL(url);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    if ((parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback))
      || parsed.username || parsed.password || parsed.search || parsed.hash || !['', '/'].includes(parsed.pathname)) throw new Error();
    endpoint = parsed;
  } catch { /* Missing or invalid configuration leaves catalog browsing available. */ }
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  const validIndex = typeof index === 'string' && /^[a-z0-9][a-z0-9._-]{0,199}$/.test(index);
  const configured = !!endpoint && validIndex && /^[A-Za-z0-9+/_=-]{1,8192}$/.test(key);
  const deadline = Number.isInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= 15_000 ? timeoutMs : 10_000;
  let ensuring;
  const requireConfigured = () => {if (!configured) throw unavailable('NOT_CONFIGURED');};

  async function request(path, {method = 'GET', body, ndjson = false, accepted = [200, 201]} = {}) {
    requireConfigured();
    const controller = new AbortController();
    let timer;
    const expired = new Promise((_, reject) => {
      timer = setTimeout(() => {controller.abort(); reject(unavailable('TIMEOUT'));}, deadline);
    });
    try {
      const operation = (async () => {
        const response = await fetchImpl(new URL(path, endpoint).toString(), {
          method, signal: controller.signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
          headers: {Authorization: `ApiKey ${key}`, Accept: 'application/json', ...(body === undefined ? {} : {'Content-Type': ndjson ? 'application/x-ndjson' : 'application/json'})},
          ...(body === undefined ? {} : {body: ndjson ? body : JSON.stringify(body)}),
        });
        const data = await responseBody(response);
        if (!accepted.includes(response.status)) throw unavailable(response.status === 404 ? 'INDEX_NOT_FOUND' : 'UPSTREAM_FAILURE');
        return {status: response.status, data};
      })();
      return await Promise.race([operation, expired]);
    } catch (error) {
      if (error instanceof ElasticsearchError) throw error;
      throw unavailable('UPSTREAM_FAILURE');
    } finally {clearTimeout(timer);}
  }

  async function ensureIndex() {
    requireConfigured();
    if (ensuring) return ensuring;
    ensuring = (async () => {
      const existing = await request(`${index}/_mapping`, {accepted: [200, 404]});
      if (existing.status === 200) {
        const mappings = Object.values(existing.data);
        if (mappings.length !== 1 || mappings[0]?.mappings?._meta?.osudh24_catalog_schema !== SCHEMA_VERSION) throw unavailable('INDEX_SCHEMA_MISMATCH');
        return {created: false};
      }
      const created = await request(index, {method: 'PUT', body: catalogIndexDefinition(), accepted: [200, 201, 400]});
      if (created.status === 400) {
        if (created.data.error?.type !== 'resource_already_exists_exception') throw unavailable('INDEX_SETUP_FAILED');
        const winner = await request(`${index}/_mapping`);
        const mappings = Object.values(winner.data);
        if (mappings.length !== 1 || mappings[0]?.mappings?._meta?.osudh24_catalog_schema !== SCHEMA_VERSION) throw unavailable('INDEX_SCHEMA_MISMATCH');
        return {created: false};
      }
      if (created.data.acknowledged !== true) throw unavailable('INDEX_SETUP_FAILED');
      return {created: true};
    })();
    try {return await ensuring;} finally {ensuring = undefined;}
  }

  async function upsertProducts(products, {refresh = true} = {}) {
    requireConfigured();
    if (typeof refresh !== 'boolean') throw new HttpError(422, 'Choose a valid indexing refresh option.');
    if (!Array.isArray(products) || products.length > MAX_BATCH) throw new HttpError(422, `Index up to ${MAX_BATCH} products per batch.`);
    if (!products.length) return {indexed: 0, deleted: 0, stale: 0};
    const operations = products.map(product => {
      const id = productId(product?.id);
      const action = product.archived === true ? 'delete' : 'index';
      const metadata = {_id: String(id)};
      if (product._searchVersion !== undefined) {
        if (!Number.isSafeInteger(product._searchVersion) || product._searchVersion <= 0) throw new HttpError(422, 'Enter a valid product search revision.');
        metadata.version = product._searchVersion;
        metadata.version_type = 'external_gte';
      }
      return {id, action, version: product._searchVersion, lines: [JSON.stringify({[action]: metadata}), ...(action === 'index' ? [JSON.stringify(publicDocument(product))] : [])]};
    });
    const payload = operations.flatMap(operation => operation.lines).join('\n') + '\n';
    if (Buffer.byteLength(payload) > MAX_BULK_BYTES) throw new HttpError(422, 'This indexing batch is too large. Use smaller product batches.');
    const {data} = await request(`${index}/_bulk?refresh=${refresh ? 'wait_for' : 'false'}`, {method: 'POST', body: payload, ndjson: true});
    if (typeof data.errors !== 'boolean' || !Array.isArray(data.items) || data.items.length !== operations.length) throw unavailable('INVALID_BULK_RESPONSE');
    const counts = {indexed: 0, deleted: 0, stale: 0};
    for (let i = 0; i < operations.length; i += 1) {
      const operation = operations[i];
      const item = data.items[i]?.[operation.action];
      if (!item || !Number.isInteger(item.status) || (item._id !== undefined && String(item._id) !== String(operation.id))) throw unavailable('INVALID_BULK_RESPONSE');
      if (operation.version !== undefined && item.status === 409 && item.error?.type === 'version_conflict_engine_exception') {counts.stale += 1; continue;}
      if (operation.action === 'delete' && item.status === 404 && !item.error) {counts.deleted += 1; continue;}
      if (item.status < 200 || item.status >= 300 || item.error) throw unavailable('BULK_ITEM_FAILURE');
      counts[operation.action === 'index' ? 'indexed' : 'deleted'] += 1;
    }
    return counts;
  }

  async function refresh() {
    const {data} = await request(`${index}/_refresh`, {method: 'POST'});
    const shards = data._shards;
    if (!shards || !Number.isSafeInteger(shards.total) || shards.total < 0
      || !Number.isSafeInteger(shards.successful) || shards.successful < 0 || shards.successful > shards.total
      || shards.failed !== 0) throw unavailable('INCOMPLETE_REFRESH');
  }

  async function search(options) {
    const body = catalogSearchRequest(options);
    const {data} = await request(`${index}/_search`, {method: 'POST', body});
    if (data.timed_out === true || (data._shards?.failed || 0) > 0) throw unavailable('INCOMPLETE_SEARCH');
    const hits = data.hits?.hits;
    const total = typeof data.hits?.total === 'number' ? data.hits.total : data.hits?.total?.value;
    if (!Array.isArray(hits) || hits.length > body.size || !Number.isSafeInteger(total) || total < 0
      || (data.hits?.total?.relation !== undefined && data.hits.total.relation !== 'eq')) throw unavailable('INVALID_SEARCH_RESPONSE');
    const ids = [], suggestions = [];
    for (const hit of hits) {
      if (!/^[1-9][0-9]{0,15}$/.test(String(hit?._id))) throw unavailable('INVALID_SEARCH_RESPONSE');
      const id = Number(hit._id);
      if (!Number.isSafeInteger(id) || (hit._source?.id !== undefined && hit._source.id !== id)) throw unavailable('INVALID_SEARCH_RESPONSE');
      if (!ids.includes(id)) ids.push(id);
      const name = text(hit._source?.name, 1000);
      if (name && name.length <= 120 && suggestions.length < 5 && !suggestions.some(value => value.toLowerCase() === name.toLowerCase())) suggestions.push(name);
    }
    return {ids, total, suggestions};
  }

  return {
    configured,
    index: validIndex ? index : null,
    identity: configured ? `${endpoint.origin}/${index}` : null,
    ensureIndex, upsertProducts, refresh, search,
    close() {},
  };
}
