/**
 * Unit tests for scripts/api-fetch.js — one retry on a network failure, then
 * the unreachable notice — and its use by the Commerce API helpers.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { apiFetch, API_UNREACHABLE_EVENT } from '../../scripts/api-fetch.js';
import { createOrder, estimateShipping } from '../../scripts/commerce-api.js';
import { authFetch, setToken } from '../../scripts/auth-api.js';

beforeEach(() => {
  globalThis.__resetTestState();
});

const unreachableEvents = () => globalThis.__events.filter((e) => e.type === API_UNREACHABLE_EVENT);
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});

test('returns the response without retrying when the first attempt succeeds', async () => {
  let calls = 0;
  globalThis.__setFetchMock(async () => { calls += 1; return json({ ok: true }); });
  const resp = await apiFetch('https://api.example.com/x');
  assert.equal(resp.status, 200);
  assert.equal(calls, 1);
  assert.equal(unreachableEvents().length, 0);
});

test('retries once after a network failure and returns the retry response', async () => {
  let calls = 0;
  globalThis.__setFetchMock(async () => {
    calls += 1;
    if (calls === 1) throw new TypeError('Failed to fetch');
    return json({ ok: true });
  });
  const resp = await apiFetch('https://api.example.com/x', { method: 'POST', body: '{}' });
  assert.equal(resp.status, 200);
  assert.equal(calls, 2);
  assert.equal(unreachableEvents().length, 0);
});

test('rethrows and signals unreachable when the retry also fails', async () => {
  let calls = 0;
  globalThis.__setFetchMock(async () => { calls += 1; throw new TypeError('Failed to fetch'); });
  await assert.rejects(apiFetch('https://api.example.com/x'), TypeError);
  assert.equal(calls, 2);
  assert.equal(unreachableEvents().length, 1);
});

test('does not retry with retry: false but still signals unreachable', async () => {
  let calls = 0;
  globalThis.__setFetchMock(async () => { calls += 1; throw new TypeError('Load failed'); });
  await assert.rejects(apiFetch('https://api.example.com/x', {}, { retry: false }), TypeError);
  assert.equal(calls, 1);
  assert.equal(unreachableEvents().length, 1);
});

test('does not retry HTTP error responses', async () => {
  let calls = 0;
  globalThis.__setFetchMock(async () => { calls += 1; return json({ message: 'nope' }, 503); });
  const resp = await apiFetch('https://api.example.com/x');
  assert.equal(resp.status, 503);
  assert.equal(calls, 1);
  assert.equal(unreachableEvents().length, 0);
});

test('does not retry aborts or timeouts', async () => {
  let calls = 0;
  globalThis.__setFetchMock(async () => {
    calls += 1;
    throw new DOMException('The operation timed out.', 'TimeoutError');
  });
  await assert.rejects(apiFetch('https://api.example.com/x'), { name: 'TimeoutError' });
  assert.equal(calls, 1);

  const controller = new AbortController();
  controller.abort();
  calls = 0;
  globalThis.__setFetchMock(async () => { calls += 1; throw new TypeError('Failed to fetch'); });
  await assert.rejects(apiFetch('https://api.example.com/x', { signal: controller.signal }), TypeError);
  assert.equal(calls, 1);
  assert.equal(unreachableEvents().length, 0);
});

test('uses the supplied fetch implementation', async () => {
  let calls = 0;
  const fetchFn = async () => { calls += 1; return json({}); };
  globalThis.__setFetchMock(async () => { throw new Error('global fetch should not be used'); });
  await apiFetch('https://api.example.com/x', {}, { fetchFn });
  assert.equal(calls, 1);
});

test('Commerce API estimates are retried once on a network failure', async () => {
  const urls = [];
  globalThis.__setFetchMock(async (url) => {
    urls.push(String(url));
    if (urls.length === 1) throw new TypeError('Failed to fetch');
    return json({ rates: [] });
  });
  const result = await estimateShipping('us', 'CA', []);
  assert.deepEqual(result, { rates: [] });
  assert.equal(urls.filter((u) => u.endsWith('/estimate/shipping')).length, 2);
});

test('Commerce API order creation is never sent twice', async () => {
  const urls = [];
  globalThis.__setFetchMock(async (url) => {
    urls.push(String(url));
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(createOrder({ items: [] }), TypeError);
  assert.equal(urls.filter((u) => u.endsWith('/orders')).length, 1);
  assert.equal(unreachableEvents().length, 1);
});

test('authFetch retries reads but never sends a POST twice', async () => {
  const claims = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
  setToken(`eyJhbGciOiJIUzI1NiJ9.${claims}.sig`);
  const calls = [];
  globalThis.__setFetchMock(async (url, init) => {
    calls.push(init?.method || 'GET');
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(authFetch('https://api.example.com/customers/a/addresses', { method: 'POST', body: '{}' }), TypeError);
  assert.deepEqual(calls, ['POST']);

  calls.length = 0;
  await assert.rejects(authFetch('https://api.example.com/customers/a/addresses'), TypeError);
  assert.deepEqual(calls, ['GET', 'GET']);
});

const PRIMARY = 'https://api.adobecommerce.live/org/sites/site';
const ALTERNATE = 'https://api-prod.adobecommerce.live/org/sites/site';

test('retries the production API on the alternate host, then prefers it', async () => {
  const urls = [];
  globalThis.__setFetchMock(async (url) => {
    urls.push(String(url));
    if (String(url).startsWith(PRIMARY)) throw new TypeError('Failed to fetch');
    return json({ ok: true });
  });
  const resp = await apiFetch(`${PRIMARY}/estimate/price?x=1`, { method: 'POST', body: '{}' });
  assert.equal(resp.status, 200);
  assert.deepEqual(urls, [`${PRIMARY}/estimate/price?x=1`, `${ALTERNATE}/estimate/price?x=1`]);
  assert.equal(unreachableEvents().length, 0);

  // Later calls, including ones that are never retried, start on the alternate host.
  urls.length = 0;
  await apiFetch(new URL(`${PRIMARY}/orders`), { method: 'POST' }, { retry: false });
  assert.deepEqual(urls, [`${ALTERNATE}/orders`]);
});

test('falls back to the original host when the preferred alternate fails', async () => {
  const urls = [];
  // Still preferring the alternate from the previous test.
  globalThis.__setFetchMock(async (url) => {
    urls.push(String(url));
    if (String(url).startsWith(ALTERNATE)) throw new TypeError('Failed to fetch');
    return json({ ok: true });
  });
  await apiFetch(`${PRIMARY}/customers`);
  assert.deepEqual(urls, [`${ALTERNATE}/customers`, `${PRIMARY}/customers`]);

  urls.length = 0;
  await apiFetch(`${PRIMARY}/customers`);
  assert.deepEqual(urls, [`${PRIMARY}/customers`]);
});

test('signals unreachable when both hosts fail', async () => {
  const urls = [];
  globalThis.__setFetchMock(async (url) => { urls.push(String(url)); throw new TypeError('Load failed'); });
  await assert.rejects(apiFetch(`${PRIMARY}/auth/login`, { method: 'POST' }), TypeError);
  assert.deepEqual(urls, [`${PRIMARY}/auth/login`, `${ALTERNATE}/auth/login`]);
  assert.equal(unreachableEvents().length, 1);
});

test('other hosts retry on the same URL', async () => {
  const urls = [];
  globalThis.__setFetchMock(async (url) => {
    urls.push(String(url));
    if (urls.length === 1) throw new TypeError('Failed to fetch');
    return json({});
  });
  await apiFetch('https://api-stage.adobecommerce.live/org/sites/site/estimate/price');
  assert.deepEqual(urls, [
    'https://api-stage.adobecommerce.live/org/sites/site/estimate/price',
    'https://api-stage.adobecommerce.live/org/sites/site/estimate/price',
  ]);
});
