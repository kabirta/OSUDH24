import {DatabaseSync} from 'node:sqlite';
import {constants} from 'node:fs';
import {mkdir, open, readFile, realpath, rename, rm} from 'node:fs/promises';
import {createHash, randomUUID} from 'node:crypto';
import {dirname, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifiedArchiveImage} from '../server/tata-catalog-import.mjs';
import {loadReceiptState} from './catalog-upload-receipts.mjs';

const PROJECT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HASH = /^[a-f0-9]{64}$/;
const YEAR = 31_536_000;
const MAX_IMAGE = 8 * 1024 * 1024;
const wait = milliseconds => new Promise(resolvePause => setTimeout(resolvePause, milliseconds));
let retryGuardUsers = 0, priorSdkRetries;
function disableSdkRetries() {
  if (retryGuardUsers++ === 0) priorSdkRetries = process.env.VERCEL_BLOB_RETRIES;
  process.env.VERCEL_BLOB_RETRIES = '0';
  return () => {
    if (--retryGuardUsers === 0) {
      if (priorSdkRetries === undefined) delete process.env.VERCEL_BLOB_RETRIES;
      else process.env.VERCEL_BLOB_RETRIES = priorSdkRetries;
    }
  };
}

class UploadError extends Error {
  constructor(code, report) {super(code); this.code = code; if (report) this.report = report;}
}
const fail = code => {throw new UploadError(code);};
const canonicalPath = id => `tata1mg/${id.slice(0, 2)}/1mg-${id}.avif`;
const receiptFor = (asset, origin) => ({imageId: asset.id, objectUrl: `${origin}/${canonicalPath(asset.id)}`, sha256: asset.sha256, size: asset.size});
const sameReceipt = (left, right) => left.imageId === right.imageId && left.objectUrl === right.objectUrl && left.sha256 === right.sha256 && left.size === right.size;
const boundedInteger = (value, minimum, maximum) => Number.isSafeInteger(value) && value >= minimum && value <= maximum;

/** One shared queue paces request starts; in-flight requests may overlap. */
export function createRequestLimiter({requestsPerSecond = 60, pause = wait, now = () => performance.now()} = {}) {
  if (!boundedInteger(requestsPerSecond, 1, 60) || typeof pause !== 'function' || typeof now !== 'function') fail('invalid_request_rate');
  const interval = 1000 / requestsPerSecond;
  let nextStart = -Infinity;
  let queue = Promise.resolve();
  return function run(work = () => undefined) {
    const started = queue.then(async () => {
      let time = now();
      if (!Number.isFinite(time)) fail('invalid_limiter_clock');
      // Recheck after waking, including early timers. Idle time creates no burst credit.
      while (time < nextStart) {
        await pause(Math.ceil(nextStart - time));
        time = now();
        if (!Number.isFinite(time)) fail('invalid_limiter_clock');
      }
      nextStart = time + interval;
      // Invoke immediately rather than handing a reserved slot to another task.
      return {result: work()};
    });
    queue = started.then(() => undefined, () => undefined);
    return started.then(value => value.result);
  };
}

function originFrom(value) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password && parsed.origin === value) return parsed.origin;
  } catch {}
  fail('invalid_image_origin');
}

export function catalogUploadSourceKeys(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.length || value.length > 1000 || value.some(key => typeof key !== 'string' || !/^tata1mg:(drugs|otc):[1-9][0-9]{0,19}$/.test(key))
    || new Set(value).size !== value.length) fail('invalid_source_keys');
  return [...value];
}

function registry(path, sourceKeys) {
  const db = new DatabaseSync(path, {readOnly: true});
  try {
    db.exec('BEGIN');
    const unique = new Map();
    let registrations = 0;
    if (sourceKeys) {
      const count = db.prepare(`SELECT COUNT(*) AS count FROM catalog_import_sources WHERE source_key IN (${sourceKeys.map(() => '?').join(',')})`).get(...sourceKeys).count;
      if (count !== sourceKeys.length) fail('unknown_source_key');
    }
    const sql = `SELECT i.image_id,i.relative_path,i.mime,i.size,i.sha256 FROM catalog_import_images i${sourceKeys ? ` JOIN catalog_import_sources s ON s.product_id=i.product_id WHERE s.source_key IN (${sourceKeys.map(() => '?').join(',')})` : ''} ORDER BY i.image_id,i.product_id`;
    for (const row of db.prepare(sql).iterate(...(sourceKeys || []))) {
      registrations++;
      if (!HASH.test(row.image_id || '') || !HASH.test(row.sha256 || '') || row.mime !== 'image/avif'
        || !boundedInteger(row.size, 1, MAX_IMAGE) || row.relative_path !== `${row.image_id.slice(0, 2)}/1mg-${row.image_id}.avif`) fail('invalid_registered_image');
      const asset = {id: row.image_id, relative: row.relative_path, mime: row.mime, size: row.size, sha256: row.sha256};
      const previous = unique.get(asset.id);
      if (previous && (previous.relative !== asset.relative || previous.mime !== asset.mime || previous.size !== asset.size || previous.sha256 !== asset.sha256)) fail('conflicting_registered_image');
      unique.set(asset.id, asset);
    }
    db.exec('COMMIT');
    if (!unique.size && !sourceKeys) fail('no_registered_images');
    return {assets: [...unique.values()], registrations};
  } finally {db.close();}
}

async function localImage(asset, root, bytesRequired = false) {
  try {
    await verifiedArchiveImage({imageId: asset.id, file: `images/${asset.relative}`, mime: asset.mime, bytes: asset.size, sha256: asset.sha256}, root, '');
    if (!bytesRequired) return;
    const path = await realpath(resolve(root, asset.relative));
    if (!path.startsWith(root + sep)) fail('local_image_invalid');
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size !== asset.size) fail('local_image_invalid');
      const bytes = await handle.readFile();
      if (bytes.length !== asset.size || bytes.toString('ascii', 4, 8) !== 'ftyp' || !/avif|avis/.test(bytes.toString('ascii', 8, 64))
        || createHash('sha256').update(bytes).digest('hex') !== asset.sha256) fail('local_image_invalid');
      return bytes;
    } finally {await handle.close();}
  } catch {fail('local_image_invalid');}
}


const named = (error, names) => names.includes(error?.constructor?.name) || names.includes(error?.name);
function transient(error) {
  const status = Number(error?.statusCode ?? error?.status ?? error?.response?.status);
  return status === 429 || status >= 500 && status <= 599
    || named(error, ['BlobServiceRateLimited', 'BlobServiceNotAvailable', 'TypeError', 'AbortError', 'TimeoutError'])
    || ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'].includes(error?.code || error?.cause?.code);
}
function conflict(error) {
  return [409, 412].includes(Number(error?.statusCode ?? error?.status ?? error?.response?.status))
    || named(error, ['BlobPreconditionFailedError']) || /already\s+exists|already_exists|blob.{0,30}exists|pathname.{0,30}exists/i.test(String(error?.message || ''));
}

async function atomicManifest(path, images) {
  const temp = `${path}.tmp-${randomUUID()}`;
  let handle;
  try {
    handle = await open(temp, 'wx', 0o600);
    await handle.writeFile('{"images":[\n');
    let pending = '', first = true;
    for (const image of images) {
      pending += `${first ? '' : ',\n'}${JSON.stringify(image)}`; first = false;
      if (pending.length >= 64 * 1024) {await handle.writeFile(pending); pending = '';}
    }
    await handle.writeFile(pending + '\n]}\n');
    await handle.sync(); await handle.close(); handle = null;
    await rename(temp, path);
  } finally {await handle?.close(); await rm(temp, {force: true});}
}

/** No environment files are loaded; credentials come only from this process. */
export async function uploadCatalogImages({projectRoot = PROJECT, databasePath = 'data/osudh24.sqlite', imageRoot = 'data/reference/1mg/images',
  manifestPath = 'data/catalog-release/blob-manifest.json', journalPath = 'data/catalog-release/blob-upload.jsonl', imageOrigin, sourceKeys,
  apply = false, concurrency = 32, requestsPerSecond = 60, maxFailures = 10, attempts = 4, sdk, sdkLoader = () => import('@vercel/blob'), token = process.env.BLOB_READ_WRITE_TOKEN,
  pause = wait, now = () => performance.now(), log = () => {}, requestTimeoutMs = 45_000} = {}) {
  const origin = originFrom(imageOrigin);
  sourceKeys = catalogUploadSourceKeys(sourceKeys);
  if (!boundedInteger(concurrency, 1, 128) || !boundedInteger(requestsPerSecond, 1, 60) || !boundedInteger(maxFailures, 1, 1000) || !boundedInteger(attempts, 1, 8)
    || !boundedInteger(requestTimeoutMs, 100, 120_000) || typeof apply !== 'boolean') fail('invalid_upload_options');
  const request = createRequestLimiter({requestsPerSecond, pause, now});
  const target = await realpath(resolve(projectRoot, databasePath));
  const root = await realpath(resolve(projectRoot, imageRoot));
  const manifest = resolve(projectRoot, manifestPath), journal = resolve(projectRoot, journalPath);
  if (manifest === journal || [manifest, journal].includes(target)) fail('invalid_output_path');
  const {assets, registrations} = registry(target, sourceKeys);
  const report = {mode: apply ? 'apply' : 'dry-run', startedAt: new Date().toISOString(), registeredImages: registrations, uniqueImages: assets.length,
    imageBytes: assets.reduce((sum, asset) => sum + asset.size, 0), verified: 0, uploaded: 0, existingVerified: 0, resumed: 0,
    completed: 0, failed: 0, concurrency, requestsPerSecond, sourceProducts: sourceKeys?.length ?? null, inventoryVerified: false, failures: []};
  let phase = 'verify', lastProgress = Date.now(), lastProgressCount = 0;
  function progress(force = false) {
    const count = phase === 'verify' ? report.verified : report.completed;
    if (force || Date.now() - lastProgress >= 10_000 || count - lastProgressCount >= 1000) {
      log(JSON.stringify({phase, total: assets.length, verified: report.verified, completed: report.completed, uploaded: report.uploaded, resumed: report.resumed, failed: report.failed}));
      lastProgress = Date.now(); lastProgressCount = count;
    }
  }
  const timer = setInterval(() => progress(), 10_000); timer.unref();
  let journalHandle;
  let receiptState;
  let restoreSdkRetries;
  let journalOffset = 0;
  let journalTail = Promise.resolve();
  async function parallel(items, work, stop = () => false) {
    let next = 0;
    await Promise.all(Array.from({length: Math.min(concurrency, items.length)}, async () => {
      while (!stop() && next < items.length) {const item = items[next++]; await work(item);}
    }));
  }
  async function withRetry(work) {
    for (let attempt = 0; ; attempt++) {
      try {return await request(work);}
      catch (error) {
        if (!transient(error) || attempt + 1 >= attempts) throw error;
        const retryAfter = Number(error?.retryAfter);
        await pause(Math.min(30_000, Math.max(250 * 2 ** attempt, Number.isFinite(retryAfter) ? retryAfter * 1000 : 0)));
      }
    }
  }
  const options = () => ({token, abortSignal: AbortSignal.timeout(requestTimeoutMs)});
  async function verifyExisting(asset) {
    const expected = receiptFor(asset, origin);
    return withRetry(async () => {
      const result = await sdk.get(expected.objectUrl, {...options(), access: 'public', useCache: false});
      if (!result || result.statusCode !== 200 || !result.stream || result.blob?.url !== expected.objectUrl || result.blob?.pathname !== canonicalPath(asset.id)
        || result.blob?.contentType !== 'image/avif' || result.blob?.size !== asset.size) fail('remote_content_mismatch');
      const digest = createHash('sha256'); let size = 0;
      for await (const chunk of result.stream) {
        size += chunk.byteLength;
        if (size > asset.size) fail('remote_content_mismatch');
        digest.update(chunk);
      }
      if (size !== asset.size || digest.digest('hex') !== asset.sha256) fail('remote_content_mismatch');
      return expected;
    });
  }
  async function saveReceipt(receipt) {
    journalTail = journalTail.then(async () => {
      const line = JSON.stringify(receipt) + '\n';
      await journalHandle.writeFile(line); await journalHandle.sync();
      journalOffset += Buffer.byteLength(line); receiptState.record(receipt, journalOffset);
    });
    await journalTail;
  }
  try {
    progress(true);
    await parallel(assets, async asset => {await localImage(asset, root); report.verified++; progress();});
    if (apply && (typeof token !== 'string' || !token.trim())) fail('missing_blob_credentials');
    receiptState = await loadReceiptState({manifestPath: manifest, journalPath: journal, assets, origin, scoped: !!sourceKeys, apply});
    const {receipts, validJournalBytes} = receiptState;
    journalOffset = validJournalBytes;
    report.resumed = receipts.size;
    if (!apply) {report.completedAt = new Date().toISOString(); progress(true); return report;}
    restoreSdkRetries = disableSdkRetries();
    sdk ||= await sdkLoader();
    if (typeof sdk.put !== 'function' || typeof sdk.get !== 'function') fail('invalid_blob_sdk');
    await mkdir(dirname(manifest), {recursive: true, mode: 0o700});
    await mkdir(dirname(journal), {recursive: true, mode: 0o700});
    journalHandle = await open(journal, constants.O_CREAT | constants.O_WRONLY | constants.O_APPEND | (constants.O_NOFOLLOW || 0), 0o600);
    if (!(await journalHandle.stat()).isFile()) fail('invalid_journal');
    await journalHandle.chmod(0o600);
    await journalHandle.truncate(validJournalBytes);
    phase = 'upload'; lastProgressCount = 0; report.completed = receipts.size; progress(true);
    await parallel(assets.filter(asset => !receipts.has(asset.id)), async asset => {
      try {
        const bytes = await localImage(asset, root, true);
        let receipt;
        try {
          const result = await withRetry(() => sdk.put(canonicalPath(asset.id), bytes, {...options(), access: 'public', addRandomSuffix: false, allowOverwrite: false,
            contentType: 'image/avif', cacheControlMaxAge: YEAR, maximumSizeInBytes: MAX_IMAGE}));
          receipt = receiptFor(asset, origin);
          if (result?.url !== receipt.objectUrl || result?.pathname !== canonicalPath(asset.id) || result?.contentType !== 'image/avif') fail('upload_destination_mismatch');
          report.uploaded++;
        } catch (error) {
          if (!conflict(error)) throw error;
          receipt = await verifyExisting(asset); report.existingVerified++;
        }
        await saveReceipt(receipt); receipts.set(asset.id, receipt); report.completed++; progress();
      } catch (error) {
        report.failed++;
        const reason = error instanceof UploadError ? error.code : transient(error) ? 'upload_retries_exhausted' : 'upload_request_failed';
        if (report.failures.length < 25) report.failures.push({imageId: asset.id, reason});
        progress(true);
      }
    }, () => report.failed >= maxFailures);
    await journalTail;
    if (report.failed || receipts.size !== assets.length) throw new UploadError('image_upload_incomplete', report);
    phase = 'inventory'; progress(true);
    if (sourceKeys) {
      await parallel(assets, async asset => {
        if (typeof sdk.head !== 'function') {await verifyExisting(asset); return;}
        const blob = await withRetry(() => sdk.head(receiptFor(asset, origin).objectUrl, options()));
        if (blob?.url !== receiptFor(asset, origin).objectUrl || blob?.pathname !== canonicalPath(asset.id) || blob?.contentType !== 'image/avif' || blob?.size !== asset.size) fail('blob_inventory_mismatch');
      });
      report.inventoryVerified = true;
    } else if (typeof sdk.list === 'function') {
      const byPath = new Map(assets.map(asset => [canonicalPath(asset.id), asset]));
      const seen = new Set(), cursors = new Set(); let cursor;
      do {
        const page = await withRetry(() => sdk.list({...options(), prefix: 'tata1mg/', limit: 1000, ...(cursor ? {cursor} : {})}));
        if (!page || !Array.isArray(page.blobs) || page.blobs.length > 1000 || typeof page.hasMore !== 'boolean') fail('invalid_blob_inventory');
        for (const blob of page.blobs) {
          const asset = byPath.get(blob.pathname);
          if (!asset || seen.has(blob.pathname) || blob.url !== receiptFor(asset, origin).objectUrl || blob.size !== asset.size) fail('blob_inventory_mismatch');
          seen.add(blob.pathname);
        }
        if (!page.hasMore) break;
        if (typeof page.cursor !== 'string' || !page.cursor || cursors.has(page.cursor)) fail('invalid_blob_inventory');
        cursor = page.cursor; cursors.add(cursor);
      } while (true);
      if (seen.size !== assets.length) fail('blob_inventory_mismatch');
      report.inventoryVerified = true;
    }
    await atomicManifest(manifest, (function* () {for (const asset of [...assets].sort((left, right) => left.id.localeCompare(right.id))) yield receipts.get(asset.id);})());
    report.completedAt = new Date().toISOString(); progress(true); return report;
  } catch (error) {
    if (error instanceof UploadError) {error.report ||= report; throw error;}
    if (error?.name === 'CatalogReceiptError') throw new UploadError(error.code, report);
    throw new UploadError('uploader_failed', report);
  } finally {
    clearInterval(timer);
    try {await journalTail.catch(() => {}); await journalHandle?.close(); receiptState?.close();}
    finally {restoreSdkRetries?.();}
  }
}

const USAGE = 'node [--env-file=data/catalog-release/blob.env] scripts/upload-catalog-images.mjs --image-origin https://STORE.public.blob.vercel-storage.com [--source-keys keys.json] [--dry-run|--apply] [--database PATH] [--image-root PATH] [--manifest PATH] [--journal PATH] [--concurrency 32 (1..128)] [--requests-per-second 60 (1..60)] [--max-failures 10] [--attempts 4]';
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2), options = {};
    if (args.length === 1 && args[0] === '--help') {console.log(USAGE);}
    else {
      const fields = {'--image-origin': 'imageOrigin', '--database': 'databasePath', '--image-root': 'imageRoot', '--manifest': 'manifestPath', '--journal': 'journalPath', '--source-keys': 'sourceKeysPath', '--concurrency': 'concurrency', '--requests-per-second': 'requestsPerSecond', '--max-failures': 'maxFailures', '--attempts': 'attempts'};
      const seen = new Set();
      for (let index = 0; index < args.length; index++) {
        const key = args[index];
        if (seen.has(key)) fail('duplicate_cli_option'); seen.add(key);
        if (key === '--apply' || key === '--dry-run') {options.apply = key === '--apply'; continue;}
        if (!fields[key] || args[index + 1] === undefined || args[index + 1].startsWith('--')) fail('invalid_cli_options');
        const value = args[++index];
        options[fields[key]] = ['--concurrency', '--requests-per-second', '--max-failures', '--attempts'].includes(key) && /^\d+$/.test(value) ? Number(value) : value;
      }
      if (seen.has('--apply') && seen.has('--dry-run')) fail('invalid_cli_options');
      if (options.sourceKeysPath) options.sourceKeys = catalogUploadSourceKeys(JSON.parse(await readFile(options.sourceKeysPath, 'utf8')));
      // SDK retries are disabled here so this command owns the bounded retry policy.
      process.env.VERCEL_BLOB_RETRIES = '0';
      console.log(JSON.stringify(await uploadCatalogImages({...options, log: message => console.log(message)}), null, 2));
    }
  } catch (error) {
    if (error.report) console.error(JSON.stringify(error.report));
    console.error(`Catalog image upload stopped: ${error instanceof UploadError ? error.code : 'uploader_failed'}`);
    process.exitCode = 1;
  }
}
