import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const compile = async path => ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX}}).outputText;
const [componentCode, helperCode] = await Promise.all([compile('../src/components/product-image-importer.tsx'), compile('../src/lib/product-image-import.ts')]);
const tick = () => new Promise(resolve => setImmediate(resolve));
const same = (a, b) => !!a && !!b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
const deferred = () => {let resolve, reject; const promise = new Promise((yes, no) => {resolve = yes; reject = no;}); return {promise, resolve, reject};};
const product = (id, extra = {}) => ({id, name: `Example medicine ${id}`, type: 'Test medicines', size: '10 tablets', composition: ['Sample 500 mg'], brand: 'Example', price: 20, old: 25, color: 'blue', label: 'SAMPLE', sub: 'TEST', ...extra});
const imageFile = (name, extra = {}) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0x01])], name, {type: 'image/jpeg', ...extra});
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
  walk(tree); return found;
}

// Run the actual component and helpers with a small hook/JSX boundary. Fetches
// remain inside this process, so cancellation and late replies are deterministic.
function harness(initial = {}) {
  const slots = [], requests = [], timers = new Map(), created = [], revoked = [], confirms = [];
  let cursor = 0, effects = [], dirty = false, output, mounted = true, writes = 0, timerId = 0, saved = 0;
  let props = {products: [product(1), product(2)], account: 'admin-a', onSaved: async () => {saved += 1;}, ...initial};
  const react = {
    useState(initialValue) {
      const index = cursor++;
      if (!slots[index]) {
        slots[index] = {value: typeof initialValue === 'function' ? initialValue() : initialValue};
        slots[index].set = next => {writes += 1; const value = typeof next === 'function' ? next(slots[index].value) : next; if (!Object.is(value, slots[index].value)) {slots[index].value = value; dirty = true;}};
      }
      return [slots[index].value, slots[index].set];
    },
    useRef(value) {const index = cursor++; if (!slots[index]) slots[index] = {value: {current: value}}; return slots[index].value;},
    useId() {const index = cursor++; if (!slots[index]) slots[index] = {value: `test-id-${index}`}; return slots[index].value;},
    useEffect(effect, dependencies) {
      const index = cursor++; if (!slots[index]) slots[index] = {};
      if (!same(slots[index].dependencies, dependencies)) effects.push(() => {slots[index].cleanup?.(); slots[index].dependencies = dependencies; slots[index].cleanup = effect();});
    },
  };
  class LocalURL extends URL {
    static createObjectURL() {const url = `blob:test-${created.length}`; created.push(url); return url;}
    static revokeObjectURL(url) {revoked.push(url);}
  }
  const helpers = {};
  vm.runInNewContext(helperCode, {exports: helpers, module: {exports: helpers}, crypto: webcrypto, TextEncoder, require() {throw new Error('No runtime helper imports expected');}}, {filename: 'src/lib/product-image-import.ts'});
  const exports = {};
  const jsx = (type, props, key) => ({type, props: props || {}, key});
  vm.runInNewContext(componentCode, {
    exports, module: {exports}, AbortController, Blob, File, URL: LocalURL, crypto: webcrypto, TextEncoder,
    setTimeout(callback, delay) {const id = ++timerId; timers.set(id, {callback, delay}); return id;}, clearTimeout(id) {timers.delete(id);},
    window: {confirm(message) {confirms.push(message); return true;}},
    fetch(url, options) {const pending = deferred(); requests.push({url, options, ...pending}); return pending.promise;},
    require(name) {
      if (name === 'react') return react;
      if (name === 'react/jsx-runtime') return {jsx, jsxs: jsx, Fragment: Symbol.for('fragment')};
      if (name === 'lucide-react') return new Proxy({}, {get: (_, name) => `icon:${String(name)}`});
      if (name === '../lib/product-image-import') return helpers;
      if (name.endsWith('.css')) return {};
      throw new Error(`Unexpected import: ${name}`);
    },
  }, {filename: 'src/components/product-image-importer.tsx'});
  function render() {
    if (!mounted) return output;
    for (let iteration = 0; iteration < 20; iteration += 1) {
      cursor = 0; effects = []; dirty = false;
      output = exports.ProductImageImporter(props);
      for (const effect of effects) effect();
      if (!dirty) return output;
    }
    throw new Error('Image importer did not settle.');
  }
  const find = predicate => {const matches = nodes(output, predicate); assert.equal(matches.length, 1, `Expected one matching control, found ${matches.length}`); return matches[0];};
  render();
  return {
    requests, created, revoked, confirms, helpers,
    get tree() {return output;}, get text() {return text(output);}, get saved() {return saved;}, writes: () => writes,
    button(label) {return find(node => node.type === 'button' && text(node) === label);},
    input(label) {return find(node => node.type === 'input' && node.props['aria-label'] === label);},
    select(label) {return find(node => node.type === 'select' && node.props['aria-label'] === label);},
    click(node) {assert.ok(!node.props.disabled, 'Control must be enabled'); node.props.onClick(); return render();},
    change(node, target) {assert.ok(!node.props.disabled, 'Control must be enabled'); node.props.onChange({target}); return render();},
    add(files) {find(node => node.type === 'input' && node.props.type === 'file' && node.props.multiple).props.onChange({target: {files}}); return render();},
    csv(file) {find(node => node.type === 'input' && node.props['aria-label'] === 'Image mapping CSV').props.onChange({target: {files: [file]}}); return render();},
    review() {const label = find(node => node.type === 'label' && node.props.className === 'image-import-review'); const input = nodes(label, node => node.type === 'input')[0]; assert.ok(!input.props.disabled); input.props.onChange({target: {checked: true}}); return render();},
    update(patch) {props = {...props, ...patch}; return render();},
    respond(index, body, status = 200) {requests[index].resolve({ok: status >= 200 && status < 300, status, json: async () => body});},
    complete(index, source = props.products.find(p => p.id === Number(requests[index].url.split('/').at(-2)))) {
      const id = requests[index].options.headers['X-Image-Upload-Id'];
      this.respond(index, {item: {...source, imageId: id, imageUrl: `/api/product-images/${id}`, imageAlt: decodeURIComponent(requests[index].options.headers['X-Image-Alt'] || '')}});
    },
    async flush() {await tick(); await tick(); render();},
    async untilRequests(count) {for (let i = 0; i < 50 && requests.length < count; i += 1) {await new Promise(resolve => setTimeout(resolve, 2)); render();} assert.equal(requests.length, count);},
    unmount() {mounted = false; for (const slot of slots) slot?.cleanup?.();},
  };
}

test('review precedes raw upload and sends exact account, image and medicine identity guards', async () => {
  const medicine = product(1, {name: 'Example 500 mg', size: '15 tablets'});
  const h = harness({products: [medicine]});
  const file = imageFile('product-1.jpg'); h.add([file]);
  assert.equal(h.requests.length, 0);
  assert.ok(h.text.includes('Pack: 15 tablets'));
  assert.ok(h.text.includes('Composition: Sample 500 mg'));
  assert.equal(h.button('Upload selected images (1)').props.disabled, true);
  h.review(); h.click(h.button('Upload selected images (1)')); await h.untilRequests(1);
  const request = h.requests[0];
  assert.equal(request.url, '/api/admin/products/1/image');
  assert.equal(request.options.method, 'PUT');
  assert.equal(request.options.credentials, 'same-origin');
  assert.equal(request.options.body, file);
  assert.equal(request.options.headers['X-Account-Id'], 'admin-a');
  assert.equal(request.options.headers['X-Expected-Image-Id'], 'none');
  assert.equal(request.options.headers['X-Expected-Product-Identity'], await h.helpers.productImageIdentity(medicine));
  assert.match(request.options.headers['X-Image-Upload-Id'], /^[0-9a-f-]{36}$/);
  assert.equal(decodeURIComponent(request.options.headers['X-Image-Filename']), file.name);
  h.complete(0, medicine); await h.flush();
  assert.ok(h.text.includes('Linked successfully')); assert.equal(h.saved, 1);
  h.unmount(); assert.deepEqual(h.revoked, h.created);
});

test('duplicate targets and filenames must be resolved instead of silently overwriting a medicine', () => {
  const h = harness(); h.add([imageFile('product-1.jpg'), imageFile('1__front.jpg')]);
  assert.ok(h.text.includes('Two selected images target this medicine'));
  assert.equal(h.button('Upload selected images (2)').props.disabled, true);
  h.change(h.input('Select 1__front.jpg, file 2'), {checked: false});
  h.review(); assert.equal(h.button('Upload selected images (1)').props.disabled, false);
  h.click(h.button('Clear batch')); h.add([imageFile('product-1.jpg'), imageFile('product-1.JPG')]);
  assert.ok(h.text.includes('Duplicate filename'));
  assert.equal(h.requests.length, 0); h.unmount();
});

test('a reviewed snapshot is preserved and a medicine strength change requires renewed review', () => {
  const old = product(1, {name: 'Example 500 mg'}); const h = harness({products: [old]});
  h.add([imageFile('product-1.jpg')]); h.review();
  h.update({products: [{...old, name: 'Example 650 mg', composition: ['Sample 650 mg']}]});
  assert.ok(h.text.includes('Medicine details changed after this match'));
  assert.ok(h.text.includes('#1 · Example 500 mg'));
  assert.equal(h.button('Upload selected images (1)').props.disabled, true);
  h.click(h.button('Refresh this link'));
  assert.ok(h.text.includes('#1 · Example 650 mg'));
  assert.equal(h.button('Upload selected images (1)').props.disabled, true);
  h.review(); assert.equal(h.button('Upload selected images (1)').props.disabled, false); h.unmount();
});

test('price changes preserve the medicine review identity', async () => {
  const old = product(1); const h = harness({products: [old]}); h.add([imageFile('product-1.jpg')]); h.review();
  h.update({products: [{...old, price: 40, old: 45}]});
  assert.equal(h.button('Upload selected images (1)').props.disabled, false);
  h.click(h.button('Upload selected images (1)')); await h.untilRequests(1);
  assert.equal(h.requests[0].options.headers['X-Expected-Product-Identity'], await h.helpers.productImageIdentity(old));
  h.complete(0); await h.flush(); h.unmount();
});

test('partial failure retries only failed files with their original upload ID', async () => {
  const h = harness(); h.add([imageFile('product-1.jpg'), imageFile('product-2.jpg')]); h.review();
  h.click(h.button('Upload selected images (2)')); await h.untilRequests(1);
  h.complete(0); await h.untilRequests(2);
  const secondId = h.requests[1].options.headers['X-Image-Upload-Id'];
  h.respond(1, {error: 'Temporary save failure'}, 503); await h.flush();
  assert.ok(h.text.includes('Temporary save failure')); assert.equal(h.saved, 1);
  h.review(); h.click(h.button('Upload selected images (1)')); await h.untilRequests(3);
  assert.equal(h.requests[2].url, '/api/admin/products/2/image');
  assert.equal(h.requests[2].options.headers['X-Image-Upload-Id'], secondId);
  h.complete(2); await h.flush(); assert.equal(h.saved, 2); h.unmount();
});

test('account switch clears previews, aborts the upload and ignores its late response', async () => {
  const h = harness(); h.add([imageFile('product-1.jpg')]); h.review(); h.click(h.button('Upload selected images (1)')); await h.untilRequests(1);
  h.update({account: 'admin-b'});
  assert.equal(h.requests[0].options.signal.aborted, true);
  assert.ok(!h.text.includes('product-1.jpg'));
  assert.deepEqual(h.revoked, h.created);
  const writes = h.writes(); h.complete(0); await h.flush();
  assert.equal(h.writes(), writes); assert.equal(h.saved, 0); h.unmount();
});

test('unmount releases all preview URLs and prevents late upload state writes', async () => {
  const h = harness(); h.add([imageFile('product-1.jpg')]); h.review(); h.click(h.button('Upload selected images (1)')); await h.untilRequests(1);
  h.unmount(); assert.equal(h.requests[0].options.signal.aborted, true); assert.deepEqual(h.revoked, h.created);
  const writes = h.writes(); h.complete(0); await h.flush(); assert.equal(h.writes(), writes); assert.equal(h.saved, 0);
});

test('an unfinished CSV read cannot replace a later manual medicine choice', async () => {
  const h = harness(); const pending = deferred(); h.add([imageFile('front.jpg')]);
  h.csv({size: 70, text: () => pending.promise});
  h.change(h.select('Medicine for front.jpg, file 1'), {value: '2'});
  pending.resolve('filename,product_id,alt_text\nfront.jpg,1,Example one\n'); await h.flush();
  assert.equal(h.select('Medicine for front.jpg, file 1').props.value, 2);
  assert.ok(!h.text.includes('Applied CSV links')); assert.equal(h.requests.length, 0); h.unmount();
});

test('CSV links selected filenames to active medicines and preserves explicit description text', async () => {
  const h = harness(); h.add([imageFile('front.jpg')]);
  h.csv({size: 90, text: async () => 'filename,product_id,alt_text\nfront.jpg,2,"Example medicine, front pack"\n'});
  await h.flush();
  assert.equal(h.select('Medicine for front.jpg, file 1').props.value, 2);
  assert.ok(h.text.includes('Linked from CSV'));
  h.review(); h.click(h.button('Upload selected images (1)')); await h.untilRequests(1);
  assert.equal(h.requests[0].url, '/api/admin/products/2/image');
  assert.equal(decodeURIComponent(h.requests[0].options.headers['X-Image-Alt']), 'Example medicine, front pack');
  h.complete(0); await h.flush(); h.unmount();
});

test('an unavailable CSV medicine rejects the mapping before changing existing links', async () => {
  const h = harness(); h.add([imageFile('front.jpg')]);
  h.change(h.select('Medicine for front.jpg, file 1'), {value: '2'});
  h.csv({size: 80, text: async () => 'filename,product_id,alt_text\nfront.jpg,999,Unknown medicine\n'});
  await h.flush();
  assert.equal(h.select('Medicine for front.jpg, file 1').props.value, 2);
  assert.ok(h.text.includes('Product #999 is unavailable'));
  assert.equal(h.requests.length, 0); h.unmount();
});

test('authorization failures stop the batch without attempting remaining files', async () => {
  const h = harness(); h.add([imageFile('product-1.jpg'), imageFile('product-2.jpg')]); h.review(); h.click(h.button('Upload selected images (2)')); await h.untilRequests(1);
  h.respond(0, {error: 'Please sign in again.'}, 401); await h.flush();
  assert.equal(h.requests.length, 1); assert.ok(h.text.includes('Please sign in again.')); assert.ok(h.text.includes('Stopped before starting the remaining files.')); h.unmount();
});

test('stopping a batch preserves a confirmed in-flight upload and leaves later files untouched', async () => {
  const h = harness(); h.add([imageFile('product-1.jpg'), imageFile('product-2.jpg')]); h.review(); h.click(h.button('Upload selected images (2)')); await h.untilRequests(1);
  h.click(h.button('Stop remaining uploads')); assert.equal(h.requests[0].options.signal.aborted, true);
  h.complete(0); await h.flush();
  assert.equal(h.requests.length, 1); assert.ok(h.text.includes('Linked successfully')); assert.ok(h.text.includes('1 selected')); h.unmount();
});

test('removing an attached image sends both reviewed medicine and image guards', async () => {
  const medicine = product(1, {imageId: 'existing-photo', imageUrl: '/api/product-images/existing-photo', imageAlt: 'Existing pack'});
  const h = harness({products: [medicine]}); h.add([imageFile('product-1.jpg')]);
  assert.equal(h.button('Upload selected images (1)').props.disabled, true);
  h.click(h.button('Remove current image')); await h.untilRequests(1);
  assert.equal(h.confirms.length, 1); assert.equal(h.requests[0].options.method, 'DELETE');
  assert.equal(h.requests[0].options.headers['X-Expected-Image-Id'], medicine.imageId);
  assert.equal(h.requests[0].options.headers['X-Expected-Product-Identity'], await h.helpers.productImageIdentity(medicine));
  assert.equal(h.requests[0].options.body, undefined);
  h.respond(0, {item: product(1)}); await h.flush(); assert.equal(h.saved, 1); h.unmount();
});
