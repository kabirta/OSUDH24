import {createHash, randomBytes} from 'node:crypto';
import {transactionAsync} from './storage.mjs';
import {HttpError} from './errors.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const GRANT_AGE = 5 * MINUTE;
const digest = value => createHash('sha256').update(value).digest('hex');

export function createMobileAuth({db, now, webOrigin, clientAddress, activeBrowser, requireAuthenticated,
  newBrowser, newOwner, mergeGuest, finishRotation}) {
  async function reserve(scopes) {
    // Reserve separately so a denied grant/claim still counts toward its limit.
    await transactionAsync(db, async () => {
      const timestamp = now();
      for (const {scope, key, maximum, window} of scopes) {
        const hashed = digest(String(key || 'unknown'));
        const previous = await db.prepare('SELECT window_start,count FROM auth_rate_limits WHERE scope = ? AND key = ?').get(scope, hashed);
        if (previous && timestamp - previous.window_start < window && previous.count >= maximum) {
          throw new HttpError(429, 'Too many mobile sign-in requests. Please try again later.', Math.max(1, Math.ceil((window - (timestamp - previous.window_start)) / 1000)));
        }
      }
      const update = db.prepare(`INSERT INTO auth_rate_limits(scope,key,window_start,count,last_sent) VALUES (?,?,?,1,?)
        ON CONFLICT(scope,key) DO UPDATE SET
        count = CASE WHEN ? - auth_rate_limits.window_start >= ? THEN 1 ELSE auth_rate_limits.count + 1 END,
        window_start = CASE WHEN ? - auth_rate_limits.window_start >= ? THEN ? ELSE auth_rate_limits.window_start END,
        last_sent = excluded.last_sent`);
      for (const {scope, key, window} of scopes) await update.run(scope, digest(String(key || 'unknown')), timestamp, timestamp, timestamp, window, timestamp, window, timestamp);
    });
  }

  async function createSession(req) {
    await reserve([{scope: 'native-session-ip', key: clientAddress(req), maximum: 30, window: HOUR}]);
    return transactionAsync(db, async () => newBrowser(await newOwner(), null, 'bearer'));
  }

  function requestId(body) {
    if (Object.keys(body).some(key => key !== 'requestId') || typeof body.requestId !== 'string' || !/^[a-f0-9]{64}$/.test(body.requestId)) {
      throw new HttpError(422, 'Choose a valid mobile sign-in request.');
    }
    return digest(body.requestId);
  }

  async function device(browser) {
    if (browser.transport !== 'bearer') throw new HttpError(403, 'Use the mobile session for this action.');
    const active = await activeBrowser(browser);
    if (active.userId) throw new HttpError(409, 'This device is already signed in. Sign out before switching accounts.');
    return active;
  }

  const grant = id => db.prepare('SELECT * FROM mobile_login_requests WHERE id_hash = ?').get(id);
  const validGrant = row => {
    if (!row) throw new HttpError(404, 'This mobile sign-in request is unavailable.');
    if (row.expires_at <= now()) throw new HttpError(410, 'This mobile sign-in request has expired. Start again on your device.');
  };

  async function status(req, pathname) {
    if (req.headers.authorization !== undefined) throw new HttpError(403, 'Open this request in your browser.');
    const lookup = /^\/api\/mobile\/auth\/requests\/([a-f0-9]{64})$/.exec(pathname);
    if (!lookup) throw new HttpError(404, 'This mobile sign-in request is unavailable.');
    await reserve([{scope: 'native-status-ip', key: clientAddress(req), maximum: 120, window: MINUTE}]);
    const row = await grant(digest(lookup[1]));
    if (!row) throw new HttpError(404, 'This mobile sign-in request is unavailable.');
    return {status: row.expires_at <= now() && row.status !== 'claimed' ? 'expired' : row.status,
      expiresAt: new Date(row.expires_at).toISOString(), displayCode: row.display_code, provider: row.provider || null};
  }

  async function handle(req, pathname, res, browser, readJson) {
    if (pathname === '/api/mobile/auth/start' && req.method === 'POST') {
      const active = await device(browser);
      const body = await readJson(req);
      if (Object.keys(body).some(key => key !== 'provider') || (body.provider !== undefined && !['google', 'mobile'].includes(body.provider))) {
        throw new HttpError(422, 'Choose Google or mobile sign-in.');
      }
      if (!webOrigin) throw new HttpError(503, 'Mobile browser sign-in is not configured.');
      await reserve([
        {scope: 'native-start-device', key: active.id, maximum: 5, window: 10 * MINUTE},
        {scope: 'native-start-ip', key: clientAddress(req), maximum: 30, window: HOUR},
      ]);
      const id = randomBytes(32).toString('hex');
      const displayCode = randomBytes(4).toString('hex').toUpperCase().replace(/^(.{4})(.{4})$/, '$1-$2');
      const expiresAt = now() + GRANT_AGE;
      await transactionAsync(db, async () => {
        await device(browser);
        await db.prepare('DELETE FROM mobile_login_requests WHERE expires_at < ?').run(now() - 24 * HOUR);
        await db.prepare("UPDATE mobile_login_requests SET status = 'cancelled' WHERE origin_browser_id = ? AND status IN ('pending','approved')").run(active.id);
        await db.prepare("INSERT INTO mobile_login_requests(id_hash,origin_browser_id,origin_owner_id,display_code,provider,created_at,expires_at,status) VALUES (?,?,?,?,?,?,?,'pending')")
          .run(digest(id), active.id, active.ownerId, displayCode, body.provider || null, now(), expiresAt);
      });
      const approval = new URL('/', webOrigin);
      approval.searchParams.set('mobileLogin', id);
      return {status: 201, data: {requestId: id, approvalUrl: approval.toString(), expiresAt: new Date(expiresAt).toISOString(), displayCode}};
    }

    if (pathname === '/api/mobile/auth/approve' && req.method === 'POST') {
      if (browser.transport !== 'cookie') throw new HttpError(403, 'Approve this request in your signed-in browser.');
      const active = await requireAuthenticated(browser);
      if (req.headers['x-account-id'] !== active.userId) throw new HttpError(401, 'Confirm the signed-in account before approving this device.');
      const id = requestId(await readJson(req));
      await reserve([{scope: 'native-approve-ip', key: clientAddress(req), maximum: 30, window: HOUR}]);
      await transactionAsync(db, async () => {
        const approving = await requireAuthenticated(browser);
        const row = await grant(id);
        validGrant(row);
        if (row.status !== 'pending') throw new HttpError(409, 'This request has already been approved or closed.');
        const originating = await db.prepare('SELECT owner_id,user_id,transport,expires_at FROM browser_sessions WHERE id = ?').get(row.origin_browser_id);
        if (!originating || originating.transport !== 'bearer' || originating.user_id || originating.owner_id !== row.origin_owner_id || originating.expires_at <= now()) {
          throw new HttpError(410, 'This device sign-in request is no longer active.');
        }
        await db.prepare("UPDATE mobile_login_requests SET status = 'approved',approved_user_id = ?,approved_browser_id = ?,approved_at = ? WHERE id_hash = ? AND status = 'pending'")
          .run(approving.userId, approving.id, now(), id);
      });
      return {data: {status: 'approved'}};
    }

    if (pathname === '/api/mobile/auth/claim' && req.method === 'POST') {
      const active = await device(browser);
      const id = requestId(await readJson(req));
      await reserve([
        {scope: 'native-claim-device', key: active.id, maximum: 60, window: MINUTE},
        {scope: 'native-claim-ip', key: clientAddress(req), maximum: 180, window: MINUTE},
      ]);
      const rotated = await transactionAsync(db, async () => {
        const originating = await device(browser);
        const row = await grant(id);
        validGrant(row);
        if (row.status === 'claimed') throw new HttpError(409, 'This sign-in request has already been used.');
        if (row.origin_browser_id !== originating.id || row.origin_owner_id !== originating.ownerId) throw new HttpError(403, 'This request belongs to another device.');
        if (row.status === 'pending') return {pending: true, expiresAt: row.expires_at};
        if (row.status !== 'approved') throw new HttpError(409, 'This sign-in request was cancelled. Start again.');
        const approving = await db.prepare('SELECT user_id,expires_at FROM browser_sessions WHERE id = ?').get(row.approved_browser_id);
        const user = await db.prepare('SELECT id,owner_id FROM users WHERE id = ?').get(row.approved_user_id);
        if (!user || !approving || approving.user_id !== user.id || approving.expires_at <= now()) {
          throw new HttpError(401, 'The approving browser session has ended. Start sign-in again.');
        }
        const consumed = await db.prepare("UPDATE mobile_login_requests SET status = 'claimed',claimed_at = ? WHERE id_hash = ? AND status = 'approved'").run(now(), id);
        if (consumed.changes !== 1) throw new HttpError(409, 'This sign-in request has already been used.');
        await mergeGuest(originating.ownerId, user.owner_id);
        await db.prepare('DELETE FROM browser_sessions WHERE id = ?').run(originating.id);
        return newBrowser(user.owner_id, user.id, 'bearer');
      });
      if (rotated.pending) return {status: 202, data: {status: 'pending', expiresAt: new Date(rotated.expiresAt).toISOString()}};
      finishRotation(browser, rotated, res);
      return {state: true};
    }
    return undefined;
  }

  return {createSession, status, handle};
}
