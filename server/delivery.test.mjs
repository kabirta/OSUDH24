import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "./app.mjs";
import { WEST_BENGAL_ONLY_MESSAGE } from "../shared/delivery-region.mjs";

test("all valid West Bengal PINs can order independently of area labels; other locations preserve carts and account state", async (t) => {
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
  const firstPlaced = await checkout();
  assert.equal(firstPlaced.status, 201, "valid West Bengal PINs can order without configured labels");
  assert.equal(firstPlaced.data.order.deliveryPin, "700001");
  await buyer("/api/cart/items/1", "PUT", { quantity: 2 });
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
    [areas[0], { id: "110001", name: "Delhi" }],
    [{ id: "737101", name: "Sikkim" }],
    [{ id: "744101", name: "Andaman and Nicobar Islands" }],
    [{ id: "700000", name: "Unallocated West Bengal-like PIN" }],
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
    200,
    "valid West Bengal locations do not need a configured label",
  );
  assert.equal((await guest("/api/bootstrap")).data.locationPin, "700002");
  await buyer("/api/location", "PUT", { pin: "700001" });
  const beforeRejected = (await buyer("/api/bootstrap")).data;
  // A prior configuration or direct database write cannot bypass the state
  // boundary. Test nearby postal-circle prefixes as well as another state.
  const outsidePins = ["110001", "737101", "744101", "700000"];
  const legacy = new DatabaseSync(join(folder, "test.sqlite"));
  try {
    for (const outsidePin of outsidePins) {
      legacy.prepare("INSERT INTO delivery_areas(pin,label) VALUES (?,?)").run(outsidePin, "Legacy unsupported area");
    }
  } finally {
    legacy.close();
  }
  for (const outsidePin of outsidePins) {
    const rejected = await checkout(outsidePin, `outside-${outsidePin}`);
    assert.equal(rejected.status, 422, `${outsidePin} cannot create an order even when configured`);
    assert.equal(rejected.data.error, WEST_BENGAL_ONLY_MESSAGE);
    const location = await buyer("/api/location", "PUT", { pin: outsidePin });
    assert.equal(location.status, 422);
    assert.equal(location.data.error, WEST_BENGAL_ONLY_MESSAGE);
    const afterRejected = (await buyer("/api/bootstrap")).data;
    assert.deepEqual(afterRejected.cart, beforeRejected.cart, "rejected orders preserve the cart");
    assert.deepEqual(afterRejected.profile, beforeRejected.profile, "rejected orders do not save unsupported addresses");
    assert.deepEqual(afterRejected.orders, beforeRejected.orders);
    assert.equal(afterRejected.locationPin, "700001", "rejected locations preserve the saved PIN");
  }
  const cleanup = new DatabaseSync(join(folder, "test.sqlite"));
  try {
    for (const outsidePin of outsidePins) {
      cleanup.prepare("DELETE FROM delivery_areas WHERE pin = ?").run(outsidePin);
    }
  } finally {
    cleanup.close();
  }
  let state = (await buyer("/api/bootstrap")).data;
  assert.equal(state.cart[1], 2);
  assert.equal(state.orders.length, 1);
  const placed = await checkout("700002", "delivery-test-two");
  assert.equal(placed.status, 201);
  assert.equal(placed.data.order.deliveryPin, "700002", "actual West Bengal address is eligible even without its label");
  await app.close();
  await start();
  assert.deepEqual(
    (await guest("/api/bootstrap")).data.deliveryAreas,
    areas,
    "optional area labels survive restart",
  );
  await admin("/api/admin/delivery-areas", "PUT", { areas: [] });
  assert.equal(
    (await checkout()).data.order.id,
    firstPlaced.data.order.id,
    "idempotent retry returns the original order after label removal",
  );
  await buyer("/api/cart/items/1", "PUT", { quantity: 1 });
  assert.equal(
    (await checkout("734101", "delivery-test-three")).status,
    201,
    "a North Bengal PIN without a label can place a new order after all labels are removed",
  );
  state = (await buyer("/api/bootstrap")).data;
  assert.equal(state.cart[1], undefined);
  assert.equal(state.orders.length, 3);
});
