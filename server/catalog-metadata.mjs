import { HttpError } from './errors.mjs';

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;
const textFields = {brand: 120, manufacturer: 160};
const listFields = ['composition', 'aliases'];

function metadataText(value, field, maximum, allowEmpty = true) {
  if (typeof value !== 'string' || CONTROL_CHARACTERS.test(value)) {
    throw new HttpError(422, `Enter valid ${field} text.`);
  }
  const normalized = value.trim().replace(/\s+/gu, ' ');
  if ((!allowEmpty && !normalized) || normalized.length > maximum) {
    throw new HttpError(422, `Enter ${field} using ${allowEmpty ? 'up to' : '1 to'} ${maximum} characters.`);
  }
  return normalized;
}

function metadataList(value, field) {
  if (!Array.isArray(value) || value.length > 20) {
    throw new HttpError(422, `Enter up to 20 ${field} values.`);
  }
  const unique = new Map();
  for (const item of value) {
    const normalized = metadataText(item, field, 120, false);
    const key = normalized.toLocaleLowerCase('en-US');
    if (!unique.has(key)) unique.set(key, normalized);
  }
  return [...unique.values()];
}

// Omitted fields keep their stored values so an older admin client can update a
// price or archive a product without silently erasing its search metadata.
export function normalizeCatalogMetadata(body, previous = {}) {
  const result = {};
  for (const [field, maximum] of Object.entries(textFields)) {
    const value = body[field] === undefined ? previous[field] ?? '' : body[field];
    result[field] = metadataText(value, field, maximum);
  }
  for (const field of listFields) {
    const value = body[field] === undefined ? previous[field] ?? [] : body[field];
    result[field] = metadataList(value, field);
  }
  return result;
}
