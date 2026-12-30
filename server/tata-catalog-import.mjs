import {createHash} from 'node:crypto';
import {open, realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {resolve, sep} from 'node:path';
import {validMoney} from './imported-catalog.mjs';

const HASH = /^[a-f0-9]{64}$/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const text = value => typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';
const limited = (value, length) => text(value).slice(0, length);

export function tataIdentity(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.host !== 'www.1mg.com' || url.search || url.hash || url.username || url.password) throw new Error('Invalid Tata 1mg source URL');
  const match = /^\/(drugs|otc)\/[^/]+-(?:otc)?([1-9]\d*)$/.exec(url.pathname);
  if (!match || match[2].length > 20) throw new Error('Missing Tata 1mg SKU identity');
  return {category: match[1], id: match[2], key: `tata1mg:${match[1]}:${match[2]}`};
}

export function importedProduct(record, saved, id) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Invalid local product identifier');
  const source = tataIdentity(record.sourceUrl);
  const canonical = tataIdentity(record.canonicalUrl);
  if (source.key !== canonical.key || record.category !== source.category || String(record.sourceProductId) !== source.id
    || saved.productUrl !== record.sourceUrl || String(saved.sourceProductId) !== source.id || saved.category !== source.category) throw new Error('Source SKU identity mismatch');
  const unavailable = record.mrp === null && record.salePrice === null;
  if (record.currency !== 'INR' || (!unavailable && (!validMoney(record.mrp) || record.mrp <= 0))) throw new Error('A verified INR MRP or explicitly unavailable price is required');
  if (record.salePrice !== null && record.salePrice !== undefined && (!validMoney(record.salePrice) || record.salePrice <= 0 || record.salePrice > record.mrp)) throw new Error('Invalid source discounted price');
  const name = text(record.productName);
  if (!name || name.length > 1000 || CONTROL.test(name)) throw new Error('Invalid product name');
  if (typeof record.sourceCheckedAt !== 'string' || !record.sourceCheckedAt.includes('T') || !Number.isFinite(Date.parse(record.sourceCheckedAt)) || record.sourceCheckedAt.length > 40) throw new Error('Missing source capture date');
  const city = text(record.locationCity);
  const pincode = text(record.locationPincode);
  if (city.length > 120 || CONTROL.test(city) || (pincode && !/^[1-9]\d{5}$/.test(pincode))) throw new Error('Invalid source capture location');
  const discounted = typeof record.salePrice === 'number';
  const composition = [...new Set(text(record.composition).split(/\s+\+\s+/u).filter(part => part && part.length <= 120))].slice(0, 20);
  const alias = text(saved.title);
  const description = typeof record.description === 'string' ? record.description.trim() : '';
  if (description.length > 1000 || CONTROL.test(description)) throw new Error('Invalid factual description');
  return {
    id, name, type: source.category === 'drugs' ? 'Medicines' : 'Health & wellness',
    size: limited(record.packSize, 1000) || 'Pack size not provided',
    price: discounted ? record.salePrice : record.mrp, old: record.mrp,
    color: source.category === 'drugs' ? 'blue' : 'green', label: name.slice(0, 60),
    sub: limited(record.composition, 120) || limited(record.packForm, 120) || 'PRODUCT CATALOG',
    brand: limited(record.brand, 120), manufacturer: limited(record.manufacturer, 160), composition,
    aliases: alias && alias !== name && alias.length <= 120 ? [alias] : [],
    description, orderable: false,
    source: {provider: 'tata1mg', productId: source.id, category: source.category, url: record.sourceUrl,
      checkedAt: record.sourceCheckedAt, city: city || null, pincode: pincode || null,
      availability: ['in_stock', 'out_of_stock'].includes(record.availability) ? record.availability : null,
      mrp: record.mrp, salePrice: discounted ? record.salePrice : null, currency: 'INR',
      prescriptionRequired: typeof record.prescriptionRequired === 'boolean' ? record.prescriptionRequired : null,
      priceKind: unavailable ? 'unavailable' : discounted ? 'discounted' : 'mrp'},
  };
}

export async function verifiedArchiveImage(image, imageRoot, productName) {
  if (!HASH.test(image.imageId || '') || !HASH.test(image.sha256 || '') || image.mime !== 'image/avif'
    || !Number.isSafeInteger(image.bytes) || image.bytes <= 0 || image.bytes > 8 * 1024 * 1024) throw new Error('Invalid archive image metadata');
  const expected = `images/${image.imageId.slice(0, 2)}/1mg-${image.imageId}.avif`;
  if (image.file !== expected) throw new Error('Archive image path does not match its identifier');
  const root = await realpath(imageRoot);
  const relative = expected.slice(7);
  const path = await realpath(resolve(root, relative));
  if (!path.startsWith(root + sep)) throw new Error('Archive image escapes its root');
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size !== image.bytes) throw new Error('Archive image size mismatch');
    const bytes = await file.readFile();
    if (bytes.length !== image.bytes || bytes.toString('ascii', 4, 8) !== 'ftyp' || !/avif|avis/.test(bytes.toString('ascii', 8, 64))) throw new Error('Archive image is not AVIF');
    if (createHash('sha256').update(bytes).digest('hex') !== image.sha256) throw new Error('Archive image checksum mismatch');
    return {id: image.imageId, relative, mime: 'image/avif', size: image.bytes, sha256: image.sha256, alt: limited(productName, 240)};
  } finally {await file.close();}
}
