import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, mkdir, writeFile, symlink, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {importedProduct, tataIdentity, verifiedArchiveImage} from '../server/tata-catalog-import.mjs';

const record = (extra = {}) => ({sourceUrl: 'https://www.1mg.com/drugs/example-tablet-1234', canonicalUrl: 'https://www.1mg.com/drugs/example-tablet-1234', sourceProductId: '1234', category: 'drugs', productName: 'Example Tablet', mrp: 92.81, salePrice: 86.7, currency: 'INR', sourceCheckedAt: '2026-12-29T09:00:00Z', packSize: '10 tablets', composition: 'Example ingredient (200mg) + Other ingredient (500mg)', brand: 'Example', marketer: 'Marketer is not manufacturer', manufacturer: null, availability: 'out_of_stock', locationCity: 'Gurgaon', locationPincode: null, prescriptionRequired: true, description: 'Example Tablet. Pack: 10 tablets.', ...extra});
const saved = (extra = {}) => ({productUrl: 'https://www.1mg.com/drugs/example-tablet-1234', sourceProductId: '1234', category: 'drugs', title: 'An older exact catalog title', ...extra});

test('source identity is stable across renamed slugs and categories remain separate', () => {
  assert.deepEqual(tataIdentity(record().sourceUrl), {category: 'drugs', id: '1234', key: 'tata1mg:drugs:1234'});
  assert.deepEqual(tataIdentity('https://www.1mg.com/otc/example-otc1234'), {category: 'otc', id: '1234', key: 'tata1mg:otc:1234'});
  assert.equal(importedProduct(record({canonicalUrl: 'https://www.1mg.com/drugs/renamed-tablet-1234'}), saved(), 10).source.productId, '1234');
  for (const url of ['http://www.1mg.com/drugs/example-1234', 'https://other.test/drugs/example-1234', 'https://www.1mg.com/drugs/example-1234?query=1', 'https://www.1mg.com/drugs/example-1234#fragment', 'https://user:pass@www.1mg.com/drugs/example-1234', 'https://www.1mg.com/drugs/example-0']) assert.throws(() => tataIdentity(url));
});

test('import projection preserves exact rupees, unknown sale price, and captured source stock', () => {
  const projected = importedProduct(record(), saved(), 10);
  assert.equal(projected.id, 10);
  assert.equal(projected.price, 86.7);
  assert.equal(projected.old, 92.81);
  assert.equal(projected.source.currency, 'INR');
  assert.equal(projected.source.priceKind, 'discounted');
  assert.equal(projected.orderable, false);
  assert.equal(projected.source.availability, 'out_of_stock');
  assert.equal(projected.source.city, 'Gurgaon');
  assert.equal(projected.manufacturer, '', 'a marketer must not be promoted to manufacturer');
  assert.deepEqual(projected.composition, ['Example ingredient (200mg)', 'Other ingredient (500mg)']);
  assert.deepEqual(importedProduct(record(), saved(), 10), projected, 'same source facts and stable allocated ID produce the same listing');
  const unavailableSale = importedProduct(record({salePrice: null}), saved(), 10);
  assert.equal(unavailableSale.price, 92.81);
  assert.equal(unavailableSale.source.salePrice, null);
  assert.equal(unavailableSale.source.priceKind, 'mrp');
  assert.equal(unavailableSale.orderable, false);
  const unavailable = importedProduct(record({mrp: null, salePrice: null}), saved(), 11);
  assert.equal(unavailable.price, null);
  assert.equal(unavailable.old, null);
  assert.equal(unavailable.source.mrp, null);
  assert.equal(unavailable.source.salePrice, null);
  assert.equal(unavailable.source.priceKind, 'unavailable');
  assert.equal(unavailable.orderable, false);
  for (const id of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => importedProduct(record(), saved(), id));
  for (const change of [{currency: 'USD'}, {mrp: 92.811}, {salePrice: 86.701}, {salePrice: 100}, {category: 'otc'}, {sourceProductId: '1235'}, {canonicalUrl: 'https://www.1mg.com/drugs/another-1235'}]) assert.throws(() => importedProduct(record(change), saved(), 10));
  assert.throws(() => importedProduct(record(), saved({productUrl: 'https://www.1mg.com/drugs/different-1234'}), 10));
});

test('archive image verification binds file path, URL hash, actual byte size and content checksum', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'osudh-tata-helper-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const imageRoot = join(directory, 'images');
  const id = 'e'.repeat(64);
  await mkdir(join(imageRoot, 'ee'), {recursive: true});
  const bytes = await sharp({create: {width: 16, height: 16, channels: 3, background: '#552277'}}).avif().toBuffer();
  const destination = join(imageRoot, 'ee', `1mg-${id}.avif`);
  await writeFile(destination, bytes);
  const image = {imageId: id, file: `images/ee/1mg-${id}.avif`, mime: 'image/avif', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex')};
  const verified = await verifiedArchiveImage(image, imageRoot, 'Example Tablet');
  assert.deepEqual(verified, {id, relative: `ee/1mg-${id}.avif`, mime: 'image/avif', size: bytes.length, sha256: image.sha256, alt: 'Example Tablet'});
  for (const change of [{imageId: 'f'.repeat(64)}, {file: '../outside.avif'}, {mime: 'image/png'}, {bytes: bytes.length + 1}, {sha256: '0'.repeat(64)}]) await assert.rejects(verifiedArchiveImage({...image, ...change}, imageRoot, 'Example Tablet'));
  await writeFile(join(directory, 'outside.avif'), bytes);
  await rm(destination);
  await symlink(join(directory, 'outside.avif'), destination);
  await assert.rejects(verifiedArchiveImage(image, imageRoot, 'Example Tablet'), /escapes its root/);
});
