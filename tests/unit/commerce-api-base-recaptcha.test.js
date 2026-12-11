/**
 * scripts/commerce-api.js must link and mint tokens against a browser-cached
 * base `recaptcha.js`, which lacks `mintRecaptchaTokenDetailed` and the mint
 * timeout constants, for up to two hours after a deployment.
 *
 * Run with `npm run test:unit`.
 */
import { register } from 'node:module';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { __resetScripts } from './mocks/scripts.mjs';

register('./recaptcha-base-loader.mjs', import.meta.url);

const { previewOrder, createOrder } = await import('../../scripts/commerce-api.js');
const { __resetBaseRecaptcha, mintCalls } = await import('./mocks/recaptcha-base.mjs');

let apiCalls;

/** @param {Array<{status: number, body: Object}>} responses */
function mockApi(responses) {
  const queue = [...responses];
  apiCalls = [];
  globalThis.__setFetchMock(async (url, init) => {
    if (String(url).includes('/operations-log')) {
      return { ok: true, status: 200, json: async () => ({}) };
    }
    apiCalls.push({ url, headers: { ...init.headers } });
    const { status, body } = queue.shift() ?? { status: 500, body: {} };
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      headers: { get: (name) => (name === 'x-error-code' && body?.code) || null },
    };
  });
}

beforeEach(() => {
  globalThis.__resetTestState();
  __resetScripts();
});

test('base recaptcha.js: mints with the action only and sends the token', async () => {
  __resetBaseRecaptcha(['base-tok']);
  mockApi([{ status: 200, body: { total: '10.00' } }]);

  const result = await previewOrder({ items: [] });

  assert.deepEqual(result, { total: '10.00' });
  assert.deepEqual(mintCalls, [['orders_preview']], 'base signature treats a 2nd argument as the site key');
  assert.equal(apiCalls[0].headers['X-Recaptcha-Token'], 'base-tok');
});

test('base recaptcha.js: still retries once with a fresh token', async () => {
  __resetBaseRecaptcha(['tok-1', 'tok-2']);
  mockApi([
    {
      status: 403,
      body: { code: 'ADOBE_COMMERCE_RECAPTCHA_FAILED', details: { reason: 'invalid' } },
    },
    { status: 200, body: { order: { id: 'o-1' } } },
  ]);

  const result = await createOrder({ items: [] });

  assert.deepEqual(result, { order: { id: 'o-1' } });
  assert.deepEqual(mintCalls, [['orders_create'], ['orders_create']]);
  assert.equal(apiCalls[1].headers['X-Recaptcha-Token'], 'tok-2');
});
