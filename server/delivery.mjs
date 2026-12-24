import { HttpError } from "./errors.mjs";
import { isWestBengalPin, WEST_BENGAL_ONLY_MESSAGE } from "../shared/delivery-region.mjs";

export function deliveryPin(value) {
  if (typeof value !== "string" || value.length !== 6 || !/^[1-9][0-9]{5}$/.test(value)) {
    throw new HttpError(422, "Enter a valid six-digit delivery PIN code.");
  }
  return value;
}

export function requireWestBengalPin(value) {
  const pin = deliveryPin(value);
  if (!isWestBengalPin(pin)) {
    throw new HttpError(422, WEST_BENGAL_ONLY_MESSAGE);
  }
  return pin;
}

export async function deliveryAreas(db) {
  return db
    .prepare("SELECT pin AS id,label AS name FROM delivery_areas ORDER BY pin")
    .all();
}

export function requireDelivery(pin) {
  return requireWestBengalPin(pin);
}
