import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = await readFile(new URL('../src/components/admin.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX}}).outputText;
const tick = () => new Promise(resolve => setImmediate(resolve));
const same = (a, b) => !!a && !!b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
const deferred = () => {let resolve; const promise = new Promise(yes => {resolve = yes;}); return {promise, resolve};};
const product = id => ({id, name: `Medicine ${id}`, type: 'Medicines', size: '10 tablets', price: 10, old: 12, color: 'green', label: 'MEDICINE', sub: 'PACK'});
const payload = ({products = [product(1)], page = 1, total = 301, query = '', count = 50000} = {}) => ({
  products, doctors: [{id: 'doctor-1', name: 'Dr. Example', fee: 100, specialty: 'General medicine'}],
  orders: [], appointments: [], prescriptions: [], deliveryAreas: [],
  counts: {products: count, doctors: 1, orders: 0, appointments: 0, prescriptions: 0, deliveryAreas: 0},
  productPagination: {page, pageSize: 100, total, totalPages: Math.max(1, Math.ceil(total / 100)), hasPrevious: page > 1, hasNext: page * 100 < total, query},
});
function text(node) {
  if (node === undefined || node === null || typeof node === 'boolean') return '';
  if (Array.isArray(node)) return node.map(text).join('');
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return text(node.props?.children);
}
function nodes(tree, predicate) {
  const found = [];
  function walk(node) {
    if (Array.isArray(node)) {node.forEach(walk); return;}
    if (!node || typeof node !== 'object') return;
    if (predicate(node)) found.push(node);
    walk(node.props?.children);
  }
  walk(tree);
  return found;
}

// Exercise the actual Admin component with controlled requests and hook updates.
function harness() {
  const slots = [], requests = [];
  let cursor = 0, effects = [], dirty = false, output, mounted = true, writes = 0;
  let account = 'admin-a';
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) {
        slots[index] = {value: typeof initial === 'function' ? initial() : initial};
        slots[index].set = next => {writes += 1; const value = typeof next === 'function' ? next(slots[index].value) : next; if (!Object.is(value, slots[index].value)) {slots[index].value = value; dirty = true;}};
      }
      return [slots[index].value, slots[index].set];
    },
    useRef(value) {const index = cursor++; if (!slots[index]) slots[index] = {value: {current: value}}; return slots[index].value;},
    useEffect(effect, dependencies) {
      const index = cursor++; if (!slots[index]) slots[index] = {};
      if (!same(slots[index].dependencies, dependencies)) effects.push(() => {slots[index].cleanup?.(); slots[index].dependencies = dependencies; slots[index].cleanup = effect();});
    },
  };
  const exports = {};
  const jsx = (type, props, key) => ({type, props: props || {}, key});
  vm.runInNewContext(compiled, {
    exports, module: {exports}, AbortController, AbortSignal, URLSearchParams,
    document: {activeElement: null, querySelector() {return null;}, addEventListener() {}, removeEventListener() {}},
    window: {confirm() {return true;}},
    fetch(url, options) {const pending = deferred(); requests.push({url, options, ...pending}); return pending.promise;},
    require(name) {
      if (name === 'react') return react;
      if (name === 'react/jsx-runtime') return {jsx, jsxs: jsx, Fragment: Symbol.for('fragment')};
      if (name === 'lucide-react') return new Proxy({}, {get: (_, name) => `icon:${String(name)}`});
      if (name === '../lib/use-backend') return {useBackend: () => ({state: {auth: {user: account ? {id: account} : null}}, actions: {signOut: async () => {}}, loading: false, busy: false})};
      if (name === './product-image-importer') return {ProductImageImporter: 'test:ProductImageImporter'};
      if (name === './delivery-areas') return {DeliveryAreas: 'test:DeliveryAreas'};
      if (name === './auth') return {AuthPanel: 'test:AuthPanel'};
      if (name === '../lib/product-display') return {money: value => value === null ? 'Price unavailable' : `₹${value}`};
      if (name.endsWith('.css')) return {};
      throw new Error(`Unexpected import: ${name}`);
    },
  }, {filename: 'src/components/admin.tsx'});
  function render() {
    if (!mounted) return output;
    for (let iteration = 0; iteration < 30; iteration += 1) {
      cursor = 0; effects = []; dirty = false;
      output = exports.default();
      for (const effect of effects) effect();
      if (!dirty) return output;
    }
    throw new Error('Admin did not settle.');
  }
  const find = predicate => {const matches = nodes(output, predicate); assert.equal(matches.length, 1, `Expected one matching control, found ${matches.length}`); return matches[0];};
  render();
  return {
    requests,
    get text() {return text(output);},
    get tree() {return output;},
    get importer() {return nodes(output, node => node.type === 'test:ProductImageImporter')[0];},
    writes() {return writes;},
    button(label) {return find(node => node.type === 'button' && text(node).trim() === label);},
    input(label) {return find(node => node.type === 'input' && node.props['aria-label'] === label);},
    click(node) {assert.ok(!node.props.disabled, 'Control must be enabled'); node.props.onClick(); return render();},
    change(node, value) {node.props.onChange({target: {value}}); return render();},
    search(value) {this.change(this.input('Search Products'), value); find(node => node.type === 'form' && node.props.role === 'search').props.onSubmit({preventDefault() {}}); return render();},
    respond(index, body, status = 200) {requests[index].resolve({ok: status >= 200 && status < 300, status, json: async () => body});},
    async flush() {await tick(); await tick(); render();},
    account(value) {account = value; return render();},
    section(label) {const nav = find(node => node.type === 'nav' && node.props['aria-label'] === 'Admin sections'); const button = nodes(nav, node => node.type === 'button' && text(node).startsWith(label))[0]; this.click(button);},
    unmount() {mounted = false; for (const slot of slots) slot?.cleanup?.();},
  };
}

test('initial admin request is bounded and next/previous load one page without prefetch', async () => {
  const h = harness();
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].url, '/api/admin?page=1&pageSize=100');
  assert.equal(h.requests[0].options.headers['X-Account-Id'], 'admin-a');
  assert.equal(h.requests[0].options.credentials, 'same-origin');
  h.respond(0, payload()); await h.flush();
  assert.equal(h.requests.length, 1);
  assert.ok(h.text.includes('50,000 in catalog'));
  assert.ok(h.text.includes('1–100 of 301 · Page 1 of 4'));
  assert.equal(h.button('Previous').props.disabled, true);
  assert.equal(h.importer.props.products.length, 1);
  h.click(h.button('Next'));
  assert.equal(h.requests[1].url, '/api/admin?page=2&pageSize=100');
  assert.equal(h.importer, undefined);
  assert.equal(h.button('Next').props.disabled, true);
  h.respond(1, payload({products: [product(101)], page: 2})); await h.flush();
  assert.ok(h.text.includes('101–200 of 301 · Page 2 of 4'));
  assert.equal(h.importer.props.products[0].id, 101);
  assert.equal(h.requests.length, 2);
  h.click(h.button('Previous'));
  assert.equal(h.requests[2].url, '/api/admin?page=1&pageSize=100');
  h.unmount();
});

test('explicit server search resets to page one and uses its results without a local product filter', async () => {
  const h = harness(); h.respond(0, payload()); await h.flush();
  h.click(h.button('Next')); h.respond(1, payload({page: 2})); await h.flush();
  h.change(h.input('Search Products'), ' brand & compound ');
  assert.equal(h.requests.length, 2);
  h.search(' brand & compound ');
  assert.equal(h.requests[2].url, '/api/admin?page=1&pageSize=100&q=brand+%26+compound');
  h.respond(2, payload({products: [product(9001)], total: 1, query: 'brand & compound'})); await h.flush();
  assert.ok(h.text.includes('Medicine 9001'));
  assert.ok(h.text.includes('Image imports apply to this page.'));
  assert.equal(h.importer.props.products[0].id, 9001);
  assert.equal(h.button('Next').props.disabled, true);
  assert.equal(h.requests.length, 3);
  h.unmount();
});

test('superseded searches abort and ignore late replies', async () => {
  const h = harness(); h.respond(0, payload()); await h.flush();
  h.search('first'); h.search('second');
  assert.equal(h.requests[1].options.signal.aborted, true);
  h.respond(2, payload({products: [product(222)], total: 1, query: 'second'})); await h.flush();
  h.respond(1, payload({products: [product(111)], total: 1, query: 'first'})); await h.flush();
  assert.equal(h.importer.props.products[0].id, 222);
  assert.ok(!h.text.includes('Medicine 111'));
  h.unmount();
});

test('account changes hide old products, reset search/page and reject old account responses', async () => {
  const h = harness(); h.respond(0, payload()); await h.flush();
  h.search('old account');
  h.account('admin-b');
  assert.equal(h.requests[1].options.signal.aborted, true);
  assert.equal(h.importer, undefined);
  assert.ok(!h.text.includes('Medicine 1'));
  assert.equal(h.requests[2].url, '/api/admin?page=1&pageSize=100');
  assert.equal(h.requests[2].options.headers['X-Account-Id'], 'admin-b');
  h.respond(2, payload({products: [product(202)], total: 1})); await h.flush();
  h.respond(1, payload({products: [product(101)], query: 'old account'})); await h.flush();
  assert.equal(h.importer.props.products[0].id, 202);
  assert.equal(h.input('Search Products').props.value, '');
  h.unmount();
});

test('an image save refreshes only the selected query/page and accepts a clamped last page', async () => {
  const h = harness(); h.respond(0, payload()); await h.flush();
  h.search('paracetamol'); h.respond(1, payload({query: 'paracetamol'})); await h.flush();
  h.click(h.button('Next'));
  h.respond(2, payload({products: [product(101)], page: 2, query: 'paracetamol'})); await h.flush();
  const importerKey = h.importer.key;
  const saved = h.importer.props.onSaved();
  assert.equal(h.requests[3].url, '/api/admin?page=2&pageSize=100&q=paracetamol');
  await h.flush();
  assert.equal(h.importer.key, importerKey, 'Refreshing saved images must preserve an in-progress importer batch');
  assert.equal(h.importer.props.products[0].id, 101);
  h.respond(3, payload({products: [product(21)], page: 1, total: 21, query: 'paracetamol'}));
  await saved; await h.flush();
  assert.equal(h.importer.props.products[0].id, 21);
  assert.ok(h.text.includes('1–21 of 21 · Page 1 of 1'));
  assert.equal(h.button('Next').props.disabled, true);
  assert.equal(h.button('Previous').props.disabled, true);
  h.unmount();
});

test('refresh makes one bounded request and other directories retain local search', async () => {
  const h = harness(); h.respond(0, payload()); await h.flush();
  h.click(h.button('Refresh')); await h.flush();
  assert.equal(h.requests.length, 2);
  h.respond(1, payload()); await h.flush();
  assert.equal(h.requests.length, 2);
  h.section('Doctors');
  h.change(h.input('Search Doctors'), 'not found');
  assert.ok(h.text.includes('No matching records'));
  assert.equal(h.requests.length, 2);
  h.unmount();
});

test('unmount aborts a pending page and prevents late state writes', async () => {
  const h = harness(); h.unmount();
  assert.equal(h.requests[0].options.signal.aborted, true);
  const before = h.writes();
  h.respond(0, payload()); await h.flush();
  assert.equal(h.writes(), before);
});
