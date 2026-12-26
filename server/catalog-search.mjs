import {createHash} from 'node:crypto';
import {HttpError} from './errors.mjs';
import {catalogSearchCategory} from './elasticsearch.mjs';

const SEARCH_UNAVAILABLE = 'Product search is currently unavailable. Please browse the catalog or try again later.';
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;
const BATCH_SIZE = 100;
const PUBLIC_INDEX_FIELDS = ['name', 'type', 'size', 'price', 'old', 'brand', 'manufacturer', 'composition', 'aliases'];
const unavailable = () => new HttpError(503, SEARCH_UNAVAILABLE);
const normalized = value => value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
const folded = value => normalized(value).toLocaleLowerCase('en-US');

function queryText(value, maximum, label) {
  if (typeof value !== 'string' || value.length > maximum || CONTROL_CHARACTERS.test(value)) {
    throw new HttpError(422, `Enter a valid ${label} of up to ${maximum} characters.`);
  }
  return normalized(value);
}

function searchOptions({query = '', brand = '', category = '', limit = 20, offset = 0} = {}) {
  const options = {
    query: queryText(query, 120, 'search'),
    brand: queryText(brand, 120, 'brand'),
    category: queryText(category, 100, 'category'),
    limit, offset,
  };
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 || !Number.isSafeInteger(offset) || offset < 0 || offset > 1000) {
    throw new HttpError(422, 'Choose a valid search page.');
  }
  options.category = folded(options.category) === 'all' ? '' : catalogSearchCategory(options.category);
  return options;
}

export function parseSearchParams(params) {
  if (!(params instanceof URLSearchParams)) throw new HttpError(422, 'Enter valid search parameters.');
  const allowed = new Set(['q', 'brand', 'category', 'limit', 'offset']);
  for (const key of params.keys()) {
    if (!allowed.has(key) || params.getAll(key).length !== 1) throw new HttpError(422, 'Enter valid search parameters once each.');
  }
  const pageValue = (key, fallback) => {
    const value = params.get(key);
    if (value === null) return fallback;
    if (!/^(?:0|[1-9]\d*)$/.test(value)) throw new HttpError(422, 'Choose a valid search page.');
    return Number(value);
  };
  return searchOptions({
    query: params.get('q') ?? '', brand: params.get('brand') ?? '', category: params.get('category') ?? '',
    limit: pageValue('limit', 20), offset: pageValue('offset', 0),
  });
}

function validId(id) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(422, 'Enter a valid product identifier.');
  return id;
}

function readProduct(row) {
  const product = JSON.parse(row.data);
  if (!product || typeof product !== 'object' || Array.isArray(product)) throw new Error('Invalid catalog record.');
  return {...product, id: Number(row.id)};
}

function matches(product, {brand, category}) {
  return !product.archived
    && (!brand || (typeof product.brand === 'string' && folded(product.brand) === folded(brand)))
    && (!category || (typeof product.type === 'string' && folded(catalogSearchCategory(product.type)) === folded(category)));
}

/** The database owns product details and revision history; Elasticsearch owns ranking only. */
export async function createCatalogSearch({db, engine}) {
  await db.transaction(async tx => {
    await tx.exec(`
      CREATE TABLE IF NOT EXISTS catalog_search_documents (
        product_id INTEGER PRIMARY KEY, revision INTEGER NOT NULL CHECK(revision > 0),
        pending INTEGER NOT NULL CHECK(pending IN (0,1))
      );
      CREATE TABLE IF NOT EXISTS catalog_search_indexes (index_key TEXT PRIMARY KEY);
    `);
  });
  const indexKey = engine?.configured && typeof engine.identity === 'string' && engine.identity
    ? createHash('sha256').update(engine.identity).digest('hex') : null;
  let preparing;

  // Called by the admin writer in the same transaction as its product update.
  // Keep this database-only so an unavailable search provider cannot lose a write.
  async function queueProduct(id, tx = db) {
    validId(id);
    await tx.prepare(`INSERT INTO catalog_search_documents(product_id,revision,pending) VALUES (?,1,1)
      ON CONFLICT(product_id) DO UPDATE SET revision = catalog_search_documents.revision + 1, pending = 1`).run(id);
  }

  async function queueAll(tx) {
    await tx.prepare(`INSERT INTO catalog_search_documents(product_id,revision,pending)
      SELECT id,1,1 FROM products WHERE 1 = 1
      ON CONFLICT(product_id) DO UPDATE SET revision = catalog_search_documents.revision + 1, pending = 1`).run();
    // Retain missing products as versioned tombstones as well as existing rows.
    await tx.prepare(`UPDATE catalog_search_documents SET revision = revision + 1, pending = 1
      WHERE NOT EXISTS (SELECT 1 FROM products WHERE products.id = catalog_search_documents.product_id)`).run();
    return Number((await tx.prepare('SELECT COUNT(*) AS count FROM catalog_search_documents').get()).count);
  }

  function requireEngine() {
    if (!indexKey) throw unavailable();
  }

  async function prepareIndex() {
    requireEngine();
    if (preparing) return preparing;
    preparing = (async () => {
      // The network request deliberately finishes before the database transaction.
      const state = await engine.ensureIndex();
      return db.transaction(async tx => {
        const known = await tx.prepare('SELECT index_key FROM catalog_search_indexes WHERE index_key = ?').get(indexKey);
        let queued = null;
        if (!known || state?.created === true) queued = await queueAll(tx);
        await tx.prepare('INSERT OR IGNORE INTO catalog_search_indexes(index_key) VALUES (?)').run(indexKey);
        return {queued};
      });
    })();
    try {return await preparing;} finally {preparing = undefined;}
  }

  async function flushBatch() {
    const rows = await db.prepare(`SELECT d.product_id AS id,d.revision,p.data
      FROM catalog_search_documents d LEFT JOIN products p ON p.id = d.product_id
      WHERE d.pending = 1 ORDER BY d.product_id LIMIT ?`).all(BATCH_SIZE);
    if (!rows.length) return {processed: 0, indexed: 0, deleted: 0, stale: 0};
    const documents = rows.map(row => {
      const product = row.data ? readProduct(row) : null;
      const document = {id: Number(row.id), archived: !product || !!product.archived, _searchVersion: Number(row.revision)};
      if (product && !document.archived) for (const field of PUBLIC_INDEX_FIELDS) document[field] = product[field];
      return document;
    });
    // An all-or-retry batch: failed/partial provider writes stay pending. External
    // versions make retries safe, and the revision check preserves newer edits.
    const counts = await engine.upsertProducts(documents);
    await db.transaction(async tx => {
      const acknowledge = tx.prepare('UPDATE catalog_search_documents SET pending = 0 WHERE product_id = ? AND revision = ?');
      for (const row of rows) await acknowledge.run(row.id, row.revision);
    });
    return {processed: rows.length, indexed: counts?.indexed || 0, deleted: counts?.deleted || 0, stale: counts?.stale || 0};
  }

  async function catalogProducts() {
    return (await db.prepare('SELECT id,data FROM products ORDER BY id').all()).map(readProduct);
  }

  async function search(input = {}) {
    const options = searchOptions(input);
    if (!options.query) {
      const products = (await catalogProducts()).filter(product => matches(product, options));
      return {...options, products: products.slice(options.offset, options.offset + options.limit), total: products.length, engine: 'catalog', suggestions: []};
    }
    try {
      await prepareIndex();
      await flushBatch();
      const result = await engine.search(options);
      if (!Array.isArray(result?.ids) || result.ids.length > options.limit
        || !Number.isSafeInteger(result.total) || result.total < 0
        || result.ids.some(id => !Number.isSafeInteger(id) || id <= 0)
        || new Set(result.ids).size !== result.ids.length) throw unavailable();
      const rows = result.ids.length ? await db.prepare(`SELECT id,data FROM products WHERE id IN (${result.ids.map(() => '?').join(',')})`).all(...result.ids) : [];
      const byId = new Map(rows.map(row => [Number(row.id), readProduct(row)]));
      const products = result.ids.map(id => byId.get(id)).filter(product => product && matches(product, options));
      const names = new Map(products.filter(product => typeof product.name === 'string').map(product => [folded(product.name), product.name]));
      const suggestions = [];
      for (const suggestion of Array.isArray(result.suggestions) ? result.suggestions.slice(0, 5) : []) {
        if (typeof suggestion !== 'string' || suggestion.length > 120 || CONTROL_CHARACTERS.test(suggestion)) continue;
        const name = names.get(folded(suggestion));
        if (name && !suggestions.includes(name)) suggestions.push(name);
      }
      return {...options, products, total: Math.max(0, result.total - (result.ids.length - products.length)), engine: 'elasticsearch', suggestions};
    } catch (error) {
      if (error instanceof HttpError && error.status === 422) throw error;
      throw unavailable();
    }
  }

  async function brands() {
    const grouped = new Map();
    for (const product of await catalogProducts()) {
      if (product.archived || typeof product.brand !== 'string' || CONTROL_CHARACTERS.test(product.brand)) continue;
      const name = normalized(product.brand);
      if (!name || name.length > 120) continue;
      const key = folded(name);
      const entry = grouped.get(key) || {name, count: 0};
      entry.count += 1;
      grouped.set(key, entry);
    }
    return {brands: [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', {sensitivity: 'base'}) || a.name.localeCompare(b.name, 'en'))};
  }

  async function reindex({maxBatches = 1000} = {}) {
    if (!Number.isSafeInteger(maxBatches) || maxBatches < 1 || maxBatches > 100000) throw new HttpError(422, 'Choose between 1 and 100000 indexing batches.');
    try {
      const prepared = await prepareIndex();
      const queued = prepared.queued ?? await db.transaction(queueAll);
      const summary = {queued, processed: 0, indexed: 0, deleted: 0, stale: 0, batches: 0};
      while (summary.batches < maxBatches) {
        const batch = await flushBatch();
        if (!batch.processed) break;
        summary.batches += 1;
        for (const key of ['processed', 'indexed', 'deleted', 'stale']) summary[key] += batch[key];
      }
      const pending = Number((await db.prepare('SELECT COUNT(*) AS count FROM catalog_search_documents WHERE pending = 1').get()).count);
      return {...summary, pending, complete: pending === 0};
    } catch (error) {
      if (error instanceof HttpError && error.status === 422) throw error;
      throw unavailable();
    }
  }

  return {queueProduct, search, brands, reindex};
}
