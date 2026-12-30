import assert from 'node:assert/strict';
import test from 'node:test';
import {journalRecords, manifestRecords} from './catalog-upload-receipts.mjs';

async function* chunks(text, size = 7) {for (let offset = 0; offset < text.length; offset += size) yield text.slice(offset, offset + size);}

test('manifest records stream across arbitrary chunk boundaries with strict bounded structure', async () => {
  const records = [{imageId: 'a'.repeat(64), objectUrl: 'https://example.test/image', sha256: 'b'.repeat(64), size: 123}, {imageId: 'c'.repeat(64), size: 456}];
  const result = [];
  for await (const value of manifestRecords(chunks(JSON.stringify({images: records}, null, 2)))) result.push(value);
  assert.deepEqual(result, records);
  for (const text of ['{"images":[{},]}', '{"images":[] ,"extra":1}', '{"images":[', '{"images":[{"huge":"' + 'x'.repeat(8192) + '"}]}']) {
    await assert.rejects(async () => {for await (const value of manifestRecords(chunks(text))) void value;});
  }
});

test('journal parsing exceeds 100 MiB using generated chunks without a large disk artifact', async () => {
  const line = ' '.repeat(8191) + '\n', lines = 12801;
  async function* generated() {for (let index = 0; index < lines; index++) yield line; yield '{"torn":';}
  let count = 0, offset = 0;
  for await (const entry of journalRecords(generated())) {assert.equal(entry.value, null); count++; offset = entry.offset;}
  assert.equal(count, lines);
  assert.equal(offset, Buffer.byteLength(line) * lines);
  assert.ok(offset > 100 * 1024 * 1024);
});
