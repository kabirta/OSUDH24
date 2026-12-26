import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as deliveryRegion from '../shared/delivery-region.mjs';

const source = await readFile(new URL('../src/components/location-picker.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
}).outputText;
const located = {pin: '700091', city: 'Kolkata', address: 'Salt Lake, West Bengal', accuracy: 40};
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {resolve = yes; reject = no;});
  return {promise, resolve, reject};
};
const tick = () => new Promise(resolve => setImmediate(resolve));
const sameDependencies = (a, b) => !!a && !!b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));

// Exercise the actual component's handlers and async outcomes without installing
// a DOM framework. Only hook storage, JSX construction, presence and the existing
// lookup boundary are simulated. No GPS, geocoder or application backend runs.
function harness({initialPin = '', busy = false, onSave = async () => true} = {}) {
  const slots = [];
  const requests = [];
  const saves = [];
  const saved = [];
  let cursor = 0, tree, layoutEffects = [], passiveEffects = [], dirty = false, present = true, mounted = true, writes = 0;
  let props = {initialPin, busy, onSave: async pin => {saves.push(pin); return onSave(pin);}, onSaved: () => saved.push(true)};
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) {
        slots[index] = {value: typeof initial === 'function' ? initial() : initial};
        slots[index].setValue = next => {
          writes += 1;
          const value = typeof next === 'function' ? next(slots[index].value) : next;
          if (!Object.is(value, slots[index].value)) {slots[index].value = value; dirty = true;}
        };
      }
      return [slots[index].value, slots[index].setValue];
    },
    useRef(value) {
      const index = cursor++;
      if (!slots[index]) slots[index] = {value: {current: value}};
      return slots[index].value;
    },
    useMemo(factory, dependencies) {
      const index = cursor++;
      if (!slots[index] || !sameDependencies(slots[index].dependencies, dependencies)) slots[index] = {value: factory(), dependencies};
      return slots[index].value;
    },
    useCallback(callback, dependencies) {return react.useMemo(() => callback, dependencies);},
    useId() {return react.useRef('location-picker-test').current;},
  };
  const effectHook = kind => (effect, dependencies) => {
    const index = cursor++;
    if (!slots[index]) slots[index] = {};
    if (!sameDependencies(slots[index].dependencies, dependencies)) {
      const apply = () => {
        slots[index].cleanup?.();
        slots[index].dependencies = dependencies;
        slots[index].effectKind = kind;
        slots[index].cleanup = effect();
      };
      (kind === 'layout' ? layoutEffects : passiveEffects).push(apply);
    }
  };
  react.useEffect = effectHook('passive');
  react.useLayoutEffect = effectHook('layout');
  const jsx = (type, properties, key) => ({type, props: properties || {}, key});
  const exports = {};
  vm.runInNewContext(compiled, {
    exports, module: {exports}, AbortController, DOMException, Error, Promise, setTimeout, clearTimeout,
    require(name) {
      if (name === 'react') return react;
      if (name === 'react/jsx-runtime') return {jsx, jsxs: jsx, Fragment: 'fragment'};
      if (name === 'framer-motion') return {useIsPresent: () => present};
      if (name === 'lucide-react') return new Proxy({}, {get: (_, name) => String(name)});
      if (/current-location/.test(name)) return {locateDeliveryAddress(options) {
        const request = {...deferred(), signal: options?.signal};
        requests.push(request);
        // Deliberately ignore abort so the component itself must discard late work.
        return request.promise;
      }};
      if (/delivery-region/.test(name)) return deliveryRegion;
      throw new Error(`Unexpected component dependency: ${name}`);
    },
  }, {filename: 'src/components/location-picker.tsx'});
  function render({passive = true} = {}) {
    if (!mounted) return tree;
    for (let iteration = 0; iteration < 12; iteration += 1) {
      cursor = 0; layoutEffects = []; passiveEffects = []; dirty = false;
      tree = exports.LocationPicker(props);
      for (const effect of layoutEffects) effect();
      if (passive) for (const effect of passiveEffects) effect();
      if (!dirty) return tree;
    }
    throw new Error('Component effects did not settle.');
  }
  function elements(node, output = []) {
    if (Array.isArray(node)) {for (const child of node) elements(child, output);}
    else if (node && typeof node === 'object') {output.push(node); elements(node.props?.children, output);}
    return output;
  }
  function text(node) {
    if (Array.isArray(node)) return node.map(text).join('');
    if (node && typeof node === 'object') return text(node.props?.children);
    return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
  }
  function find(predicate) {
    const found = elements(tree).find(predicate);
    assert.ok(found, 'Expected user control is rendered.');
    return found;
  }
  const button = pattern => find(node => node.type === 'button' && pattern.test(node.props['aria-label'] || text(node).replace(/\s+/g, ' ').trim()));
  const input = () => find(node => node.type === 'input' && node.props['aria-label'] === 'Delivery PIN code');
  const form = () => find(node => node.type === 'form');
  const submit = () => find(node => node.type === 'button' && node.props.type === 'submit');
  render();
  return {
    requests, saves, saved, render, button, input, form, submit, text: () => text(tree),
    value: () => input().props.value,
    writes: () => writes,
    click(pattern) {button(pattern).props.onClick(); render();},
    type(value) {input().props.onChange({target: {value}, currentTarget: {value}}); render();},
    send() {form().props.onSubmit({preventDefault() {}}); render();},
    update(next) {props = {...props, ...next}; render();},
    presence(next, options) {present = next; render(options);},
    async flush() {await tick(); render();},
    unmount({passive = true} = {}) {
      mounted = false;
      for (const slot of slots) if (passive || slot?.effectKind === 'layout') slot?.cleanup?.();
    },
  };
}

test('location lookup starts only from its button, fills a reviewed PIN and never auto-saves', async () => {
  const h = harness();
  assert.equal(h.requests.length, 0);
  assert.equal(h.saves.length, 0);
  assert.match(h.text(), /BigDataCloud/);
  h.click(/^Use current location$/i);
  assert.equal(h.requests.length, 1);
  assert.equal(h.submit().props.disabled, true);
  h.requests[0].resolve(located); await h.flush();
  assert.equal(h.value(), '700091');
  assert.equal(h.saves.length, 0);
  assert.match(h.text(), /Salt Lake/);
  assert.equal(h.submit().props.disabled, false);
  h.send(); await h.flush();
  assert.deepEqual(h.saves, ['700091']);
  assert.equal(h.saved.length, 1);
});

test('partial lookup results preserve the prior PIN and ask for manual review', async () => {
  const h = harness({initialPin: '700001'});
  h.click(/^Use current location$/i);
  h.requests[0].resolve({city: 'Kolkata', address: 'Salt Lake, West Bengal', accuracy: 40});
  await h.flush();
  assert.equal(h.value(), '700001');
  assert.equal(h.saves.length, 0);
  assert.match(h.text(), /could not.*PIN|confirm.*PIN|enter.*PIN.*manually/i);
});

test('permission and outside-state errors leave manual entry available', async () => {
  for (const message of ['Location permission was denied. Enter your PIN manually.', deliveryRegion.WEST_BENGAL_ONLY_MESSAGE]) {
    const h = harness({initialPin: '700001'});
    h.click(/^Use current location$/i);
    h.requests[0].reject(new Error(message)); await h.flush();
    assert.equal(h.value(), '700001');
    assert.ok(h.text().includes(message));
    assert.equal(h.saves.length, 0);
    h.type('734101');
    assert.equal(h.value(), '734101');
    assert.equal(h.submit().props.disabled, false);
  }
});

test('typing or selecting an example PIN cancels lookup and defeats a late response', async () => {
  for (const choose of [h => h.type('734101'), h => h.click(/713201.*Durgapur/)]) {
    const h = harness(); h.click(/^Use current location$/i);
    choose(h);
    const manualPin = h.value();
    assert.equal(h.requests[0].signal.aborted, true);
    h.requests[0].resolve(located); await h.flush();
    assert.equal(h.value(), manualPin);
    assert.equal(h.saves.length, 0);
    assert.equal(h.submit().props.disabled, false);
  }
});

test('duplicate clicks and an immediate form submit cannot start overlapping operations', async () => {
  const h = harness({initialPin: '700001'});
  const start = h.button(/^Use current location$/i).props.onClick;
  const send = h.form().props.onSubmit;
  start(); start(); send({preventDefault() {}}); h.render();
  assert.equal(h.requests.length, 1);
  assert.equal(h.saves.length, 0);
  h.requests[0].resolve(located); await h.flush();
});

test('cancel, inactive and exit-presence changes ignore late lookup results', async () => {
  for (const cancel of [h => h.click(/^Cancel(?: location lookup)?$/i), h => h.update({active: false}), h => h.presence(false)]) {
    const h = harness({initialPin: '700001'}); h.click(/^Use current location$/i);
    cancel(h);
    assert.equal(h.requests[0].signal.aborted, true);
    h.requests[0].resolve(located); await h.flush();
    assert.equal(h.value(), '700001');
    assert.equal(h.saves.length, 0);
  }
});

test('unmount aborts lookup and late callbacks cannot update state or save', async () => {
  const h = harness({initialPin: '700001'}); h.click(/^Use current location$/i);
  h.unmount(); const writes = h.writes();
  assert.equal(h.requests[0].signal.aborted, true);
  h.requests[0].resolve(located); await tick();
  assert.equal(h.writes(), writes);
  assert.equal(h.saves.length, 0);
});

test('modal exit and unmount abort at commit before passive effects can run', async () => {
  for (const close of [h => h.presence(false, {passive: false}), h => h.unmount({passive: false})]) {
    const h = harness({initialPin: '700001'}); h.click(/^Use current location$/i);
    close(h);
    assert.equal(h.requests[0].signal.aborted, true, 'a queued native GPS callback must already see cancellation');
    h.requests[0].resolve(located); await h.flush();
    assert.equal(h.saves.length, 0);
    assert.equal(h.saved.length, 0);
  }
});

test('outside-state manual PINs cannot save and a pending save cannot be repeated', async () => {
  const pending = deferred();
  const h = harness({onSave: () => pending.promise});
  h.type('110001'); h.send(); await h.flush();
  assert.equal(h.saves.length, 0);
  assert.equal(h.submit().props.disabled, true);
  h.type('700001');
  const send = h.form().props.onSubmit;
  send({preventDefault() {}}); send({preventDefault() {}}); h.render();
  assert.deepEqual(h.saves, ['700001']);
  assert.equal(h.submit().props.disabled, true);
  h.button(/^Use current location$/i).props.onClick(); h.render();
  assert.equal(h.requests.length, 0);
  pending.resolve(true); await h.flush();
  assert.equal(h.saved.length, 1);
});

test('a closed picker cannot invoke its saved callback when an older save finishes', async () => {
  for (const close of [h => h.update({active: false}), h => h.presence(false), h => h.unmount()]) {
    const pending = deferred();
    const h = harness({initialPin: '700001', onSave: () => pending.promise});
    h.send(); close(h);
    pending.resolve(true); await h.flush();
    assert.deepEqual(h.saves, ['700001']);
    assert.equal(h.saved.length, 0);
  }
});
