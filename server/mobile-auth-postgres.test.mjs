import assert from 'node:assert/strict';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {once} from 'node:events';
import test from 'node:test';
import {createApp} from './app.mjs';
import {postgresSchema} from './postgres-schema.mjs';

// Explicitly opt in with TEST_DATABASE_URL. The application's DATABASE_URL is
// never used. Every table/data operation is confined to one verified random
// search_path; only that owned schema is dropped during cleanup.
test('Postgres additively migrates cookie sessions and shares approved native cart/profile/order state', {
  skip: process.env.TEST_DATABASE_URL ? false : 'Set TEST_DATABASE_URL to run the isolated mobile Postgres scenario',
  timeout: 120_000,
}, async t => {
  const {Pool} = await import('pg');
  const schema = `osudh24_mobile_test_${randomUUID().replaceAll('-', '')}`;
  assert.match(schema, /^osudh24_mobile_test_[a-f0-9]{32}$/);
  const admin = new Pool({connectionString: process.env.TEST_DATABASE_URL, max: 1, connectionTimeoutMillis: 10_000});
  admin.on('error', () => {});
  let scoped, app, created = false;
  t.after(async () => {
    let failed = false;
    try {if (app) await app.close();} catch {failed = true;}
    try {if (scoped) await scoped.end();} catch {failed = true;}
    try {
      if (created) {
        await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
        const remaining = await admin.query('SELECT 1 FROM pg_namespace WHERE nspname = $1', [schema]);
        assert.equal(remaining.rowCount, 0, 'the temporary schema must be removed');
        t.diagnostic('Owned temporary PostgreSQL schema removed.');
      }
    } catch {failed = true;}
    finally {await admin.end();}
    assert.equal(failed, false, 'temporary PostgreSQL resources must close and clean up');
  });

  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    created = true;
    const connection = new URL(process.env.TEST_DATABASE_URL);
    connection.searchParams.set('options', `-csearch_path=${schema}`);
    scoped = new Pool({connectionString: connection.toString(), max: 1, connectionTimeoutMillis: 10_000});
    scoped.on('error', () => {});
    assert.equal((await scoped.query('SELECT current_schema() AS selected')).rows[0].selected, schema);
    await scoped.query(postgresSchema);

    const timestamp = Date.now();
    const legacyToken = randomBytes(32).toString('hex');
    const legacyHash = createHash('sha256').update(legacyToken).digest('hex');
    const userId = randomUUID(), browserId = randomUUID();
    const profile = {name: 'Isolated Mobile PG Customer', email: 'mobile-pg@example.test', phone: '9876543210',
      address: '42 Isolated Schema Street', city: 'Kolkata', pin: '700001'};
    const owner = (await scoped.query('INSERT INTO sessions(token_hash,expires_at,profile) VALUES ($1,$2,$3) RETURNING id',
      ['isolated-legacy-owner', Math.floor(timestamp / 1000) + 3600, JSON.stringify(profile)])).rows[0].id;
    await scoped.query('INSERT INTO users(id,owner_id,name,email,created_at) VALUES ($1,$2,$3,$4,$5)',
      [userId, owner, profile.name, profile.email, timestamp]);
    await scoped.query("INSERT INTO auth_identities(provider,subject,user_id) VALUES ('google',$1,$2)", ['mobile-pg-verified', userId]);
    await scoped.query('INSERT INTO browser_sessions(id,owner_id,user_id,token_hash,expires_at,transport) VALUES ($1,$2,$3,$4,$5,$6)',
      [browserId, owner, userId, legacyHash, timestamp + 3600_000, 'cookie']);
    await scoped.query('INSERT INTO delivery_areas(pin,label) VALUES ($1,$2)', ['700001', 'Isolated test delivery area']);
    // Recreate the existing pre-native schema shape while preserving its data.
    await scoped.query('DROP TABLE mobile_login_requests');
    await scoped.query('ALTER TABLE browser_sessions DROP COLUMN transport');

    let providerCalls = 0;
    app = createApp({databaseUrl: connection.toString(), databaseSchema: schema, enforcePostgres: true,
      serveFrontend: false, mobileWebOrigin: 'https://mobile-approval.example.test', searchEngine: {configured: false},
      authProviders: {google: {async verifyIdToken() {
        providerCalls += 1;
        return {uid: 'mobile-pg-verified', name: profile.name, email: profile.email, email_verified: true,
          auth_time: Math.floor(Date.now() / 1000), firebase: {sign_in_provider: 'google.com'}};
      }}},
    });
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    const base = `http://127.0.0.1:${app.server.address().port}`;
    function client({cookie: initial = '', token = ''} = {}) {
      let cookie = initial;
      return {async request(path, {method = 'GET', body, headers = {}} = {}) {
        const response = await fetch(base + path, {method, headers: {
          ...(cookie ? {Cookie: cookie} : {}), ...(token ? {Authorization: `Bearer ${token}`} : {}),
          ...(body === undefined ? {} : {'Content-Type': 'application/json'}), ...headers,
        }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30_000)});
        const setCookie = response.headers.get('set-cookie');
        if (!token && setCookie?.startsWith('osudh24_session=')) cookie = setCookie.split(';')[0];
        return {status: response.status, headers: response.headers, data: await response.json()};
      }};
    }
    const ok = response => {
      assert.ok(response.status >= 200 && response.status < 300, `Isolated mobile API returned HTTP ${response.status}`);
      return response.data;
    };
    const anonymous = client();
    assert.equal(ok(await anonymous.request('/api/health')).database, 'postgres');
    const migrated = (await scoped.query('SELECT token_hash,transport FROM browser_sessions WHERE id = $1', [browserId])).rows[0];
    assert.equal(migrated.transport, 'cookie');
    assert.ok(migrated.token_hash === legacyHash, 'the migration must preserve the existing credential digest');
    assert.equal((await scoped.query("SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = 'mobile_login_requests'", [schema])).rowCount, 1);
    const legacy = client({cookie: `osudh24_session=${legacyToken}`});
    const existing = await legacy.request('/api/bootstrap');
    assert.equal(existing.headers.get('set-cookie'), null);
    assert.equal(ok(existing).auth.user.id, userId);
    assert.deepEqual(existing.data.profile, profile);

    const web = client();
    const signedIn = ok(await web.request('/api/auth/google', {method: 'POST', body: {idToken: 'fake-provider-proof'}}));
    assert.equal(signedIn.state.auth.user.id, userId);
    assert.equal(providerCalls, 1);
    assert.equal(signedIn.token, undefined);
    const createdSession = await client().request('/api/mobile/session', {method: 'POST', body: {}});
    assert.equal(createdSession.status, 201);
    assert.equal(createdSession.headers.get('set-cookie'), null);
    const deviceToken = ok(createdSession).token;
    assert.ok(/^[a-f0-9]{64}$/.test(deviceToken));
    const device = client({token: deviceToken});
    ok(await web.request('/api/cart/items/1', {method: 'PUT', body: {quantity: 1}, headers: {'X-Account-Id': userId}}));
    ok(await device.request('/api/cart/items/2', {method: 'PUT', body: {quantity: 1}, headers: {'X-Account-Id': 'guest'}}));
    const started = ok(await device.request('/api/mobile/auth/start', {method: 'POST', body: {provider: 'google'}}));
    assert.equal(new URL(started.approvalUrl).origin, 'https://mobile-approval.example.test');
    assert.equal(ok(await client().request(`/api/mobile/auth/requests/${started.requestId}`)).displayCode, started.displayCode);
    assert.equal((await device.request('/api/mobile/auth/claim', {method: 'POST', body: {requestId: started.requestId}})).status, 202);
    ok(await web.request('/api/mobile/auth/approve', {method: 'POST', body: {requestId: started.requestId}, headers: {'X-Account-Id': userId}}));
    const claims = await Promise.all([1, 2].map(() => device.request('/api/mobile/auth/claim', {method: 'POST', body: {requestId: started.requestId}})));
    assert.equal(claims.filter(response => response.status === 200).length, 1, 'only one concurrent claim may commit');
    const winner = claims.find(response => response.status === 200);
    assert.equal(winner.headers.get('set-cookie'), null);
    const claimed = ok(winner);
    assert.ok(/^[a-f0-9]{64}$/.test(claimed.token) && claimed.token !== deviceToken, 'native claim must rotate the credential');
    assert.equal(claimed.state.auth.user.id, userId);
    assert.equal(claimed.state.cart[1], 1);
    assert.equal(claimed.state.cart[2], 1);
    assert.equal((await device.request('/api/bootstrap')).status, 401);
    const receipt = (await scoped.query('SELECT status FROM mobile_login_requests WHERE id_hash = $1',
      [createHash('sha256').update(started.requestId).digest('hex')])).rows[0];
    assert.equal(receipt.status, 'claimed');

    const native = client({token: claimed.token});
    ok(await native.request('/api/profile', {method: 'PUT', body: profile, headers: {'X-Account-Id': userId}}));
    const checkout = {method: 'POST', body: {profile, coupon: 'WELCOME10'}, headers: {'X-Account-Id': userId, 'Idempotency-Key': 'pg-mobile-shared-order'}};
    const placed = await native.request('/api/orders', checkout);
    assert.equal(placed.status, 201);
    const order = ok(placed).order;
    assert.equal(ok(await native.request('/api/orders', checkout)).order.id, order.id);
    const webState = ok(await web.request('/api/bootstrap'));
    assert.equal(webState.auth.user.id, userId);
    assert.equal(webState.orders[0].id, order.id);
    assert.deepEqual(webState.cart, {});
    ok(await web.request(`/api/orders/${order.id}/cancel`, {method: 'POST', headers: {'X-Account-Id': userId}}));
    assert.equal(ok(await native.request('/api/bootstrap')).orders[0].status, 'Cancelled');
    const loggedOut = ok(await native.request('/api/auth/logout', {method: 'POST', body: {}, headers: {'X-Account-Id': userId}}));
    assert.ok(/^[a-f0-9]{64}$/.test(loggedOut.token));
    assert.equal(loggedOut.state.auth.user, null);
    assert.equal(ok(await web.request('/api/bootstrap')).auth.user.id, userId, 'native logout must not revoke the browser');
    const schemaBytes = Number((await scoped.query(`SELECT COALESCE(SUM(pg_total_relation_size(c.oid)),0) AS bytes
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relkind IN ('r','m')`, [schema])).rows[0].bytes);
    assert.ok(schemaBytes < 8 * 1024 * 1024, 'the verification fixture must remain small');
    t.diagnostic(`Isolated schema fixture used ${schemaBytes} bytes before cleanup.`);
  } catch (error) {
    if (error?.code === 'ERR_ASSERTION') throw error;
    const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,30}$/.test(error.code) ? error.code : 'verification_failed';
    throw new Error(`Isolated PostgreSQL mobile verification failed (${code}).`);
  }
});
