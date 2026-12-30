import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import ts from 'typescript';

const source = await readFile(new URL('../src/lib/product-image-import.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
const exported = {};
vm.runInNewContext(compiled, {exports: exported, module: {exports: exported}, Error, crypto: webcrypto, TextEncoder}, {filename: 'src/lib/product-image-import.ts'});
const {parseImageManifest, suggestImageProduct, buildImageManifestTemplate, productImageIdentityText, productImageIdentity, MAX_IMAGE_IMPORT_FILES, MAX_PRODUCT_IMAGE_BYTES} = exported;
const plain = value => JSON.parse(JSON.stringify(value));
const product = (id, name, extra = {}) => ({id, name, type: 'Sample medicines', size: '10 tablets', price: 20, old: 25, color: 'blue', label: 'Sample', sub: 'Sample', ...extra});

test('explicit file identifiers select only the active canonical product ID', () => {
  const products = [product(1, 'Sample 500 mg'), product(2, 'Sample 650 mg'), product(3, 'Archived', {archived: true})];
  for (const filename of ['1.jpg', 'product-1.png', 'PRODUCT-1.webp', '1__sample-500-mg.JPEG']) {
    assert.deepEqual(plain(suggestImageProduct(filename, products)), {productId: 1, reason: 'product-id', candidateIds: [1]});
  }
  for (const filename of ['3.jpg', '999__sample-500-mg.jpg', '01.jpg', '9007199254740992.jpg', '../1.jpg', 'C:\\1.jpg', '1.svg']) {
    assert.equal(suggestImageProduct(filename, products).reason, 'unmatched');
  }
  assert.equal(MAX_IMAGE_IMPORT_FILES, 100);
  assert.equal(MAX_PRODUCT_IMAGE_BYTES, 4 * 1024 * 1024);
});

test('name matching is exact across filename separators while doses and decimals remain distinct', () => {
  const products = [product(1, 'Sample 500 mg'), product(2, 'Sample 650 mg'), product(3, 'Sample 1.5 mg'), product(4, 'Sample 15 mg')];
  assert.equal(suggestImageProduct('sample_500_mg.jpg', products).productId, 1);
  assert.equal(suggestImageProduct('SAMPLE-650-MG.png', products).productId, 2);
  assert.equal(suggestImageProduct('Sample 1.5 mg.webp', products).productId, 3);
  assert.equal(suggestImageProduct('Sample 15 mg.webp', products).productId, 4);
  for (const filename of ['sampl 500 mg.jpg', 'Sample 500mg.jpg', 'Sample 5 mg.jpg', 'Sample 1,5 mg.jpg']) {
    assert.equal(suggestImageProduct(filename, products).reason, 'unmatched');
  }
  assert.equal(suggestImageProduct('Sample 500 mg 10 tablets.jpg', products).productId, 1);
});

test('duplicate medicine names require a choice and exact pack sizes can disambiguate', () => {
  const products = [product(5, 'Same medicine', {size: '10 tablets'}), product(6, 'Same medicine', {size: '20 tablets'}), product(7, 'Same medicine', {archived: true})];
  assert.deepEqual(plain(suggestImageProduct('Same-medicine.jpg', products)), {productId: null, reason: 'ambiguous', candidateIds: [5, 6]});
  assert.equal(suggestImageProduct('Same-medicine-20-tablets.jpg', products).productId, 6);
  assert.equal(suggestImageProduct('Same medicine 30 tablets.jpg', products).reason, 'unmatched');
  assert.equal(suggestImageProduct('Sample A B.jpg', [product(1, 'Sample A+B')]).reason, 'unmatched');
});

test('Unicode names match without transliteration or loose compatibility guessing', () => {
  assert.equal(suggestImageProduct('ভিটামিন-সি.jpg', [product(8, 'ভিটামিন সি')]).productId, 8);
  assert.equal(suggestImageProduct('VITAMIN C.jpg', [product(9, 'Ｖｉｔａｍｉｎ C')]).productId, 9);
  assert.equal(suggestImageProduct('Elan.jpg', [product(10, 'Élan')]).reason, 'unmatched');
});

test('CSV supports BOM, reordered headers, quoted commas, escaped quotes and line breaks in descriptions', () => {
  const csv = '\uFEFFproduct_id,alt_text,filename\r\n1,"Front, \"\"sample\"\" pack","sample, one.jpg"\r\n2,"Pack\nfront",product-2.png\r\n';
  assert.deepEqual(plain(parseImageManifest(csv)), [
    {filename: 'sample, one.jpg', productId: 1, altText: 'Front, "sample" pack'},
    {filename: 'product-2.png', productId: 2, altText: 'Pack front'},
  ]);
  assert.deepEqual(plain(parseImageManifest('filename,product_id\nproduct-4.webp,4\n')), [{filename: 'product-4.webp', productId: 4, altText: ''}]);
});

test('CSV rejects ambiguous headers, missing values and malformed quoted records', () => {
  for (const csv of [
    '', 'filename,product_id', 'filename,product_id,product_id\na.jpg,1,1',
    'filename,wrong_column\na.jpg,1', 'filename,product_id,unknown\na.jpg,1,x',
    'filename,product_id\na.jpg', 'filename,product_id\na.jpg,1,extra',
    'filename,product_id\n"a.jpg,1', 'filename,product_id\n"a.jpg"suffix,1',
    'filename,product_id\na"b.jpg,1',
  ]) assert.throws(() => parseImageManifest(csv));
});

test('CSV does not accept duplicate filenames, paths, invalid IDs or hidden controls', () => {
  for (const filename of ['../a.jpg', '/a.jpg', 'folder/a.jpg', 'C:\\a.jpg', 'C:a.jpg', 'a\u0000.jpg', 'a\u202e.jpg', 'a.svg', `${'a'.repeat(256)}.jpg`]) {
    assert.throws(() => parseImageManifest(`filename,product_id\n${filename},1`));
  }
  assert.throws(() => parseImageManifest('filename,product_id\na.jpg,1\nA.jpg,2'), /more than once/);
  for (const id of ['0', '-1', '01', '1.5', '1e2', 'NaN', '=1+1', '9007199254740992']) {
    assert.throws(() => parseImageManifest(`filename,product_id\na.jpg,${id}`), /product_id/);
  }
  assert.throws(() => parseImageManifest('filename,product_id\na.jpg,"1\n"'), /product_id/);
  assert.throws(() => parseImageManifest('filename,"product_id\n"\na.jpg,1'), /headers/);
  assert.throws(() => parseImageManifest('filename,product_id,alt_text\na.jpg,1,hidden\u0001control'), /alt_text/);
  assert.throws(() => parseImageManifest(`filename,product_id,alt_text\na.jpg,1,${'x'.repeat(241)}`), /alt_text/);
});

test('CSV batch and input-size limits fail before producing a partial mapping', () => {
  const csv = count => 'filename,product_id\n' + Array.from({length: count}, (_, index) => `product-${index + 1}.jpg,${index + 1}`).join('\n');
  assert.equal(parseImageManifest(csv(100)).length, 100);
  assert.throws(() => parseImageManifest(csv(101)), /100/);
  assert.throws(() => parseImageManifest('x'.repeat(128 * 1024 + 1)), /128 KB/);
});

test('templates round-trip active medicines and protect spreadsheet text fields', () => {
  const products = [product(1, 'Sample, "care"'), product(2, 'Hidden', {archived: true}), product(3, '=HYPERLINK("example")')];
  const template = buildImageManifestTemplate(products);
  const rows = parseImageManifest(template);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].filename, 'product-1.jpg');
  assert.equal(rows[0].altText, 'Sample, "care" 10 tablets');
  assert.equal(rows[1].altText.startsWith("'="), true);
  assert.equal(template.includes('Hidden'), false);
  assert.equal(template.endsWith('\r\n'), true);
  const expression = parseImageManifest('filename,product_id,alt_text\na.jpg,1,=1+1');
  assert.equal(expression[0].altText, '=1+1', 'input is text rather than evaluated code');
});

test('review identity serializes exact medicine details and matches the server hash', async () => {
  const {productImageIdentity: serverIdentity} = await import('../server/product-images.mjs');
  const item = product(11, 'Sample 500 mg', {brand: 'Élan', manufacturer: 'Example', composition: ['Sample 500 mg', 'Vitamin C']});
  assert.equal(productImageIdentityText(item), JSON.stringify([11, 'Sample 500 mg', 'Sample medicines', '10 tablets', 'Élan', 'Example', ['Sample 500 mg', 'Vitamin C']]));
  const fingerprint = await productImageIdentity(item);
  assert.match(fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(fingerprint, serverIdentity(item));
  const legacy = product(1, 'Old catalog entry');
  assert.equal(productImageIdentityText(legacy), JSON.stringify([1, 'Old catalog entry', 'Sample medicines', '10 tablets', '', '', []]));
  assert.equal(await productImageIdentity(legacy), serverIdentity(legacy));
});

test('review identity changes for medicine strength, decimal, pack, brand and composition edits', async () => {
  const item = product(11, 'Sample 500 mg', {brand: 'Example', manufacturer: 'Factory', composition: ['Sample 500 mg']});
  const original = await productImageIdentity(item);
  for (const changed of [
    {...item, id: 12}, {...item, name: 'Sample 650 mg'}, {...item, name: 'sample 500 mg'},
    {...item, size: '20 tablets'}, {...item, brand: 'Other brand'}, {...item, manufacturer: 'Other factory'},
    {...item, type: 'Other category'}, {...item, composition: ['Sample 650 mg']},
  ]) assert.notEqual(await productImageIdentity(changed), original);
  assert.notEqual(await productImageIdentity(product(1, 'Sample 1.5 mg')), await productImageIdentity(product(1, 'Sample 15 mg')));
  assert.notEqual(await productImageIdentity({...item, composition: ['Sample 1.5 mg']}), await productImageIdentity({...item, composition: ['Sample 15 mg']}));
});

test('review identity allows price and alias changes while remaining stable across image changes', async () => {
  const item = product(11, 'Sample 500 mg', {composition: ['Sample 500 mg']});
  const expected = await productImageIdentity(item);
  assert.equal(await productImageIdentity({...item, price: 999, old: 1200, aliases: ['Other search term'], imageId: 'new-photo', imageUrl: '/api/product-images/new-photo', imageAlt: 'Another photo'}), expected);
  assert.notEqual(await productImageIdentity({...item, composition: ['Sample 500 mg', 'Vitamin C']}), expected);
});
