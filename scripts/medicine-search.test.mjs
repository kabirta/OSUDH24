import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const compile = async path => ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
}).outputText;
const compiled = await compile('../src/components/medicine-search.tsx');
const display = {};
vm.runInNewContext(await compile('../src/lib/product-display.ts'), {exports: display, Intl, Date, Math, Number});

const product = id => ({
  id, name: `Medicine ${id}`, size: '10 tablets', price: 1245 * id / 100, old: 15 * id,
  type: 'Medicines', color: '', label: '', sub: '', orderable: false,
});
const result = (query = 'of', products = Array.from({length: 7}, (_, index) => product(index + 1)),
  suggestions = ['of', 'ofloxacin', ' ofloxacin ', 'oflo', 'oflox', 'fourth']) => ({
  products, total: products.length ? 70 : 0, query, engine: 'catalog', suggestions, limit: 20, offset: 0,
});
const sameDependencies = (a, b) => !!a && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));

// Exercise the real component handlers and effects. Hook storage, JSX, focus,
// event bubbling and the document boundary are owned fakes; no DOM framework,
// network, storage or application backend runs. Native layout/tab order remains
// part of the browser checks, rather than a claim made by this harness.
function harness(overrides = {}) {
  const slots = [];
  const listeners = new Map();
  const opened = [];
  const changed = [];
  const scrolled = [];
  let cursor = 0, tree, dirty = false, effects = [], submits = 0, focuses = 0;
  const props = {
    inputId: 'medicine-search-test', ariaLabel: 'Search medicines', query: 'of',
    result: result(), loading: false, error: '', ...overrides,
    onChange(value) {changed.push(value); props.query = value;},
    onSubmit() {submits += 1;},
    onOpen(value) {opened.push(value);},
  };
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) {
        slots[index] = {value: typeof initial === 'function' ? initial() : initial};
        slots[index].set = next => {
          const value = typeof next === 'function' ? next(slots[index].value) : next;
          if (!Object.is(value, slots[index].value)) {slots[index].value = value; dirty = true;}
        };
      }
      return [slots[index].value, slots[index].set];
    },
    useRef(initial) {
      const index = cursor++;
      if (!slots[index]) slots[index] = {value: {current: initial}};
      return slots[index].value;
    },
    useEffect(callback, dependencies) {
      const index = cursor++;
      const previous = slots[index];
      if (!sameDependencies(previous?.dependencies, dependencies)) effects.push(() => {
        previous?.cleanup?.();
        slots[index] = {dependencies, cleanup: callback()};
      });
    },
  };
  const jsx = (type, properties, key) => ({type, props: properties || {}, key});
  const exported = {};
  vm.runInNewContext(compiled, {
    exports: exported,
    document: {
      addEventListener(name, callback) {listeners.set(name, callback);},
      removeEventListener(name, callback) {if (listeners.get(name) === callback) listeners.delete(name);},
      getElementById(id) {
        return nodes().some(node => node.props.id === id) ? {scrollIntoView() {scrolled.push(id);}} : null;
      },
    },
    require(name) {
      if (name === 'react') return react;
      if (name === 'react/jsx-runtime') return {jsx, jsxs: jsx};
      if (name === 'lucide-react') return {X: 'X'};
      if (name.endsWith('/product-display')) return display;
      if (name.endsWith('.css')) return {};
      throw new Error(`Unexpected search component dependency: ${name}`);
    },
  }, {filename: 'src/components/medicine-search.tsx'});

  function collect(node, output = []) {
    if (Array.isArray(node)) node.forEach(child => collect(child, output));
    else if (node && typeof node === 'object') {output.push(node); collect(node.props?.children, output);}
    return output;
  }
  function nodes() {return collect(tree);}
  function find(predicate) {
    const node = nodes().find(predicate);
    assert.ok(node, 'Expected user control is rendered.');
    return node;
  }
  const input = () => find(node => node.props.role === 'combobox');
  const form = () => find(node => node.type === 'form');
  const options = () => nodes().filter(node => node.props.role === 'option');
  const text = node => Array.isArray(node) ? node.map(text).join('')
    : node && typeof node === 'object' ? text(node.props?.children)
      : typeof node === 'string' || typeof node === 'number' ? String(node) : '';

  function render() {
    for (let iteration = 0; iteration < 12; iteration += 1) {
      cursor = 0; effects = []; dirty = false;
      tree = exported.MedicineSearch(props);
      for (const node of nodes()) if (node.props.ref) node.props.ref.current = node.type === 'form'
        ? {contains: target => !!target?.inside}
        : {focus() {focuses += 1; input().props.onFocus();}};
      effects.forEach(effect => effect());
      if (!dirty) return;
    }
    throw new Error('Search component effects did not settle.');
  }

  function press(key, {composing = false, keyCode = 0} = {}) {
    let prevented = false, stopped = false;
    const event = {
      key, keyCode, nativeEvent: {isComposing: composing},
      preventDefault() {prevented = true;},
      stopPropagation() {stopped = true;},
    };
    input().props.onKeyDown(event);
    if (!stopped) form().props.onKeyDown(event);
    // A non-cancelled Enter submits the native form once, after keydown bubbles.
    if (key === 'Enter' && !prevented) form().props.onSubmit({preventDefault() {}});
    render();
    return {prevented, stopped};
  }

  render();
  return {
    opened, changed, scrolled, input, options, press,
    focus() {input().props.onFocus(); render();},
    clickOption(index) {options()[index].props.onClick(); render();},
    clear() {find(node => node.props['aria-label'] === 'Clear search').props.onClick(); render();},
    update(next) {Object.assign(props, next); render();},
    blur(relatedTarget = null) {
      form().props.onBlur({currentTarget: {contains: target => !!target?.inside}, relatedTarget}); render();
    },
    outside(target = {}) {listeners.get('pointerdown')?.({target}); render();},
    viewAll() {find(node => node.type === 'button' && /^View all results$/i.test(text(node))).props.onClick(); render();},
    activeOption() {return options().find(node => node.props.id === input().props['aria-activedescendant']);},
    unmount() {for (const slot of slots) slot?.cleanup?.();},
    role(name) {return nodes().find(node => node.props.role === name);},
    get submits() {return submits;},
    get focuses() {return focuses;},
    get listenerCount() {return listeners.size;},
    get text() {return text(tree);},
  };
}

test('keyboard navigation wraps through bounded real matches and submits a selected suggestion once', () => {
  const h = harness();
  assert.equal(h.input().props['aria-expanded'], false);
  h.focus();
  assert.equal(h.options().length, 8, 'five products and three distinct, non-current suggestions');
  h.press('ArrowDown');
  assert.equal(h.activeOption(), h.options()[0]);
  assert.equal(h.activeOption().props['aria-selected'], true);
  assert.deepEqual(h.scrolled, [h.options()[0].props.id]);
  h.press('ArrowUp');
  assert.equal(h.activeOption(), h.options().at(-1));
  h.press('Enter');
  assert.deepEqual(h.changed, ['oflox']);
  assert.equal(h.submits, 1);
  assert.deepEqual(h.opened, []);
  assert.equal(h.input().props['aria-expanded'], false);
  assert.equal(h.input().props['aria-activedescendant'], undefined);
});

test('Enter on a selected product opens that product without submitting the search', () => {
  const selected = product(1);
  const h = harness({result: result('of', [selected], [])});
  h.focus(); h.press('ArrowDown'); h.press('Enter');
  assert.deepEqual(h.opened, [selected]);
  assert.deepEqual(h.changed, []);
  assert.equal(h.submits, 0);
  assert.equal(h.input().props['aria-expanded'], false);
});

test('Escape, blur and outside clicks close the popup while internal focus and clicks preserve it', () => {
  const h = harness();
  h.focus();
  assert.deepEqual(h.press('Escape'), {prevented: true, stopped: true});
  assert.equal(h.input().props['aria-expanded'], false);
  assert.equal(h.listenerCount, 0);
  h.press('ArrowDown');
  assert.equal(h.input().props['aria-expanded'], true);
  h.blur({inside: true}); h.outside({inside: true});
  assert.equal(h.input().props['aria-expanded'], true);
  h.blur();
  assert.equal(h.input().props['aria-expanded'], false);
  h.focus(); h.outside();
  assert.equal(h.input().props['aria-expanded'], false);
  h.focus(); h.unmount();
  assert.equal(h.listenerCount, 0);
  assert.equal(h.submits, 0);
});

test('loading, mismatched queries, absent results and errors cannot expose stale selectable products', () => {
  for (const state of [
    {loading: true},
    {query: 'different'},
    {result: null},
    {error: 'Search is unavailable.'},
  ]) {
    const h = harness(state);
    h.focus(); h.press('ArrowDown');
    assert.equal(h.options().length, 0);
    assert.equal(h.input().props['aria-activedescendant'], undefined);
    if (state.error) assert.equal(h.role('alert').props.children, state.error);
    h.press('Enter');
    assert.deepEqual(h.opened, []);
    assert.equal(h.submits, 1);
  }
});

test('an empty result remains distinct from an error and View all submits once', () => {
  const h = harness({result: result('of', [], [])});
  h.focus();
  assert.equal(h.options().length, 0);
  assert.ok(h.role('status'));
  assert.equal(h.role('alert'), undefined);
  h.viewAll();
  assert.equal(h.submits, 1);
  assert.deepEqual(h.changed, []);
  assert.deepEqual(h.opened, []);
  assert.equal(h.input().props['aria-expanded'], false);
});

test('Clear changes the controlled query, restores input focus and discards the active option', () => {
  const h = harness();
  h.focus(); h.press('ArrowDown'); h.clear();
  assert.deepEqual(h.changed, ['']);
  assert.equal(h.input().props.value, '');
  assert.equal(h.focuses, 1);
  assert.equal(h.input().props['aria-expanded'], false);
  assert.equal(h.input().props['aria-activedescendant'], undefined);
  assert.equal(h.submits, 0);
});

test('IME Enter does not activate a match or submit, while pointer selection opens the chosen product', () => {
  for (const composing of [{composing: true}, {keyCode: 229}]) {
    const h = harness();
    h.focus(); h.press('ArrowDown');
    assert.equal(h.press('Enter', composing).prevented, true);
    assert.deepEqual(h.opened, []);
    assert.equal(h.submits, 0);
    h.clickOption(2);
    assert.deepEqual(h.opened.map(item => item.id), [3]);
    assert.equal(h.input().props['aria-expanded'], false);
  }
});

test('short queries do not open a popup or intercept arrows and normal Enter still submits', () => {
  const h = harness({query: 'o', result: result('o')});
  h.focus();
  assert.equal(h.input().props['aria-expanded'], false);
  assert.equal(h.press('ArrowDown').prevented, false);
  assert.equal(h.options().length, 0);
  h.press('Enter');
  assert.equal(h.submits, 1);
  assert.deepEqual(h.opened, []);
});

test('a new query/result resets selection even when the same product remains in the next result', () => {
  const shared = product(1);
  const h = harness({result: result('of', [shared], [])});
  h.focus(); h.press('ArrowDown');
  assert.ok(h.activeOption());
  h.update({query: 'another', result: result('another', [shared, product(8)], [])});
  assert.equal(h.options().length, 2);
  assert.equal(h.input().props['aria-activedescendant'], undefined);
  assert.equal(h.activeOption(), undefined);
  h.press('Enter');
  assert.deepEqual(h.opened, []);
  assert.equal(h.submits, 1);
});
