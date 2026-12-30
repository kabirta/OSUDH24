import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = await readFile(new URL('../src/lib/use-catalog-search.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
const tick = () => new Promise(resolve => setImmediate(resolve));
const same = (a, b) => !!a && !!b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
const product = id => ({id, name: `Sample product ${id}`, type: 'Vitamins & supplements', size: '30 tablets', price: 100, old: 120, color: 'orange', label: 'SAMPLE', sub: 'DEMO'});
const page = ({ids = [1], query = 'vitamin', offset = 0, total = ids.length, suggestions = []} = {}) => ({products: ids.map(product), total, query, engine: query ? 'elasticsearch' : 'catalog', suggestions, limit: 20, offset});
const brandPage = (brands = [], {total = brands.length, offset = 0, limit = 100} = {}) => ({brands, total, offset, limit});

// The actual hook module runs with owned hook storage, clock and fetch boundary.
// Requests never leave this process; slow and aborted responses can be completed
// deliberately to verify that stale results cannot replace a newer search.
function harness({kind = 'search', input = {query: 'vitamin', category: 'All', brand: ''}} = {}) {
  const slots = [], requests = [], timers = new Map();
  let cursor = 0, effects = [], dirty = false, output, now = 0, timerId = 0, mounted = true, writes = 0;
  let currentInput = input;
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) {
        slots[index] = {value: typeof initial === 'function' ? initial() : initial};
        slots[index].set = next => {
          writes += 1;
          const value = typeof next === 'function' ? next(slots[index].value) : next;
          if (!Object.is(value, slots[index].value)) {slots[index].value = value; dirty = true;}
        };
      }
      return [slots[index].value, slots[index].set];
    },
    useRef(value) {
      const index = cursor++;
      if (!slots[index]) slots[index] = {value: {current: value}};
      return slots[index].value;
    },
    useCallback(callback, dependencies) {
      const index = cursor++;
      if (!slots[index] || !same(slots[index].dependencies, dependencies)) slots[index] = {value: callback, dependencies};
      return slots[index].value;
    },
    useEffect(effect, dependencies) {
      const index = cursor++;
      if (!slots[index]) slots[index] = {};
      if (!same(slots[index].dependencies, dependencies)) effects.push(() => {
        slots[index].cleanup?.();
        slots[index].dependencies = dependencies;
        slots[index].cleanup = effect();
      });
    },
  };
  const exports = {};
  vm.runInNewContext(compiled, {
    exports, module: {exports}, AbortController, DOMException, Error, Promise, URLSearchParams,
    setTimeout(callback, delay) {const id = ++timerId; timers.set(id, {callback, due: now + Number(delay)}); return id;},
    clearTimeout(id) {timers.delete(id);},
    fetch(url, options) {
      let resolve, reject;
      const promise = new Promise((yes, no) => {resolve = yes; reject = no;});
      requests.push({url, options, resolve, reject});
      return promise;
    },
    require(name) {assert.equal(name, 'react'); return react;},
  }, {filename: 'src/lib/use-catalog-search.ts'});
  function render({runEffects = true} = {}) {
    if (!mounted) return output;
    for (let iteration = 0; iteration < 15; iteration += 1) {
      cursor = 0; effects = []; dirty = false;
      output = kind === 'brands' ? (typeof currentInput === 'object' ? exports.useBrands(currentInput.version, currentInput.query) : exports.useBrands(currentInput)) : exports.useCatalogSearch(currentInput);
      if (runEffects) for (const effect of effects) effect();
      if (!dirty) return output;
    }
    throw new Error('Search hook did not settle.');
  }
  render();
  return {
    requests, timers,
    get output() {return output;},
    update(value, options) {currentInput = value; return render(options);},
    advance(milliseconds) {
      const end = now + milliseconds;
      while (true) {
        const next = [...timers.entries()].filter(([, value]) => value.due <= end).sort((a, b) => a[1].due - b[1].due)[0];
        if (!next) break;
        now = next[1].due; timers.delete(next[0]); next[1].callback();
      }
      now = end; render();
    },
    respond(index, body, status = 200) {requests[index].resolve({ok: status >= 200 && status < 300, status, json: async () => body});},
    async flush() {await tick(); render();},
    retry() {output.retry(); render();},
    loadMore() {output.loadMore(); render();},
    unmount() {mounted = false; for (const slot of slots) slot?.cleanup?.();},
    writes: () => writes,
  };
}

test('search is debounced and encodes user text and filters as URL values', async () => {
  const input = {query: ' vitamin + C & 500mg ', category: 'Skin & personal care', brand: 'Example / Brand'};
  const h = harness({input});
  h.advance(249); assert.equal(h.requests.length, 0);
  h.advance(1); assert.equal(h.requests.length, 1);
  const url = new URL(h.requests[0].url, 'https://example.test');
  assert.equal(url.pathname, '/api/search');
  assert.equal(url.searchParams.get('q'), 'vitamin + C & 500mg');
  assert.equal(url.searchParams.get('category'), input.category);
  assert.equal(url.searchParams.get('brand'), input.brand);
  assert.equal(url.searchParams.get('limit'), '20');
  assert.equal(h.requests[0].options.credentials, 'same-origin');
  h.respond(0, page({query: 'vitamin + C & 500mg'})); await h.flush();
  assert.equal(h.output.loading, false);
  assert.equal(h.output.result.products[0].id, 1);
});

test('new search text hides old results and ignores a late request even before effect cleanup', async () => {
  const h = harness(); h.advance(250);
  h.update({query: 'aloe', category: 'All', brand: ''}, {runEffects: false});
  assert.equal(h.output.result, null);
  h.respond(0, page()); await h.flush();
  assert.equal(h.output.result, null);
  h.advance(250); h.respond(1, page({query: 'aloe', ids: [4]})); await h.flush();
  assert.equal(h.output.result.query, 'aloe');
  assert.deepEqual(Array.from(h.output.result.products, item => item.id), [4]);
});

test('clearing a query or changing brand/category cancels obsolete work and starts a fresh first page', async () => {
  const h = harness(); h.advance(250);
  h.update({query: '', category: 'Health devices', brand: 'Example'});
  assert.equal(h.requests[0].options.signal.aborted, true);
  assert.equal(h.output.result, null);
  h.advance(0);
  const url = new URL(h.requests[1].url, 'https://example.test');
  assert.equal(url.searchParams.get('q'), '');
  assert.equal(url.searchParams.get('brand'), 'Example');
  assert.equal(url.searchParams.get('category'), 'Health devices');
  assert.equal(url.searchParams.get('offset'), '0');
  h.respond(1, page({query: '', ids: [2]})); await h.flush();
  h.respond(0, page({ids: [1]})); await h.flush();
  assert.deepEqual(Array.from(h.output.result.products, item => item.id), [2]);
});

test('browse controls are encoded as global API filters and reset pagination while ignoring stale results', async () => {
  const input = {query: '', category: 'Medicines', brand: 'Alpha', sort: 'price-asc', minPrice: 0, maxPrice: 98.5, availability: 'orderable'};
  const h = harness({input}); h.advance(0);
  const parameters = new URL(h.requests[0].url, 'https://example.test').searchParams;
  assert.equal(parameters.get('sort'), 'price-asc');
  assert.equal(parameters.get('minPrice'), '0');
  assert.equal(parameters.get('maxPrice'), '98.5');
  assert.equal(parameters.get('availability'), 'orderable');
  h.respond(0, page({query: '', ids: Array.from({length: 20}, (_, index) => index + 1), total: 25})); await h.flush();
  h.loadMore(); h.advance(0);
  assert.equal(new URL(h.requests[1].url, 'https://example.test').searchParams.get('offset'), '20');
  h.update({...input, sort: 'price-desc', maxPrice: 50}); h.advance(0);
  assert.equal(h.requests[1].options.signal.aborted, true);
  assert.equal(h.output.result, null);
  assert.equal(new URL(h.requests[2].url, 'https://example.test').searchParams.get('offset'), '0');
  h.respond(1, page({query: '', ids: [21], total: 25, offset: 20})); await h.flush();
  assert.equal(h.output.result, null);
  h.respond(2, page({query: '', ids: [5], total: 1})); await h.flush();
  assert.deepEqual(Array.from(h.output.result.products, item => item.id), [5]);
  h.update({...input, availability: 'all', sort: 'discount-desc'}); h.advance(0);
  assert.equal(new URL(h.requests[3].url, 'https://example.test').searchParams.has('availability'), false);
  assert.equal(new URL(h.requests[3].url, 'https://example.test').searchParams.get('sort'), 'discount-desc');
  assert.equal(new URL(h.requests[3].url, 'https://example.test').searchParams.get('offset'), '0');
});

test('invalid browse filters and query/filter combinations fail locally with an actionable message', () => {
  const base = {query: '', category: 'All', brand: ''};
  for (const change of [{sort: 'unknown'}, {availability: 'in_stock'}, {minPrice: NaN}, {maxPrice: Infinity}, {minPrice: -1}, {maxPrice: 1.001}, {minPrice: 100, maxPrice: 50}]) {
    const h = harness({input: {...base, ...change}}); h.advance(0);
    assert.equal(h.requests.length, 0);
    assert.match(h.output.error, /valid catalog filters|valid price range/);
  }
  for (const change of [{sort: 'price-asc'}, {sort: 'discount-desc'}, {minPrice: 0}, {maxPrice: 100}, {availability: 'orderable'}]) {
    const h = harness({input: {...base, query: 'tablet', ...change}}); h.advance(250);
    assert.equal(h.requests.length, 0);
    assert.match(h.output.error, /Clear your search/);
  }
  const defaults = harness({input: base}); defaults.advance(0);
  const parameters = new URL(defaults.requests[0].url, 'https://example.test').searchParams;
  for (const key of ['sort', 'minPrice', 'maxPrice', 'availability']) assert.equal(parameters.has(key), false);
});

test('accepted floating-point price bounds are encoded as canonical cent values', () => {
  const h = harness({input: {query: '', category: 'All', brand: '', minPrice: 0.1 + 0.2, maxPrice: 0.3}});
  h.advance(0);
  assert.equal(h.requests.length, 1);
  assert.equal(h.output.error, '');
  const parameters = new URL(h.requests[0].url, 'https://example.test').searchParams;
  assert.equal(parameters.get('minPrice'), '0.3');
  assert.equal(parameters.get('maxPrice'), '0.3');
});

test('pagination appends unique matches and returning to an old query resets its page', async () => {
  const h = harness(); h.advance(250);
  h.respond(0, page({ids: Array.from({length: 20}, (_, index) => index + 1), total: 21})); await h.flush();
  assert.equal(h.output.hasMore, true);
  h.loadMore(); h.advance(0);
  assert.equal(new URL(h.requests[1].url, 'https://example.test').searchParams.get('offset'), '20');
  h.respond(1, page({ids: [21], total: 21, offset: 20})); await h.flush();
  assert.equal(h.output.result.products.length, 21);
  assert.equal(h.output.hasMore, false);
  h.update({query: 'aloe', category: 'All', brand: ''});
  h.update({query: 'vitamin', category: 'All', brand: ''}); h.advance(250);
  assert.equal(new URL(h.requests.at(-1).url, 'https://example.test').searchParams.get('offset'), '0');
});

test('request failure is distinct from zero results and retry can recover', async () => {
  const h = harness(); h.advance(250);
  h.respond(0, {error: 'private-provider-details'}, 503); await h.flush();
  assert.match(h.output.error, /temporarily unavailable/);
  assert.doesNotMatch(h.output.error, /private-provider/);
  assert.equal(h.output.result, null);
  h.retry(); h.advance(250);
  h.respond(1, page({ids: [], total: 0})); await h.flush();
  assert.equal(h.output.error, '');
  assert.equal(h.output.result.total, 0);
  assert.equal(h.output.loading, false);
});

test('timeouts settle loading and late responses cannot replace the error', async () => {
  const h = harness(); h.advance(250); h.advance(12_000); await h.flush();
  assert.equal(h.requests[0].options.signal.aborted, true);
  assert.equal(h.output.loading, false);
  assert.match(h.output.error, /temporarily unavailable/);
  h.respond(0, page()); await h.flush();
  assert.equal(h.output.result, null);
  assert.ok(h.output.error);
});

test('malformed responses fail safely and oversized input is rejected before a request', async () => {
  for (const value of [{}, page({ids: [1, 1]}), {...page(), engine: 'unknown'}, {...page(), products: [{...product(1), price: -1}]}]) {
    const h = harness(); h.advance(250); h.respond(0, value); await h.flush();
    assert.match(h.output.error, /temporarily unavailable/);
    assert.equal(h.output.result, null);
  }
  const h = harness({input: {query: 'a'.repeat(121), category: 'All', brand: ''}});
  h.advance(250); assert.equal(h.requests.length, 0); assert.match(h.output.error, /120 characters/);
});

test('unmount aborts a pending search and prevents later state writes', async () => {
  const h = harness(); h.advance(250); h.unmount();
  const writes = h.writes();
  assert.equal(h.requests[0].options.signal.aborted, true);
  h.respond(0, page()); await h.flush();
  assert.equal(h.writes(), writes);
  assert.equal(h.timers.size, 0);
});

test('brand directory has independent loading, sorted names and version invalidation', async () => {
  const h = harness({kind: 'brands', input: 0});
  h.advance(0);
  assert.equal(h.requests[0].url, '/api/brands?q=&limit=100&offset=0');
  h.respond(0, brandPage([{name: 'Zeta', count: 2}, {name: 'Alpha', count: 1}])); await h.flush();
  assert.deepEqual(Array.from(h.output.brands, brand => brand.name), ['Alpha', 'Zeta']);
  h.update(1, {runEffects: false}); assert.equal(h.output.brands.length, 0); assert.equal(h.output.loading, true);
  h.update(1); h.advance(0); h.respond(1, brandPage()); await h.flush();
  assert.equal(h.output.loading, false); assert.equal(h.output.brands.length, 0);
});

test('brand failures are sanitized and recover with retry', async () => {
  const h = harness({kind: 'brands', input: 0});
  h.advance(0);
  h.respond(0, {error: 'sensitive-upstream-error'}, 500); await h.flush();
  assert.match(h.output.error, /Brands could not be loaded/);
  assert.doesNotMatch(h.output.error, /sensitive/);
  h.retry(); h.advance(0); h.respond(1, brandPage([{name: 'Example', count: 3}])); await h.flush();
  assert.equal(h.output.error, ''); assert.equal(h.output.brands[0].name, 'Example');
});

test('stable string catalog signatures refresh search and brands only when metadata changes', async () => {
  const input = {query: 'vitamin', category: 'All', brand: '', version: '[1,"Example"]'};
  const h = harness({input}); h.advance(250);
  h.respond(0, page({suggestions: [' Sample product ', 'x'.repeat(121)]})); await h.flush();
  assert.deepEqual(Array.from(h.output.result.suggestions), ['Sample product']);
  h.update({...input}); h.advance(250);
  assert.equal(h.requests.length, 1, 'cart snapshots with the same catalog signature do not search again');
  h.update({...input, version: '[1,"Renamed brand"]'}); h.advance(250);
  assert.equal(h.requests.length, 2);
  const brands = harness({kind: 'brands', input: '[1,"Example"]'});
  brands.advance(0); brands.respond(0, brandPage([{name: 'Example', count: 1}])); await brands.flush();
  brands.update('[1,"Example"]'); assert.equal(brands.requests.length, 1);
  brands.update('[1,"Renamed brand"]'); brands.advance(0); assert.equal(brands.requests.length, 2);
  assert.equal(brands.output.loading, true);
});

test('managed product photos survive catalog search while external or mismatched image references fail', async () => {
  const id = 'c4f71545-5d09-4e2b-a5ed-b7013d4e9d22';
  const image = {imageId: id, imageUrl: `/api/product-images/${id}`, imageAlt: 'Verified package front'};
  const h = harness(); h.advance(250);
  const body = page(); body.products[0] = {...body.products[0], ...image};
  h.respond(0, body); await h.flush();
  assert.equal(h.output.result.products[0].imageUrl, image.imageUrl);
  assert.equal(h.output.result.products[0].imageAlt, image.imageAlt);
  for (const bad of [{...image, imageUrl: 'https://external.example.test/photo.jpg'}, {...image, imageId: 'another-id'}, {...image, imageAlt: 'x'.repeat(241)}]) {
    const invalid = harness(); invalid.advance(250);
    const result = page(); result.products[0] = {...result.products[0], ...bad};
    invalid.respond(0, result); await invalid.flush();
    assert.equal(invalid.output.result, null);
    assert.match(invalid.output.error, /Search is temporarily unavailable/);
  }
});

test('imported descriptions, decimal prices and bounded source provenance survive search', async () => {
  const hash = 'a'.repeat(64);
  const provenance = {
    provider: 'tata1mg', productId: '34321', category: 'drugs', url: 'https://www.1mg.com/drugs/example-tablet-34321',
    checkedAt: '2026-11-24T08:00:00.000Z', city: 'Kolkata', pincode: '700001', availability: 'in_stock',
    mrp: 112.75, salePrice: 98.5, currency: 'INR', prescriptionRequired: true, priceKind: 'discounted',
  };
  const imported = {...product(400), name: 'Example tablet', price: 98.5, old: 112.75, description: 'Pack and composition details.', orderable: false,
    source: provenance, sourceImageId: hash, sourceImageUrl: `/api/catalog-images/${hash}`, sourceImageAlt: 'Example tablet pack'};
  const h = harness(); h.advance(250);
  const result = page(); result.products = [imported];
  h.respond(0, result); await h.flush();
  assert.equal(h.output.result.products[0].price, 98.5);
  assert.equal(h.output.result.products[0].description, imported.description);
  assert.equal(h.output.result.products[0].orderable, false);
  assert.equal(h.output.result.products[0].source.availability, 'in_stock', 'source availability remains independent of ordering status');
  assert.equal(h.output.result.products[0].sourceImageUrl, imported.sourceImageUrl);
  for (const change of [
    {price: 98.501}, {price: Number.NaN}, {old: 90}, {old: 0}, {description: 'x'.repeat(1001)}, {orderable: 'false'},
    {source: {...provenance, provider: 'other'}}, {source: {...provenance, currency: 'USD'}},
    {source: {...provenance, checkedAt: 'yesterday'}}, {source: {...provenance, pincode: '70000x'}},
    {source: {...provenance, availability: 'available'}}, {source: {...provenance, mrp: 98.501}},
    {source: {...provenance, salePrice: null}}, {source: {...provenance, prescriptionRequired: 'yes'}},
    {source: {...provenance, url: 'https://www.1mg.com.evil.example/drugs/example-tablet-34321'}},
    {source: {...provenance, url: 'https://www.1mg.com/drugs/example-tablet-99999'}},
    {source: {...provenance, url: 'https://www.1mg.com/drugs/example-tablet-34321?redirect=external'}},
    {sourceImageUrl: 'https://external.example.test/pack.avif'}, {sourceImageId: '../private-file'},
    {sourceImageAlt: 'bad\u202eimage'},
  ]) {
    const invalid = harness(); invalid.advance(250);
    const body = page(); body.products = [{...imported, ...change}];
    invalid.respond(0, body); await invalid.flush();
    assert.equal(invalid.output.result, null, JSON.stringify(change));
    assert.match(invalid.output.error, /temporarily unavailable/);
  }
  const mrp = harness(); mrp.advance(250);
  const body = page(); body.products = [{...imported, price: 112.75, source: {...provenance, salePrice: null, priceKind: 'mrp'}}];
  mrp.respond(0, body); await mrp.flush();
  assert.equal(mrp.output.result.products[0].source.priceKind, 'mrp');
});

test('missing source prices remain explicit nulls and cannot enable ordering until manually priced', async () => {
  const source = {
    provider: 'tata1mg', productId: '34567', category: 'drugs', url: 'https://www.1mg.com/drugs/example-unpriced-product-34567',
    checkedAt: '2026-11-24T08:00:00.000Z', mrp: null, salePrice: null, currency: 'INR', prescriptionRequired: null, priceKind: 'unavailable',
  };
  const unavailable = {...product(345), price: null, old: null, orderable: false, source};
  for (const entry of [unavailable, {...unavailable, price: 250.5, old: 300, orderable: true}]) {
    const h = harness(); h.advance(250);
    const body = page(); body.products = [entry];
    h.respond(0, body); await h.flush();
    assert.equal(h.output.result.products[0].price, entry.price);
    assert.equal(h.output.result.products[0].source.priceKind, 'unavailable');
  }
  for (const change of [
    {price: 10}, {old: 10}, {price: undefined}, {old: undefined}, {orderable: true}, {orderable: undefined},
    {source: {...source, priceKind: 'mrp'}}, {source: {...source, mrp: 300}}, {source: {...source, salePrice: 250}},
  ]) {
    const h = harness(); h.advance(250);
    const body = page(); body.products = [{...unavailable, ...change}];
    h.respond(0, body); await h.flush();
    assert.equal(h.output.result, null, JSON.stringify(change));
    assert.match(h.output.error, /temporarily unavailable/);
  }
});

test('gallery image parser permits only exact managed and local catalog references', () => {
  const exports = {};
  vm.runInNewContext(compiled, {exports, module: {exports}, require: () => ({})});
  for (const image of [
    {id: 'c4f71545-5d09-4e2b-a5ed-b7013d4e9d22', url: '/api/product-images/c4f71545-5d09-4e2b-a5ed-b7013d4e9d22', alt: 'Managed pack'},
    {id: 'b'.repeat(64), url: `/api/catalog-images/${'b'.repeat(64)}`, alt: 'Imported pack'},
  ]) {
    assert.equal(exports.catalogImageFrom(image).url, image.url);
    for (const change of [{url: `${image.url}?path=other`}, {url: `https://example.test${image.url}`}, {alt: 'x'.repeat(241)}, {alt: 'bad\u0000alt'}, {id: 'unknown'}]) {
      assert.throws(() => exports.catalogImageFrom({...image, ...change}), /Invalid product image/);
    }
  }
});

test('product detail envelopes reject mismatched products, duplicate images and unbounded galleries', () => {
  const exports = {};
  vm.runInNewContext(compiled, {exports, module: {exports}, require: () => ({})});
  const image = {id: 'c'.repeat(64), url: `/api/catalog-images/${'c'.repeat(64)}`, alt: 'Package front'};
  const valid = {product: product(345), images: [image]};
  const result = exports.productDetailsFrom(valid, 345);
  assert.equal(result.product.id, 345);
  assert.equal(result.images[0].url, image.url);
  assert.equal(exports.productDetailsFrom({...valid, images: []}, 345).images.length, 0);
  for (const [value, id] of [
    [null, 345], [[], 345], [{}, 345], [valid, 0], [valid, 346],
    [{...valid, product: {...valid.product, price: 1.123}}, 345],
    [{...valid, images: [image, image]}, 345],
    [{...valid, images: Array.from({length: 101}, () => image)}, 345],
    [{...valid, images: [{...image, url: 'https://external.example.test/photo.jpg'}]}, 345],
    [{...valid, images: [{...image, id: '../private-path'}]}, 345],
  ]) assert.throws(() => exports.productDetailsFrom(value, id), /Invalid/);
});

test('empty-query browsing continues beyond the text-search pagination ceiling', async () => {
  for (const query of ['', 'vitamin']) {
    const h = harness({input: {query, category: 'All', brand: ''}});
    h.advance(query ? 250 : 0);
    for (let index = 0; index <= 50; index += 1) {
      const offset = index * 20;
      h.respond(index, page({query, ids: Array.from({length: 20}, (_, item) => offset + item + 1), total: 23_260, offset})); await h.flush();
      if (index < 50) {h.loadMore(); h.advance(0);}
    }
    assert.equal(h.output.hasMore, !query);
    if (!query) {
      h.loadMore(); h.advance(0);
      assert.equal(new URL(h.requests.at(-1).url, 'https://example.test').searchParams.get('offset'), '1020');
    }
  }
});

test('brand queries are debounced, paginated and protected against obsolete responses', async () => {
  const h = harness({kind: 'brands', input: {version: 'revision-1', query: ' Lab & Co '}});
  h.advance(249); assert.equal(h.requests.length, 0);
  h.advance(1);
  const url = new URL(h.requests[0].url, 'https://example.test');
  assert.equal(url.searchParams.get('q'), 'Lab & Co');
  const first = Array.from({length: 100}, (_, index) => ({name: `Lab ${String(index).padStart(3, '0')}`, count: 1}));
  h.respond(0, brandPage(first, {total: 101})); await h.flush();
  assert.equal(h.output.hasMore, true); assert.equal(h.output.total, 101);
  h.loadMore(); h.advance(0);
  assert.equal(new URL(h.requests[1].url, 'https://example.test').searchParams.get('offset'), '100');
  h.respond(1, brandPage([{name: 'Lab 100', count: 2}], {total: 101, offset: 100})); await h.flush();
  assert.equal(h.output.brands.length, 101); assert.equal(h.output.hasMore, false);
  h.update({version: 'revision-1', query: 'new'}); h.advance(250);
  h.update({version: 'revision-1', query: 'latest'}, {runEffects: false});
  assert.equal(h.output.brands.length, 0);
  h.respond(2, brandPage([{name: 'Old result', count: 1}])); await h.flush();
  assert.equal(h.output.brands.length, 0);
  h.advance(250); h.respond(3, brandPage([{name: 'Latest', count: 1}])); await h.flush();
  assert.equal(h.output.brands[0].name, 'Latest');
  h.unmount();
  assert.equal(h.timers.size, 0);
});

test('brand pagination rejects oversized or inconsistent response envelopes', async () => {
  for (const value of [
    {brands: []}, brandPage([], {offset: 100}), brandPage([{name: 'One', count: 1}], {total: 0}),
    brandPage([{name: 'Duplicate', count: 1}, {name: 'duplicate', count: 2}]),
    brandPage(Array.from({length: 101}, (_, index) => ({name: `Brand ${index}`, count: 1})), {limit: 200}),
  ]) {
    const h = harness({kind: 'brands', input: 0}); h.advance(0); h.respond(0, value); await h.flush();
    assert.equal(h.output.brands.length, 0); assert.match(h.output.error, /Brands could not be loaded/);
  }
});
