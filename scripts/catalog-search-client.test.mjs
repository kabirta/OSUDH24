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
      output = kind === 'brands' ? exports.useBrands(currentInput) : exports.useCatalogSearch(currentInput);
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
  assert.equal(h.requests[0].url, '/api/brands');
  h.respond(0, {brands: [{name: 'Zeta', count: 2}, {name: 'Alpha', count: 1}]}); await h.flush();
  assert.deepEqual(Array.from(h.output.brands, brand => brand.name), ['Alpha', 'Zeta']);
  h.update(1, {runEffects: false}); assert.equal(h.output.brands.length, 0); assert.equal(h.output.loading, true);
  h.update(1); h.respond(1, {brands: []}); await h.flush();
  assert.equal(h.output.loading, false); assert.equal(h.output.brands.length, 0);
});

test('brand failures are sanitized and recover with retry', async () => {
  const h = harness({kind: 'brands', input: 0});
  h.respond(0, {error: 'sensitive-upstream-error'}, 500); await h.flush();
  assert.match(h.output.error, /Brands could not be loaded/);
  assert.doesNotMatch(h.output.error, /sensitive/);
  h.retry(); h.respond(1, {brands: [{name: 'Example', count: 3}]}); await h.flush();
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
  brands.respond(0, {brands: [{name: 'Example', count: 1}]}); await brands.flush();
  brands.update('[1,"Example"]'); assert.equal(brands.requests.length, 1);
  brands.update('[1,"Renamed brand"]'); assert.equal(brands.requests.length, 2);
  assert.equal(brands.output.loading, true);
});
