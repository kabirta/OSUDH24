import {DatabaseSync, backup} from 'node:sqlite';
import {createReadStream} from 'node:fs';
import {mkdir, chmod, realpath, statfs, writeFile, rename} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {dirname, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openStorage} from '../server/storage.mjs';
import {initializeImportedCatalog} from '../server/imported-catalog.mjs';
import {createCatalogSearch} from '../server/catalog-search.mjs';
import {importedProduct, tataIdentity, verifiedArchiveImage} from '../server/tata-catalog-import.mjs';

const PROJECT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const same = (left, right) => canonical(left) === canonical(right);
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
async function* jsonLines(path) {
  const stream = createReadStream(path, {encoding: 'utf8'});
  const lines = createInterface({input: stream, crlfDelay: Infinity});
  try {for await (const line of lines) if (line.trim()) yield JSON.parse(line);}
  finally {lines.close(); stream.destroy();}
}
const hasTable = (db, name) => !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name);

function inspectTarget(path, sourceKeys = null) {
  const db = new DatabaseSync(path, {readOnly: true});
  try {
    for (const table of ['products', 'users', 'sessions', 'orders', 'cart']) if (!hasTable(db, table)) throw new Error('Target is not an existing Osudh24 SQLite database');
    if (hasTable(db, 'catalog_import_images')) {
      const primary = db.prepare('PRAGMA table_info(catalog_import_images)').all().filter(field => field.pk).sort((a, b) => a.pk - b.pk).map(field => field.name);
      if (!same(primary, ['product_id', 'image_id'])) throw new Error('Catalog image schema needs review before import');
    }
    const sourceTable = hasTable(db, 'catalog_import_sources');
    const selected = sourceKeys ? ` WHERE source_key IN (${sourceKeys.map(() => '?').join(',')})` : '';
    const sources = sourceTable ? db.prepare(`SELECT * FROM catalog_import_sources${selected}`).all(...(sourceKeys || [])) : [];
    const ids = sources.map(row => Number(row.product_id));
    const productFilter = sourceKeys && sourceTable ? ` WHERE id NOT IN (SELECT product_id FROM catalog_import_sources)${ids.length ? ` OR id IN (${ids.map(() => '?').join(',')})` : ''}` : '';
    const products = new Map(db.prepare(`SELECT id,data FROM products${productFilter}`).all(...(sourceKeys && sourceTable ? ids : [])).map(row => [Number(row.id), JSON.parse(row.data)]));
    const images = new Map();
    if (hasTable(db, 'catalog_import_images') && (!sourceKeys || ids.length)) for (const row of db.prepare(`SELECT * FROM catalog_import_images${sourceKeys ? ` WHERE product_id IN (${ids.map(() => '?').join(',')})` : ''} ORDER BY product_id,position`).all(...(sourceKeys ? ids : []))) {
      const list = images.get(Number(row.product_id)) || [];
      list.push({id: row.image_id, relative: row.relative_path, mime: row.mime, size: Number(row.size), sha256: row.sha256, alt: row.alt});
      images.set(Number(row.product_id), list);
    }
    const counts = Object.fromEntries(['users', 'sessions', 'orders', 'cart'].map(table => [table, Number(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count)]));
    return {products, sources: new Map(sources.map(row => [row.source_key, row])), images, counts,
      totalProducts: Number(db.prepare('SELECT COUNT(*) AS n FROM products').get().n),
      totalSources: sourceTable ? Number(db.prepare('SELECT COUNT(*) AS n FROM catalog_import_sources').get().n) : 0,
      maximumId: Number(db.prepare('SELECT COALESCE(MAX(id),0) AS n FROM products').get().n)};
  } finally {db.close();}
}

function readFacts(path, limit, sourceKeys = null) {
  const db = new DatabaseSync(path, {readOnly: true});
  try {
    db.exec('BEGIN');
    const statuses = Object.fromEntries(db.prepare('SELECT status,COUNT(*) AS count FROM products GROUP BY status').all().map(row => [row.status, Number(row.count)]));
    const facts = [];
    const keyFilter = sourceKeys ? ` AND ('tata1mg:' || category || ':' || source_id) IN (${sourceKeys.map(() => '?').join(',')})` : '';
    const rows = db.prepare(`SELECT source_url,source_id,category,record_json FROM products WHERE status='matched'${keyFilter} ORDER BY sequence LIMIT ?`).all(...(sourceKeys || []), limit || -1);
    for (const row of rows) {
      const record = JSON.parse(row.record_json);
      if (row.source_url !== record.sourceUrl || String(row.source_id) !== String(record.sourceProductId) || row.category !== record.category) throw new Error('Collected record identity disagrees with metadata ledger');
      facts.push(record);
    }
    db.exec('COMMIT');
    return {facts, statuses};
  } finally {db.close();}
}

export async function importTataCatalog({projectRoot = PROJECT, databasePath = 'data/osudh24.sqlite',
  metadataPath = 'data/reference/1mg/product-details/full/metadata.sqlite',
  groupedPath = 'data/exports/catalog-685962/products-grouped.jsonl',
  ledgerPath = 'data/exports/catalog-685962/snapshot.jsonl',
  imageCatalogPath = null, sourceKeys = null, backupPath: reuseBackup = null,
  imageRoot = 'data/reference/1mg/images', apply = false, limit = 0, log = () => {}} = {}) {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('Invalid import limit');
  if (sourceKeys !== null && (!Array.isArray(sourceKeys) || !sourceKeys.length || sourceKeys.length > 1000
    || new Set(sourceKeys).size !== sourceKeys.length || sourceKeys.some(key => !/^tata1mg:(?:drugs|otc):[1-9]\d*$/.test(key)))) throw new Error('Select between 1 and 1000 unique source product keys');
  const dataRoot = await realpath(resolve(projectRoot, 'data'));
  const target = await realpath(resolve(projectRoot, databasePath));
  if (!target.startsWith(dataRoot + sep) || !target.endsWith('.sqlite')) throw new Error('Import target must be a local SQLite file inside this project data directory');
  const metadata = await realpath(resolve(projectRoot, metadataPath));
  if (target === metadata) throw new Error('Source and target databases must differ');
  const targetState = inspectTarget(target, sourceKeys);
  const {facts, statuses} = readFacts(metadata, limit, sourceKeys);
  if (sourceKeys && facts.length !== sourceKeys.length) throw new Error('Every selected product must have matched metadata');
  const report = {version: 1, mode: apply ? 'apply' : 'dry-run', startedAt: new Date().toISOString(), sourceStatuses: statuses,
    collected: facts.length, ready: 0, inserted: 0, updated: 0, unchanged: 0, localEditsPreserved: 0, rejected: 0,
    productsWithImages: 0, images: 0, uniqueImages: 0, imageBytes: 0, skippedImages: 0, issues: {}, examples: [],
    existingProducts: targetState.totalProducts, preservedCounts: targetState.counts};
  function issue(reason, key = '') {
    report.issues[reason] = (report.issues[reason] || 0) + 1;
    if (report.examples.length < 25) report.examples.push({reason, sourceKey: key});
  }
  const records = new Map();
  const identityKeys = new Set();
  for (const record of facts) {
    const identity = tataIdentity(record.sourceUrl);
    if (records.has(record.sourceUrl) || identityKeys.has(identity.key)) throw new Error('Duplicate collected source SKU');
    identityKeys.add(identity.key);
    records.set(record.sourceUrl, {record, key: identity.key});
  }
  log(`Matching ${facts.length} verified product records to the saved image manifest.`);
  const wantedImages = new Set();
  const ledger = new Map();
  if (imageCatalogPath) {
    const catalog = new DatabaseSync(await realpath(resolve(projectRoot, imageCatalogPath)), {readOnly: true});
    try {
      catalog.exec('PRAGMA busy_timeout=10000; BEGIN');
      const images = catalog.prepare(`SELECT i.id,i.url,i.path,i.mime,i.bytes,i.sha256,s.title
        FROM image_sources s JOIN images i ON i.id=s.image_id
        WHERE s.product_url=? AND i.status='downloaded' ORDER BY s.rowid`);
      for (const [url, entry] of records) {
        const identity = tataIdentity(url);
        const saved = {productUrl: url, sourceProductId: identity.id, category: identity.category, title: '', images: []};
        for (const row of images.iterate(url)) {
          const image = {imageId: row.id, imageUrl: row.url, productUrl: url, title: row.title,
            file: row.path, mime: row.mime, bytes: Number(row.bytes), sha256: row.sha256};
          // An image may legitimately be associated with multiple exact source URLs.
          // The association is checked here; immutable physical identity is checked below.
          saved.title ||= row.title;
          saved.images.push(image);
          wantedImages.add(image.imageId);
          const prior = ledger.get(image.imageId);
          if (prior && ['imageUrl', 'file', 'mime', 'bytes', 'sha256'].some(key => prior[key] !== image[key])) throw new Error('Conflicting physical image identity');
          ledger.set(image.imageId, image);
        }
        entry.saved = saved;
      }
      catalog.exec('COMMIT');
    } finally {catalog.close();}
  } else {
  for await (const saved of jsonLines(resolve(projectRoot, groupedPath))) {
    const entry = records.get(saved.productUrl);
    if (!entry) continue;
    if (entry.saved) throw new Error('Duplicate saved product identity');
    entry.saved = saved;
    for (const image of saved.images || []) wantedImages.add(image.imageId);
  }
  for await (const image of jsonLines(resolve(projectRoot, ledgerPath))) {
    if (!wantedImages.has(image.imageId)) continue;
    if (ledger.has(image.imageId)) throw new Error('Duplicate image ledger identity');
    ledger.set(image.imageId, image);
  }
  }
  const physicalImages = await realpath(resolve(projectRoot, imageRoot));
  const verifiedImages = new Map();
  const prepared = [];
  let nextId = targetState.maximumId;
  log(`Verifying ${wantedImages.size} downloaded images without copying image files.`);
  for (const entry of records.values()) {
    if (!entry.saved) {report.rejected++; issue('Product has no exact saved catalog match', entry.key); continue;}
    const previous = targetState.sources.get(entry.key);
    let product;
    try {product = importedProduct(entry.record, entry.saved, previous ? Number(previous.product_id) : nextId + 1);}
    catch (error) {report.rejected++; issue(error.message, entry.key); continue;}
    if (previous && (previous.provider !== 'tata1mg' || previous.source_url !== entry.record.sourceUrl || !targetState.products.has(Number(previous.product_id)))) throw new Error('Existing source mapping conflicts with catalog identity');
    if (previous && (!previous.last_import_json || !same(targetState.products.get(Number(previous.product_id)), JSON.parse(previous.last_import_json)))) {
      report.localEditsPreserved++; continue;
    }
    const images = [];
    const seen = new Set();
    for (const saved of entry.saved.images || []) {
      if (seen.has(saved.imageId)) {report.skippedImages++; issue('Duplicate image within product', entry.key); continue;}
      seen.add(saved.imageId);
      const image = imageCatalogPath ? saved : ledger.get(saved.imageId);
      if (!image || image.productUrl !== entry.saved.productUrl || image.file !== saved.file || image.imageUrl !== saved.imageUrl || image.bytes !== saved.bytes) {
        report.skippedImages++; issue('Image ledger does not match exact product association', entry.key); continue;
      }
      try {
        let asset = verifiedImages.get(image.imageId);
        if (!asset) {asset = await verifiedArchiveImage(image, physicalImages, product.name); verifiedImages.set(image.imageId, asset);}
        images.push({...asset, alt: product.name.slice(0, 240)});
      } catch (error) {report.skippedImages++; issue(error.code ? `Image file verification failed (${error.code})` : error.message, entry.key);}
    }
    if (images.length) Object.assign(product, {sourceImageId: images[0].id, sourceImageUrl: `/api/catalog-images/${images[0].id}`, sourceImageAlt: images[0].alt});
    if (!previous) nextId++;
    const state = !previous ? 'inserted' : same(product, targetState.products.get(product.id)) && same(entry.record, JSON.parse(previous.source_json))
      && same(images, targetState.images.get(product.id) || []) ? 'unchanged' : 'updated';
    prepared.push({product, images, record: entry.record, key: entry.key, state, previous});
    report.ready++; report[state]++; report.images += images.length; if (images.length) report.productsWithImages++;
    if (report.ready % 2000 === 0) log(`Verified ${report.ready}/${facts.length} products.`);
  }
  report.uniqueImages = verifiedImages.size;
  report.imageBytes = [...verifiedImages.values()].reduce((sum, image) => sum + image.size, 0);
  const disk = await statfs(dataRoot);
  report.freeDiskBytes = disk.bavail * disk.bsize;
  if (apply) {
    if (report.freeDiskBytes < 12 * 1024 ** 3 + 512 * 1024 ** 2) throw new Error('Not enough free disk space above the existing 12 GiB reserve');
    // Do not initialize/migrate the target until its consistent private backup exists.
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backups = resolve(dataRoot, 'backups');
    await mkdir(backups, {recursive: true, mode: 0o700});
    const backupPath = reuseBackup ? await realpath(resolve(projectRoot, reuseBackup)) : resolve(backups, `local-before-tata-import-${stamp}.sqlite`);
    if (reuseBackup) {
      if (!backupPath.startsWith(backups + sep) || backupPath === target) throw new Error('Reused backup must be a private local backup inside data/backups');
      inspectTarget(backupPath, sourceKeys);
    } else {
      const source = new DatabaseSync(target, {readOnly: true});
      try {await backup(source, backupPath);} finally {source.close();}
      await chmod(backupPath, 0o600);
    }
    report.backup = `data/backups/${backupPath.split(sep).at(-1)}`;
    const db = await openStorage({databasePath: target});
    try {
      await initializeImportedCatalog(db);
      const catalog = await createCatalogSearch({db, engine: null});
      for (let offset = 0; offset < prepared.length; offset += 250) {
        const batch = prepared.slice(offset, offset + 250).filter(item => item.state !== 'unchanged');
        await db.transaction(async tx => {
          for (const entry of batch) {
            const {product, images, record, key, previous} = entry;
            const current = await tx.prepare('SELECT data FROM products WHERE id=?').get(product.id);
            if (previous ? !current || !same(JSON.parse(current.data), targetState.products.get(product.id)) : current) throw new Error('Catalog changed during import; retained completed batches safely');
            const mapping = await tx.prepare('SELECT product_id FROM catalog_import_sources WHERE source_key=?').get(key);
            if (previous ? Number(mapping?.product_id) !== product.id : mapping) throw new Error('Source mapping changed during import');
            for (const image of images) {
              const owner = await tx.prepare('SELECT relative_path,mime,size,sha256 FROM catalog_import_images WHERE image_id=? LIMIT 1').get(image.id);
              if (owner && (owner.relative_path !== image.relative || owner.mime !== image.mime || Number(owner.size) !== image.size || owner.sha256 !== image.sha256)) throw new Error('Image identifier conflicts with an existing registered asset');
            }
            await tx.prepare('INSERT INTO products(id,data) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(product.id, JSON.stringify(product));
            await tx.prepare(`INSERT INTO catalog_import_sources(source_key,product_id,provider,category,source_product_id,source_url,source_checked_at,source_json,imported_at,last_import_json)
              VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(source_key) DO UPDATE SET source_checked_at=excluded.source_checked_at,source_json=excluded.source_json,imported_at=excluded.imported_at,last_import_json=excluded.last_import_json`)
              .run(key, product.id, 'tata1mg', record.category, String(record.sourceProductId), record.sourceUrl, record.sourceCheckedAt, JSON.stringify(record), new Date().toISOString(), JSON.stringify(product));
            await tx.prepare('DELETE FROM catalog_import_images WHERE product_id=?').run(product.id);
            for (const [position, image] of images.entries()) await tx.prepare('INSERT INTO catalog_import_images(image_id,product_id,relative_path,mime,size,sha256,position,alt) VALUES (?,?,?,?,?,?,?,?)')
              .run(image.id, product.id, image.relative, image.mime, image.size, image.sha256, position, image.alt);
            await catalog.queueProduct(product.id, tx);
          }
        });
        if (offset % 2000 === 0) log(`Saved ${Math.min(offset + 250, prepared.length)}/${prepared.length} products.`);
      }
      const after = inspectTarget(target, sourceKeys);
      if (!same(after.counts, targetState.counts)) throw new Error('Existing account/order/cart counts changed during import');
      const mappedIds = new Set([...targetState.sources.values()].map(row => Number(row.product_id)));
      for (const [id, product] of targetState.products) if (!mappedIds.has(id)) {
        if (!same(after.products.get(id), product)) throw new Error('An existing local product changed unexpectedly');
      }
      report.totalProducts = after.totalProducts;
      report.importedSources = after.totalSources;
    } finally {await db.close();}
  }
  report.completedAt = new Date().toISOString();
  const reportDirectory = resolve(dataRoot, 'local-catalog-import');
  await mkdir(reportDirectory, {recursive: true, mode: 0o700});
  const reportPath = resolve(reportDirectory, `${apply ? 'latest' : 'dry-run'}.json`);
  await writeFile(`${reportPath}.tmp`, JSON.stringify(report, null, 2) + '\n', {mode: 0o600});
  await rename(`${reportPath}.tmp`, reportPath);
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.some(arg => !['--apply', '--dry-run'].includes(arg)) || (args.includes('--apply') && args.includes('--dry-run'))) throw new Error('Usage: node scripts/import-tata-catalog.mjs [--dry-run|--apply]');
    const result = await importTataCatalog({apply: args.includes('--apply'), log: message => console.log(message)});
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(`Local catalog import stopped: ${error.code || error.message}`);
    process.exitCode = 1;
  }
}
