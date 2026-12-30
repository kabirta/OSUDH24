import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {openStorage} from './storage.mjs';
import {products} from './catalog.mjs';
import {catalogItem, handleAdmin} from './admin.mjs';
import {createProductImages, decodeProductImageHeader, MAX_PRODUCT_IMAGE_BYTES, preserveProductImage, productImageIdentity} from './product-images.mjs';

const png = (background = 'red', width = 12, height = 8) => sharp({create: {width, height, channels: 3, background}}).png().toBuffer();
const request = (bytes, extra = {}) => ({productId: 1, bytes, contentType: 'image/png', filename: 'product-1.png', alt: 'Sample medicine pack', uploadId: randomUUID(), expectedImageId: 'none', expectedProductIdentity: productImageIdentity(products[0]), adminId: 'test-admin', ...extra});
const removal = (item, extra = {}) => ({productId: item.id, expectedImageId: item.imageId || 'none', expectedProductIdentity: productImageIdentity(item), ...extra});

async function setup(t, options = {}) {
  const db = await openStorage({databasePath: ':memory:'});
  t.after(() => db.close());
  const calls = [];
  const images = await createProductImages({db, now: () => 1700000000000, onProductChanged: async (id, tx) => {
    assert.equal(tx, db);
    calls.push(id);
    await options.onProductChanged?.(id, tx);
  }});
  return {db, images, calls};
}

test('uploads normalize and auto-orient a real image while removing camera metadata', async t => {
  const {images, calls} = await setup(t);
  const original = await sharp({create: {width: 80, height: 40, channels: 3, background: 'green'}})
    .jpeg().withMetadata({orientation: 6, exif: {IFD0: {Artist: 'Private camera owner'}}}).toBuffer();
  assert.ok((await sharp(original).metadata()).exif);
  const {item} = await images.put(request(original, {contentType: 'image/jpeg', filename: 'pack.jpg'}));
  assert.equal(item.imageUrl, `/api/product-images/${item.imageId}`);
  assert.equal(item.imageAlt, 'Sample medicine pack');
  const asset = await images.get(item.imageId);
  assert.equal(asset.mime, 'image/webp');
  assert.match(asset.etag, /^[a-f0-9]{64}$/);
  assert.equal(asset.bytes.length, asset.size);
  assert.deepEqual([asset.width, asset.height], [40, 80]);
  const metadata = await sharp(asset.bytes).metadata();
  assert.equal(metadata.format, 'webp');
  assert.equal(metadata.exif, undefined);
  assert.equal(metadata.orientation, undefined);
  assert.equal(asset.bytes.includes(Buffer.from('Private camera owner')), false);
  assert.deepEqual(calls, [1]);
});

test('large dimensions are resized without enlarging small images', async t => {
  const {images} = await setup(t);
  const first = await images.put(request(await png('blue', 2000, 1000)));
  const resized = await images.get(first.item.imageId);
  assert.deepEqual([resized.width, resized.height], [1600, 800]);
  const second = await images.put(request(await png('blue', 10, 5), {uploadId: randomUUID(), expectedImageId: first.item.imageId}));
  const small = await images.get(second.item.imageId);
  assert.deepEqual([small.width, small.height], [10, 5]);
});

test('unsafe, corrupt, mismatched and oversized inputs never change product records', async t => {
  const {db, images, calls} = await setup(t);
  const valid = await png();
  const failures = [
    [request(valid, {contentType: 'image/svg+xml'}), 415],
    [request(Buffer.from('<svg><script>alert(1)</script></svg>'), {contentType: 'image/png'}), 415],
    [request(valid, {contentType: 'image/jpeg'}), 415],
    [request(Buffer.from('GIF89a'), {contentType: 'image/gif'}), 415],
    [request(valid.subarray(0, 8)), 422],
    [request(Buffer.alloc(0)), 422],
    [request(Buffer.alloc(MAX_PRODUCT_IMAGE_BYTES + 1)), 413],
    [request(valid, {filename: '../pack.png'}), 422],
    [request(valid, {filename: 'C:\\pack.png'}), 422],
    [request(valid, {filename: 'bad\nname.png'}), 422],
    [request(valid, {alt: 'x'.repeat(241)}), 422],
    [request(valid, {uploadId: 'not-a-uuid'}), 422],
    [request(valid, {expectedImageId: undefined}), 422],
    [request(valid, {expectedProductIdentity: undefined}), 422],
    [request(valid, {expectedProductIdentity: 'invalid'}), 422],
    [request(valid, {productId: 0}), 422],
    [request(valid, {productId: 999999}), 404],
  ];
  const before = await db.prepare('SELECT data FROM products WHERE id = 1').get();
  for (const [body, status] of failures) await assert.rejects(images.put(body), error => error.status === status);
  assert.deepEqual(await db.prepare('SELECT data FROM products WHERE id = 1').get(), before);
  assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM product_images').get()).count, 0);
  assert.equal(calls.length, 0);
});

test('decompression-size guard rejects valid source images above twenty megapixels', async t => {
  const {images} = await setup(t);
  const oversized = await png('white', 5001, 4000);
  assert.ok(oversized.length < MAX_PRODUCT_IMAGE_BYTES);
  await assert.rejects(images.put(request(oversized)), error => error.status === 422);
});

test('animated WebP files are rejected rather than silently choosing one medicine image frame', async t => {
  const {images} = await setup(t);
  const frames = Buffer.from([
    255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0,
    0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0, 255,
  ]);
  const animated = await sharp(frames, {raw: {width: 2, height: 4, channels: 3, pageHeight: 2}})
    .webp({loop: 0, delay: [100, 100]}).toBuffer();
  assert.equal((await sharp(animated).metadata()).pages, 2);
  await assert.rejects(images.put(request(animated, {contentType: 'image/webp', filename: 'animated.webp'})), error => error.status === 422);
  const still = await sharp(await png()).webp().toBuffer();
  const uploaded = await images.put(request(still, {contentType: 'image/webp', filename: 'still.webp'}));
  assert.equal((await images.get(uploaded.item.imageId)).mime, 'image/webp');
});

test('concurrent uploads compare the current image atomically and only one can replace it', async t => {
  const {images, calls} = await setup(t);
  const bytes = await png();
  const a = request(bytes), b = request(bytes);
  const results = await Promise.allSettled([images.put(a), images.put(b)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter(result => result.status === 'rejected')[0].reason.status, 409);
  assert.equal(calls.length, 1);
  const winner = results.find(result => result.status === 'fulfilled').value.item;
  assert.ok(await images.get(winner.imageId));
});

test('upload retry is idempotent and a UUID cannot be reused for another product or payload', async t => {
  const {db, images, calls} = await setup(t);
  const body = request(await png());
  const first = await images.put(body);
  assert.deepEqual(await images.put(body), first);
  assert.deepEqual(calls, [1], 'a successful retry does not queue another catalog mutation');
  for (const changed of [
    {...body, productId: 2}, {...body, bytes: await png('blue')},
    {...body, filename: 'other.png'}, {...body, alt: 'Another description'},
  ]) await assert.rejects(images.put(changed), error => error.status === 409);
  assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM product_images').get()).count, 1);
  await images.remove(removal(first.item));
  await assert.rejects(images.put({...body, productId: 2}), error => error.status === 409, 'removed image IDs remain reserved');
});

test('replacement and removal release old bytes, block stale changes, and preserve other catalog fields', async t => {
  const {db, images, calls} = await setup(t);
  const first = await images.put(request(await png()));
  const second = await images.put(request(await png('blue'), {expectedImageId: first.item.imageId}));
  assert.equal(await images.get(first.item.imageId), null);
  assert.equal((await db.prepare('SELECT data FROM product_images WHERE id = ?').get(first.item.imageId)).data, null);
  await assert.rejects(images.remove(removal(first.item)), error => error.status === 409);
  await assert.rejects(images.put(request(await png(), {expectedImageId: first.item.imageId})), error => error.status === 409);
  const removed = await images.remove(removal(second.item));
  for (const field of ['imageId', 'imageUrl', 'imageAlt']) assert.equal(Object.hasOwn(removed.item, field), false);
  assert.equal(removed.item.name, products[0].name);
  assert.equal(removed.item.price, products[0].price);
  assert.equal(await images.get(second.item.imageId), null);
  assert.deepEqual(await images.remove(removal(second.item)), removed, 'network retry of a completed removal succeeds');
  assert.deepEqual(calls, [1, 1, 1]);
});

test('failed catalog queue writes roll back image bytes and product references together', async t => {
  const {db, images} = await setup(t, {onProductChanged: async () => {throw new Error('Test queue unavailable');}});
  const before = await db.prepare('SELECT data FROM products WHERE id = 1').get();
  await assert.rejects(images.put(request(await png())), /Test queue unavailable/);
  assert.deepEqual(await db.prepare('SELECT data FROM products WHERE id = 1').get(), before);
  assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM product_images').get()).count, 0);
});

test('normal product edits preserve managed image references and cannot forge arbitrary URLs', async t => {
  const {images} = await setup(t);
  const {item} = await images.put(request(await png()));
  const edited = catalogItem('products', {...products[0], price: 250}, 1, item);
  for (const field of ['imageId', 'imageUrl', 'imageAlt']) assert.equal(edited[field], item[field]);
  assert.equal(catalogItem('products', {...item, price: 250}, 1, item).imageId, item.imageId);
  for (const body of [
    {...products[0], imageUrl: 'https://example.test/pack.jpg'},
    {...products[0], imageUrl: `/api/product-images/${randomUUID()}`},
    {...products[0], imageId: randomUUID()},
    {...products[0], imageAlt: 'changed outside importer'},
  ]) assert.throws(() => catalogItem('products', body, 1, item), error => error.status === 422);
  assert.throws(() => catalogItem('products', {...products[0], imageId: randomUUID()}, 2), error => error.status === 422);
  assert.deepEqual(preserveProductImage({}, {}), {});
});

test('a reviewed medicine identity guards uploads and removals independently of its current image', async t => {
  const {db, images} = await setup(t);
  const reviewed = {...products[0], name: 'Sample medicine 500 mg', size: '10 tablets', composition: ['Sample ingredient 500 mg']};
  await db.prepare('UPDATE products SET data = ? WHERE id = 1').run(JSON.stringify(reviewed));
  const body = request(await png(), {expectedProductIdentity: productImageIdentity(reviewed)});
  const first = await images.put(body);
  const changed = {...first.item, name: 'Sample medicine 650 mg', composition: ['Sample ingredient 650 mg']};
  await db.prepare('UPDATE products SET data = ? WHERE id = 1').run(JSON.stringify(changed));
  await assert.rejects(images.put({...body, uploadId: randomUUID(), expectedImageId: first.item.imageId}), error => error.status === 409);
  await assert.rejects(images.put(body), error => error.status === 409, 'even an upload retry must refer to the currently reviewed medicine');
  await assert.rejects(images.remove(removal(first.item)), error => error.status === 409);
  assert.equal((await db.prepare('SELECT data FROM products WHERE id = 1').get()).data, JSON.stringify(changed));
  assert.ok(await images.get(first.item.imageId), 'rejected operations never alter the existing asset');
});

test('identity is rechecked inside the write transaction after image processing', async t => {
  const {db, images} = await setup(t);
  const reviewed = {...products[0], name: 'Sample medicine 500 mg', composition: ['Sample ingredient 500 mg']};
  const changed = {...reviewed, name: 'Sample medicine 650 mg', composition: ['Sample ingredient 650 mg']};
  await db.prepare('UPDATE products SET data = ? WHERE id = 1').run(JSON.stringify(reviewed));
  const transaction = db.transaction.bind(db);
  let first = true;
  db.transaction = async operation => {
    if (first) {
      first = false;
      // Simulate a separate administrator committing after preflight validation
      // and before the image writer acquires the catalog transaction.
      await transaction(tx => tx.prepare('UPDATE products SET data = ? WHERE id = 1').run(JSON.stringify(changed)));
    }
    return transaction(operation);
  };
  await assert.rejects(images.put(request(await png(), {expectedProductIdentity: productImageIdentity(reviewed)})), error => error.status === 409);
  assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM product_images').get()).count, 0);
  assert.equal(JSON.parse((await db.prepare('SELECT data FROM products WHERE id = 1').get()).data).name, changed.name);
});

test('price, alias and display-only changes retain the reviewed medicine identity and image', async t => {
  const {db, images, calls} = await setup(t);
  const body = request(await png());
  const first = await images.put(body);
  const harmless = {...first.item, price: 250, aliases: ['new search alias'], color: 'blue', label: 'NEW LABEL', sub: 'NEW DISPLAY TEXT'};
  assert.equal(productImageIdentity(harmless), productImageIdentity(first.item));
  await db.prepare('UPDATE products SET data = ? WHERE id = 1').run(JSON.stringify(harmless));
  const retry = await images.put(body);
  assert.equal(retry.item.price, 250);
  assert.equal(retry.item.imageId, first.item.imageId);
  assert.deepEqual(calls, [1]);
  assert.equal(catalogItem('products', harmless, 1, first.item).imageId, first.item.imageId);
  for (const update of [{name: 'Another medicine'}, {type: 'Another category'}, {size: 'Different pack'}, {brand: 'Another brand'}, {manufacturer: 'Another maker'}, {composition: ['Different ingredient']}]) {
    const edited = catalogItem('products', {...harmless, ...update}, 1, first.item);
    assert.equal(edited.imageId, undefined);
    assert.equal(edited.imageUrl, undefined);
    assert.equal(edited.imageAlt, undefined);
  }
});

test('physical catalog edits clear photo bytes atomically and a failed outbox restores both', async t => {
  const {db, images} = await setup(t);
  const reviewed = {...products[0], name: 'Sample medicine 500 mg', composition: ['Sample ingredient 500 mg']};
  await db.prepare('UPDATE products SET data = ? WHERE id = 1').run(JSON.stringify(reviewed));
  const {item} = await images.put(request(await png(), {expectedProductIdentity: productImageIdentity(reviewed)}));
  const body = {...item, archived: true, name: 'Sample medicine 650 mg', composition: ['Sample ingredient 650 mg']};
  let failure = true, output;
  const args = {
    req: {method: 'PUT'}, res: {}, pathname: '/api/admin/products/1', db,
    auth: {requireAuthenticated: async () => {}}, browser: {userId: 'admin'}, adminUserIds: ['admin'],
    readJson: async () => body, json: (_res, status, data) => {output = {status, ...data};},
    onProductChanged: async (_id, tx) => {assert.equal(tx, db); if (failure) throw new Error('Test outbox failed');},
  };
  await assert.rejects(handleAdmin(args), /Test outbox failed/);
  assert.equal(JSON.parse((await db.prepare('SELECT data FROM products WHERE id = 1').get()).data).imageId, item.imageId);
  assert.ok(await images.get(item.imageId));
  failure = false;
  await handleAdmin(args);
  assert.equal(output.status, 200);
  assert.equal(output.item.name, body.name);
  assert.equal(output.item.imageId, undefined);
  assert.equal((await db.prepare('SELECT data FROM product_images WHERE id = ?').get(item.imageId)).data, null);
  assert.equal(await images.get(item.imageId), null);
});

test('public asset reads return only current images for active products', async t => {
  const {db, images} = await setup(t);
  const {item} = await images.put(request(await png()));
  const archived = {...item, archived: true};
  await db.prepare('UPDATE products SET data = ? WHERE id = 1').run(JSON.stringify(archived));
  assert.equal(await images.get(item.imageId), null);
  await assert.rejects(images.put(request(await png(), {expectedImageId: item.imageId})), error => error.status === 404);
  await assert.rejects(images.remove(removal(item)), error => error.status === 404);
  assert.equal(await images.get('not-a-uuid'), null);
  assert.equal(await images.get(randomUUID()), null);
  await db.prepare('UPDATE products SET data = ? WHERE id = 1').run(JSON.stringify(item));
  assert.ok(await images.get(item.imageId), 'restoring the catalog entry restores its current photo');
});

test('URI header decoding handles international filenames and rejects malformed encodings', () => {
  assert.equal(decodeProductImageHeader(encodeURIComponent('ওষুধ, pack.png')), 'ওষুধ, pack.png');
  assert.equal(decodeProductImageHeader(undefined), '');
  assert.throws(() => decodeProductImageHeader('%E0%A4'), error => error.status === 422);
  assert.throws(() => decodeProductImageHeader(['pack.png']), error => error.status === 422);
});
