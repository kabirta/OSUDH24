import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as deliveryRegion from '../shared/delivery-region.mjs';

const source = await readFile(new URL('../src/lib/current-location.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
}).outputText;
const fixture = {
  lookupSource: 'coordinates', countryCode: 'IN', city: 'Kolkata',
  locality: 'Salt Lake', principalSubdivision: 'West Bengal', postcode: '700091',
};
const position = (overrides = {}) => ({coords: {latitude: 22.58, longitude: 88.41, accuracy: 40, ...overrides}});
const response = (data = fixture, options = {}) => new Response(JSON.stringify(data), {
  status: 200, headers: {'Content-Type': 'application/json'}, ...options,
});
const flush = () => new Promise(resolve => setImmediate(resolve));

// Both native GPS and fetch are owned fakes. Synthetic coordinates never leave
// this process; BigDataCloud permits only actual-device GPS for real requests.
function harness({data = fixture, fetchImpl, secure = true, supported = true, gpsThrows = false} = {}) {
  const fixes = [];
  const requests = [];
  const timers = new Map();
  let now = 0;
  let timerNumber = 0;
  const window = {
    isSecureContext: secure,
    setTimeout(callback, delay) {
      const id = ++timerNumber;
      timers.set(id, {callback, due: now + Number(delay)});
      return id;
    },
    clearTimeout(id) {timers.delete(id);},
  };
  const navigator = supported ? {geolocation: {
    getCurrentPosition(success, failure, options) {
      if (gpsThrows) throw new Error('sensitive-device-message');
      fixes.push({success, failure, options});
    },
  }} : {};
  const exports = {};
  vm.runInNewContext(compiled, {
    exports, module: {exports}, window, navigator, URL, DOMException,
    require(specifier) {
      assert.equal(specifier, '../../shared/delivery-region.mjs');
      return deliveryRegion;
    },
    AbortController, TextDecoder, TextEncoder,
    fetch(url, options) {
      requests.push({url, options});
      return fetchImpl ? fetchImpl(url, options) : Promise.resolve(response(data));
    },
  }, {filename: 'src/lib/current-location.ts'});
  return {
    fixes, requests, timers,
    start: options => exports.locateDeliveryAddress(options),
    fix(value = position()) {assert.ok(fixes.length); fixes.at(-1).success(value);},
    fail(code) {assert.ok(fixes.length); fixes.at(-1).failure({code, message: 'sensitive-device-message'});},
    advance(milliseconds) {
      const destination = now + milliseconds;
      while (true) {
        const next = [...timers.entries()].filter(([, item]) => item.due <= destination).sort((a, b) => a[1].due - b[1].due)[0];
        if (!next) break;
        now = next[1].due;
        timers.delete(next[0]);
        next[1].callback();
      }
      now = destination;
    },
  };
}

test('an explicit request uses a fresh GPS fix and a direct, credential-free lookup', async () => {
  const h = harness();
  assert.equal(h.fixes.length, 0);
  assert.equal(h.requests.length, 0);
  const pending = h.start();
  assert.deepEqual({...h.fixes[0].options}, {enableHighAccuracy: true, timeout: 15000, maximumAge: 0});
  assert.equal(h.requests.length, 0);
  h.fix();
  const result = await pending;
  assert.deepEqual({...result}, {address: 'Salt Lake, West Bengal', city: 'Kolkata', pin: '700091', accuracy: 40});
  assert.deepEqual(Object.keys(result).sort(), ['accuracy', 'address', 'city', 'pin']);
  assert.equal(h.requests.length, 1);
  const url = new URL(h.requests[0].url);
  assert.equal(url.origin, 'https://api.bigdatacloud.net');
  assert.equal(url.pathname, '/data/reverse-geocode-client');
  assert.deepEqual(Object.fromEntries(url.searchParams), {latitude: '22.58', longitude: '88.41', localityLanguage: 'en'});
  const options = h.requests[0].options;
  assert.equal(options.credentials, 'omit');
  assert.equal(options.cache, 'no-store');
  assert.equal(options.referrerPolicy, 'no-referrer');
  assert.equal(options.headers.Accept, 'application/json');
  assert.equal(h.timers.size, 0);
});

test('locality hints stay editable and missing or malformed PIN codes are never fabricated', async () => {
  for (const postcode of [undefined, '', '000001', '700 091', '700091-1', '700091, 700092', 700091]) {
    const h = harness({data: {...fixture, city: undefined, locality: '  New\nTown\u0000 ', principalSubdivision: ' West  Bengal ', postcode, display_name: 'Unexpected full address', house_number: '99'}});
    const pending = h.start();
    h.fix();
    assert.deepEqual({...await pending}, {address: 'New Town, West Bengal', city: 'New Town', accuracy: 40});
    assert.equal(h.timers.size, 0);
  }
  const onlyPin = harness({data: {lookupSource: 'coordinates', countryCode: 'in', postcode: ' 700091 '}});
  const pending = onlyPin.start(); onlyPin.fix();
  assert.deepEqual({...await pending}, {pin: '700091', accuracy: 40});
});

test('field limits and duplicate administrative names cannot overflow address inputs', async () => {
  const h = harness({data: {...fixture, locality: 'A'.repeat(201), city: 'B'.repeat(101)}});
  const pending = h.start(); h.fix();
  assert.deepEqual({...await pending}, {pin: '700091', accuracy: 40});
  const duplicate = harness({data: {...fixture, locality: 'West Bengal', principalSubdivision: ' west bengal '}});
  const second = duplicate.start(); duplicate.fix();
  assert.equal((await second).address, 'West Bengal');
});

test('permission denial, GPS unavailability and GPS timeout never send coordinates', async () => {
  for (const [code, message] of [[1, /permission was denied/i], [2, /unavailable/i], [3, /took too long/i]]) {
    const h = harness(); const pending = h.start();
    h.fail(code);
    await assert.rejects(pending, error => message.test(error.message) && !error.message.includes('sensitive-device-message'));
    assert.equal(h.requests.length, 0);
    assert.equal(h.timers.size, 0);
  }
  const stalled = harness(); const pending = stalled.start();
  stalled.advance(15000);
  await assert.rejects(pending, /took too long/i);
  stalled.fix(); await flush();
  assert.equal(stalled.requests.length, 0);
});

test('insecure, unsupported and browser-blocked location attempts preserve the manual path', async () => {
  for (const [options, message] of [[{secure: false}, /secure connection/i], [{supported: false}, /cannot share/i], [{gpsThrows: true}, /could not access/i]]) {
    const h = harness(options);
    await assert.rejects(h.start(), error => message.test(error.message) && !error.message.includes('sensitive-device-message'));
    assert.equal(h.requests.length, 0);
    assert.equal(h.timers.size, 0);
  }
});

test('invalid or coarse positions fail before any provider lookup', async () => {
  for (const coords of [
    {latitude: NaN}, {latitude: '22.58'}, {latitude: -90.1}, {latitude: 90.1},
    {longitude: Infinity}, {longitude: 180.1}, {longitude: -180.1},
    {accuracy: -1}, {accuracy: NaN}, {accuracy: 1001},
  ]) {
    const h = harness(); const pending = h.start(); h.fix(position(coords));
    await assert.rejects(pending, /invalid location|too approximate/i);
    assert.equal(h.requests.length, 0);
    assert.equal(h.timers.size, 0);
  }
  const missing = harness(); const pending = missing.start(); missing.fix({});
  await assert.rejects(pending, /invalid location/i);
  assert.equal(missing.requests.length, 0);
});

test('cancelling before or during GPS prevents late coordinates being transmitted', async () => {
  const already = harness(); const first = new AbortController(); first.abort();
  await assert.rejects(already.start({signal: first.signal}), error => error.name === 'AbortError');
  assert.equal(already.fixes.length, 0);
  const h = harness(); const controller = new AbortController();
  const pending = h.start({signal: controller.signal}); controller.abort();
  await assert.rejects(pending, error => error.name === 'AbortError');
  h.fix(); h.fail(2); await flush();
  assert.equal(h.requests.length, 0);
  assert.equal(h.timers.size, 0);
  const race = harness(); const second = new AbortController();
  const afterFix = race.start({signal: second.signal}); race.fix(); second.abort();
  await assert.rejects(afterFix, error => error.name === 'AbortError');
  assert.equal(race.requests.length, 0);
});

test('cancelling the provider phase settles even when the network ignores abort', async () => {
  let finish;
  const h = harness({fetchImpl: () => new Promise(resolve => {finish = resolve;})});
  const controller = new AbortController(); const pending = h.start({signal: controller.signal});
  h.fix(); await flush();
  assert.equal(h.requests.length, 1);
  controller.abort();
  await assert.rejects(pending, error => error.name === 'AbortError');
  assert.equal(h.requests[0].options.signal.aborted, true);
  assert.equal(h.timers.size, 0);
  finish(response()); await flush();
});

test('provider response and body stalls both have a fixed deadline', async () => {
  for (const fetchImpl of [
    () => new Promise(() => undefined),
    async () => new Response(new ReadableStream({start() {}}), {headers: {'Content-Type': 'application/json'}}),
  ]) {
    const h = harness({fetchImpl}); const pending = h.start(); h.fix(); await flush();
    h.advance(10000);
    await assert.rejects(pending, /Address lookup took too long/);
    assert.equal(h.requests[0].options.signal.aborted, true);
    assert.equal(h.timers.size, 0);
  }
});

test('network errors, provider failures and malformed payloads have sanitized messages', async () => {
  for (const fetchImpl of [
    async () => {throw new Error('provider-secret-with-coordinates');},
    async () => new Response('provider-secret-with-coordinates', {status: 402}),
    async () => new Response('provider-secret-with-coordinates', {status: 429}),
    async () => new Response('provider-secret-with-coordinates', {headers: {'Content-Type': 'text/html'}}),
    async () => new Response('provider-secret-with-coordinates', {headers: {'Content-Type': 'application/json'}}),
    async () => response([]), async () => response(null), async () => response({}),
    async () => response({...fixture, lookupSource: 'ipGeolocation'}),
    async () => response({lookupSource: 'coordinates', countryCode: 'IN'}),
  ]) {
    const h = harness({fetchImpl}); const pending = h.start(); h.fix();
    await assert.rejects(pending, error => /Enter your address manually/i.test(error.message) && !/secret|22\.58|88\.41/.test(error.message));
    assert.equal(h.timers.size, 0);
  }
});

test('outside-state and conflicting lookup results show West Bengal-only availability', async () => {
  for (const data of [
    {...fixture, countryCode: 'US', postcode: '100001'},
    {...fixture, city: 'New Delhi', principalSubdivision: 'Delhi', principalSubdivisionCode: 'IN-DL', postcode: '110001'},
    {...fixture, principalSubdivision: 'Sikkim', principalSubdivisionCode: 'IN-SK', postcode: '737101'},
    {...fixture, principalSubdivision: 'Andaman and Nicobar Islands', principalSubdivisionCode: 'IN-AN', postcode: '744101'},
    {...fixture, principalSubdivisionCode: 'IN-BR'},
    {...fixture, postcode: '110001'},
    {...fixture, postcode: '700000'},
  ]) {
    const h = harness({data}); const pending = h.start(); h.fix();
    await assert.rejects(pending, error => error.message === deliveryRegion.WEST_BENGAL_ONLY_MESSAGE);
    assert.equal(h.timers.size, 0);
  }
  const h = harness({data: {...fixture, principalSubdivisionCode: 'IN-WB'}});
  const pending = h.start(); h.fix();
  assert.equal((await pending).pin, '700091');
});

test('oversized response headers and streamed bodies are rejected', async () => {
  for (const fetchImpl of [
    async () => response(fixture, {headers: {'Content-Type': 'application/json', 'Content-Length': '131073'}}),
    async () => response({...fixture, padding: 'x'.repeat(131073)}),
  ]) {
    const h = harness({fetchImpl}); const pending = h.start(); h.fix();
    await assert.rejects(pending, /could not look up/i);
    assert.equal(h.timers.size, 0);
  }
});
