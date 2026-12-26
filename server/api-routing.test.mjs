import assert from 'node:assert/strict';
import test from 'node:test';
import { apiRequestUrl } from './api-routing.mjs';
import {readFileSync} from 'node:fs';
import {parseSearchParams} from './catalog-search.mjs';

test('Vercel rewrites restore nested authentication, cart, and prescription routes', () => {
  for (const path of ['health', 'auth/google', 'cart/items/1', 'prescriptions/record-id/file']) {
    assert.equal(apiRequestUrl(`/api?__osudh_path=${encodeURIComponent(path)}`), `/api/${path}`);
  }
  assert.equal(apiRequestUrl('/api?__osudh_path=auth%2Fgoogle&mode=login'), '/api/auth/google?mode=login');
  assert.equal(apiRequestUrl('/api/health'), '/api/health');
});

test('malformed captures cannot leave the API or retain the internal routing query', () => {
  for (const path of ['../index.html', 'auth/../../index.html', 'https://example.com', 'auth?mode=link', 'auth\\google']) {
    assert.equal(apiRequestUrl(`/api?__osudh_path=${encodeURIComponent(path)}`), '/api/invalid-route');
  }
});

test('Vercel access metadata is removed before strict application query validation', () => {
  assert.equal(apiRequestUrl('/api?__osudh_path=search&q=multivitmin&_vercel_share=opaque&x-vercel-protection-bypass=opaque&x-vercel-set-bypass-cookie=true'), '/api/search?q=multivitmin');
  assert.equal(apiRequestUrl('/api/search?q=multivitmin&_vercel_share=opaque'), '/api/search?q=multivitmin');
  assert.equal(apiRequestUrl('/api?__osudh_path=search&q=one&q=two&unknown=value&_vercel_share=opaque'), '/api/search?q=one&q=two&unknown=value');
});

test('Vercel API capture uses its destination query key, preserving strict search validation', () => {
  const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const rewrite = config.rewrites.find(rule => rule.destination.startsWith('/api?'));
  const capture = rewrite.source.match(/^\/api\/:([A-Za-z_][A-Za-z0-9_]*)\*$/)?.[1];
  assert.ok(capture);
  assert.equal(rewrite.destination, `/api?${capture}=:${capture}*`, 'a separate capture name would be appended by Vercel as an extra query parameter');
  const incoming = new URL(`http://localhost/api?${capture}=search&q=multivitmin`);
  const restored = new URL(apiRequestUrl(incoming.pathname + incoming.search), incoming.origin);
  assert.equal(restored.pathname, '/api/search');
  assert.equal(parseSearchParams(restored.searchParams).query, 'multivitmin');
  assert.throws(() => parseSearchParams(new URLSearchParams('q=one&q=two')), {status: 422});
  assert.throws(() => parseSearchParams(new URLSearchParams('q=one&path=search')), {status: 422});
});
