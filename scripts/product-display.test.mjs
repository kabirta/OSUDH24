import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = await readFile(new URL('../src/lib/product-display.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
const exported = {};
vm.runInNewContext(compiled, {exports: exported, module: {exports: exported}}, {filename: 'src/lib/product-display.ts'});
const {money, cents, roundedMoney, productPricing, sourceCapture} = exported;

test('currency and cent arithmetic retain paise without floating point residue', () => {
  assert.equal(money(12.5), '₹12.5');
  assert.equal(money(1234.56), '₹1,234.56');
  assert.equal(money(500), '₹500');
  assert.equal(money(null), 'Price unavailable');
  assert.equal((cents(0.1) * 3 + cents(0.2)) / 100, 0.5);
  assert.equal(roundedMoney(0.1 + 0.2), 0.3);
});

test('MRP-only references never acquire a promotion and real savings keep paise', () => {
  const mrp = productPricing({price: 15, old: 15, source: {priceKind: 'mrp', mrp: 15}});
  assert.equal(mrp.mrpOnly, true);
  assert.equal(mrp.savings, 0);
  assert.equal(mrp.discountPct, 0);
  const sale = productPricing({price: 10.11, old: 10.33, source: {priceKind: 'discounted'}});
  assert.equal(sale.savings, 0.22);
  assert.equal(sale.discountPct, 2);
  assert.equal(productPricing({price: 10, old: 10}).savings, 0);
  const edited = productPricing({price: 10, old: 15, source: {priceKind: 'mrp', mrp: 15}});
  assert.equal(edited.mrpOnly, false);
  assert.equal(edited.savings, 5);
  const unavailable = productPricing({price: null, old: null, source: {priceKind: 'unavailable', mrp: null, salePrice: null}});
  assert.equal(unavailable.priceUnavailable, true);
  assert.equal(unavailable.savings, 0);
  assert.equal(unavailable.discountPct, 0);
});

test('source capture presents location and snapshot date', () => {
  const text = sourceCapture({source: {city: 'Kolkata', pincode: '700001', checkedAt: '2026-11-24T12:00:00Z'}});
  assert.match(text, /Kolkata · 700001/);
  assert.match(text, /2026/);
  assert.equal(sourceCapture({}), '');
});
