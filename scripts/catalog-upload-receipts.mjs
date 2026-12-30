import {DatabaseSync} from 'node:sqlite';
import {constants} from 'node:fs';
import {open, mkdir, chmod} from 'node:fs/promises';
import {dirname} from 'node:path';

const MAX_RECORD = 8192;
const HASH = /^[a-f0-9]{64}$/;
const invalid = code => {const error = new Error(code); error.name = 'CatalogReceiptError'; error.code = code; throw error;};
const same = (a, b) => a.imageId === b.imageId && a.objectUrl === b.objectUrl && a.sha256 === b.sha256 && a.size === b.size;

export function checkedReceipt(value, origin) {
  if (!value || !HASH.test(value.imageId || '') || !HASH.test(value.sha256 || '') || !Number.isSafeInteger(value.size) || value.size <= 0 || value.size > 8 * 1024 * 1024
    || value.objectUrl !== `${origin}/tata1mg/${value.imageId.slice(0, 2)}/1mg-${value.imageId}.avif`) invalid('receipt_metadata_mismatch');
  return {imageId: value.imageId, objectUrl: value.objectUrl, sha256: value.sha256, size: value.size};
}

async function optionalFile(path) {
  try {
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    const stat = await handle.stat();
    if (!stat.isFile()) {await handle.close(); invalid('invalid_receipt_file');}
    return {handle, stat};
  } catch (error) {if (error.code === 'ENOENT') return null; throw error;}
}

/** Parse one bounded JSON object at a time from the legacy {images:[...]} file. */
export async function* manifestRecords(chunks) {
  let state = 'header', header = '', footer = '', record = '', depth = 0, quoted = false, escaped = false, afterComma = false;
  for await (const chunk of chunks) for (const character of String(chunk)) {
    if (state === 'header') {
      header += character;
      if (header.length > 256) invalid('invalid_manifest');
      if (character === '[') {if (!/^\s*\{\s*"images"\s*:\s*\[$/.test(header)) invalid('invalid_manifest'); state = 'between';}
    } else if (state === 'between') {
      if (/\s/.test(character)) continue;
      if (character === ']' && !afterComma) {state = 'footer'; continue;}
      if (character !== '{') invalid('invalid_manifest');
      record = '{'; depth = 1; quoted = false; escaped = false; state = 'record'; afterComma = false;
    } else if (state === 'record') {
      record += character;
      if (record.length > MAX_RECORD) invalid('invalid_manifest');
      if (quoted) {if (escaped) escaped = false; else if (character === '\\') escaped = true; else if (character === '"') quoted = false;}
      else if (character === '"') quoted = true;
      else if (character === '{') depth++;
      else if (character === '}' && --depth === 0) {
        let parsed; try {parsed = JSON.parse(record);} catch {invalid('invalid_manifest');}
        yield parsed; record = ''; state = 'after';
      }
    } else if (state === 'after') {
      if (/\s/.test(character)) continue;
      if (character === ',') {afterComma = true; state = 'between';}
      else if (character === ']') state = 'footer';
      else invalid('invalid_manifest');
    } else {footer += character; if (footer.length > 256) invalid('invalid_manifest');}
  }
  if (state !== 'footer' || !/^\s*\}\s*$/.test(footer)) invalid('invalid_manifest');
}

/** Complete lines are returned with byte offsets; a torn final line is ignored. */
export async function* journalRecords(chunks, offset = 0) {
  let pending = '';
  for await (const chunk of chunks) {
    pending += String(chunk);
    let newline;
    while ((newline = pending.indexOf('\n')) !== -1) {
      const line = pending.slice(0, newline); pending = pending.slice(newline + 1);
      if (line.length > MAX_RECORD) invalid('invalid_journal');
      offset += Buffer.byteLength(line + '\n');
      let value = null;
      if (line.trim()) {try {value = JSON.parse(line);} catch {invalid('invalid_journal');}}
      yield {value, offset};
    }
    if (pending.length > MAX_RECORD) invalid('invalid_journal');
  }
}

const stream = (handle, start = 0) => handle.createReadStream({start, encoding: 'utf8', autoClose: false});

/** SQLite is a rebuildable index; fsynced JSONL remains the durable success log. */
export async function loadReceiptState({manifestPath, journalPath, assets, origin, scoped = false, apply = false}) {
  const expected = new Map(assets.map(asset => [asset.id, {imageId: asset.id, objectUrl: `${origin}/tata1mg/${asset.id.slice(0, 2)}/1mg-${asset.id}.avif`, sha256: asset.sha256, size: asset.size}]));
  const receipts = new Map();
  let db, validJournalBytes = 0;
  function selected(value) {
    const receipt = checkedReceipt(value, origin), wanted = expected.get(receipt.imageId);
    if (wanted && !same(receipt, wanted) || !wanted && !scoped) invalid('receipt_metadata_mismatch');
    if (wanted) receipts.set(receipt.imageId, wanted);
    return receipt;
  }
  try {
    if (apply) {
      await mkdir(dirname(journalPath), {recursive: true, mode: 0o700});
      const indexPath = `${journalPath}.sqlite`;
      const guard = await open(indexPath, constants.O_CREAT | constants.O_RDWR | (constants.O_NOFOLLOW || 0), 0o600);
      if (!(await guard.stat()).isFile()) {await guard.close(); invalid('invalid_receipt_index');}
      await guard.close(); await chmod(indexPath, 0o600);
      db = new DatabaseSync(indexPath);
      db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
        CREATE TABLE IF NOT EXISTS upload_receipts(image_id TEXT PRIMARY KEY,object_url TEXT NOT NULL,sha256 TEXT NOT NULL,size INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS upload_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS upload_manifests(path TEXT PRIMARY KEY,signature TEXT NOT NULL);`);
      const savedOrigin = db.prepare("SELECT value FROM upload_meta WHERE key='origin'").get()?.value;
      if (savedOrigin && savedOrigin !== origin) invalid('receipt_metadata_mismatch');
      db.prepare("INSERT OR IGNORE INTO upload_meta(key,value) VALUES ('origin',?)").run(origin);
      validJournalBytes = Number(db.prepare("SELECT value FROM upload_meta WHERE key='journal_offset'").get()?.value || 0);
    }
    const get = db?.prepare('SELECT image_id AS imageId,object_url AS objectUrl,sha256,size FROM upload_receipts WHERE image_id=?');
    const insert = db?.prepare('INSERT OR IGNORE INTO upload_receipts(image_id,object_url,sha256,size) VALUES (?,?,?,?)');
    let batch = [], batchOffset = validJournalBytes;
    function flush() {
      if (!db || !batch.length && batchOffset === validJournalBytes) return;
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const receipt of batch) {
          const previous = get.get(receipt.imageId);
          if (previous && !same(previous, receipt)) invalid('receipt_metadata_mismatch');
          insert.run(receipt.imageId, receipt.objectUrl, receipt.sha256, receipt.size);
        }
        db.prepare("INSERT INTO upload_meta(key,value) VALUES ('journal_offset',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(batchOffset));
        db.exec('COMMIT'); batch = []; validJournalBytes = batchOffset;
      } catch (error) {db.exec('ROLLBACK'); throw error;}
    }
    function accept(value) {
      const receipt = db && scoped ? checkedReceipt(value, origin) : selected(value);
      if (db) batch.push(receipt);
      if (batch.length >= 500) flush();
    }
    const manifest = await optionalFile(manifestPath);
    if (manifest) try {
      const signature = `${manifest.stat.size}:${manifest.stat.mtimeMs}`;
      if (!db || db.prepare('SELECT signature FROM upload_manifests WHERE path=?').get(manifestPath)?.signature !== signature) {
        const seen = new Set();
        for await (const value of manifestRecords(stream(manifest.handle))) {
          if (seen.has(value?.imageId)) invalid('invalid_manifest');
          seen.add(value?.imageId); accept(value);
        }
        flush();
        db?.prepare('INSERT INTO upload_manifests(path,signature) VALUES (?,?) ON CONFLICT(path) DO UPDATE SET signature=excluded.signature').run(manifestPath, signature);
      }
    } finally {await manifest.handle.close();}
    const journal = await optionalFile(journalPath);
    if (journal) try {
      if (journal.stat.size < validJournalBytes) invalid('invalid_receipt_index');
      for await (const entry of journalRecords(stream(journal.handle, validJournalBytes), validJournalBytes)) {
        batchOffset = entry.offset;
        if (entry.value) accept(entry.value);
        if (!db) validJournalBytes = entry.offset;
      }
      flush();
    } finally {await journal.handle.close();}
    else if (validJournalBytes) invalid('invalid_receipt_index');
    if (db) {
      if (!scoped) for (const row of db.prepare('SELECT image_id FROM upload_receipts').iterate()) if (!expected.has(row.image_id)) invalid('receipt_metadata_mismatch');
      for (const asset of assets) {const previous = get.get(asset.id); if (previous) selected(previous);}
    }
    return {receipts, validJournalBytes,
      record(receipt, journalOffset) {
        if (!db) return;
        const checked = selected(receipt), previous = get.get(checked.imageId);
        if (previous && !same(previous, checked)) invalid('receipt_metadata_mismatch');
        db.exec('BEGIN IMMEDIATE');
        try {
          insert.run(checked.imageId, checked.objectUrl, checked.sha256, checked.size);
          db.prepare("INSERT INTO upload_meta(key,value) VALUES ('journal_offset',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(journalOffset));
          db.exec('COMMIT'); validJournalBytes = journalOffset;
        } catch (error) {db.exec('ROLLBACK'); throw error;}
      }, close() {db?.close(); db = null;}};
  } catch (error) {db?.close(); throw error;}
}
