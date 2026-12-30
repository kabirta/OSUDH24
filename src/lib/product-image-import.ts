import type {Product} from './types';

export const MAX_IMAGE_IMPORT_FILES = 100;
export const MAX_PRODUCT_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_MANIFEST_CHARACTERS = 128 * 1024;
const INVALID_CONTROLS = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const IMAGE_EXTENSION = /\.(?:jpe?g|png|webp)$/i;

export type ImageImportProduct = Product & {archived?: boolean};
export type ImageManifestRow = {filename: string; productId: number; altText: string};
export type ImageProductSuggestion = {
  productId: number | null;
  reason: 'product-id' | 'exact-name' | 'ambiguous' | 'unmatched';
  candidateIds: number[];
};

/** Freeze the reviewed medicine identity; prices and search aliases may change independently. */
export function productImageIdentityText(product: ImageImportProduct): string {
  return JSON.stringify([
    Number(product.id), String(product.name || ''), String(product.type || ''), String(product.size || ''),
    String(product.brand || ''), String(product.manufacturer || ''), Array.isArray(product.composition) ? product.composition : [],
  ]);
}

export async function productImageIdentity(product: ImageImportProduct): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(productImageIdentityText(product)));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function validProductId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
}

function validFilename(filename: string) {
  return !!filename.trim() && filename.length <= 255 && !INVALID_CONTROLS.test(filename)
    && !/[\\/]/.test(filename) && !/^[A-Za-z]:/.test(filename)
    && filename !== '.' && filename !== '..' && IMAGE_EXTENSION.test(filename);
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false, afterQuote = false;
  const pushField = () => {row.push(field); field = ''; afterQuote = false;};
  const pushRow = () => {
    pushField();
    if (row.some(value => value.trim())) rows.push(row);
    row = [];
    if (rows.length > MAX_IMAGE_IMPORT_FILES + 1) throw new Error(`Import up to ${MAX_IMAGE_IMPORT_FILES} image mappings at a time.`);
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {field += '"'; index += 1;}
        else {quoted = false; afterQuote = true;}
      } else field += char;
    } else if (char === ',') pushField();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      pushRow();
    } else if (afterQuote) {
      if (char !== ' ' && char !== '\t') throw new Error('Separate CSV fields with commas after a closing quote.');
    } else if (char === '"') {
      if (field.trim()) throw new Error('Put CSV values containing quotes inside double quotes and escape each quote twice.');
      field = '';
      quoted = true;
    } else field += char;
  }
  if (quoted) throw new Error('Close the double quote in the image mapping CSV.');
  if (field || row.length || afterQuote) pushRow();
  return rows;
}

/** CSV values are treated only as text and IDs; no URLs or spreadsheet expressions are executed. */
export function parseImageManifest(text: string): ImageManifestRow[] {
  if (typeof text !== 'string' || text.length > MAX_MANIFEST_CHARACTERS) throw new Error('Choose an image mapping CSV of up to 128 KB.');
  const rows = parseCsv(text.replace(/^\uFEFF/, ''));
  if (!rows.length) throw new Error('Add the filename and product_id headers to the image mapping CSV.');
  if (rows[0].some(value => INVALID_CONTROLS.test(value))) throw new Error('CSV column headers cannot contain control characters.');
  const headers = rows[0].map(value => value.trim().toLowerCase());
  if (new Set(headers).size !== headers.length || !headers.includes('filename') || !headers.includes('product_id')
    || headers.some(value => !['filename', 'product_id', 'alt_text'].includes(value))) {
    throw new Error('Use filename,product_id and optional alt_text columns once each.');
  }
  if (rows.length === 1) throw new Error('Add at least one image mapping below the CSV headers.');
  const filenames = new Set<string>();
  return rows.slice(1).map((values, index) => {
    if (values.length !== headers.length) throw new Error(`Image mapping row ${index + 2} has a different number of columns from its headers.`);
    const field = (name: string) => values[headers.indexOf(name)] ?? '';
    const filename = field('filename');
    if (!validFilename(filename)) throw new Error(`Image mapping row ${index + 2} needs a JPG, PNG or WebP filename without a folder path (up to 255 characters).`);
    const duplicateKey = filename.normalize('NFKC').toLocaleLowerCase('en-US');
    if (filenames.has(duplicateKey)) throw new Error(`Filename “${filename}” appears more than once in the image mapping CSV. Rename duplicate files before importing.`);
    filenames.add(duplicateKey);
    const rawProduct = field('product_id');
    const product = rawProduct.trim();
    if (INVALID_CONTROLS.test(rawProduct) || !/^[1-9]\d*$/.test(product) || !validProductId(Number(product))) throw new Error(`Image mapping row ${index + 2} needs a positive whole-number product_id.`);
    // A quoted line break in accessible description text becomes a space. Other
    // control characters remain invalid; filenames are always preserved exactly.
    const rawAlt = field('alt_text');
    const altText = rawAlt.replace(/[\r\n\t]/g, ' ').replace(/\s+/gu, ' ').trim();
    if (INVALID_CONTROLS.test(rawAlt.replace(/[\r\n\t]/g, '')) || altText.length > 240) throw new Error(`Image mapping row ${index + 2} needs alt_text of up to 240 characters without control characters.`);
    return {filename, productId: Number(product), altText};
  });
}

// Keep punctuation, decimal points, digits, units and plus signs. Separators
// used in filenames can change, but medicine names and strengths cannot.
const exactName = (value: string) => value.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[-_\s]+/gu, ' ').trim();

export function suggestImageProduct(filename: string, products: ImageImportProduct[]): ImageProductSuggestion {
  const unmatched: ImageProductSuggestion = {productId: null, reason: 'unmatched', candidateIds: []};
  if (typeof filename !== 'string' || !validFilename(filename)) return unmatched;
  const active = products.filter(product => !product.archived && validProductId(product.id));
  const stem = filename.replace(IMAGE_EXTENSION, '');
  const explicitId = /^(?:product-)?([1-9]\d*)$/i.exec(stem) || /^([1-9]\d*)__.+$/u.exec(stem);
  if (explicitId) {
    const id = Number(explicitId[1]);
    return validProductId(id) && active.some(product => product.id === id)
      ? {productId: id, reason: 'product-id', candidateIds: [id]} : unmatched;
  }
  const normalized = exactName(stem);
  const candidateIds = [...new Set(active.filter(product => typeof product.name === 'string'
    && (exactName(product.name) === normalized || (typeof product.size === 'string' && exactName(`${product.name} ${product.size}`) === normalized)))
    .map(product => product.id))];
  if (candidateIds.length === 1) return {productId: candidateIds[0], reason: 'exact-name', candidateIds};
  return candidateIds.length ? {productId: null, reason: 'ambiguous', candidateIds} : unmatched;
}

function csvField(value: string) {
  // Quoting alone does not prevent spreadsheet formula interpretation.
  const text = /^[\s]*[=+\-@]/u.test(value) ? `'${value}` : value;
  return /[,"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function buildImageManifestTemplate(products: ImageImportProduct[]): string {
  const seen = new Set<number>();
  const rows = ['filename,product_id,alt_text'];
  for (const product of products) {
    if (product.archived || !validProductId(product.id) || seen.has(product.id)) continue;
    seen.add(product.id);
    const altText = `${product.name || ''} ${product.size || ''}`.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/gu, ' ').trim().slice(0, 240);
    rows.push([`product-${product.id}.jpg`, String(product.id), altText].map(csvField).join(','));
  }
  return `${rows.join('\r\n')}\r\n`;
}
