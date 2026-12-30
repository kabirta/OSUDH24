import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp, mkdir, readFile, writeFile, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {catalogUploadSourceKeys, createRequestLimiter, uploadCatalogImages} from './upload-catalog-images.mjs';

const imageOrigin = 'https://fixture.public.blob.vercel-storage.com';
const token = 'fixture-token-private-value';
const key = id => `tata1mg/${id.slice(0, 2)}/1mg-${id}.avif`;
const objectUrl = id => `${imageOrigin}/${key(id)}`;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const missing = path => assert.rejects(stat(path), error => error.code === 'ENOENT');

async function fixture(t, count = 2) {
  const projectRoot = await mkdtemp(join(tmpdir(), 'osudh-blob-upload-'));
  t.after(() => rm(projectRoot, {recursive: true, force: true}));
  const databasePath = join(projectRoot, 'data/store.sqlite');
  const imageRoot = join(projectRoot, 'data/images');
  const manifestPath = join(projectRoot, 'data/release/manifest.json');
  const journalPath = join(projectRoot, 'data/release/journal.jsonl');
  await mkdir(imageRoot, {recursive: true});
  const db = new DatabaseSync(databasePath);
  db.exec(`CREATE TABLE catalog_import_images (
    image_id TEXT NOT NULL, product_id INTEGER NOT NULL, relative_path TEXT NOT NULL,
    mime TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT, position INTEGER NOT NULL,
    alt TEXT, PRIMARY KEY(product_id,image_id)
  )`);
  db.exec('CREATE TABLE catalog_import_sources(source_key TEXT PRIMARY KEY,product_id INTEGER NOT NULL UNIQUE)');
  const images = [];
  for (let index = 0; index < count; index += 1) {
    const imageId = (index + 1).toString(16).padStart(64, '0');
    const bytes = await sharp({create: {width: 12, height: 12, channels: 3, background: {r: 30 + index, g: 90, b: 160}}}).avif().toBuffer();
    const relative = `${imageId.slice(0, 2)}/1mg-${imageId}.avif`;
    await mkdir(join(imageRoot, imageId.slice(0, 2)), {recursive: true});
    await writeFile(join(imageRoot, relative), bytes);
    const image = {imageId, objectUrl: objectUrl(imageId), sha256: digest(bytes), size: bytes.length, bytes, relative};
    images.push(image);
    db.prepare('INSERT INTO catalog_import_images(image_id,product_id,relative_path,mime,size,sha256,position,alt) VALUES (?,?,?,?,?,?,?,?)')
      .run(imageId, index + 1, relative, 'image/avif', bytes.length, image.sha256, 0, 'Fixture package');
    db.prepare('INSERT INTO catalog_import_sources(source_key,product_id) VALUES (?,?)').run(`tata1mg:drugs:${index + 1}`, index + 1);
  }
  db.close();
  let time = 0;
  const now = () => time;
  const pause = async milliseconds => {time += milliseconds;};
  return {projectRoot, databasePath, imageRoot, manifestPath, journalPath, images,
    advance: milliseconds => {time += milliseconds;},
    options: {projectRoot, databasePath, imageRoot, manifestPath, journalPath, imageOrigin, token, now, pause, log: () => {}}};
}

function fakeSdk() {
  const objects = new Map();
  const calls = {put: [], get: [], list: []};
  const sdk = {
    async put(pathname, body, options) {
      calls.put.push({pathname, options});
      assert.equal(options.access, 'public');
      assert.equal(options.addRandomSuffix, false);
      assert.equal(options.allowOverwrite, false);
      assert.equal(options.contentType, 'image/avif');
      assert.equal(options.cacheControlMaxAge, 31_536_000);
      assert.equal(options.token, token);
      if (objects.has(pathname)) throw Object.assign(new Error('This blob already exists'), {status: 409});
      objects.set(pathname, {bytes: Buffer.from(body), contentType: 'image/avif'});
      return {url: `${imageOrigin}/${pathname}`, pathname, contentType: 'image/avif'};
    },
    async get(url, options) {
      calls.get.push({url, options});
      const pathname = new URL(url).pathname.slice(1);
      const value = objects.get(pathname);
      if (!value) return null;
      return {statusCode: 200, stream: new ReadableStream({start(controller) {controller.enqueue(value.bytes); controller.close();}}),
        blob: {url, pathname, contentType: value.contentType, size: value.bytes.length}};
    },
    async list(options) {
      calls.list.push(options);
      return {blobs: [...objects].filter(([pathname]) => pathname.startsWith(options.prefix)).map(([pathname, value]) => ({url: `${imageOrigin}/${pathname}`, pathname, size: value.bytes.length})), hasMore: false};
    },
  };
  return {sdk, objects, calls};
}

const receipt = image => ({imageId: image.imageId, objectUrl: image.objectUrl, sha256: image.sha256, size: image.size});
const manifest = async path => JSON.parse(await readFile(path, 'utf8'));
const journal = async path => (await readFile(path, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));

test('dry-run validates registered AVIFs without invoking the SDK or creating upload output', async t => {
  const f = await fixture(t);
  const fake = fakeSdk();
  await uploadCatalogImages({...f.options, sdk: fake.sdk});
  assert.equal(fake.calls.put.length + fake.calls.get.length + fake.calls.list.length, 0);
  await missing(f.manifestPath);
  await missing(f.journalPath);
  const db = new DatabaseSync(f.databasePath);
  db.prepare('UPDATE catalog_import_images SET sha256 = ? WHERE image_id = ?').run('f'.repeat(64), f.images[0].imageId);
  db.close();
  await assert.rejects(uploadCatalogImages({...f.options, sdk: fake.sdk}));
  assert.equal(fake.calls.put.length, 0);
});

test('programmatic uploads disable hidden SDK retries and restore the caller environment', async t => {
  const original = process.env.VERCEL_BLOB_RETRIES;
  t.after(() => {if (original === undefined) delete process.env.VERCEL_BLOB_RETRIES; else process.env.VERCEL_BLOB_RETRIES = original;});
  process.env.VERCEL_BLOB_RETRIES = '7';
  const f = await fixture(t, 1), fake = fakeSdk();
  await uploadCatalogImages({...f.options, apply: true, sdkLoader: async () => {assert.equal(process.env.VERCEL_BLOB_RETRIES, '0'); return fake.sdk;}});
  assert.equal(process.env.VERCEL_BLOB_RETRIES, '7');
  await assert.rejects(uploadCatalogImages({...f.options, apply: true, sdkLoader: async () => {assert.equal(process.env.VERCEL_BLOB_RETRIES, '0'); throw new Error('fixture module failure');}}));
  assert.equal(process.env.VERCEL_BLOB_RETRIES, '7');
});

test('uploads deduplicate exact registrations and resume durable receipts without repeating successful puts', async t => {
  const f = await fixture(t);
  const db = new DatabaseSync(f.databasePath);
  const row = db.prepare('SELECT * FROM catalog_import_images LIMIT 1').get();
  db.prepare('INSERT INTO catalog_import_images(image_id,product_id,relative_path,mime,size,sha256,position,alt) VALUES (?,?,?,?,?,?,?,?)')
    .run(row.image_id, 100, row.relative_path, row.mime, row.size, row.sha256, 0, 'A different owner');
  db.close();
  const fake = fakeSdk();
  await uploadCatalogImages({...f.options, apply: true, sdk: fake.sdk});
  assert.equal(fake.calls.put.length, 2);
  assert.deepEqual((await manifest(f.manifestPath)).images, f.images.map(receipt));
  assert.deepEqual((await journal(f.journalPath)).map(({imageId, objectUrl, sha256, size}) => ({imageId, objectUrl, sha256, size})).sort((left, right) => left.imageId.localeCompare(right.imageId)), f.images.map(receipt));
  fake.calls.put.length = 0;
  await uploadCatalogImages({...f.options, apply: true, sdk: fake.sdk});
  assert.equal(fake.calls.put.length, 0);
  assert.equal(fake.calls.list.length, 2);
  assert.deepEqual((await manifest(f.manifestPath)).images, f.images.map(receipt));
});

test('manifest ordering is canonical when upload successes complete in reverse order', async t => {
  const f = await fixture(t, 2), fake = fakeSdk(), put = fake.sdk.put;
  fake.sdk.put = async (pathname, bytes, options) => {
    if (pathname === key(f.images[0].imageId)) {
      let completed = false;
      for (let attempt = 0; attempt < 1000; attempt++) {
        const content = await readFile(f.journalPath, 'utf8');
        if (content.includes(f.images[1].imageId)) {completed = true; break;}
        await new Promise(resolveTick => setImmediate(resolveTick));
      }
      assert.equal(completed, true);
    }
    return put(pathname, bytes, options);
  };
  await uploadCatalogImages({...f.options, concurrency: 2, apply: true, sdk: fake.sdk});
  assert.deepEqual((await journal(f.journalPath)).map(value => value.imageId), [f.images[1].imageId, f.images[0].imageId]);
  assert.deepEqual((await manifest(f.manifestPath)).images.map(value => value.imageId), f.images.map(value => value.imageId));
});

test('scoped batches reuse one indexed global journal and verify only selected object metadata', async t => {
  const f = await fixture(t, 3), fake = fakeSdk();
  const heads = [];
  fake.sdk.head = async url => {
    heads.push(url); const pathname = new URL(url).pathname.slice(1), value = fake.objects.get(pathname);
    return {url, pathname, size: value?.bytes.length, contentType: value?.contentType};
  };
  const first = {...f.options, sourceKeys: ['tata1mg:drugs:1'], apply: true, sdk: fake.sdk};
  await uploadCatalogImages(first);
  assert.equal(fake.calls.put.length, 1);
  assert.equal(fake.calls.list.length, 0);
  assert.deepEqual((await manifest(f.manifestPath)).images, [receipt(f.images[0])]);
  const secondPath = join(f.projectRoot, 'data/release/second.json');
  await uploadCatalogImages({...first, manifestPath: secondPath, sourceKeys: ['tata1mg:drugs:2']});
  assert.equal(fake.calls.put.length, 2);
  assert.deepEqual((await manifest(secondPath)).images, [receipt(f.images[1])]);
  assert.deepEqual((await journal(f.journalPath)).map(value => value.imageId), f.images.slice(0, 2).map(value => value.imageId));
  const repeated = await uploadCatalogImages(first);
  assert.equal(repeated.resumed, 1);
  assert.equal(fake.calls.put.length, 2);
  assert.equal(heads.length, 3);
  const index = new DatabaseSync(`${f.journalPath}.sqlite`, {readOnly: true});
  assert.equal(index.prepare('SELECT COUNT(*) AS count FROM upload_receipts').get().count, 2); index.close();
  for (const keys of [[], ['bad'], ['tata1mg:drugs:1', 'tata1mg:drugs:1'], Array.from({length: 1001}, (_, i) => `tata1mg:drugs:${i + 1}`)]) assert.throws(() => catalogUploadSourceKeys(keys));
  await assert.rejects(uploadCatalogImages({...first, sourceKeys: ['tata1mg:drugs:999']}), error => error.code === 'unknown_source_key');
});

test('conflicting metadata for one image identifier is rejected before any upload', async t => {
  const f = await fixture(t, 1);
  const db = new DatabaseSync(f.databasePath);
  const row = db.prepare('SELECT * FROM catalog_import_images').get();
  db.prepare('INSERT INTO catalog_import_images(image_id,product_id,relative_path,mime,size,sha256,position) VALUES (?,?,?,?,?,?,?)')
    .run(row.image_id, 2, row.relative_path, row.mime, row.size + 1, row.sha256, 0);
  db.close();
  const fake = fakeSdk();
  await assert.rejects(uploadCatalogImages({...f.options, apply: true, sdk: fake.sdk}));
  assert.equal(fake.calls.put.length, 0);
  await missing(f.manifestPath);
});

test('an existing key is accepted only after GET verifies its exact bytes, size and MIME', async t => {
  const f = await fixture(t, 1);
  const fake = fakeSdk();
  fake.objects.set(key(f.images[0].imageId), {bytes: f.images[0].bytes, contentType: 'image/avif'});
  await uploadCatalogImages({...f.options, apply: true, sdk: fake.sdk});
  assert.equal(fake.calls.put.length, 1);
  assert.equal(fake.calls.get.length, 1);
  assert.deepEqual((await manifest(f.manifestPath)).images, f.images.map(receipt));
  for (const mismatch of ['checksum', 'size', 'mime']) {
    const other = await fixture(t, 1);
    const broken = fakeSdk();
    const bytes = mismatch === 'size' ? Buffer.concat([other.images[0].bytes, Buffer.from([0])]) : Buffer.from(other.images[0].bytes);
    if (mismatch === 'checksum') bytes[bytes.length - 1] ^= 1;
    broken.objects.set(key(other.images[0].imageId), {bytes, contentType: mismatch === 'mime' ? 'image/png' : 'image/avif'});
    await assert.rejects(uploadCatalogImages({...other.options, apply: true, sdk: broken.sdk}));
    assert.equal(broken.calls.get.length, 1);
    await missing(other.manifestPath);
  }
});

test('transient provider failures retry within the requested limit without exposing credentials', async t => {
  const f = await fixture(t, 1);
  const fake = fakeSdk();
  const put = fake.sdk.put;
  let attempts = 0;
  const pauses = [], logs = [];
  fake.sdk.put = async (...args) => {
    attempts += 1;
    if (attempts < 3) throw Object.assign(new Error(`private ${token}`), {name: attempts === 1 ? 'BlobServiceRateLimited' : 'BlobServiceNotAvailable', status: attempts === 1 ? 429 : 503, retryAfter: 0});
    return put(...args);
  };
  await uploadCatalogImages({...f.options, apply: true, sdk: fake.sdk, attempts: 3, pause: async ms => {pauses.push(ms); await f.options.pause(ms);}, log: message => logs.push(message)});
  assert.equal(attempts, 3);
  assert.equal(pauses.filter(milliseconds => milliseconds >= 250).length, 2);
  assert.equal(JSON.stringify(logs).includes(token), false);
  assert.deepEqual((await manifest(f.manifestPath)).images, f.images.map(receipt));
});

test('an interrupted existing-object GET stream retries before recording success', async t => {
  const f = await fixture(t, 1);
  const fake = fakeSdk();
  fake.objects.set(key(f.images[0].imageId), {bytes: f.images[0].bytes, contentType: 'image/avif'});
  const get = fake.sdk.get;
  let attempts = 0;
  fake.sdk.get = async (...args) => {
    const result = await get(...args);
    if (++attempts === 1) result.stream = new ReadableStream({start(controller) {controller.error(new TypeError('network interrupted'));}});
    return result;
  };
  await uploadCatalogImages({...f.options, apply: true, sdk: fake.sdk, attempts: 2});
  assert.equal(fake.calls.put.length, 1);
  assert.equal(fake.calls.get.length, 2);
  assert.deepEqual((await manifest(f.manifestPath)).images, f.images.map(receipt));
});

test('failure caps stop new work and never publish an incomplete manifest', async t => {
  const f = await fixture(t, 3);
  const fake = fakeSdk();
  let attempts = 0;
  fake.sdk.put = async () => {attempts += 1; throw Object.assign(new Error(`private ${token}`), {name: 'BlobServiceNotAvailable', status: 503});};
  const error = await uploadCatalogImages({...f.options, apply: true, sdk: fake.sdk, attempts: 2, concurrency: 1, maxFailures: 1}).then(() => null, error => error);
  assert.ok(error);
  assert.equal(attempts, 2);
  assert.equal(error.message.includes(token), false);
  assert.equal(JSON.stringify(error.report || {}).includes(token), false);
  await missing(f.manifestPath);
});

test('wrong upload origins and forged resume receipts are rejected without publishing a manifest', async t => {
  const f = await fixture(t, 1);
  const fake = fakeSdk();
  fake.sdk.put = async (pathname) => ({url: `https://other.example.test/${pathname}`, pathname, contentType: 'image/avif'});
  await assert.rejects(uploadCatalogImages({...f.options, apply: true, sdk: fake.sdk}));
  await missing(f.manifestPath);
  const other = await fixture(t, 1);
  const pristine = fakeSdk();
  await mkdir(join(other.projectRoot, 'data/release'), {recursive: true});
  await writeFile(other.journalPath, JSON.stringify({...receipt(other.images[0]), objectUrl: 'https://other.example.test/wrong.avif'}) + '\n');
  await assert.rejects(uploadCatalogImages({...other.options, apply: true, sdk: pristine.sdk}));
  assert.equal(pristine.calls.put.length, 0);
});

test('a torn final journal entry is discarded before resuming valid successes', async t => {
  const f = await fixture(t);
  const fake = fakeSdk();
  fake.objects.set(key(f.images[0].imageId), {bytes: f.images[0].bytes, contentType: 'image/avif'});
  await mkdir(join(f.projectRoot, 'data/release'), {recursive: true});
  await writeFile(f.journalPath, JSON.stringify(receipt(f.images[0])) + '\n{"imageId":"interrupted');
  await uploadCatalogImages({...f.options, apply: true, sdk: fake.sdk});
  assert.equal(fake.calls.put.length, 1);
  assert.equal((await journal(f.journalPath)).length, 2);
  assert.deepEqual((await manifest(f.manifestPath)).images, f.images.map(receipt));
});

test('final inventory size or key disagreement blocks the release manifest while preserving success receipts', async t => {
  const f = await fixture(t);
  const fake = fakeSdk();
  const list = fake.sdk.list;
  fake.sdk.list = async options => {
    const result = await list(options);
    result.blobs[0].size += 1;
    return result;
  };
  await assert.rejects(uploadCatalogImages({...f.options, apply: true, sdk: fake.sdk}));
  assert.equal((await journal(f.journalPath)).length, 2);
  await missing(f.manifestPath);
});

test('concurrency is bounded and invalid limits are rejected before SDK calls', async t => {
  const f = await fixture(t, 8);
  const fake = fakeSdk();
  const put = fake.sdk.put;
  let active = 0, maximum = 0;
  fake.sdk.put = async (...args) => {
    active += 1; maximum = Math.max(maximum, active);
    try {await new Promise(resolve => setImmediate(resolve)); return await put(...args);}
    finally {active -= 1;}
  };
  await uploadCatalogImages({...f.options, apply: true, sdk: fake.sdk, concurrency: 3});
  assert.ok(maximum >= 1 && maximum <= 3);
  await uploadCatalogImages({...f.options, apply: true, sdk: fake.sdk, concurrency: 96});
  for (const concurrency of [0, 129, 1.5]) {
    await assert.rejects(uploadCatalogImages({...f.options, apply: true, sdk: fake.sdk, concurrency}));
  }
  for (const requestsPerSecond of [0, 61, 1.5]) {
    await assert.rejects(uploadCatalogImages({...f.options, apply: true, sdk: fake.sdk, requestsPerSecond}));
  }
});

test('all upload, conflict GET and inventory retry starts share one request pace', async t => {
  const f = await fixture(t, 1);
  const fake = fakeSdk();
  fake.objects.set(key(f.images[0].imageId), {bytes: f.images[0].bytes, contentType: 'image/avif'});
  const starts = [];
  for (const command of ['put', 'get', 'list']) {
    const original = fake.sdk[command];
    let attempts = 0;
    fake.sdk[command] = async (...args) => {
      starts.push({command, time: f.options.now()});
      if (++attempts === 1) throw Object.assign(new Error('temporary provider failure'), {status: command === 'put' ? 429 : 503});
      return original(...args);
    };
  }
  await uploadCatalogImages({...f.options, apply: true, sdk: fake.sdk, attempts: 2, requestsPerSecond: 10});
  assert.deepEqual(starts.map(start => start.command), ['put', 'put', 'get', 'get', 'list', 'list']);
  for (let index = 1; index < starts.length; index += 1) assert.ok(starts[index].time - starts[index - 1].time >= 100);
  assert.deepEqual((await manifest(f.manifestPath)).images, f.images.map(receipt));
});

test('the shared request limiter spaces starts while earlier requests remain in flight', {timeout: 2000}, async () => {
  let time = 0;
  const starts = [], releases = [];
  let allStarted;
  const started = new Promise(resolve => {allStarted = resolve;});
  const run = createRequestLimiter({requestsPerSecond: 10, now: () => time, pause: async milliseconds => {time += milliseconds;}});
  const requests = Array.from({length: 5}, (_, index) => run(() => {
    starts.push(time);
    if (starts.length === 5) allStarted();
    return new Promise(resolve => {releases.push(() => resolve(index));});
  }));
  await started;
  assert.deepEqual(starts, [0, 100, 200, 300, 400]);
  assert.equal(releases.length, 5, 'completion of earlier requests must not block later paced starts');
  releases.forEach(release => release());
  assert.deepEqual(await Promise.all(requests), [0, 1, 2, 3, 4]);
});

test('the limiter uses actual start time after idle periods instead of catching up in a burst', async () => {
  let time = 0;
  const run = createRequestLimiter({requestsPerSecond: 10, now: () => time, pause: async milliseconds => {time += milliseconds;}});
  assert.equal(await run(() => time), 0);
  assert.equal(await run(() => time), 100);
  time += 1000;
  assert.equal(await run(() => time), 1100);
  assert.equal(await run(() => time), 1200);
  for (const requestsPerSecond of [0, 61, 1.5]) assert.throws(() => createRequestLimiter({requestsPerSecond}));
});
