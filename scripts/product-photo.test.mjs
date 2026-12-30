import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import {products} from '../server/catalog.mjs';

const source = await readFile(new URL('../src/lib/product-photo.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
const exported = {};
vm.runInNewContext(compiled, {exports: exported, module: {exports: exported}}, {filename: 'src/lib/product-photo.ts'});
const {productPhoto} = exported;
const plain = value => JSON.parse(JSON.stringify(value));
const imageId = '550e8400-e29b-41d4-a716-446655440000';
const managed = {imageId, imageUrl: `/api/product-images/${imageId}`, imageAlt: 'Verified medicine package'};

test('managed images take priority and use a useful name when description text is absent', () => {
  const item = {...products[0], ...managed};
  assert.deepEqual(plain(productPhoto(item)), {src: managed.imageUrl, alt: managed.imageAlt});
  assert.equal(productPhoto({...item, name: 'Changed medicine 650 mg', composition: ['Sample 650 mg']}).src, managed.imageUrl);
  for (const imageAlt of [undefined, '', '   ', 'bad\u0000description', 'x'.repeat(241)]) {
    assert.equal(productPhoto({...item, imageAlt}).alt, item.name);
  }
});

test('external, incomplete and mismatched managed references never become image sources', () => {
  const changed = {...products[0], name: 'Another medicine 500 mg'};
  for (const invalid of [
    {imageUrl: 'https://external.example.test/pack.jpg'},
    {imageId, imageUrl: 'https://external.example.test/pack.jpg'},
    {imageId, imageUrl: `//external.example.test/${imageId}`},
    {imageId, imageUrl: `data:image/svg+xml,<svg/>`},
    {imageId: 'not-a-uuid', imageUrl: '/api/product-images/not-a-uuid'},
    {imageId, imageUrl: `/api/product-images/${imageId}?redirect=other`},
    {imageId, imageUrl: '/api/product-images/550e8400-e29b-41d4-a716-446655440001'},
    {imageId},
  ]) assert.equal(productPhoto({...changed, ...invalid}), null);
  assert.equal(productPhoto({...products[0], imageUrl: 'https://external.example.test/pack.jpg'}).src, '/images/products/multivitamin.jpg', 'an invalid reference may use only an identity-verified sample photo');
});

test('only the three exact original sample identities receive stock photos', () => {
  const expected = new Map([[1, '/images/products/multivitamin.jpg'], [2, '/images/products/bp-monitor.jpg'], [4, '/images/products/aloe-gel.jpg']]);
  for (const product of products) {
    const photo = productPhoto(product);
    assert.equal(photo?.src ?? null, expected.get(product.id) ?? null);
    if (photo) assert.equal(photo.alt, product.name);
  }
  assert.equal(productPhoto({...products[0], id: 999}), null);
});

test('reused, renamed, repacked or recomposed sample IDs cannot keep their old stock photograph', () => {
  const item = products[0];
  for (const changed of [
    {...item, name: 'Paracetamol 500 mg'}, {...item, name: 'Daily multivitamin 650 mg'},
    {...item, name: 'Daily multivitamin 1.5 mg'}, {...item, name: 'Daily multivitamin 15 mg'},
    {...item, size: '30 tablets'}, {...item, type: 'Other medicines'},
    {...item, brand: 'New brand'}, {...item, manufacturer: 'New manufacturer'},
    {...item, composition: ['Vitamin C 500 mg']},
  ]) assert.equal(productPhoto(changed), null);
  assert.equal(productPhoto({...item, brand: 1}), null);
  assert.equal(productPhoto({...item, composition: null}), null);
});

test('prices, aliases and decorative edits retain the verified sample photo', () => {
  const item = {...products[0], price: 500, old: 600, aliases: ['A new search term'], color: 'green', label: 'Updated label', sub: 'Changed decoration', brand: '', manufacturer: ' ', composition: []};
  assert.equal(productPhoto(item).src, '/images/products/multivitamin.jpg');
});

test('local catalog images display after managed overrides and reject mismatched references', () => {
  const hash = 'a'.repeat(64);
  const sourceImage = {sourceImageId: hash, sourceImageUrl: `/api/catalog-images/${hash}`, sourceImageAlt: 'Imported package front'};
  const item = {...products[0], name: 'Imported medicine', ...sourceImage};
  assert.deepEqual(plain(productPhoto(item)), {src: sourceImage.sourceImageUrl, alt: sourceImage.sourceImageAlt});
  assert.equal(productPhoto({...item, ...managed}).src, managed.imageUrl);
  for (const bad of [
    {sourceImageId: hash.toUpperCase()},
    {sourceImageUrl: `/api/catalog-images/${'b'.repeat(64)}`},
    {sourceImageUrl: `https://external.example.test/${hash}`},
    {sourceImageUrl: `/api/catalog-images/${hash}?external=1`},
    {sourceImageId: undefined},
  ]) assert.equal(productPhoto({...item, ...bad}), null);
  for (const sourceImageAlt of ['', 'x'.repeat(241), 'bad\u0000description']) {
    assert.equal(productPhoto({...item, sourceImageAlt}).alt, item.name);
  }
});
