import { deliveryAreas, requireWestBengalPin } from "./delivery.mjs";
import { appointmentDates, appointmentTimes } from "./catalog.mjs";
import { randomUUID } from "node:crypto";
import { HttpError } from "./errors.mjs";
import { normalizeCatalogMetadata } from "./catalog-metadata.mjs";
import { decodeProductImageHeader, MAX_PRODUCT_IMAGE_BYTES, preserveProductImage, productImageIdentity } from './product-images.mjs';
import {catalogJsonText, preserveImportedProduct, validMoney} from './imported-catalog.mjs';

const orderStatuses = [
  "Demo placed",
  "Processing",
  "Shipped",
  "Delivered",
  "Cancelled",
];

function pageNumber(value, fallback, label) {
  if (value === null) return fallback;
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw new HttpError(422, `Choose a valid ${label}.`);
  return Number(value);
}

export async function adminProductPage(db, requestUrl = '/api/admin') {
  const parameters = new URL(requestUrl, 'http://admin.local').searchParams;
  const requestedPage = pageNumber(parameters.get('page'), 1, 'product page');
  const pageSize = Math.min(200, pageNumber(parameters.get('pageSize'), 100, 'page size'));
  const query = (parameters.get('q') || '').trim();
  if (query.length > 200 || /[\u0000-\u001f\u007f]/.test(query))
    throw new HttpError(422, 'Search using up to 200 characters.');
  const totalProducts = Number((await db.prepare('SELECT COUNT(*) AS count FROM products').get()).count);
  const sourceId = db.dialect === 'postgres'
    ? "(data::jsonb -> 'source' ->> 'productId')"
    : "CAST(json_extract(data, '$.source.productId') AS TEXT)";
  const fields = ['CAST(id AS TEXT)', catalogJsonText(db, 'name'), catalogJsonText(db, 'brand'),
    catalogJsonText(db, 'composition'), sourceId];
  const contains = field => db.dialect === 'postgres'
    ? `STRPOS(LOWER(COALESCE(${field},'')),?) > 0`
    : `INSTR(LOWER(COALESCE(${field},'')),?) > 0`;
  const where = query ? ` WHERE (${fields.map(contains).join(' OR ')})` : '';
  const values = query ? fields.map(() => query.toLowerCase()) : [];
  const total = query
    ? Number((await db.prepare(`SELECT COUNT(*) AS count FROM products${where}`).get(...values)).count)
    : totalProducts;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const products = (await db.prepare(`SELECT data FROM products${where} ORDER BY id LIMIT ? OFFSET ?`)
    .all(...values, pageSize, (page - 1) * pageSize)).map(row => JSON.parse(row.data));
  return {
    products,
    totalProducts,
    productPagination: {page, pageSize, total, totalPages, hasPrevious: page > 1, hasNext: page < totalPages, query},
  };
}

function clean(value, field, multiline = false) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 1000 ||
    (multiline ? /[\u0000-\u0008\u000e-\u001f]/ : /[\u0000-\u001f]/).test(value)
  )
    throw new HttpError(422, `Enter a valid ${field}.`);
  return value.trim();
}
function number(value, field) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 10000000)
    throw new HttpError(422, `Enter a valid whole-number ${field}.`);
  return value;
}
export function catalogItem(kind, body, id, previous = {}) {
  const item = {
    id,
    name: clean(body.name, "name"),
    archived: body.archived === true,
  };
  if (kind === "products") {
    for (const key of ["type", "size", "color", "sub"])
      item[key] = clean(body[key], key);
    if (!["orange", "blue", "green", "lime"].includes(item.color))
      throw new HttpError(422, "Choose a supported product color.");
    item.label = clean(body.label, "label", true);
    const unavailableSource = previous.source?.provider === 'tata1mg' && previous.source.priceKind === 'unavailable'
      && previous.source.mrp === null && previous.source.salePrice === null;
    const price = body.price === undefined && unavailableSource ? previous.price : body.price;
    const old = body.old === undefined && unavailableSource ? previous.old : body.old;
    const unavailablePrice = unavailableSource && price === null && old === null;
    if (!unavailablePrice && (!validMoney(price) || !validMoney(old))) throw new HttpError(422, 'Enter valid INR prices with up to two decimal places.');
    item.price = price;
    item.old = old;
    if (!unavailablePrice && (item.old < item.price || item.old === 0))
      throw new HttpError(
        422,
        "Original price must be positive and at least the sale price.",
      );
    Object.assign(item, normalizeCatalogMetadata(body, previous));
    Object.assign(item, preserveProductImage(body, previous, item));
    Object.assign(item, preserveImportedProduct(body, previous, productImageIdentity(item) === productImageIdentity(previous)));
    if (unavailablePrice && item.orderable !== false) throw new HttpError(422, 'Set a local price before enabling demo ordering.');
  } else {
    for (const key of [
      "specialty",
      "qualification",
      "languages",
      "about",
      "initials",
    ])
      item[key] = clean(body[key], key);
    item.experience = number(body.experience, "experience");
    item.fee = number(body.fee, "fee");
  }
  return item;
}

export async function handleAdmin({
  req,
  res,
  pathname,
  db,
  auth,
  browser,
  readJson,
  json,
  adminUserIds,
  adminGoogleEmails = [],
  onProductChanged,
  productImages,
  readBody,
}) {
  await auth.requireAuthenticated(browser);
  const googleAccount = adminGoogleEmails.length ? await db.prepare("SELECT u.email FROM users u JOIN auth_identities i ON i.user_id = u.id WHERE u.id = ? AND i.provider = 'google'").get(browser.userId) : null;
  // users.email is written only by verified Google authentication, never profile edits.
  const allowedGoogleAccount = googleAccount && adminGoogleEmails.includes(googleAccount.email?.toLowerCase());
  if (!adminUserIds.includes(browser.userId) && !allowedGoogleAccount)
    throw new HttpError(
      403,
      "This account does not have administrator access.",
    );
  const imageRoute = /^\/api\/admin\/products\/([1-9]\d*)\/image$/.exec(pathname);
  if (imageRoute) {
    if (!['PUT', 'DELETE'].includes(req.method)) throw new HttpError(405, 'Method not allowed.');
    if (!productImages || (req.method === 'PUT' && typeof readBody !== 'function')) throw new HttpError(503, 'Product image uploads are currently unavailable.');
    const common = {productId: Number(imageRoute[1]), expectedImageId: req.headers['x-expected-image-id'], expectedProductIdentity: req.headers['x-expected-product-identity']};
    const result = req.method === 'DELETE' ? await productImages.remove(common) : await productImages.put({
      ...common,
      bytes: await readBody(req, MAX_PRODUCT_IMAGE_BYTES),
      contentType: req.headers['content-type'],
      filename: decodeProductImageHeader(req.headers['x-image-filename']),
      alt: decodeProductImageHeader(req.headers['x-image-alt']),
      uploadId: req.headers['x-image-upload-id'],
      adminId: browser.userId,
    });
    return json(res, 200, result);
  }
  if (pathname === '/api/admin/delivery-areas' && req.method === 'PUT') {
    const body = await readJson(req);
    if (!Array.isArray(body.areas) || body.areas.length > 100) throw new HttpError(422, 'Enter up to 100 delivery areas.');
    const areas = body.areas.map(area => {
      if (!area || typeof area !== 'object') throw new HttpError(422, 'Enter a valid delivery area.');
      if (typeof area.name !== 'string' || area.name.trim().length > 100) throw new HttpError(422, 'Area names can contain up to 100 characters.');
      return { id: requireWestBengalPin(area.id), name: clean(area.name, 'area name') };
    });
    if (new Set(areas.map(area => area.id)).size !== areas.length) throw new HttpError(422, 'Each PIN code must be listed only once.');
    await db.transaction(async () => {
      await db.prepare('DELETE FROM delivery_areas').run();
      for (const area of areas) await db.prepare('INSERT INTO delivery_areas(pin,label) VALUES (?,?)').run(area.id, area.name);
    });
    return json(res, 200, { areas });
  }
  let match;
  if (pathname === "/api/admin" && req.method === "GET") {
    const {products, productPagination, totalProducts} = await adminProductPage(db, req.url || pathname);
    const doctors = (
      await db.prepare("SELECT data FROM doctors ORDER BY id").all()
    ).map((r) => JSON.parse(r.data));
    const orders = (
      await db.prepare("SELECT data FROM orders ORDER BY created_at DESC").all()
    ).map((r) => JSON.parse(r.data));
    const appointments = await db
      .prepare(
        "SELECT id,doctor_id AS doctorId,patient,date,time,fee,status FROM appointments ORDER BY created_at DESC",
      )
      .all();
    const prescriptions = await db
      .prepare(
        "SELECT p.id,p.name,p.mime,p.size,p.created_at AS createdAt,s.profile,r.status,r.notes FROM prescriptions p JOIN sessions s ON s.id = p.session_id LEFT JOIN prescription_reviews r ON r.prescription_id = p.id ORDER BY p.created_at DESC",
      )
      .all();
    const areas = await deliveryAreas(db);
    return json(res, 200, {
      deliveryAreas: areas,
      products,
      productPagination,
      counts: {products: totalProducts, doctors: doctors.length, orders: orders.length,
        appointments: appointments.length, prescriptions: prescriptions.length, deliveryAreas: areas.length},
      doctors,
      orders,
      appointments,
      prescriptions: prescriptions.map((p) => ({
        ...p,
        profile: JSON.parse(p.profile),
        status: p.status || "Pending",
        notes: p.notes || "",
      })),
    });
  }
  if (
    (match = /^\/api\/admin\/(products|doctors)(?:\/([^/]+))?$/.exec(
      pathname,
    )) &&
    ["POST", "PUT"].includes(req.method)
  ) {
    const [, kind, pathId] = match;
    if ((req.method === "POST" && pathId) || (req.method === "PUT" && !pathId))
      throw new HttpError(405, "Method not allowed.");
    const body = await readJson(req);
    const item = await db.transaction(async () => {
      const id = pathId
        ? kind === "products"
          ? Number(pathId)
          : pathId
        : kind === "products"
          ? Number(
              (
                await db
                  .prepare(
                    "SELECT COALESCE(MAX(id),0) AS maximum FROM products",
                  )
                  .get()
              ).maximum,
            ) + 1
          : randomUUID();
      const previous = pathId
        ? await db.prepare(`SELECT data FROM ${kind} WHERE id = ?`).get(id)
        : null;
      if (pathId && !previous)
        throw new HttpError(404, "Record not found.");
      const previousItem = previous ? JSON.parse(previous.data) : {};
      const value = catalogItem(kind, body, id, previousItem);
      await db
        .prepare(
          `INSERT INTO ${kind}(id,data) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data = excluded.data`,
        )
        .run(id, JSON.stringify(value));
      if (kind === 'products' && previousItem.imageId && !value.imageId)
        await db.prepare('UPDATE product_images SET data = NULL WHERE id = ? AND product_id = ?').run(previousItem.imageId, id);
      if (kind === "products" && value.archived)
        await db.prepare("DELETE FROM cart WHERE product_id = ?").run(id);
      if (kind === "products" && onProductChanged)
        await onProductChanged(id, db);
      return value;
    });
    return json(res, req.method === "POST" ? 201 : 200, { item });
  }
  if (
    (match = /^\/api\/admin\/orders\/([^/]+)$/.exec(pathname)) &&
    req.method === "PUT"
  ) {
    const { status } = await readJson(req);
    if (!orderStatuses.includes(status))
      throw new HttpError(422, "Choose a valid order status.");
    await db.transaction(async () => {
      const row = await db
        .prepare("SELECT data FROM orders WHERE id = ?")
        .get(match[1]);
      if (!row) throw new HttpError(404, "Order not found.");
      const order = JSON.parse(row.data);
      if (
        ["Cancelled", "Delivered"].includes(order.status) &&
        status !== order.status
      )
        throw new HttpError(
          409,
          "A completed or cancelled order cannot be reopened.",
        );
      await db
        .prepare("UPDATE orders SET data = ? WHERE id = ?")
        .run(JSON.stringify({ ...order, status }), match[1]);
    });
    return json(res, 200, { ok: true });
  }
  if (
    (match = /^\/api\/admin\/appointments\/([^/]+)$/.exec(pathname)) &&
    req.method === "PUT"
  ) {
    const body = await readJson(req);
    if (body.status !== undefined && body.status !== "Cancelled")
      throw new HttpError(422, "Choose a valid appointment action.");
    try {
      await db.transaction(async () => {
        const current = await db
          .prepare("SELECT * FROM appointments WHERE id = ?")
          .get(match[1]);
        if (!current) throw new HttpError(404, "Appointment not found.");
        if (body.status === "Cancelled") {
          await db
            .prepare(
              "UPDATE appointments SET status = 'Cancelled' WHERE id = ?",
            )
            .run(match[1]);
          return;
        }
        if (current.status !== "Booked")
          throw new HttpError(
            409,
            "Cancelled appointments cannot be rescheduled.",
          );
        const doctor = await db
          .prepare("SELECT data FROM doctors WHERE id = ?")
          .get(current.doctor_id);
        if (!doctor || JSON.parse(doctor.data).archived)
          throw new HttpError(409, "This doctor is archived.");
        if (
          !appointmentDates().includes(body.date) ||
          !appointmentTimes.includes(body.time)
        )
          throw new HttpError(
            422,
            "Choose an available date and time within the booking window.",
          );
        await db
          .prepare(
            "UPDATE appointments SET patient = ?,date = ?,time = ? WHERE id = ?",
          )
          .run(
            clean(body.patient, "patient name"),
            body.date,
            body.time,
            match[1],
          );
      });
    } catch (error) {
      if (
        error.code === "23505" ||
        /UNIQUE constraint failed/.test(error.message)
      )
        throw new HttpError(409, "This appointment slot is already booked.");
      throw error;
    }
    return json(res, 200, { ok: true });
  }
  if (
    (match = /^\/api\/admin\/prescriptions\/([^/]+)(\/file)?$/.exec(pathname))
  ) {
    const file = await db
      .prepare(
        match[2]
          ? "SELECT name,mime,content FROM prescriptions WHERE id = ?"
          : "SELECT id FROM prescriptions WHERE id = ?",
      )
      .get(match[1]);
    if (!file) throw new HttpError(404, "Prescription not found.");
    if (match[2] && req.method === "GET") {
      res.writeHead(200, {
        "Content-Type": file.mime,
        "Content-Disposition": `attachment; filename="prescription"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      });
      const bytes = Buffer.from(file.content);
      for (let offset = 0; offset < bytes.length; offset += 65536) {
        if (!res.write(bytes.subarray(offset, offset + 65536)))
          await new Promise((resolve) => {
            res.once("drain", resolve);
            res.once("close", resolve);
          });
        if (res.destroyed) return;
      }
      return res.end();
    }
    if (!match[2] && req.method === "PUT") {
      const { status, notes = "" } = await readJson(req);
      if (
        !["Pending", "Reviewed", "Needs clarification"].includes(status) ||
        typeof notes !== "string" ||
        notes.length > 2000
      )
        throw new HttpError(
          422,
          "Choose a valid review status and notes under 2,000 characters.",
        );
      await db
        .prepare(
          "INSERT INTO prescription_reviews(prescription_id,status,notes) VALUES (?,?,?) ON CONFLICT(prescription_id) DO UPDATE SET status = excluded.status,notes = excluded.notes",
        )
        .run(match[1], status, notes.trim());
      return json(res, 200, { ok: true });
    }
    if (!match[2] && req.method === "DELETE") {
      await db.prepare("DELETE FROM prescriptions WHERE id = ?").run(match[1]);
      return json(res, 200, { ok: true });
    }
  }
  throw new HttpError(404, "Admin route not found.");
}
