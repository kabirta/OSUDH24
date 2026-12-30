import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync, backup} from 'node:sqlite';
import {archiveBudgetBytes, backupDiskAllows, checkedSyncBatch, completeSyncBatch, maybeResumeImageCollector, persistSyncBatch, selectSyncBatch, syncErrorCode, syncProgress, verifySyncedBatch, cloudBudgetAllows} from './sync-tata-catalog.mjs';

test('database budget protects both targets and retained backups before importing or uploading', () => {
  const budget = {databaseBytes: 334e6, otherBranchBytes: 270e6, maximumBytes: 1024 ** 3, batchSize: 500, targets: 2};
  assert.equal(cloudBudgetAllows(budget), true);
  assert.equal(cloudBudgetAllows({...budget, databaseBytes: 720e6}), false);
  assert.equal(cloudBudgetAllows({...budget, maximumBytes: undefined}), false);
});

test('archive accounting includes growing metadata while a paused image status is stale', () => {
  assert.equal(archiveBudgetBytes({bytes: 21e9}, {archiveAllocatedBytes: 22e9}), 22e9);
  assert.equal(archiveBudgetBytes({bytes: 23e9}, {archiveAllocatedBytes: 22e9}), 23e9);
  assert.equal(archiveBudgetBytes({bytes: 21e9}, {archiveAllocatedBytes: 'invalid'}), 21e9);
  assert.throws(() => archiveBudgetBytes({}, {}), /ARCHIVE_STATUS_REQUIRED/);
  const reserve = 12 * 1024 ** 3;
  assert.equal(backupDiskAllows({freeBytes: reserve + 512 * 1024 ** 2, logicalBytes: 180 * 1024 ** 2}), true);
  assert.equal(backupDiskAllows({freeBytes: reserve + 600 * 1024 ** 2, logicalBytes: 1024 ** 3}), false);
  assert.equal(backupDiskAllows({freeBytes: reserve + 1024 ** 3 + 64 * 1024 ** 2, logicalBytes: 1024 ** 3}), true);
});

async function imageResumeFixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'osudh-resume-images-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const config = {projectRoot: root, directory: 'data/sync', metadataPath: 'data/reference/1mg/product-details/run/metadata.sqlite', resumeImagesLaunchLabel: 'local.osudh24.1mg-download'};
  const context = {metadata: {stage: 'complete', stoppedReason: null, sourceCount: 395792, counts: {matched: 395681, unavailable: 100, redirect_refused: 11}, archiveAllocatedBytes: 22e9},
    image: {stage: 'stopped', pid: 123, bytes: 21e9, downloaded: 1225512, stoppedReason: 'Stopped by user; run the same command to resume.'},
    audit: {pausedBy: 'catalog-sync', downloaded: 1225512}, freeBytes: 12 * 1024 ** 3 + 1024 ** 3, alive: false};
  const calls = [];
  const marker = join(root, 'data/sync/images-resume-attempt.json');
  const deps = {readJson: async path => path.includes('/product-details/') ? context.metadata : path.endsWith('/image-pause.json') ? context.audit : context.image,
    diskSpace: async () => ({bavail: context.freeBytes, bsize: 1}), isRunning: () => context.alive, userId: () => 501,
    launch: async args => {
      calls.push(args);
      assert.equal(JSON.parse(await readFile(marker, 'utf8')).outcome, 'attempted', 'the durable audit marker must exist before the launch request');
      assert.equal((await stat(marker)).mode & 0o777, 0o600);
    }};
  return {config, context, calls, marker, deps};
}

test('images resume only after successful metadata completion and a private one-attempt marker', async t => {
  const f = await imageResumeFixture(t);
  assert.deepEqual(await maybeResumeImageCollector(f.config, f.deps), {resumed: true, reason: 'metadata-complete'});
  assert.deepEqual(f.calls, [['kickstart', 'gui/501/local.osudh24.1mg-download']]);
  assert.equal(JSON.parse(await readFile(f.marker, 'utf8')).outcome, 'resumed');
  assert.equal((await maybeResumeImageCollector(f.config, f.deps)).reason, 'already-attempted');
  assert.equal(f.calls.length, 1);
  await assert.rejects(maybeResumeImageCollector({...f.config, resumeImagesLaunchLabel: 'another-service'}, f.deps), /INVALID_IMAGE_LAUNCH_LABEL/);
});

test('image resume refuses access stops, pending work, low actual free space and archive limits', async t => {
  const f = await imageResumeFixture(t), original = structuredClone(f.context.metadata);
  for (const changes of [{stage: 'collecting'}, {stage: 'paused'}, {stage: 'stopped', stoppedReason: 'HTTP 403'}, {stoppedReason: 'robots_denied'}, {error: 'failure'}, {counts: {request_failed: 1}}, {counts: {pending: 1}}]) {
    f.context.metadata = {...original, ...changes};
    assert.equal((await maybeResumeImageCollector(f.config, f.deps)).reason, 'metadata-incomplete');
  }
  f.context.metadata = structuredClone(original);
  f.context.freeBytes = 12 * 1024 ** 3 + 512 * 1024 ** 2 - 1;
  assert.equal((await maybeResumeImageCollector(f.config, f.deps)).reason, 'disk-reserve');
  f.context.freeBytes = 14 * 1024 ** 3;
  f.context.metadata.archiveAllocatedBytes = 35e9;
  assert.equal((await maybeResumeImageCollector(f.config, f.deps)).reason, 'archive-limit');
  f.context.metadata = structuredClone(original); f.context.image.stage = 'downloading'; f.context.alive = true;
  assert.equal((await maybeResumeImageCollector(f.config, f.deps)).reason, 'already-running');
  assert.equal(f.calls.length, 0);
  await assert.rejects(stat(f.marker), error => error.code === 'ENOENT');
});

test('image resume requires the matching coordinator pause and never revives an image access stop', async t => {
  const f = await imageResumeFixture(t), original = structuredClone(f.context.image);
  for (const changes of [{stoppedReason: 'HTTP 403 access denied'}, {stoppedReason: 'Robots denied'}, {downloaded: original.downloaded + 1}, {stage: 'downloading'}]) {
    f.context.image = {...original, ...changes};
    assert.equal((await maybeResumeImageCollector(f.config, f.deps)).reason, 'image-pause-not-owned');
  }
  f.context.image = original; f.context.audit.pausedBy = 'another-worker';
  assert.equal((await maybeResumeImageCollector(f.config, f.deps)).reason, 'image-pause-not-owned');
  f.context.audit.pausedBy = 'catalog-sync'; f.context.alive = true;
  assert.equal((await maybeResumeImageCollector(f.config, f.deps)).reason, 'already-running', 'an existing PID is never restarted, even if the old status says stopped');
  assert.equal(f.calls.length, 0);
});

test('sync error reporting allows known lowercase codes without copying arbitrary private values', () => {
  assert.equal(syncErrorCode({code: 'receipt_metadata_mismatch', message: 'private provider output'}), 'receipt_metadata_mismatch');
  assert.equal(syncErrorCode({code: 'unknown_private_token_value', message: 'private provider output'}), 'SYNC_STOPPED');
  assert.equal(syncErrorCode({message: 'TARGET_BASELINE_CHANGED'}), 'TARGET_BASELINE_CHANGED');
});

test('a failed image kickstart is audited without exposing output or retrying automatically', async t => {
  const f = await imageResumeFixture(t);
  f.deps.launch = async () => {f.calls.push('attempt'); throw Object.assign(new Error('private process output'), {code: 'ERR_FIXTURE'});};
  assert.equal((await maybeResumeImageCollector(f.config, f.deps)).reason, 'launch-failed');
  assert.equal((await maybeResumeImageCollector(f.config, f.deps)).reason, 'already-attempted');
  assert.equal(f.calls.length, 1);
  const text = await readFile(f.marker, 'utf8');
  assert.equal(text.includes('private process output'), false);
  assert.equal(JSON.parse(text).outcome, 'launch-failed');
});

test('the guarded backup can copy a read-only SQLite snapshot inside a read transaction', async t => {
  const root = await mkdtemp(join(tmpdir(), 'osudh-backup-snapshot-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const sourcePath = join(root, 'source.sqlite'), destination = join(root, 'backup.sqlite');
  const writer = new DatabaseSync(sourcePath); writer.exec('CREATE TABLE sample(value TEXT); INSERT INTO sample VALUES(\'kept\')'); writer.close();
  const source = new DatabaseSync(sourcePath, {readOnly: true}); source.exec('BEGIN');
  await backup(source, destination); source.exec('COMMIT'); source.close();
  const saved = new DatabaseSync(destination, {readOnly: true});
  assert.equal(saved.prepare('SELECT value FROM sample').get().value, 'kept'); saved.close();
});

test('sync selection prioritizes new matched products and resumes new gallery changes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'osudh-sync-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const options = {metadataPath: join(root, 'metadata.sqlite'), imageCatalogPath: join(root, 'images.sqlite'), databasePath: join(root, 'app.sqlite'), statePath: join(root, 'state.sqlite'), batchSize: 1};
  const metadata = new DatabaseSync(options.metadataPath);
  metadata.exec('CREATE TABLE products(sequence INTEGER PRIMARY KEY,source_url TEXT,source_id TEXT,category TEXT,record_json TEXT,status TEXT)');
  for (const [id, status] of [[1, 'matched'], [2, 'matched'], [3, 'pending'], [4, 'redirect_refused'], [5, 'matched']]) {
    metadata.prepare('INSERT INTO products VALUES(?,?,?,?,?,?)').run(id, `https://www.1mg.com/drugs/fixture-${id}`, String(id), 'drugs', JSON.stringify({id}), status);
  }
  metadata.close();
  const images = new DatabaseSync(options.imageCatalogPath);
  images.exec('CREATE TABLE images(id TEXT PRIMARY KEY,path TEXT,mime TEXT,bytes INTEGER,sha256 TEXT,status TEXT); CREATE TABLE image_sources(image_id TEXT,product_url TEXT)');
  for (const id of [1, 2, 3, 4]) {
    images.prepare('INSERT INTO images VALUES(?,?,?,?,?,?)').run(String(id), `images/${id}`, 'image/avif', id * 100, String(id), 'downloaded');
    images.prepare('INSERT INTO image_sources VALUES(?,?)').run(String(id), `https://www.1mg.com/drugs/fixture-${id}`);
  }
  const app = new DatabaseSync(options.databasePath);
  app.exec('CREATE TABLE catalog_import_sources(source_key TEXT PRIMARY KEY)');
  app.prepare('INSERT INTO catalog_import_sources VALUES(?)').run('tata1mg:drugs:1');
  app.close();
  const first = selectSyncBatch(options);
  assert.equal(first[0].key, 'tata1mg:drugs:2');
  const state = new DatabaseSync(options.statePath);
  state.prepare('INSERT INTO published VALUES(?,?,?)').run(first[0].key, first[0].fingerprint, new Date().toISOString());
  const second = selectSyncBatch(options);
  assert.equal(second[0].key, 'tata1mg:drugs:1');
  state.prepare('INSERT INTO published VALUES(?,?,?)').run(second[0].key, second[0].fingerprint, new Date().toISOString());
  assert.deepEqual(selectSyncBatch(options), [], 'pending, refused, no-image and unchanged rows are skipped');
  images.prepare('UPDATE images SET sha256=? WHERE id=?').run('new-checksum', '2');
  const changed = selectSyncBatch(options);
  assert.equal(changed[0].key, 'tata1mg:drugs:2');
  assert.notEqual(changed[0].fingerprint, first[0].fingerprint);
  state.close(); images.close();
  assert.throws(() => selectSyncBatch({...options, batchSize: 1001}), /INVALID_BATCH_SIZE/);
});

test('post-publication verification checks exact prices, source facts and uploaded galleries', async () => {
  const imageOrigin = 'https://catalog.example';
  const imageId = 'a'.repeat(64);
  const image = {image_id: imageId, relative_path: `aa/1mg-${imageId}.avif`, mime: 'image/avif', size: 100, sha256: 'b'.repeat(64), position: 0, alt: 'Fixture', object_url: `${imageOrigin}/tata1mg/aa/1mg-${imageId}.avif`};
  const entry = {key: 'tata1mg:drugs:1', product: {id: 5, name: 'Fixture', price: 100.12, old: 123.45, orderable: false}, sourceJson: {sourceProductId: '1', description: 'Factual summary'}, images: [image]};
  const snapshot = {entries: [entry]};
  let product = {...entry.product, id: 99};
  const client = {query: async sql => ({rows: sql.includes('p.data') ? [{source_key: entry.key, source_json: JSON.stringify(entry.sourceJson), id: 99, data: JSON.stringify(product)}] : [{...image, product_id: 99}]})};
  assert.deepEqual(await verifySyncedBatch(client, snapshot, imageOrigin), {products: 1, images: 1});
  product = {...product, price: 100};
  await assert.rejects(verifySyncedBatch(client, snapshot, imageOrigin), /VERIFY_CONTENT/);
});

test('an unfinished durable cohort resumes before newly matched products or gallery changes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'osudh-sync-inflight-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const options = {metadataPath: join(root, 'metadata.sqlite'), imageCatalogPath: join(root, 'images.sqlite'), databasePath: join(root, 'app.sqlite'), statePath: join(root, 'state.sqlite'), batchSize: 1};
  const metadata = new DatabaseSync(options.metadataPath);
  metadata.exec('CREATE TABLE products(sequence INTEGER PRIMARY KEY,source_url TEXT,source_id TEXT,category TEXT,record_json TEXT,status TEXT)');
  for (const id of [1, 2]) metadata.prepare('INSERT INTO products VALUES(?,?,?,?,?,?)').run(id, `https://www.1mg.com/drugs/fixture-${id}`, String(id), 'drugs', JSON.stringify({id}), id === 1 ? 'matched' : 'pending');
  const images = new DatabaseSync(options.imageCatalogPath);
  images.exec('CREATE TABLE images(id TEXT PRIMARY KEY,path TEXT,mime TEXT,bytes INTEGER,sha256 TEXT,status TEXT); CREATE TABLE image_sources(image_id TEXT,product_url TEXT)');
  for (const id of [1, 2]) {
    images.prepare('INSERT INTO images VALUES(?,?,?,?,?,?)').run(String(id), `images/${id}`, 'image/avif', 100, String(id), 'downloaded');
    images.prepare('INSERT INTO image_sources VALUES(?,?)').run(String(id), `https://www.1mg.com/drugs/fixture-${id}`);
  }
  const app = new DatabaseSync(options.databasePath);
  app.exec('CREATE TABLE catalog_import_sources(source_key TEXT PRIMARY KEY)');
  const first = selectSyncBatch(options);
  persistSyncBatch(options.statePath, first);
  app.prepare('INSERT INTO catalog_import_sources VALUES(?)').run(first[0].key);
  metadata.prepare("UPDATE products SET status='matched' WHERE source_id='2'").run();
  images.prepare("UPDATE images SET sha256='a later gallery checksum' WHERE id='1'").run();
  assert.deepEqual(selectSyncBatch(options), first, 'local import and new metadata must not move unfinished work behind newer products');
  assert.deepEqual(selectSyncBatch({...options, metadataPath: join(root, 'temporarily-unavailable.sqlite')}), first, 'the durable cohort is read before opening mutable source ledgers');
  assert.throws(() => persistSyncBatch(options.statePath, [{key: 'tata1mg:drugs:2', fingerprint: 'f'.repeat(64)}]), /INFLIGHT_BATCH_CHANGED/);
  const progress = completeSyncBatch(options.statePath, first, {cloudProducts: 23314, cloudImages: 71922});
  assert.deepEqual(progress, {cumulativePublishedCheckpoints: 1, cloudProducts: 23314, cloudImages: 71922});
  assert.deepEqual(syncProgress(options.statePath), progress, 'cumulative progress survives worker restarts');
  assert.equal(selectSyncBatch(options)[0].key, 'tata1mg:drugs:2');
  const state = new DatabaseSync(options.statePath);
  assert.equal(state.prepare('SELECT fingerprint FROM published WHERE source_key=?').get(first[0].key).fingerprint, first[0].fingerprint, 'the selected fingerprint stays fixed so later gallery changes receive another pass');
  assert.equal(state.prepare('SELECT COUNT(*) AS count FROM inflight').get().count, 0);
  state.close(); app.close(); images.close(); metadata.close();
});

test('checkpoint writes and inflight deletion roll back together and corrupt cohorts fail closed', async t => {
  const root = await mkdtemp(join(tmpdir(), 'osudh-sync-atomic-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const statePath = join(root, 'state.sqlite'), batch = [{key: 'tata1mg:otc:123', fingerprint: 'a'.repeat(64)}];
  persistSyncBatch(statePath, batch);
  const state = new DatabaseSync(statePath);
  state.exec("CREATE TRIGGER fail_checkpoint BEFORE INSERT ON published BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
  assert.throws(() => completeSyncBatch(statePath, batch), /fixture failure/);
  assert.equal(state.prepare('SELECT COUNT(*) AS count FROM inflight').get().count, 1);
  assert.equal(state.prepare('SELECT COUNT(*) AS count FROM published').get().count, 0);
  state.exec('DROP TRIGGER fail_checkpoint');
  completeSyncBatch(statePath, batch);
  assert.equal(state.prepare('SELECT COUNT(*) AS count FROM inflight').get().count, 0);
  for (const value of [[], [{key: 'bad', fingerprint: 'a'.repeat(64)}], [batch[0], batch[0]], [{...batch[0], fingerprint: 'invalid'}], Array(1001).fill(batch[0])]) assert.throws(() => checkedSyncBatch(value), /INVALID_INFLIGHT_BATCH/);
  state.prepare('INSERT INTO inflight VALUES(1,?)').run('{not json');
  assert.throws(() => selectSyncBatch({statePath, batchSize: 50}), /INVALID_INFLIGHT_BATCH/);
  state.close();
});
