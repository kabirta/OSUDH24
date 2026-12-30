import {createHash} from 'node:crypto';
import {HttpError} from './errors.mjs';
import {catalogSearchCategory} from './elasticsearch.mjs';
import {activeCatalogSql, catalogJsonText, validMoney} from './imported-catalog.mjs';

const SEARCH_UNAVAILABLE = 'Product search is currently unavailable. Please browse the catalog or try again later.';
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;
const BATCH_SIZE = 100;
const PUBLIC_INDEX_FIELDS = ['name', 'type', 'size', 'price', 'old', 'brand', 'manufacturer', 'composition', 'aliases'];
const BROWSE_SORTS = new Set(['relevance', 'price-asc', 'price-desc', 'name-asc', 'discount-desc']);
const BROWSE_ONLY_MESSAGE = 'Clear your search to use price, sorting or availability filters.';
const unavailable = () => new HttpError(503, SEARCH_UNAVAILABLE);
const normalized = value => value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
const folded = value => normalized(value).toLocaleLowerCase('en-US');

function queryText(value, maximum, label) {
  if (typeof value !== 'string' || value.length > maximum || CONTROL_CHARACTERS.test(value)) {
    throw new HttpError(422, `Enter a valid ${label} of up to ${maximum} characters.`);
  }
  return normalized(value);
}

function searchOptions({query = '', brand = '', category = '', limit = 20, offset = 0, sort = 'relevance', minPrice, maxPrice, availability = 'all'} = {}) {
  const options = {
    query: queryText(query, 120, 'search'),
    brand: queryText(brand, 120, 'brand'),
    category: queryText(category, 100, 'category'),
    limit, offset,
  };
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 || !Number.isSafeInteger(offset) || offset < 0 || offset > (options.query ? 1000 : 1_000_000)) {
    throw new HttpError(422, 'Choose a valid search page.');
  }
  options.category = folded(options.category) === 'all' ? '' : catalogSearchCategory(options.category);
  if (!BROWSE_SORTS.has(sort) || !['all', 'orderable'].includes(availability)) throw new HttpError(422, 'Choose valid catalog filters.');
  if ((minPrice !== undefined && !validMoney(minPrice)) || (maxPrice !== undefined && !validMoney(maxPrice))
    || (minPrice !== undefined && maxPrice !== undefined && Math.round(minPrice * 100) > Math.round(maxPrice * 100))) throw new HttpError(422, 'Enter a valid price range.');
  // Keep default requests and their response envelopes compatible. These browse
  // controls deliberately do not use the current text-search index's prices.
  if (sort !== 'relevance') options.sort = sort;
  if (minPrice !== undefined) options.minPrice = Math.round(minPrice * 100) / 100;
  if (maxPrice !== undefined) options.maxPrice = Math.round(maxPrice * 100) / 100;
  if (availability !== 'all') options.availability = availability;
  if (options.query && (sort !== 'relevance' || minPrice !== undefined || maxPrice !== undefined || availability !== 'all')) {
    throw new HttpError(422, BROWSE_ONLY_MESSAGE);
  }
  return options;
}

export function parseSearchParams(params) {
  if (!(params instanceof URLSearchParams)) throw new HttpError(422, 'Enter valid search parameters.');
  const allowed = new Set(['q', 'brand', 'category', 'limit', 'offset', 'sort', 'minPrice', 'maxPrice', 'availability']);
  for (const key of params.keys()) {
    if (!allowed.has(key) || params.getAll(key).length !== 1) throw new HttpError(422, 'Enter valid search parameters once each.');
  }
  const pageValue = (key, fallback) => {
    const value = params.get(key);
    if (value === null) return fallback;
    if (!/^(?:0|[1-9]\d*)$/.test(value)) throw new HttpError(422, 'Choose a valid search page.');
    return Number(value);
  };
  const priceValue = key => {
    const value = params.get(key);
    if (value === null) return undefined;
    if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(value)) throw new HttpError(422, 'Enter a valid price range.');
    return Number(value);
  };
  return searchOptions({
    query: params.get('q') ?? '', brand: params.get('brand') ?? '', category: params.get('category') ?? '',
    limit: pageValue('limit', 20), offset: pageValue('offset', 0),
    sort: params.get('sort') ?? 'relevance', minPrice: priceValue('minPrice'), maxPrice: priceValue('maxPrice'),
    availability: params.get('availability') ?? 'all',
  });
}

export function parseBrandParams(params) {
  if (!(params instanceof URLSearchParams)) throw new HttpError(422, 'Enter valid brand parameters.');
  for (const key of params.keys()) if (!['q', 'limit', 'offset'].includes(key) || params.getAll(key).length !== 1) throw new HttpError(422, 'Enter valid brand parameters once each.');
  const number = (key, fallback) => {
    const value = params.get(key);
    if (value === null) return fallback;
    if (!/^(?:0|[1-9]\d*)$/.test(value)) throw new HttpError(422, 'Choose a valid brand page.');
    return Number(value);
  };
  return {query: params.get('q') ?? '', limit: number('limit', 200), offset: number('offset', 0)};
}

function normalizedSql(expression) {
  // Input writers normalize whitespace; this also supports older catalog rows.
  let result = `TRIM(COALESCE(${expression},''))`;
  for (let index = 0; index < 10; index += 1) result = `REPLACE(${result},'  ',' ')`;
  return result;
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

export async function acknowledgeCatalogRows(db, rows) {
  if (!rows.length) return;
  await db.transaction(async tx => {
    if (tx.dialect === 'postgres') {
      await tx.prepare(`UPDATE catalog_search_documents AS documents SET pending = 0
        FROM jsonb_to_recordset(?::jsonb) AS receipts(product_id INTEGER,revision INTEGER)
        WHERE documents.product_id = receipts.product_id AND documents.revision = receipts.revision`)
        .run(JSON.stringify(rows.map(row => ({product_id: Number(row.id), revision: Number(row.revision)}))));
      return;
    }
    const acknowledge = tx.prepare('UPDATE catalog_search_documents SET pending = 0 WHERE product_id = ? AND revision = ?');
    for (const row of rows) await acknowledge.run(row.id, row.revision);
  });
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

  async function flushBatch({refresh = true, afterId = 0, deferAcknowledgement = false, batchSize = BATCH_SIZE} = {}) {
    const rows = await db.prepare(`SELECT d.product_id AS id,d.revision,p.data
      FROM catalog_search_documents d LEFT JOIN products p ON p.id = d.product_id
      WHERE d.pending = 1 AND d.product_id > ? ORDER BY d.product_id LIMIT ?`).all(afterId, batchSize);
    if (!rows.length) return {processed: 0, indexed: 0, deleted: 0, stale: 0};
    const documents = rows.map(row => {
      const product = row.data ? readProduct(row) : null;
      const document = {id: Number(row.id), archived: !product || !!product.archived, _searchVersion: Number(row.revision)};
      if (product && !document.archived) for (const field of PUBLIC_INDEX_FIELDS) document[field] = product[field];
      return document;
    });
    // An all-or-retry batch: failed/partial provider writes stay pending. External
    // versions make retries safe, and the revision check preserves newer edits.
    const counts = await engine.upsertProducts(documents, {refresh});
    if (!deferAcknowledgement) await acknowledgeCatalogRows(db, rows);
    return {processed: rows.length, indexed: counts?.indexed || 0, deleted: counts?.deleted || 0, stale: counts?.stale || 0,
      ...(deferAcknowledgement ? {receipts: rows.map(row => ({id: row.id, revision: row.revision})), lastId: Number(rows.at(-1).id)} : {})};
  }

  function rawCatalogMoney(field) {
    return db.dialect === 'postgres'
      ? `CASE WHEN jsonb_typeof(data::jsonb -> '${field}') = 'number' THEN (data::jsonb ->> '${field}')::numeric END`
      : `CASE WHEN json_type(data, '$.${field}') IN ('integer','real') THEN json_extract(data, '$.${field}') END`;
  }

  function roundedCatalogMoney(value) {
    return `(CASE WHEN (${value}) BETWEEN 0 AND 10000000
      AND ABS((${value}) * 100 - ROUND((${value}) * 100)) < 0.000001
      THEN ROUND((${value}) * 100) / 100.0 END)`;
  }

  function browseWhere({brand, category}) {
    const clauses = [activeCatalogSql(db)];
    const values = [];
    if (brand) {clauses.push(`LOWER(${normalizedSql(catalogJsonText(db, 'brand'))}) = ?`); values.push(folded(brand));}
    if (category) {
      const type = normalizedSql(catalogJsonText(db, 'type'));
      clauses.push(`LOWER(CASE WHEN LOWER(${type}) = 'ayurveda & wellness' THEN 'Skin & personal care' ELSE ${type} END) = ?`);
      values.push(folded(category));
    }
    return {where: clauses.join(' AND '), values};
  }

  function browseOrder(sort = 'relevance') {
    if (sort === 'name-asc') {
      const name = normalizedSql(catalogJsonText(db, 'name'));
      return `LOWER(${name}),${name},id`;
    }
    return 'id';
  }

  function pricedBrowse(options) {
    const base = browseWhere({brand: options.brand, category: options.category});
    const needsMrp = options.sort === 'discount-desc' || options.availability === 'orderable';
    const needsName = options.sort === 'name-asc';
    const amounts = ['id', `${rawCatalogMoney('price')} AS catalog_raw_price`];
    const prices = ['id', `${roundedCatalogMoney('catalog_raw_price')} AS catalog_price`];
    const selected = ['id', 'catalog_price'];
    if (needsMrp) {
      amounts.push(`${rawCatalogMoney('old')} AS catalog_raw_mrp`);
      prices.push(`${roundedCatalogMoney('catalog_raw_mrp')} AS catalog_mrp`);
      selected.push('catalog_mrp');
    }
    if (needsName) {
      amounts.push(`${normalizedSql(catalogJsonText(db, 'name'))} AS catalog_name`);
      prices.push('catalog_name'); selected.push('catalog_name');
    }
    if (options.availability === 'orderable') {
      amounts.push(`COALESCE(${catalogJsonText(db, 'orderable')},'true') AS catalog_orderable`);
      prices.push('catalog_orderable');
    }
    // Materialize only ids and small scalar fields, never whole product JSON.
    // This prevents PostgreSQL from expanding repeated JSON/numeric expressions
    // into every discount comparison and fetches product data only after LIMIT.
    const cte = `WITH catalog_amounts AS MATERIALIZED (
      SELECT ${amounts.join(',')} FROM products WHERE ${base.where}
    ), catalog_prices AS MATERIALIZED (
      SELECT ${prices.join(',')} FROM catalog_amounts
    )`;
    const clauses = [], values = [...base.values];
    if (options.minPrice !== undefined) {clauses.push('catalog_price >= ?'); values.push(options.minPrice);}
    if (options.maxPrice !== undefined) {clauses.push('catalog_price <= ?'); values.push(options.maxPrice);}
    if (options.availability === 'orderable') clauses.push("catalog_orderable NOT IN ('false','0') AND catalog_price IS NOT NULL AND catalog_mrp > 0 AND catalog_mrp >= catalog_price");
    const where = clauses.length ? clauses.join(' AND ') : '1 = 1';
    let order = 'id';
    if (options.sort === 'price-asc' || options.sort === 'price-desc') {
      order = `CASE WHEN catalog_price IS NULL THEN 1 ELSE 0 END,catalog_price ${options.sort === 'price-asc' ? 'ASC' : 'DESC'},id`;
    } else if (options.sort === 'name-asc') order = 'LOWER(catalog_name),catalog_name,id';
    else if (options.sort === 'discount-desc') {
      const discount = `(CASE WHEN catalog_price IS NULL OR catalog_mrp IS NULL OR catalog_mrp <= 0 THEN NULL
        WHEN ROUND(catalog_price * 100) >= ROUND(catalog_mrp * 100) THEN 0
        ELSE (ROUND(catalog_mrp * 100) - ROUND(catalog_price * 100)) * 100.0 / ROUND(catalog_mrp * 100) END)`;
      order = `CASE WHEN ${discount} IS NULL THEN 1 ELSE 0 END,${discount} DESC,id`;
    }
    return {
      rows: `${cte}, catalog_page AS (
        SELECT ${selected.join(',')} FROM catalog_prices WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?
      ) SELECT id,data FROM catalog_page JOIN products USING(id) ORDER BY ${order}`,
      count: clauses.length ? `${cte} SELECT COUNT(*) AS count FROM catalog_prices WHERE ${where}`
        : `SELECT COUNT(*) AS count FROM products WHERE ${base.where}`,
      values,
      countValues: clauses.length ? values : base.values,
    };
  }

  async function search(input = {}) {
    const options = searchOptions(input);
    if (!options.query) {
      if (['price-asc', 'price-desc', 'discount-desc'].includes(options.sort) || options.minPrice !== undefined
        || options.maxPrice !== undefined || options.availability === 'orderable') {
        const sql = pricedBrowse(options);
        const rows = await db.prepare(sql.rows).all(...sql.values, options.limit, options.offset);
        const count = await db.prepare(sql.count).get(...sql.countValues);
        return {...options, products: rows.map(readProduct), total: Number(count.count), engine: 'catalog', suggestions: []};
      }
      const {where, values} = browseWhere(options);
      const rows = await db.prepare(`SELECT id,data FROM products WHERE ${where} ORDER BY ${browseOrder(options.sort)} LIMIT ? OFFSET ?`).all(...values, options.limit, options.offset);
      const count = await db.prepare(`SELECT COUNT(*) AS count FROM products WHERE ${where}`).get(...values);
      return {...options, products: rows.map(readProduct), total: Number(count.count), engine: 'catalog', suggestions: []};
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

  async function brands({query = '', limit = 200, offset = 0} = {}) {
    const q = folded(queryText(query, 120, 'brand search'));
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200 || !Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) throw new HttpError(422, 'Choose a valid brand page.');
    const name = normalizedSql(catalogJsonText(db, 'brand'));
    const contains = db.dialect === 'postgres' ? `STRPOS(LOWER(${name}),?) > 0` : `INSTR(LOWER(${name}),?) > 0`;
    const where = `${activeCatalogSql(db)} AND LENGTH(${name}) BETWEEN 1 AND 120${q ? ` AND ${contains}` : ''}`;
    const values = q ? [q] : [];
    const grouped = `SELECT MIN(${name}) AS name,COUNT(*) AS count FROM products WHERE ${where} GROUP BY LOWER(${name})`;
    const total = await db.prepare(`SELECT COUNT(*) AS count FROM (${grouped}) AS catalog_brands`).get(...values);
    const rows = await db.prepare(`SELECT name,count FROM (${grouped}) AS catalog_brands ORDER BY LOWER(name),name LIMIT ? OFFSET ?`).all(...values, limit, offset);
    return {brands: rows.map(row => ({name: row.name, count: Number(row.count)})), total: Number(total.count), limit, offset};
  }

  async function reindex({maxBatches = 1000, batchSize = BATCH_SIZE, pendingOnly = false} = {}) {
    if (!Number.isSafeInteger(maxBatches) || maxBatches < 1 || maxBatches > 100000) throw new HttpError(422, 'Choose between 1 and 100000 indexing batches.');
    if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 500) throw new HttpError(422, 'Choose between 1 and 500 products per indexing batch.');
    try {
      const prepared = await prepareIndex();
      const queued = prepared.queued ?? (pendingOnly
        ? Number((await db.prepare('SELECT COUNT(*) AS count FROM catalog_search_documents WHERE pending = 1').get()).count)
        : await db.transaction(queueAll));
      const summary = {queued, processed: 0, indexed: 0, deleted: 0, stale: 0, batches: 0};
      const receipts = [];
      let afterId = 0;
      while (summary.batches < maxBatches) {
        const batch = await flushBatch({refresh: false, afterId, deferAcknowledgement: true, batchSize});
        if (!batch.processed) break;
        receipts.push(batch.receipts);
        afterId = batch.lastId;
        summary.batches += 1;
        for (const key of ['processed', 'indexed', 'deleted', 'stale']) summary[key] += batch[key];
      }
      // Bulk writes are durable before becoming searchable. Keep their outbox
      // receipts pending until the single index-scoped refresh succeeds.
      await engine.refresh();
      for (const batch of receipts) await acknowledgeCatalogRows(db, batch);
      const pending = Number((await db.prepare('SELECT COUNT(*) AS count FROM catalog_search_documents WHERE pending = 1').get()).count);
      return {...summary, pending, complete: pending === 0};
    } catch (error) {
      if (error instanceof HttpError && error.status === 422) throw error;
      throw unavailable();
    }
  }

  return {queueProduct, search, brands, reindex};
}
