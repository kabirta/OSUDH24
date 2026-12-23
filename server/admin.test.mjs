import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { createApp } from "./app.mjs";
import { products, doctors } from "./catalog.mjs";

test("admin authorization, catalog persistence, archival and private prescription review", async (t) => {
  const ids = [];
  const emails = [];
  const app = createApp({
    databasePath: ":memory:",
    adminUserIds: ids,
    adminGoogleEmails: emails,
    authProviders: {
      google: {
        verifyIdToken: async (uid) => ({
          uid,
          name: uid,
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
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}`;
  function client() {
    let cookie;
    return async (path, method = "GET", body, headers = {}) => {
      const response = await fetch(base + path, {
        method,
        headers: {
          ...(cookie ? { Cookie: cookie } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...headers,
        },
        body: body
          ? Buffer.isBuffer(body)
            ? body
            : JSON.stringify(body)
          : undefined,
      });
      if (response.headers.get("set-cookie"))
        cookie = response.headers.get("set-cookie").split(";")[0];
      return {
        status: response.status,
        data: response.headers.get("content-type")?.includes("application/json")
          ? await response.json()
          : Buffer.from(await response.arrayBuffer()),
      };
    };
  }
  const admin = client(),
    customer = client(),
    guest = client();
  assert.equal((await guest("/api/admin")).status, 401);
  const signedIn = await admin("/api/auth/google", "POST", {
    idToken: "admin",
    mode: "login",
  });
  const userId = signedIn.data.state.auth.user.id;
  assert.equal((await admin("/api/admin")).status, 403);
  emails.push("admin@example.test");
  assert.equal((await admin("/api/admin")).status, 200);
  emails.length = 0;
  ids.push(userId);
  assert.equal((await admin('/api/admin/delivery-areas', 'PUT', { areas: [{ id: '700001', name: 'Test delivery area' }] })).status, 200);
  await customer("/api/auth/google", "POST", {
    idToken: "customer",
    mode: "login",
  });
  assert.equal((await customer("/api/admin")).status, 403);
  assert.equal(
    (await customer("/api/admin/products/1", "PUT", products[0])).status,
    403,
  );
  assert.equal(
    (await customer("/api/admin/prescriptions/missing/file")).status,
    403,
  );
  const created = await admin("/api/admin/products", "POST", {
    ...products[0],
    name: "Admin product",
  });
  assert.equal(created.status, 201);
  const id = created.data.item.id;
  assert.equal(
    (
      await admin(`/api/admin/products/${id}`, "PUT", {
        ...created.data.item,
        price: -1,
      })
    ).status,
    422,
  );
  assert.equal(
    (
      await admin(`/api/admin/products/${id}`, "PUT", {
        ...created.data.item,
        archived: true,
      })
    ).status,
    200,
  );
  assert.equal(
    (await guest("/api/bootstrap")).data.products.some((p) => p.id === id),
    false,
  );
  assert.equal(
    (await guest(`/api/cart/items/${id}`, "PUT", { quantity: 1 })).status,
    404,
  );
  assert.equal(
    (await admin(`/api/admin/products/${id}`, "PUT", created.data.item)).status,
    200,
  );
  assert.equal(
    (await guest("/api/bootstrap")).data.products.some((p) => p.id === id),
    true,
  );
  const doctor = await admin("/api/admin/doctors", "POST", {
    ...doctors[0],
    name: "Dr. Admin",
  });
  assert.equal(doctor.status, 201);
  await admin(`/api/admin/doctors/${doctor.data.item.id}`, "PUT", {
    ...doctor.data.item,
    archived: true,
  });
  assert.equal(
    (await guest("/api/bootstrap")).data.doctors.some(
      (d) => d.id === doctor.data.item.id,
    ),
    false,
  );
  const profile = {
    name: "Customer",
    email: "customer@example.test",
    phone: "9876543210",
    address: "123 Sample Road",
    city: "Kolkata",
    pin: "700001",
  };
  const state = (await customer("/api/bootstrap")).data;
  const booked = await customer("/api/appointments", "POST", {
    doctorId: doctors[0].id,
    patient: "Customer",
    date: state.availability.dates[0],
    time: state.availability.times[0],
  });
  assert.equal(booked.status, 201);
  const reschedule = {
    patient: "Updated patient",
    date: state.availability.dates[1],
    time: state.availability.times[1],
  };
  assert.equal(
    (
      await admin(
        `/api/admin/appointments/${booked.data.appointment.id}`,
        "PUT",
        { ...reschedule, date: "2000-01-01" },
      )
    ).status,
    422,
  );
  assert.equal(
    (
      await admin(
        `/api/admin/appointments/${booked.data.appointment.id}`,
        "PUT",
        reschedule,
      )
    ).status,
    200,
  );
  assert.equal(
    (await customer("/api/bootstrap")).data.appointments[0].date,
    reschedule.date,
  );
  await customer("/api/appointments", "POST", {
    doctorId: doctors[0].id,
    patient: "Another patient",
    date: state.availability.dates[0],
    time: state.availability.times[0],
  });
  assert.equal(
    (
      await admin(
        `/api/admin/appointments/${booked.data.appointment.id}`,
        "PUT",
        {
          ...reschedule,
          date: state.availability.dates[0],
          time: state.availability.times[0],
        },
      )
    ).status,
    409,
  );

  assert.equal(
    (
      await admin(
        `/api/admin/appointments/${booked.data.appointment.id}`,
        "PUT",
        { status: "Cancelled" },
      )
    ).status,
    200,
  );
  assert.equal(
    (await customer("/api/bootstrap")).data.appointments.find(
      (a) => a.id === booked.data.appointment.id,
    ).status,
    "Cancelled",
  );
  emails.push("admin@example.test");
  // A second client checks that editing contact information cannot grant privileges.
  await customer("/api/profile", "PUT", {
    ...profile,
    email: "admin@example.test",
  });
  assert.equal((await customer("/api/admin")).status, 403);
  await customer("/api/cart/items/1", "PUT", { quantity: 1 });
  const placed = await customer(
    "/api/orders",
    "POST",
    { profile, coupon: "" },
    { "Idempotency-Key": "admin-order-test" },
  );
  assert.equal(placed.status, 201);
  const orderId = placed.data.order.id;
  assert.equal(
    (await admin(`/api/admin/orders/${orderId}`, "PUT", { status: "Invalid" }))
      .status,
    422,
  );
  assert.equal(
    (await admin(`/api/admin/orders/${orderId}`, "PUT", { status: "Shipped" }))
      .status,
    200,
  );
  assert.equal(
    (await customer(`/api/orders/${orderId}/cancel`, "POST")).status,
    409,
  );
  assert.equal(
    (await customer("/api/bootstrap")).data.orders[0].status,
    "Shipped",
  );
  assert.equal(
    (
      await admin(`/api/admin/orders/${orderId}`, "PUT", {
        status: "Delivered",
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await admin(`/api/admin/orders/${orderId}`, "PUT", {
        status: "Processing",
      })
    ).status,
    409,
  );
  const uploaded = await customer(
    "/api/prescriptions",
    "POST",
    Buffer.from("%PDF-1.4\n%%EOF"),
    { "Content-Type": "application/pdf", "X-File-Name": "test.pdf" },
  );
  assert.equal(uploaded.status, 201);
  const prescriptionId = uploaded.data.prescription.id;
  assert.equal(
    (
      await admin(`/api/admin/prescriptions/${prescriptionId}`, "PUT", {
        status: "Reviewed",
        notes: "Checked for readability",
      })
    ).status,
    200,
  );
  assert.equal(
    (await admin("/api/admin")).data.prescriptions[0].notes,
    "Checked for readability",
  );
  const download = await admin(
    `/api/admin/prescriptions/${prescriptionId}/file`,
  );
  assert.equal(download.status, 200);
  assert.equal(download.data.toString(), "%PDF-1.4\n%%EOF");
  assert.equal(
    (
      await admin("/api/admin", "GET", undefined, {
        Origin: "https://foreign.example",
      })
    ).status,
    403,
  );
  assert.equal(
    (await admin("/api/admin", "GET", undefined, { "X-Account-Id": "wrong" }))
      .status,
    401,
  );
  assert.equal(
    (await customer(`/api/admin/prescriptions/${prescriptionId}`, "DELETE"))
      .status,
    403,
  );
  assert.equal(
    (await admin(`/api/admin/prescriptions/${prescriptionId}`, "DELETE"))
      .status,
    200,
  );
  assert.equal((await customer("/api/bootstrap")).data.prescriptions.length, 0);
  const dashboard = await admin("/api/admin");
  assert.equal(dashboard.status, 200);
  assert.equal(
    dashboard.data.products.find((p) => p.id === id).name,
    "Admin product",
  );
});
