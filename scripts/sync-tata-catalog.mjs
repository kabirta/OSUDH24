import {DatabaseSync, backup} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdir, open, readFile, writeFile, rename, chmod, stat, statfs, unlink} from 'node:fs/promises';
import {resolve, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs, parseEnv} from 'node:util';
import {execFile} from 'node:child_process';
import pg from 'pg';
import {importTataCatalog} from './import-tata-catalog.mjs';
import {uploadCatalogImages} from './upload-catalog-images.mjs';
import {catalogHash, readLocalCatalog, publishCatalog} from '../server/catalog-publish.mjs';
import {openStorage} from '../server/storage.mjs';
import {createCatalogSearch} from '../server/catalog-search.mjs';
import {createElasticsearch} from '../server/elasticsearch.mjs';
import {withReindexRetries} from './reindex-search.mjs';

const RESERVE = 12 * 1024 ** 3;
const pause = ms => new Promise(done => setTimeout(done, ms));
const digest = value => createHash('sha256').update(value).digest('hex');
const IMAGE_LAUNCH_LABEL = 'local.osudh24.1mg-download';
const LOWER_ERROR_CODES = new Set(['invalid_request_rate', 'invalid_limiter_clock', 'invalid_image_origin', 'invalid_source_keys', 'unknown_source_key',
  'invalid_registered_image', 'conflicting_registered_image', 'no_registered_images', 'local_image_invalid', 'invalid_upload_options', 'invalid_output_path',
  'remote_content_mismatch', 'missing_blob_credentials', 'invalid_blob_sdk', 'invalid_journal', 'upload_destination_mismatch', 'blob_inventory_mismatch',
  'invalid_blob_inventory', 'receipt_metadata_mismatch', 'invalid_receipt_file', 'invalid_manifest', 'invalid_receipt_index', 'image_upload_incomplete',
  'upload_retries_exhausted', 'upload_request_failed', 'uploader_failed']);
export function syncErrorCode(error) {
  if (LOWER_ERROR_CODES.has(error?.code)) return error.code;
  if (/^[A-Z0-9_]{1,64}$/.test(error?.code || '')) return error.code;
  return /^[A-Z0-9_]{1,64}$/.test(error?.message || '') ? error.message : 'SYNC_STOPPED';
}
const safeCode = syncErrorCode;
async function atomicJson(path, value) {
  await mkdir(dirname(path), {recursive: true, mode: 0o700});
  await writeFile(`${path}.tmp`, JSON.stringify(value, null, 2) + '\n', {mode: 0o600});
  await rename(`${path}.tmp`, path);
}

export function archiveBudgetBytes(imageStatus, metadataStatus) {
  const values = [imageStatus?.bytes, metadataStatus?.archiveAllocatedBytes].filter(value => Number.isSafeInteger(value) && value >= 0);
  if (!values.length) throw new Error('ARCHIVE_STATUS_REQUIRED');
  return Math.max(...values);
}

async function optionalJson(path) {
  try {return JSON.parse(await readFile(path, 'utf8'));} catch (error) {if (error.code === 'ENOENT') return null; throw error;}
}

const runningPid = pid => {if (!Number.isSafeInteger(pid) || pid < 1) return false; try {process.kill(pid, 0); return true;} catch {return false;}};
const launchImageService = args => new Promise((done, reject) => execFile('/bin/launchctl', args, {timeout: 15000, maxBuffer: 4096}, error => error ? reject(error) : done()));

/** The metadata job is never started here; only the fixed, previously paused image service may resume. */
export async function maybeResumeImageCollector(config, {root = resolve(config.projectRoot || '.'), directory = resolve(root, config.directory || 'data/catalog-sync'),
  readJson = optionalJson, diskSpace = statfs, isRunning = runningPid, launch = launchImageService, userId = () => process.getuid()} = {}) {
  const label = config.resumeImagesLaunchLabel;
  if (!label) return {resumed: false, reason: 'disabled'};
  if (label !== IMAGE_LAUNCH_LABEL) throw new Error('INVALID_IMAGE_LAUNCH_LABEL');
  const metadata = await readJson(resolve(dirname(resolve(root, config.metadataPath)), 'status.json'));
  if (!metadata || metadata.stage !== 'complete' || metadata.stoppedReason || metadata.error || !metadata.counts || typeof metadata.counts !== 'object'
    || !Number.isSafeInteger(metadata.sourceCount) || metadata.sourceCount < 1
    || ['pending', 'request_failed', 'rate_limited'].some(key => metadata.counts?.[key] !== undefined && (!Number.isSafeInteger(metadata.counts[key]) || metadata.counts[key] !== 0))) return {resumed: false, reason: 'metadata-incomplete'};
  const imageStatus = await readJson(resolve(root, 'data/reference/1mg/status.json'));
  if (imageStatus && isRunning(imageStatus.pid)) return {resumed: false, reason: 'already-running'};
  const audit = await readJson(resolve(directory, 'image-pause.json'));
  if (!imageStatus || !['paused', 'stopped'].includes(imageStatus.stage) || imageStatus.stoppedReason !== 'Stopped by user; run the same command to resume.'
    || !audit || audit.pausedBy !== 'catalog-sync' || !Number.isSafeInteger(audit.downloaded) || audit.downloaded < 0
    || audit.downloaded !== imageStatus.downloaded) return {resumed: false, reason: 'image-pause-not-owned'};
  const bytes = archiveBudgetBytes(imageStatus, metadata);
  if (bytes >= 35e9 - 256 * 1024 ** 2) return {resumed: false, reason: 'archive-limit'};
  const spaces = await Promise.all([diskSpace(resolve(root, 'data')), diskSpace(resolve(root, 'data/reference/1mg/images'))]);
  const freeBytes = Math.min(...spaces.map(space => space.bavail * space.bsize));
  if (!Number.isSafeInteger(freeBytes) || freeBytes < RESERVE + 512 * 1024 ** 2) return {resumed: false, reason: 'disk-reserve'};
  const uid = userId();
  if (!Number.isSafeInteger(uid) || uid < 0) throw new Error('LOCAL_USER_REQUIRED');
  await mkdir(directory, {recursive: true, mode: 0o700});
  const markerPath = resolve(directory, 'images-resume-attempt.json');
  let marker;
  try {marker = await open(markerPath, 'wx', 0o600);} catch (error) {if (error.code === 'EEXIST') return {resumed: false, reason: 'already-attempted'}; throw error;}
  const record = {version: 1, attemptedAt: new Date().toISOString(), label, uid, metadataCompletedAt: metadata.updatedAt || null, archiveBytes: bytes, freeBytes, outcome: 'attempted'};
  try {await marker.writeFile(JSON.stringify(record, null, 2) + '\n'); await marker.sync();} finally {await marker.close();}
  try {
    await launch(['kickstart', `gui/${uid}/${IMAGE_LAUNCH_LABEL}`]);
    await atomicJson(markerPath, {...record, outcome: 'resumed', completedAt: new Date().toISOString()});
    return {resumed: true, reason: 'metadata-complete'};
  } catch (error) {
    const code = safeCode(error);
    await atomicJson(markerPath, {...record, outcome: 'launch-failed', code, completedAt: new Date().toISOString()});
    return {resumed: false, reason: 'launch-failed', code};
  }
}

export function backupDiskAllows({freeBytes, logicalBytes}) {
  return Number.isSafeInteger(freeBytes) && Number.isSafeInteger(logicalBytes) && logicalBytes >= 0
    && freeBytes >= RESERVE + Math.max(512 * 1024 ** 2, logicalBytes + 64 * 1024 ** 2);
}

export function imageFingerprint(rows) {
  const hash = createHash('sha256');
  for (const row of rows) hash.update(JSON.stringify([row.id, row.path, row.mime, Number(row.bytes), row.sha256]) + '\n');
  return hash.digest('hex');
}

function syncStateTables(state) {
  state.exec(`PRAGMA busy_timeout=10000; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS published(source_key TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,published_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS inflight(singleton INTEGER PRIMARY KEY CHECK(singleton=1),batch_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sync_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
}

export function checkedSyncBatch(value) {
  if (!Array.isArray(value) || !value.length || value.length > 1000 || new Set(value.map(row => row?.key)).size !== value.length
    || value.some(row => !row || typeof row.key !== 'string' || typeof row.fingerprint !== 'string' || !/^tata1mg:(drugs|otc):[1-9][0-9]{0,19}$/.test(row.key) || !/^[a-f0-9]{64}$/.test(row.fingerprint))) throw new Error('INVALID_INFLIGHT_BATCH');
  return value.map(({key, fingerprint}) => ({key, fingerprint}));
}

function storedSyncBatch(row) {
  if (!row) return null;
  if (typeof row.batch_json !== 'string' || row.batch_json.length > 256 * 1024) throw new Error('INVALID_INFLIGHT_BATCH');
  try {return checkedSyncBatch(JSON.parse(row.batch_json));} catch {throw new Error('INVALID_INFLIGHT_BATCH');}
}

export function persistSyncBatch(statePath, batch) {
  const selected = checkedSyncBatch(batch), state = new DatabaseSync(statePath);
  let started = false;
  try {
    syncStateTables(state); state.exec('BEGIN IMMEDIATE'); started = true;
    const existing = storedSyncBatch(state.prepare('SELECT batch_json FROM inflight WHERE singleton=1').get());
    if (existing && JSON.stringify(existing) !== JSON.stringify(selected)) throw new Error('INFLIGHT_BATCH_CHANGED');
    state.prepare('INSERT OR IGNORE INTO inflight(singleton,batch_json) VALUES(1,?)').run(JSON.stringify(selected));
    state.exec('COMMIT'); started = false;
  } catch (error) {if (started) state.exec('ROLLBACK'); throw error;}
  finally {state.close();}
}

function progressFromState(state) {
  const progress = {cumulativePublishedCheckpoints: Number(state.prepare('SELECT COUNT(*) AS count FROM published').get().count)};
  const saved = state.prepare("SELECT value FROM sync_meta WHERE key='production_counts'").get();
  if (saved) {
    let value; try {value = JSON.parse(saved.value);} catch {throw new Error('INVALID_SYNC_PROGRESS');}
    if (![value.cloudProducts, value.cloudImages].every(count => Number.isSafeInteger(count) && count >= 0)) throw new Error('INVALID_SYNC_PROGRESS');
    Object.assign(progress, {cloudProducts: value.cloudProducts, cloudImages: value.cloudImages});
  }
  return progress;
}

export function syncProgress(statePath) {
  const state = new DatabaseSync(statePath);
  try {syncStateTables(state); return progressFromState(state);} finally {state.close();}
}

export function completeSyncBatch(statePath, batch, productionCounts) {
  const selected = checkedSyncBatch(batch), state = new DatabaseSync(statePath);
  let started = false;
  if (productionCounts && ![productionCounts.cloudProducts, productionCounts.cloudImages].every(count => Number.isSafeInteger(count) && count >= 0)) {state.close(); throw new Error('INVALID_SYNC_PROGRESS');}
  try {
    syncStateTables(state); state.exec('BEGIN IMMEDIATE'); started = true;
    const existing = storedSyncBatch(state.prepare('SELECT batch_json FROM inflight WHERE singleton=1').get());
    if (!existing || JSON.stringify(existing) !== JSON.stringify(selected)) throw new Error('INFLIGHT_BATCH_CHANGED');
    const save = state.prepare('INSERT INTO published VALUES(?,?,?) ON CONFLICT(source_key) DO UPDATE SET fingerprint=excluded.fingerprint,published_at=excluded.published_at');
    for (const row of selected) save.run(row.key, row.fingerprint, new Date().toISOString());
    if (productionCounts) state.prepare("INSERT INTO sync_meta(key,value) VALUES('production_counts',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(productionCounts));
    state.exec('DELETE FROM inflight WHERE singleton=1; COMMIT'); started = false;
    return progressFromState(state);
  } catch (error) {if (started) state.exec('ROLLBACK'); throw error;}
  finally {state.close();}
}

/** Read short snapshots; never hold the downloader's WAL open during network I/O. */
export function selectSyncBatch({metadataPath, imageCatalogPath, databasePath, statePath, batchSize = 500}) {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 1000) throw new Error('INVALID_BATCH_SIZE');
  const state = new DatabaseSync(statePath);
  let metadata, images, local;
  try {
    syncStateTables(state);
    const inflight = storedSyncBatch(state.prepare('SELECT batch_json FROM inflight WHERE singleton=1').get());
    if (inflight) return inflight;
    metadata = new DatabaseSync(metadataPath, {readOnly: true});
    images = new DatabaseSync(imageCatalogPath, {readOnly: true});
    local = new DatabaseSync(databasePath, {readOnly: true});
    for (const db of [metadata, images, local]) db.exec('PRAGMA busy_timeout=10000');
    const known = new Map(state.prepare('SELECT source_key,fingerprint FROM published').all().map(row => [row.source_key, row.fingerprint]));
    const hasSources = local.prepare("SELECT 1 FROM sqlite_master WHERE name='catalog_import_sources'").get();
    const localKeys = new Set(hasSources ? local.prepare('SELECT source_key FROM catalog_import_sources').all().map(row => row.source_key) : []);
    const assetQuery = images.prepare(`SELECT i.id,i.path,i.mime,i.bytes,i.sha256 FROM image_sources s
      JOIN images i ON i.id=s.image_id WHERE s.product_url=? AND i.status='downloaded' ORDER BY s.rowid`);
    const selected = [];
    // New products reach production first. A second pass also picks up new gallery photos.
    for (const previouslyImported of [false, true]) {
      for (const row of metadata.prepare("SELECT source_url,source_id,category,record_json FROM products WHERE status='matched' ORDER BY sequence").iterate()) {
        const key = `tata1mg:${row.category}:${row.source_id}`;
        if (localKeys.has(key) !== previouslyImported) continue;
        const assets = assetQuery.all(row.source_url);
        if (!assets.length) continue;
        const fingerprint = digest(row.record_json + '\n' + imageFingerprint(assets));
        if (known.get(key) === fingerprint) continue;
        selected.push({key, fingerprint});
        if (selected.length === batchSize) return selected;
      }
    }
    return selected;
  } finally {metadata?.close(); images?.close(); local?.close(); state.close();}
}

async function privateSettings(path, names) {
  const info = await stat(path);
  if (!info.isFile() || info.mode & 0o077 || info.size > 64 * 1024) throw new Error('PRIVATE_SETTINGS_REQUIRED');
  const parsed = parseEnv(await readFile(path, 'utf8'));
  return Object.fromEntries(names.map(name => {
    if (!parsed[name]) throw new Error('MISSING_PRIVATE_SETTING');
    return [name, parsed[name]];
  }));
}

async function connectTarget(target) {
  const settings = await privateSettings(target.environmentFile, ['PUBLISH_DATABASE_URL']);
  const url = new URL(settings.PUBLISH_DATABASE_URL);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== target.hostname || url.hostname.includes('-pooler.')
    || decodeURIComponent(url.pathname.slice(1)) !== 'osudh24') throw new Error('TARGET_IDENTITY_MISMATCH');
  const client = new pg.Client({connectionString: settings.PUBLISH_DATABASE_URL, connectionTimeoutMillis: 15000});
  await client.connect();
  return {client, databaseUrl: settings.PUBLISH_DATABASE_URL};
}

export function cloudBudgetAllows({databaseBytes, otherBranchBytes, maximumBytes, batchSize, targets}) {
  // Account for both staging and production, retained recovery branches, WAL/index
  // growth and the next batch. Leave the provider's final 64 MiB untouched.
  return Number.isSafeInteger(maximumBytes) && maximumBytes > 0
    && databaseBytes + otherBranchBytes + 64 * 1024 ** 2 + batchSize * targets * 32768 <= maximumBytes;
}

async function cloudBudget(config, root, batchSize) {
  let bytes = 0;
  for (const target of config.targets) {
    const {client} = await connectTarget({...target, environmentFile: resolve(root, target.environmentFile)});
    try {bytes += Number((await client.query('SELECT pg_database_size(current_database()) AS bytes')).rows[0].bytes);}
    finally {await client.end();}
  }
  return {allowed: cloudBudgetAllows({databaseBytes: bytes, otherBranchBytes: config.otherBranchDatabaseBytes,
    maximumBytes: config.maximumProjectDatabaseBytes, batchSize, targets: config.targets.length}),
  databaseBytes: bytes, otherBranchBytes: config.otherBranchDatabaseBytes, maximumBytes: config.maximumProjectDatabaseBytes};
}

export async function verifySyncedBatch(client, snapshot, imageOrigin) {
  const keys = snapshot.entries.map(entry => entry.key);
  const rows = (await client.query(`SELECT s.source_key,s.source_json,p.id,p.data FROM catalog_import_sources s
    JOIN products p ON p.id=s.product_id WHERE s.source_key=ANY($1::TEXT[])`, [keys])).rows;
  if (rows.length !== keys.length) throw new Error('VERIFY_PRODUCT_COUNT');
  const byKey = new Map(rows.map(row => [row.source_key, row]));
  const imageRows = (await client.query(`SELECT i.image_id,i.product_id,i.relative_path,i.mime,i.size,i.sha256,i.position,i.alt,i.object_url
    FROM catalog_import_images i JOIN catalog_import_sources s ON s.product_id=i.product_id
    WHERE s.source_key=ANY($1::TEXT[]) ORDER BY i.product_id,i.position`, [keys])).rows;
  const byId = new Map();
  for (const row of imageRows) {
    const list = byId.get(Number(row.product_id)) || [];
    const {product_id, ...image} = row;
    list.push({...image, size: Number(image.size), position: Number(image.position)});
    byId.set(Number(product_id), list);
    if (row.object_url !== `${imageOrigin}/tata1mg/${row.image_id.slice(0, 2)}/1mg-${row.image_id}.avif`) throw new Error('VERIFY_IMAGE_ORIGIN');
  }
  for (const entry of snapshot.entries) {
    const row = byKey.get(entry.key);
    if (catalogHash(JSON.parse(row.data)) !== catalogHash({...entry.product, id: Number(row.id)})
      || catalogHash(JSON.parse(row.source_json)) !== catalogHash(entry.sourceJson)
      || catalogHash(byId.get(Number(row.id)) || []) !== catalogHash(entry.images)) throw new Error('VERIFY_CONTENT');
  }
  return {products: rows.length, images: imageRows.length};
}

async function indexTarget({databaseUrl, index}, search) {
  const engine = withReindexRetries(createElasticsearch({...search, index}));
  if (!engine.configured) throw new Error('SEARCH_CONFIGURATION_REQUIRED');
  const db = await openStorage({databaseUrl});
  try {
    const catalog = await createCatalogSearch({db, engine});
    const result = await catalog.reindex({pendingOnly: true, batchSize: 500, maxBatches: 100000});
    if (!result.complete) throw new Error('SEARCH_INCOMPLETE');
    return result;
  } finally {await db.close(); await engine.close();}
}

async function acquireLock(path) {
  try {
    const old = JSON.parse(await readFile(path, 'utf8'));
    try {process.kill(old.pid, 0); throw new Error('SYNC_ALREADY_RUNNING');}
    catch (error) {if (error.code !== 'ESRCH') throw error;}
    await unlink(path);
  } catch (error) {if (error.code !== 'ENOENT') throw error;}
  const file = await open(path, 'wx', 0o600);
  await file.writeFile(JSON.stringify({pid: process.pid}));
  await file.close();
  return async () => {
    try {if (JSON.parse(await readFile(path, 'utf8')).pid === process.pid) await unlink(path);} catch {}
  };
}

export async function syncTataCatalog(config, {apply = false, once = false, log = console.log} = {}) {
  const root = resolve(config.projectRoot || '.');
  const directory = resolve(root, config.directory || 'data/catalog-sync');
  const databasePath = resolve(root, config.databasePath || 'data/osudh24.sqlite');
  const metadataPath = resolve(root, config.metadataPath);
  const imageCatalogPath = resolve(root, config.imageCatalogPath || 'data/reference/1mg/catalog.sqlite');
  if (!metadataPath.startsWith(root + '/data/') || !databasePath.startsWith(root + '/data/') || !directory.startsWith(root + '/data/')) throw new Error('LOCAL_PATH_REQUIRED');
  if (!Array.isArray(config.targets) || !config.targets.length || config.targets.length > 2
    || config.targets.some(target => !['staging', 'production'].includes(target.name) || !target.hostname || !target.index)) throw new Error('EXPLICIT_TARGETS_REQUIRED');
  if (config.targets.some((target, index) => target.name === 'production' && index !== config.targets.length - 1)) throw new Error('PRODUCTION_MUST_BE_LAST');
  if (!Number.isSafeInteger(config.maximumProjectDatabaseBytes) || config.maximumProjectDatabaseBytes < 128 * 1024 ** 2
    || !Number.isSafeInteger(config.otherBranchDatabaseBytes) || config.otherBranchDatabaseBytes < 0) throw new Error('EXPLICIT_DATABASE_BUDGET_REQUIRED');
  await mkdir(directory, {recursive: true, mode: 0o700});
  const unlock = await acquireLock(resolve(directory, 'sync.lock'));
  let stopping = false;
  const stop = () => {stopping = true;};
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  const statePath = resolve(directory, 'state.sqlite');
  const statusPath = resolve(directory, 'status.json');
  let backupPath = config.backupPath || resolve(directory, 'backup.json');
  const status = {version: 1, pid: process.pid, startedAt: new Date().toISOString(), stage: 'starting', mode: apply ? 'apply' : 'dry-run', batches: 0, publishedThisRun: 0, ...syncProgress(statePath)};
  async function update(stage, extra = {}) {Object.assign(status, extra, {stage, updatedAt: new Date().toISOString()}); await atomicJson(statusPath, status);}
  async function budget() {
    const space = await statfs(resolve(root, 'data'));
    if (space.bavail * space.bsize < RESERVE + 512 * 1024 ** 2) throw new Error('SAFE_DISK_RESERVE_REACHED');
    const collector = await optionalJson(resolve(root, 'data/reference/1mg/status.json'));
    const metadata = await optionalJson(resolve(dirname(metadataPath), 'status.json'));
    if (archiveBudgetBytes(collector, metadata) >= 35e9 - 256 * 1024 ** 2) throw new Error('ARCHIVE_LIMIT_REACHED');
  }
  try {
    await update('starting');
    let backupRecord;
    try {backupRecord = JSON.parse(await readFile(backupPath, 'utf8'));} catch (error) {if (error.code !== 'ENOENT') throw error;}
    const blob = apply ? await privateSettings(resolve(root, config.blobEnvironmentFile), ['BLOB_READ_WRITE_TOKEN']) : {};
    const searchSettings = apply ? await privateSettings(resolve(root, config.searchEnvironmentFile), ['ELASTICSEARCH_URL', 'ELASTICSEARCH_API_KEY']) : {};
    const search = {url: searchSettings.ELASTICSEARCH_URL, apiKey: searchSettings.ELASTICSEARCH_API_KEY};
    do {
      if (config.resumeImagesLaunchLabel) status.imageResume = await maybeResumeImageCollector(config, {root, directory});
      await budget();
      const batch = selectSyncBatch({metadataPath, imageCatalogPath, databasePath, statePath, batchSize: config.batchSize || 500});
      if (!batch.length) {
        await update('waiting-for-collection');
        if (once) break;
        await pause(60000);
        continue;
      }
      if (apply) {
        const capacity = await cloudBudget(config, root, batch.length);
        if (!capacity.allowed) {
          await update('paused-database-limit', {capacity, reason: 'Publishing paused within the current Neon plan; metadata collection is independent.'});
          if (once) break;
          await pause(60000);
          continue;
        }
      }
      const sourceKeys = batch.map(row => row.key);
      if (apply) persistSyncBatch(statePath, batch);
      const batchId = digest(sourceKeys.join('\n') + '\n' + batch.map(row => row.fingerprint).join('\n')).slice(0, 24);
      const batchDirectory = resolve(directory, 'batches', batchId);
      await mkdir(batchDirectory, {recursive: true, mode: 0o700});
      await atomicJson(resolve(batchDirectory, 'source-keys.json'), sourceKeys);
      await update('importing-local', {batchId, batchProducts: batch.length});
      if (apply && !backupRecord) {
        await budget();
        const path = resolve(root, 'data/backups', `local-before-catalog-sync-${Date.now()}.sqlite`);
        await mkdir(dirname(path), {recursive: true, mode: 0o700});
        const db = new DatabaseSync(databasePath, {readOnly: true});
        try {
          db.exec('BEGIN');
          const logicalBytes = Number(db.prepare('PRAGMA page_count').get().page_count) * Number(db.prepare('PRAGMA page_size').get().page_size);
          const space = await statfs(dirname(path));
          if (!backupDiskAllows({freeBytes: space.bavail * space.bsize, logicalBytes})) throw new Error('SAFE_BACKUP_RESERVE_REACHED');
          await backup(db, path); db.exec('COMMIT');
        } finally {db.close();}
        await chmod(path, 0o600);
        backupRecord = {path, createdAt: new Date().toISOString()};
        await atomicJson(backupPath, backupRecord);
      }
      const imported = await importTataCatalog({projectRoot: root, databasePath, metadataPath, imageCatalogPath, sourceKeys,
        backupPath: backupRecord?.path, apply, log});
      await atomicJson(resolve(batchDirectory, 'local-import.json'), imported);
      if (imported.rejected || imported.localEditsPreserved || imported.skippedImages) throw new Error('LOCAL_IMPORT_REQUIRES_REVIEW');
      if (!apply) {await update('dry-run-complete', {ready: imported.ready}); break;}
      await budget();
      await update('uploading-images');
      const manifestPath = resolve(batchDirectory, 'blob-manifest.json');
      const uploaded = await uploadCatalogImages({projectRoot: root, databasePath, sourceKeys, imageOrigin: config.imageOrigin,
        manifestPath, journalPath: config.uploadJournalPath ? resolve(root, config.uploadJournalPath) : resolve(directory, 'blob-upload.jsonl'), token: blob.BLOB_READ_WRITE_TOKEN,
        concurrency: 64, requestsPerSecond: 60, apply: true, log});
      await atomicJson(resolve(batchDirectory, 'upload.json'), uploaded);
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      const snapshot = readLocalCatalog({databasePath, manifest, imageOrigin: config.imageOrigin, sourceKeys});
      let productionCounts;
      for (const target of config.targets) {
        await budget();
        await update(`publishing-${target.name}`);
        const {client, databaseUrl} = await connectTarget({...target, environmentFile: resolve(root, target.environmentFile)});
        try {
          const options = {client, snapshot, sourceKeys, conflictMode: 'error', targetIdentity: target.hostname};
          const dry = await publishCatalog(options);
          await atomicJson(resolve(batchDirectory, `${target.name}-dry-run.json`), dry);
          const published = await publishCatalog({...options, apply: true, expectedBaseline: dry.baselineHash, expectedSnapshotHash: snapshot.hash});
          await atomicJson(resolve(batchDirectory, `${target.name}-apply.json`), published);
          const verified = await verifySyncedBatch(client, snapshot, config.imageOrigin);
          await atomicJson(resolve(batchDirectory, `${target.name}-verified.json`), verified);
          if (target.name === 'production') productionCounts = {cloudProducts: published.targetProductsAfter, cloudImages: published.targetImagesAfter};
          await update(`indexing-${target.name}`, productionCounts || {});
          const indexed = await indexTarget({databaseUrl, index: target.index}, search);
          await atomicJson(resolve(batchDirectory, `${target.name}-indexed.json`), indexed);
        } finally {await client.end();}
      }
      Object.assign(status, completeSyncBatch(statePath, batch, productionCounts));
      status.batches++;
      status.publishedThisRun += batch.length;
      await update('batch-live', {lastPublishedAt: new Date().toISOString(), liveUrl: 'https://osudh24.in'});
      log(JSON.stringify({stage: 'batch-live', batchId, products: batch.length, publishedThisRun: status.publishedThisRun}));
    } while (!once && !stopping);
    if (stopping) await update('stopped', {reason: 'Requested graceful stop; completed batches retained.'});
    return status;
  } catch (error) {
    await update('stopped', {error: safeCode(error)});
    throw error;
  } finally {process.off('SIGINT', stop); process.off('SIGTERM', stop); await unlock();}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const {values} = parseArgs({options: {config: {type: 'string'}, apply: {type: 'boolean', default: false}, once: {type: 'boolean', default: false}}});
    if (!values.config) throw new Error('CONFIG_REQUIRED');
    await syncTataCatalog(JSON.parse(await readFile(resolve(values.config), 'utf8')), {apply: values.apply, once: values.once});
  } catch (error) {console.error(`Catalog sync stopped (${safeCode(error)}).`); process.exitCode = 1;}
}
