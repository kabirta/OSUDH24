import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app.mjs";

test("delivery areas persist, restrict new orders by address PIN, and preserve rejected carts", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "osudh24-delivery-"));
  const adminUserIds = [];
  let app, base;
  async function start() {
    app = createApp({
      databasePath: join(folder, "test.sqlite"),
      adminUserIds,
      adminGoogleEmails: [],
      authProviders: {
        google: {
          verifyIdToken: async (uid) => ({
            uid,
            email: `${uid}@example.test`,
            email_verified: true,
            auth_time: Math.floor(Date.now() / 1000),
            firebase: { sign_in_provider: "google.com" },
          }),
        },
      },
    });
    app.server.listen(0, "127.0.0.1");
    await once(app.server, "listening");
    base = `http://127.0.0.1:${app.server.address().port}`;
  }
  t.after(async () => {
    await app.close();
    await rm(folder, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  });
  await start();
  function client() {
    let cookie = "";
    return async (path, method = "GET", body, headers = {}) => {
      const response = await fetch(base + path, {
        method,
        headers: {
          Cookie: cookie,
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (response.headers.get("set-cookie"))
        cookie = response.headers.get("set-cookie").split(";")[0];
      return { status: response.status, data: await response.json() };
    };
  }
  const admin = client(),
    buyer = client(),
    guest = client();
  const signIn = (who) => ({ idToken: who, mode: "login" });
  adminUserIds.push(
    (await admin("/api/auth/google", "POST", signIn("admin"))).data.state.auth
      .user.id,
  );
  await buyer("/api/auth/google", "POST", signIn("buyer"));
  const profile = {
    name: "Buyer",
    email: "buyer@example.test",
    phone: "9876543210",
    address: "123 Test Road",
    city: "Kolkata",
    pin: "700001",
  };
  const checkout = (pin = "700001", key = "delivery-test-one") =>
    buyer(
      "/api/orders",
      "POST",
      { profile: { ...profile, pin }, coupon: "" },
      { "Idempotency-Key": key },
    );
  assert.deepEqual((await guest("/api/bootstrap")).data.deliveryAreas, []);
  await buyer("/api/cart/items/1", "PUT", { quantity: 2 });
  assert.equal(
    (await checkout()).status,
    422,
    "empty allowlist blocks all new orders",
  );
  assert.equal(
    (await guest("/api/admin/delivery-areas", "PUT", { areas: [] })).status,
    401,
  );
  assert.equal(
    (await buyer("/api/admin/delivery-areas", "PUT", { areas: [] })).status,
    403,
  );
  const areas = [{ id: "700001", name: "Central Kolkata" }];
  assert.equal(
    (await admin("/api/admin/delivery-areas", "PUT", { areas })).status,
    200,
  );
  for (const invalid of [
    [{ id: "000000", name: "Invalid" }],
    [{ id: 700001, name: "Invalid" }],
    [areas[0], areas[0]],
    [{ id: "700002", name: "" }],
  ]) {
    assert.equal(
      (await admin("/api/admin/delivery-areas", "PUT", { areas: invalid }))
        .status,
      422,
    );
    assert.deepEqual(
      (await guest("/api/bootstrap")).data.deliveryAreas,
      areas,
      "invalid update preserves current areas",
    );
  }
  assert.equal(
    (await guest("/api/location", "PUT", { pin: "700001" })).status,
    200,
  );
  assert.equal(
    (await guest("/api/location", "PUT", { pin: "700002" })).status,
    422,
  );
  assert.equal((await guest("/api/bootstrap")).data.locationPin, "700001");
  await buyer("/api/location", "PUT", { pin: "700001" });
  assert.equal(
    (await checkout("700002")).status,
    422,
    "saved allowed PIN does not authorize another address",
  );
  let state = (await buyer("/api/bootstrap")).data;
  assert.equal(state.cart[1], 2);
  assert.equal(state.orders.length, 0);
  const placed = await checkout();
  assert.equal(placed.status, 201);
  assert.equal(placed.data.order.deliveryPin, "700001");
  await app.close();
  await start();
  assert.deepEqual(
    (await guest("/api/bootstrap")).data.deliveryAreas,
    areas,
    "allowed areas survive restart",
  );
  await admin("/api/admin/delivery-areas", "PUT", { areas: [] });
  assert.equal(
    (await checkout()).data.order.id,
    placed.data.order.id,
    "idempotent retry returns existing order even after area removal",
  );
  await buyer("/api/cart/items/1", "PUT", { quantity: 1 });
  assert.equal(
    (await checkout("700001", "delivery-test-two")).status,
    422,
    "removing an area blocks new orders",
  );
  state = (await buyer("/api/bootstrap")).data;
  assert.equal(state.cart[1], 1);
  assert.equal(state.orders.length, 1);
});
