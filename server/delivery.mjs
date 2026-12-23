import { HttpError } from "./errors.mjs";

export function deliveryPin(value) {
  if (typeof value !== "string" || !/^[1-9][0-9]{5}$/.test(value)) {
    throw new HttpError(422, "Enter a valid six-digit delivery PIN code.");
  }
  return value;
}

export async function deliveryAreas(db) {
  return db
    .prepare("SELECT pin AS id,label AS name FROM delivery_areas ORDER BY pin")
    .all();
}

export async function requireDelivery(db, pin) {
  deliveryPin(pin);
  if (
    !(await db.prepare("SELECT pin FROM delivery_areas WHERE pin = ?").get(pin))
  ) {
    throw new HttpError(
      422,
      "Sorry, we do not deliver to this PIN code yet. Please use an address in an available delivery area.",
    );
  }
}
