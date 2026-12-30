import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {createAuthManager} from './auth.mjs';
import {deploymentOptions} from './deployment.mjs';
import {validateMobileConfig} from './mobile-config.mjs';
import {openStorage} from './storage.mjs';

test('LAN binding and Expo origins require explicit development configuration', () => {
  const defaults = deploymentOptions({});
  assert.equal(defaults.listenHost, '127.0.0.1');
  assert.deepEqual(defaults.allowedDevHosts, []);
  assert.deepEqual(defaults.mobileCorsOrigins, []);
  const configured = deploymentOptions({
    DEV_API_BIND: '0.0.0.0', DEV_API_HOSTS: '192.168.1.5',
    MOBILE_WEB_ORIGIN: 'http://localhost:5173',
    MOBILE_CORS_ORIGINS: 'http://localhost:8082,http://127.0.0.1:8082,http://localhost:8082',
  });
  assert.equal(configured.listenHost, '0.0.0.0');
  assert.deepEqual(configured.allowedDevHosts, ['192.168.1.5']);
  assert.deepEqual(configured.allowedOrigins, [], 'CORS origins must not widen API Host admission');
  assert.deepEqual(configured.mobileCorsOrigins, ['http://localhost:8082', 'http://127.0.0.1:8082']);
  assert.equal(configured.mobileWebOrigin, 'http://localhost:5173');
  assert.throws(() => deploymentOptions({DEV_API_BIND: '0.0.0.0'}));
  assert.throws(() => deploymentOptions({DEV_API_HOSTS: '8.8.8.8'}));
  assert.throws(() => deploymentOptions({DEV_API_HOSTS: '192.168.1.5:3001'}));
});

test('production and approval origin validation fail closed for insecure or ambiguous configuration', () => {
  const production = deploymentOptions({NODE_ENV: 'production', MOBILE_WEB_ORIGIN: 'https://www.osudh24.in', MOBILE_CORS_ORIGINS: 'https://mobile.example.test'});
  assert.equal(production.mobileWebOrigin, 'https://www.osudh24.in');
  for (const env of [
    {NODE_ENV: 'production', MOBILE_WEB_ORIGIN: 'http://localhost:5173'},
    {NODE_ENV: 'production', MOBILE_CORS_ORIGINS: 'http://localhost:8082'},
    {NODE_ENV: 'production', DEV_API_HOSTS: '192.168.1.5'},
    {NODE_ENV: 'production', DEV_API_BIND: '0.0.0.0'},
  ]) assert.throws(() => deploymentOptions(env));
  for (const origin of ['https://user:secret@example.test', 'https://example.test/path', 'https://example.test/?account=other', 'https://example.test/#fragment', 'https://*.example.test', 'null']) {
    assert.throws(() => validateMobileConfig({mobileWebOrigin: origin}));
    assert.throws(() => validateMobileConfig({mobileCorsOrigins: [origin]}));
  }
  assert.throws(() => validateMobileConfig({mobileWebOrigin: 'http://192.168.1.5:5173', allowedDevHosts: ['192.168.1.5']}), 'LAN API admission must not silently authorize an insecure approval origin');
});

test('existing cookie sessions migrate nondestructively and native transport survives reopening the database', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'osudh-mobile-migration-'));
  const databasePath = join(directory, 'legacy.sqlite');
  let db;
  t.after(async () => {await db?.close(); await rm(directory, {recursive: true, force: true});});
  const timestamp = Date.now();
  const cookie = 'a'.repeat(64);
  const digest = createHash('sha256').update(cookie).digest('hex');
  const raw = new DatabaseSync(databasePath);
  raw.exec(`CREATE TABLE sessions (
    id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL,
    profile TEXT NOT NULL DEFAULT '{}', location_pin TEXT NOT NULL DEFAULT '', newsletter_email TEXT NOT NULL DEFAULT ''
  ); CREATE TABLE users (
    id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL UNIQUE REFERENCES sessions(id),
    name TEXT NOT NULL DEFAULT '', email TEXT, phone TEXT, created_at INTEGER NOT NULL
  ); CREATE TABLE browser_sessions (
    id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES sessions(id), user_id TEXT REFERENCES users(id),
    token_hash TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL
  ); CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY); INSERT INTO schema_migrations(version) VALUES (2);`);
  raw.prepare('INSERT INTO sessions(id,token_hash,expires_at,profile) VALUES (1,?,?,?)').run('legacy-owner', Math.floor(timestamp / 1000) + 3600, '{"name":"Existing customer"}');
  raw.prepare('INSERT INTO browser_sessions(id,owner_id,token_hash,expires_at) VALUES (?,1,?,?)').run('legacy-browser', digest, timestamp + 3600_000);
  raw.close();
  db = await openStorage({databasePath});
  const auth = createAuthManager({db, providers: {}, now: () => timestamp});
  const headers = [];
  const browser = await auth.sessionFor({headers: {cookie: `osudh24_session=${cookie}`}}, {setHeader: (...value) => headers.push(value)});
  assert.equal(browser.id, 'legacy-browser');
  assert.equal(browser.transport, 'cookie');
  assert.equal(headers.length, 0, 'migration must not replace a valid existing cookie');
  const native = await auth.createMobileSession({headers: {}, socket: {remoteAddress: '127.0.0.1'}});
  assert.equal(native.browser.transport, 'bearer');
  await db.close();
  db = await openStorage({databasePath});
  const preserved = await db.prepare('SELECT token_hash,transport FROM browser_sessions WHERE id = ?').get('legacy-browser');
  assert.equal(preserved.token_hash, digest);
  assert.equal(preserved.transport, 'cookie');
  assert.equal((await db.prepare('SELECT transport FROM browser_sessions WHERE id = ?').get(native.browser.id)).transport, 'bearer');
  assert.equal(JSON.parse((await db.prepare('SELECT profile FROM sessions WHERE id = 1').get()).profile).name, 'Existing customer');
});
