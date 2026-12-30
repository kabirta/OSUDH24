import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {access, mkdtemp, rm} from 'node:fs/promises';
import {request as httpRequest} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {createApp} from './app.mjs';

const MOBILE_ORIGIN = 'http://localhost:8082';
const WEB_ORIGIN = 'http://localhost:5173';
const FIVE_MINUTES = 5 * 60_000;
const profile = {
  name: 'Mobile Approval Customer', email: 'customer@example.test', phone: '9876543210',
  address: '123 Example Street', city: 'Kolkata', pin: '700001',
};
const digest = token => createHash('sha256').update(token).digest('hex');

async function fixture(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'osudh24-mobile-auth-test-'));
  const databasePath = join(directory, 'test.sqlite');
  const clock = {value: Date.now()};
  const calls = [];
  let app, base;

  async function start() {
    app = createApp({
      databasePath, distPath: directory, serveFrontend: false,
      searchEngine: {configured: false},
      mobileCorsOrigins: [MOBILE_ORIGIN], mobileWebOrigin: WEB_ORIGIN,
      authProviders: {
        google: {async verifyIdToken(token) {
          calls.push(token);
          return {
            uid: token, name: `Verified ${token}`, email: `${token}@example.test`,
            email_verified: true, auth_time: Math.floor(clock.value / 1000),
            firebase: {sign_in_provider: 'google.com'},
          };
        }},
      },
      now: () => clock.value,
      ...options,
    });
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    base = `http://127.0.0.1:${app.server.address().port}`;
  }

  async function stop() {
    if (!app) return;
    const previous = app;
    app = undefined;
    await previous.close();
  }

  function client({cookie: initialCookie = '', token = '', origin, captureCookies = !token} = {}) {
    let cookie = initialCookie;
    return {
      get cookie() {return cookie;},
      async request(path, {method = 'GET', body, raw = false, headers = {}} = {}) {
        const payload = body === undefined ? undefined : raw ? Buffer.from(body) : Buffer.from(JSON.stringify(body));
        const requestHeaders = {
          Host: new URL(base).host,
          ...(origin ? {Origin: origin} : {}),
          ...(cookie ? {Cookie: cookie} : {}),
          ...(token ? {Authorization: `Bearer ${token}`} : {}),
          ...(body !== undefined && !raw ? {'Content-Type': 'application/json'} : {}),
          ...(payload ? {'Content-Length': payload.length} : {}),
          ...headers,
        };
        return new Promise((resolve, reject) => {
          // node:http preserves explicit Host values for LAN/host-trust tests.
          const request = httpRequest(`${base}${path}`, {method, headers: requestHeaders}, response => {
            (async () => {
              if (captureCookies) for (const value of response.headers['set-cookie'] || []) {
                if (value.startsWith('osudh24_session=')) cookie = value.split(';')[0];
              }
              const responseHeaders = new Headers();
              for (const [name, values] of Object.entries(response.headers)) {
                for (const value of Array.isArray(values) ? values : values === undefined ? [] : [values]) responseHeaders.append(name, String(value));
              }
              const chunks = [];
              for await (const chunk of response) chunks.push(chunk);
              const bytes = Buffer.concat(chunks);
              const data = responseHeaders.get('content-type')?.includes('application/json') ? JSON.parse(bytes.toString()) : null;
              return {status: response.statusCode, headers: responseHeaders, data, bytes};
            })().then(resolve, reject);
          });
          request.on('error', reject);
          request.setTimeout(30_000, () => request.destroy(new Error('Mobile auth test request timed out.')));
          request.end(payload);
        });
      },
      async state() {return ok(await this.request('/api/bootstrap'));},
      async login(idToken) {return this.request('/api/auth/google', {method: 'POST', body: {idToken}});},
      async startLogin(body = {}) {return this.request('/api/mobile/auth/start', {method: 'POST', body});},
      async claim(requestId, extra = {}) {return this.request('/api/mobile/auth/claim', {method: 'POST', body: {requestId, ...extra}});},
    };
  }

  function inspect(operation) {
    const db = new DatabaseSync(databasePath, {readOnly: true});
    try {return operation(db);} finally {db.close();}
  }

  function seedPin() {
    const db = new DatabaseSync(databasePath);
    try {db.prepare('INSERT OR IGNORE INTO delivery_areas(pin,label) VALUES (?,?)').run('700001', 'Test delivery area');}
    finally {db.close();}
  }

  async function native() {
    const response = await client({captureCookies: false}).request('/api/mobile/session', {method: 'POST', body: {}});
    assert.equal(response.status, 201, JSON.stringify(response.data));
    noCookie(response);
    assert.match(response.data.token, /^[a-f0-9]{64}$/);
    return {token: response.data.token, state: response.data.state, client: client({token: response.data.token, captureCookies: false})};
  }

  async function browser(identity = 'approval-user') {
    const current = client();
    await current.state();
    const signedIn = await current.login(identity);
    assert.equal(signedIn.status, 200, JSON.stringify(signedIn.data));
    assert.equal(signedIn.data.token, undefined, 'cookie login must not expose a raw session token');
    return {client: current, user: signedIn.data.state.auth.user};
  }

  t.after(async () => {await stop(); await rm(directory, {recursive: true, force: true});});
  await start();
  return {client, native, browser, start, stop, clock, calls, databasePath, inspect, seedPin};
}

function ok(response) {
  assert.ok(response.status >= 200 && response.status < 300, `HTTP ${response.status}: ${JSON.stringify(response.data)}`);
  return response.data;
}

function noCookie(response) {assert.equal(response.headers.get('set-cookie'), null);}

test('web and approved native clients share cart, profile, order creation and cancellation in one account', async t => {
  const f = await fixture(t);
  const web = await f.browser('cross-client-orders');
  const device = await f.native();
  ok(await web.client.request('/api/cart/items/1', {method: 'PUT', body: {quantity: 1}}));
  ok(await device.client.request('/api/cart/items/2', {method: 'PUT', body: {quantity: 1}}));
  const started = grant(await device.client.startLogin(), f.clock);
  ok(await web.client.request('/api/mobile/auth/approve', {method: 'POST', body: {requestId: started.requestId}, headers: {'X-Account-Id': web.user.id}}));
  const claimed = ok(await device.client.claim(started.requestId));
  const native = f.client({token: claimed.token, captureCookies: false});
  assert.equal(claimed.state.auth.user.id, web.user.id);
  assert.equal(claimed.state.cart[1], 1);
  assert.equal(claimed.state.cart[2], 1);
  const saved = ok(await native.request('/api/profile', {method: 'PUT', body: profile, headers: {'X-Account-Id': web.user.id}}));
  assert.deepEqual((await web.client.state()).profile, saved.state.profile);
  const placed = ok(await native.request('/api/orders', {method: 'POST', body: {profile, coupon: 'WELCOME10'},
    headers: {'X-Account-Id': web.user.id, 'Idempotency-Key': 'native-web-sync-order-1'}}));
  const webState = await web.client.state();
  assert.deepEqual(webState.cart, {});
  assert.equal(webState.orders[0].id, placed.order.id);
  assert.equal(webState.orders[0].total, placed.order.total);
  assert.equal((await f.client().state()).orders.length, 0, 'an unrelated guest cannot see the shared order');
  ok(await web.client.request(`/api/orders/${placed.order.id}/cancel`, {method: 'POST', headers: {'X-Account-Id': web.user.id}}));
  assert.equal((await native.state()).orders[0].status, 'Cancelled');
});

test('native MSG91 sign-in opens the same account already linked to browser Google sign-in', async t => {
  const f = await fixture(t, {authProviders: {
    google: {async verifyIdToken(uid) {return {uid, name: 'Linked test account', email: `${uid}@example.test`,
      email_verified: true, auth_time: Math.floor(Date.now() / 1000), firebase: {sign_in_provider: 'google.com'}};}},
    widget: {async verifyAccessToken() {return '919876543210';}},
  }});
  const web = await f.browser('shared-google-mobile');
  ok(await web.client.request('/api/auth/msg91', {method: 'POST', body: {accessToken: 'fixture-link-widget-proof-01', mode: 'link'}, headers: {'X-Account-Id': web.user.id}}));
  ok(await web.client.request('/api/cart/items/1', {method: 'PUT', body: {quantity: 2}}));
  const device = await f.native();
  const signedIn = ok(await device.client.request('/api/auth/msg91', {method: 'POST', body: {accessToken: 'fixture-native-widget-proof-02'}}));
  assert.equal(signedIn.state.auth.user.id, web.user.id);
  assert.deepEqual(signedIn.state.auth.user.providers.sort(), ['google', 'mobile']);
  assert.equal(signedIn.state.cart[1], 2);
  assert.notEqual(signedIn.token, device.token);
  assert.equal((await f.client({token: signedIn.token, captureCookies: false}).state()).auth.user.id, web.user.id);
});

function grant(response, clock) {
  assert.equal(response.status, 201, JSON.stringify(response.data));
  noCookie(response);
  const value = response.data;
  assert.match(value.requestId, /^[a-f0-9]{64}$/);
  assert.equal(value.approvalUrl, `${WEB_ORIGIN}/?mobileLogin=${value.requestId}`);
  assert.equal(Date.parse(value.expiresAt), clock.value + FIVE_MINUTES);
  assert.equal(typeof value.displayCode, 'string');
  assert.ok(value.displayCode.length > 0 && value.displayCode.length <= 32);
  assert.equal(value.token, undefined);
  return value;
}

async function approve(browser, userId, requestId, headers = {}) {
  return browser.request('/api/mobile/auth/approve', {
    method: 'POST', body: {requestId}, headers: {'X-Account-Id': userId, ...headers},
  });
}

test('native guest sessions use bearer credentials without creating a browser cookie', async t => {
  const f = await fixture(t);
  const native = await f.native();
  assert.equal(native.state.auth.user, null);
  assert.deepEqual(native.state.cart, {});
  assert.ok(native.state.products.length > 0);
  const changed = await native.client.request('/api/cart/items/1', {method: 'PUT', body: {quantity: 2}, headers: {'X-Account-Id': 'guest'}});
  noCookie(changed);
  assert.equal(ok(changed).state.cart[1], 2);
  assert.equal((await native.client.state()).cart[1], 2);
  assert.equal((await native.client.request('/api/profile', {method: 'PUT', body: profile})).status, 401);
  assert.equal((await f.client().state()).auth.user, null, 'the normal cookie bootstrap still works');
});

test('invalid, expired and mixed bearer credentials fail without silently creating a guest', async t => {
  const f = await fixture(t);
  const native = await f.native();
  const browser = f.client();
  await browser.state();
  const count = () => f.inspect(db => Number(db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count));
  const initial = count();
  for (const Authorization of ['Bearer invalid', `Bearer ${'0'.repeat(64)}`, 'Basic invalid', `Bearer ${native.token} extra`]) {
    const response = await f.client({captureCookies: false}).request('/api/bootstrap', {headers: {Authorization}});
    assert.equal(response.status, 401);
    noCookie(response);
  }
  const mixed = await native.client.request('/api/bootstrap', {headers: {Cookie: browser.cookie}});
  assert.equal(mixed.status, 401);
  noCookie(mixed);
  assert.equal(count(), initial);
  f.clock.value += 31 * 24 * 60 * 60_000;
  const expired = await native.client.request('/api/bootstrap');
  assert.equal(expired.status, 401);
  noCookie(expired);
  assert.equal(count(), initial);
});

test('native login grants expose only bounded confirmation metadata to browser requests', async t => {
  const f = await fixture(t);
  const native = await f.native();
  const started = grant(await native.client.startLogin({provider: 'google'}), f.clock);
  const browser = f.client();
  const response = await browser.request(`/api/mobile/auth/requests/${started.requestId}`);
  assert.equal(response.status, 200);
  assert.equal(response.data.status, 'pending');
  assert.equal(response.data.expiresAt, started.expiresAt);
  assert.equal(response.data.displayCode, started.displayCode);
  assert.equal(response.data.provider, 'google');
  const permitted = new Set(['requestId', 'status', 'expiresAt', 'displayCode', 'provider']);
  assert.ok(Object.keys(response.data).every(key => permitted.has(key)));
  assert.equal(JSON.stringify(response.data).includes(native.token), false);
  assert.equal((await native.client.request(`/api/mobile/auth/requests/${started.requestId}`)).status, 403);
  assert.equal((await browser.startLogin()).status, 401, 'starting a grant requires an actual bearer credential');
  const pending = await native.client.claim(started.requestId);
  assert.equal(pending.status, 202);
  assert.equal(pending.data.status, 'pending');
  assert.equal(pending.data.expiresAt, started.expiresAt);
  assert.equal(pending.data.token, undefined);
  noCookie(pending);
});

test('anonymous grant status reads and their rate-limit rejection never allocate browser sessions or owners', async t => {
  const f = await fixture(t);
  const native = await f.native();
  const started = grant(await native.client.startLogin(), f.clock);
  const anonymous = f.client({captureCookies: false});
  const counts = () => f.inspect(db => ({
    owners: Number(db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count),
    browsers: Number(db.prepare('SELECT COUNT(*) AS count FROM browser_sessions').get().count),
  }));
  const before = counts();
  const path = `/api/mobile/auth/requests/${started.requestId}`;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const response = await anonymous.request(path);
    assert.equal(response.status, 200, `status read ${attempt + 1}`);
    noCookie(response);
    if (attempt === 0) assert.deepEqual(counts(), before);
  }
  const blocked = await anonymous.request(path);
  assert.equal(blocked.status, 429);
  noCookie(blocked);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  assert.deepEqual(counts(), before);
  f.clock.value += 60_001;
  const recovered = await anonymous.request(path);
  assert.equal(recovered.status, 200);
  noCookie(recovered);
  assert.deepEqual(counts(), before);
});

test('browser approval requires cookie authentication, matching account header and an explicit request', async t => {
  const f = await fixture(t);
  const native = await f.native();
  const started = grant(await native.client.startLogin(), f.clock);
  const guest = f.client();
  await guest.state();
  assert.equal((await approve(guest, 'guest', started.requestId)).status, 401);
  assert.equal((await native.client.request('/api/mobile/auth/approve', {method: 'POST', body: {requestId: started.requestId}})).status, 403);
  const signedIn = await f.browser();
  assert.equal((await signedIn.client.request('/api/mobile/auth/approve', {method: 'POST', body: {requestId: started.requestId}})).status, 401);
  assert.equal((await approve(signedIn.client, 'another-account', started.requestId)).status, 401);
  assert.equal((await approve(signedIn.client, signedIn.user.id, started.requestId, {Origin: 'https://untrusted.example.test'})).status, 403);
  assert.equal(ok(await signedIn.client.request(`/api/mobile/auth/requests/${started.requestId}`)).status, 'pending');
  const approved = await approve(signedIn.client, signedIn.user.id, started.requestId);
  assert.equal(approved.status, 200);
  assert.equal(approved.data.status, 'approved');
  assert.equal(approved.data.token, undefined);
});

test('claim merges only the originating guest into the browser-approved account and rotates its token', async t => {
  const f = await fixture(t);
  const signedIn = await f.browser('merge-target');
  const approvalCookie = signedIn.client.cookie;
  ok(await signedIn.client.request('/api/profile', {method: 'PUT', body: profile}));
  ok(await signedIn.client.request('/api/cart/items/1', {method: 'PUT', body: {quantity: 2}}));
  const native = await f.native();
  f.seedPin();
  ok(await native.client.request('/api/cart/items/1', {method: 'PUT', body: {quantity: 3}}));
  ok(await native.client.request('/api/cart/items/3', {method: 'PUT', body: {quantity: 1}}));
  ok(await native.client.request('/api/location', {method: 'PUT', body: {pin: '700001'}}));
  ok(await native.client.request('/api/newsletter', {method: 'POST', body: {email: 'guest-news@example.test'}}));
  const started = grant(await native.client.startLogin(), f.clock);
  ok(await approve(signedIn.client, signedIn.user.id, started.requestId));

  const stranger = await f.native();
  const wrongDevice = await stranger.client.claim(started.requestId);
  assert.equal(wrongDevice.status, 403);
  noCookie(wrongDevice);
  assert.equal((await stranger.client.state()).auth.user, null);
  const extraIdentity = await native.client.claim(started.requestId, {userId: 'forged-user', email: 'forged@example.test'});
  assert.equal(extraIdentity.status, 422);

  const response = await native.client.claim(started.requestId);
  assert.equal(response.status, 200, JSON.stringify(response.data));
  noCookie(response);
  assert.match(response.data.token, /^[a-f0-9]{64}$/);
  assert.notEqual(response.data.token, native.token);
  assert.equal(response.data.state.auth.user.id, signedIn.user.id);
  assert.equal(response.data.state.cart[1], 5);
  assert.equal(response.data.state.cart[3], 1);
  assert.deepEqual(response.data.state.profile, profile);
  assert.equal(response.data.state.locationPin, '700001');
  assert.equal(response.data.state.newsletterEmail, 'guest-news@example.test');
  assert.equal(signedIn.client.cookie, approvalCookie);
  assert.equal((await signedIn.client.state()).auth.user.id, signedIn.user.id);
  const revoked = await native.client.request('/api/bootstrap');
  assert.equal(revoked.status, 401);
  noCookie(revoked);
  const authenticated = f.client({token: response.data.token, captureCookies: false});
  assert.equal((await authenticated.state()).auth.user.id, signedIn.user.id);
  assert.equal(ok(await signedIn.client.request(`/api/mobile/auth/requests/${started.requestId}`)).status, 'claimed');
  assert.ok((await authenticated.claim(started.requestId)).status >= 400);
});

test('concurrent claims have one winner and cannot replay a consumed approval', async t => {
  const f = await fixture(t);
  const native = await f.native();
  const signedIn = await f.browser('claim-race-user');
  const started = grant(await native.client.startLogin(), f.clock);
  ok(await approve(signedIn.client, signedIn.user.id, started.requestId));
  const outcomes = await Promise.all([native.client.claim(started.requestId), native.client.claim(started.requestId)]);
  assert.equal(outcomes.filter(response => response.status === 200).length, 1);
  assert.ok(outcomes.find(response => response.status !== 200).status >= 400);
  for (const response of outcomes) noCookie(response);
  const winner = outcomes.find(response => response.status === 200);
  assert.equal(winner.data.state.auth.user.id, signedIn.user.id);
  assert.notEqual(winner.data.token, native.token);
  assert.equal((await native.client.request('/api/bootstrap')).status, 401);
});

test('grant expiration, replacement and approving-browser logout prevent later claims', async t => {
  const f = await fixture(t);
  const native = await f.native();
  const signedIn = await f.browser('grant-lifecycle-user');
  const first = grant(await native.client.startLogin(), f.clock);
  const second = grant(await native.client.startLogin(), f.clock);
  assert.notEqual(first.requestId, second.requestId);
  assert.equal(ok(await signedIn.client.request(`/api/mobile/auth/requests/${first.requestId}`)).status, 'cancelled');
  ok(await approve(signedIn.client, signedIn.user.id, second.requestId));
  f.clock.value += FIVE_MINUTES + 1;
  assert.equal((await native.client.claim(second.requestId)).status, 410);
  assert.equal(ok(await signedIn.client.request(`/api/mobile/auth/requests/${second.requestId}`)).status, 'expired');

  const third = grant(await native.client.startLogin(), f.clock);
  ok(await approve(signedIn.client, signedIn.user.id, third.requestId));
  ok(await signedIn.client.request('/api/auth/logout', {method: 'POST', headers: {'X-Account-Id': signedIn.user.id}}));
  const revokedApproval = await native.client.claim(third.requestId);
  assert.equal(revokedApproval.status, 401);
  noCookie(revokedApproval);
  const unchanged = await native.client.state();
  assert.equal(unchanged.auth.user, null);
});

test('native Google login and logout rotate bearer tokens without changing cookie transport', async t => {
  const f = await fixture(t);
  const native = await f.native();
  const signedIn = await native.client.login('direct-native-user');
  assert.equal(signedIn.status, 200);
  noCookie(signedIn);
  assert.match(signedIn.data.token, /^[a-f0-9]{64}$/);
  assert.notEqual(signedIn.data.token, native.token);
  assert.equal(signedIn.data.state.auth.user.email, 'direct-native-user@example.test');
  assert.equal((await native.client.request('/api/bootstrap')).status, 401);
  const current = f.client({token: signedIn.data.token, captureCookies: false});
  const loggedOut = await current.request('/api/auth/logout', {method: 'POST', headers: {'X-Account-Id': signedIn.data.state.auth.user.id}});
  assert.equal(loggedOut.status, 200);
  noCookie(loggedOut);
  assert.match(loggedOut.data.token, /^[a-f0-9]{64}$/);
  assert.notEqual(loggedOut.data.token, signedIn.data.token);
  assert.equal(loggedOut.data.state.auth.user, null);
  assert.equal((await current.request('/api/bootstrap')).status, 401);
  const cookieClient = f.client();
  const cookieSignedIn = await cookieClient.login('cookie-transport-user');
  assert.equal(cookieSignedIn.status, 200);
  assert.equal(cookieSignedIn.data.token, undefined);
  assert.match(cookieSignedIn.headers.get('set-cookie'), /HttpOnly.*SameSite=Strict/);
  const cookieLogout = await cookieClient.request('/api/auth/logout', {method: 'POST'});
  assert.equal(cookieLogout.data.token, undefined);
  assert.ok(cookieLogout.headers.get('set-cookie'));
});

test('credentials cannot cross between browser cookies and native bearer sessions', async t => {
  const f = await fixture(t);
  const signedIn = await f.browser('transport-user');
  const cookieToken = signedIn.client.cookie.slice('osudh24_session='.length);
  const cookieAsBearer = await f.client({token: cookieToken, captureCookies: false}).request('/api/bootstrap');
  assert.equal(cookieAsBearer.status, 401);
  noCookie(cookieAsBearer);
  const native = await f.native();
  const nativeLogin = ok(await native.client.login('transport-native-user'));
  const nativeAsCookie = f.client({cookie: `osudh24_session=${nativeLogin.token}`});
  assert.equal((await nativeAsCookie.state()).auth.user, null);
});

test('native prescription files remain private and are shared only with the same verified browser account', async t => {
  const f = await fixture(t);
  const native = await f.native();
  const signedIn = ok(await native.client.login('native-file-owner'));
  const owner = f.client({token: signedIn.token, captureCookies: false});
  const bytes = Buffer.from('%PDF-1.4\nSynthetic native prescription fixture.');
  const uploaded = await owner.request('/api/prescriptions', {
    method: 'POST', body: bytes, raw: true,
    headers: {'Content-Type': 'application/pdf', 'X-File-Name': 'native-only.pdf', 'X-Account-Id': signedIn.state.auth.user.id},
  });
  noCookie(uploaded);
  const prescriptionId = ok(uploaded).state.prescriptions.find(item => item.name === 'native-only.pdf')?.id;
  assert.ok(prescriptionId);
  const file = await owner.request(`/api/prescriptions/${prescriptionId}/file`);
  assert.equal(file.status, 200);
  assert.deepEqual(file.bytes, bytes);
  noCookie(file);

  const guest = await f.native();
  assert.equal((await guest.client.request(`/api/prescriptions/${prescriptionId}/file`)).status, 401);
  const unrelatedLogin = ok(await guest.client.login('native-file-stranger'));
  const unrelated = f.client({token: unrelatedLogin.token, captureCookies: false});
  assert.equal((await unrelated.request(`/api/prescriptions/${prescriptionId}/file`)).status, 404);
  const matchingBrowser = await f.browser('native-file-owner');
  assert.equal(matchingBrowser.user.id, signedIn.state.auth.user.id);
  assert.deepEqual((await matchingBrowser.client.request(`/api/prescriptions/${prescriptionId}/file`)).bytes, bytes);
});

test('browser approval and native grant survive an application restart without exposing credentials', async t => {
  const f = await fixture(t);
  const native = await f.native();
  const signedIn = await f.browser('restart-user');
  const started = grant(await native.client.startLogin(), f.clock);
  ok(await approve(signedIn.client, signedIn.user.id, started.requestId));
  const hashes = f.inspect(db => db.prepare('SELECT token_hash FROM browser_sessions').all().map(row => row.token_hash));
  assert.ok(hashes.includes(digest(native.token)));
  assert.ok(!hashes.includes(native.token));
  await f.stop(); await f.start();
  assert.equal(ok(await signedIn.client.request(`/api/mobile/auth/requests/${started.requestId}`)).status, 'approved');
  const claimed = await native.client.claim(started.requestId);
  assert.equal(claimed.status, 200);
  assert.equal(claimed.data.state.auth.user.id, signedIn.user.id);
  noCookie(claimed);
});

test('mobile CORS preflight is exact, credentialed and does not initialize a database or session', async t => {
  const f = await fixture(t);
  await assert.rejects(access(f.databasePath));
  const headers = {
    Origin: MOBILE_ORIGIN, 'Access-Control-Request-Method': 'PUT',
    'Access-Control-Request-Headers': 'authorization,content-type,x-account-id,idempotency-key,x-file-name',
  };
  const allowed = await f.client({captureCookies: false}).request('/api/cart/items/1', {method: 'OPTIONS', headers});
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get('access-control-allow-origin'), MOBILE_ORIGIN);
  assert.equal(allowed.headers.get('access-control-allow-credentials'), 'true');
  assert.match(allowed.headers.get('vary'), /(?:^|,\s*)Origin(?:,|$)/i);
  const permitted = new Set((allowed.headers.get('access-control-allow-headers') || '').toLowerCase().split(',').map(value => value.trim()));
  for (const name of ['authorization', 'content-type', 'x-account-id', 'idempotency-key', 'x-file-name']) assert.ok(permitted.has(name), name);
  noCookie(allowed);
  await assert.rejects(access(f.databasePath));
  for (const Origin of ['http://localhost:8083', 'https://untrusted.example.test', 'null']) {
    const denied = await f.client({captureCookies: false}).request('/api/cart/items/1', {method: 'OPTIONS', headers: {...headers, Origin}});
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
    noCookie(denied);
  }
  await assert.rejects(access(f.databasePath));
});

test('trusted Expo browser requests receive exact CORS headers while existing cookie CSRF checks remain', async t => {
  const f = await fixture(t);
  const mobileWeb = f.client({origin: MOBILE_ORIGIN});
  const bootstrap = await mobileWeb.request('/api/bootstrap');
  assert.equal(bootstrap.status, 200);
  assert.equal(bootstrap.headers.get('access-control-allow-origin'), MOBILE_ORIGIN);
  assert.equal(bootstrap.headers.get('access-control-allow-credentials'), 'true');
  const changed = await mobileWeb.request('/api/cart/items/1', {method: 'PUT', body: {quantity: 1}, headers: {'X-Account-Id': 'guest'}});
  assert.equal(changed.status, 200);
  assert.equal(changed.data.state.cart[1], 1);
  for (const headers of [{Origin: 'https://untrusted.example.test'}, {Origin: WEB_ORIGIN, 'Sec-Fetch-Site': 'cross-site'}]) {
    const rejected = await mobileWeb.request('/api/cart/items/1', {method: 'PUT', body: {quantity: 9}, headers});
    assert.equal(rejected.status, 403);
  }
  assert.equal((await mobileWeb.state()).cart[1], 1);
});

test('LAN request hosts require exact opt-in and do not loosen Origin admission', async t => {
  const closed = await fixture(t);
  assert.equal((await closed.client().request('/api/health', {headers: {Host: '192.168.1.5:3001'}})).status, 403);
  const open = await fixture(t, {allowedDevHosts: ['192.168.1.5']});
  assert.equal((await open.client().request('/api/health', {headers: {Host: '192.168.1.5:3001'}})).status, 200);
  for (const Host of ['192.168.1.50:3001', '192.168.1.5.untrusted.example.test:3001', 'untrusted.example.test']) {
    assert.equal((await open.client().request('/api/health', {headers: {Host}})).status, 403);
  }
  const rejectedOrigin = await open.client().request('/api/health', {headers: {Host: '192.168.1.5:3001', Origin: 'http://untrusted.example.test'}});
  assert.equal(rejectedOrigin.status, 403);
});

test('strict mobile request bodies and persistent grant-start limits reject excess work', async t => {
  const f = await fixture(t);
  const invalidSession = await f.client({captureCookies: false}).request('/api/mobile/session', {method: 'POST', body: {email: 'forged@example.test'}});
  assert.equal(invalidSession.status, 422);
  noCookie(invalidSession);
  const native = await f.native();
  assert.equal((await native.client.startLogin({userId: 'forged-user'})).status, 422);
  assert.equal((await native.client.startLogin({provider: 'untrusted'})).status, 422);
  let limited;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const response = await native.client.startLogin();
    noCookie(response);
    if (response.status === 429) {limited = response; break;}
    assert.equal(response.status, 201, JSON.stringify(response.data));
  }
  assert.ok(limited, 'grant starts must be persistently bounded');
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  await f.stop(); await f.start();
  assert.equal((await native.client.startLogin()).status, 429, 'restarting must not reset grant limits');
});
