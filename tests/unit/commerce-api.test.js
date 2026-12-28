/**
 * Unit tests for scripts/commerce-api.js — getOrder and estimateShipping functions.
 *
 * Run with `npm run test:unit`. The setup file installs the fetch mock and
 * browser globals (localStorage) that commerce-api.js depends on.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  getOrder, estimateShipping, estimatePrice, estimateExpressCheckout, parsePreview,
  createOrder, patchPayPalSession, getPayPalSession, previewOrder, initiatePayment,
} from '../../scripts/commerce-api.js';
import { getSimulationStatus } from '../../scripts/simulate-date.js';
import {
  normalizeCouponCode, setAffiliateCode, getCouponRequestFields, setManualCoupon,
} from '../../scripts/commerce/coupon-state.js';
import { __setLocale, __resetScripts } from './mocks/scripts.mjs';

const API_ORIGIN = 'https://api.test.com/test-org/sites/test-site';

/** Build a JWT-shaped token whose payload carries the given `exp` (Unix secs). */
function makeJwt(expSec) {
  const payload = Buffer.from(JSON.stringify({ exp: expSec })).toString('base64url');
  return `eyJhbGciOiJIUzI1NiJ9.${payload}.sig`;
}
const FUTURE_JWT = makeJwt(Math.floor(Date.now() / 1000) + 3600);

/** Captured details from the most recent fetch() call. */
let lastUrl;
let lastInit;

/**
 * Installs a fetch mock that returns the given status and body.
 * Captures url/init for assertion.
 */
function mockFetch(status, body) {
  globalThis.__setFetchMock(async (url, init) => {
    lastUrl = url;
    lastInit = init;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      headers: { get: () => null },
    };
  });
}

beforeEach(() => {
  lastUrl = undefined;
  lastInit = undefined;
  globalThis.__resetTestState();
  __resetScripts();
});

// --- URL construction -------------------------------------------------------

test('getOrder: builds the correct URL from email and orderId', async () => {
  mockFetch(200, { order: { id: 'ord-1' } });
  await getOrder('user@example.com', 'ord-1');
  assert.equal(lastUrl, `${API_ORIGIN}/customers/user@example.com/orders/ord-1`);
});

test('getOrder: does not percent-encode @ in email', async () => {
  mockFetch(200, { order: {} });
  await getOrder('buyer@test.com', 'ord-2');
  assert.ok(lastUrl.includes('buyer@test.com'), 'URL should contain raw @ character');
  assert.ok(!lastUrl.includes('buyer%40test.com'), '@ must not be encoded as %40');
});

// --- HTTP method ------------------------------------------------------------

test('getOrder: uses GET method', async () => {
  mockFetch(200, { order: {} });
  await getOrder('user@example.com', 'ord-3');
  assert.equal(lastInit.method, 'GET');
});

// --- Response handling ------------------------------------------------------

test('getOrder: returns the full { order } payload on success', async () => {
  const order = {
    id: 'ord-abc',
    friendlyId: 'XYZ123',
    state: 'completed',
    customer: { email: 'user@example.com' },
  };
  mockFetch(200, { order });
  const result = await getOrder('user@example.com', 'ord-abc');
  assert.deepEqual(result, { order });
});

// --- Authentication ---------------------------------------------------------

test('getOrder: attaches Bearer token from localStorage when present', async () => {
  localStorage.setItem('auth_token', FUTURE_JWT);
  mockFetch(200, { order: {} });
  await getOrder('user@example.com', 'ord-4');
  assert.equal(lastInit.headers.Authorization, `Bearer ${FUTURE_JWT}`);
});

test('getOrder: omits Authorization header when the stored token is expired', async () => {
  localStorage.setItem('auth_token', makeJwt(Math.floor(Date.now() / 1000) - 3600));
  mockFetch(200, { order: {} });
  await getOrder('user@example.com', 'ord-4b');
  assert.equal(lastInit.headers.Authorization, undefined);
});

test('getOrder: omits Authorization header when no token in localStorage', async () => {
  mockFetch(200, { order: {} });
  await getOrder('user@example.com', 'ord-5');
  assert.equal(lastInit.headers.Authorization, undefined);
});

// --- Error handling ---------------------------------------------------------

test('getOrder: throws with status 404 when order is not found', async () => {
  mockFetch(404, { message: 'Not found' });
  await assert.rejects(
    () => getOrder('user@example.com', 'missing'),
    (err) => {
      assert.equal(err.status, 404);
      return true;
    },
  );
});

test('getOrder: throws with status 404 when email does not match order', async () => {
  mockFetch(404, { message: 'Not found' });
  await assert.rejects(
    () => getOrder('wrong@example.com', 'ord-6'),
    (err) => {
      assert.equal(err.status, 404);
      return true;
    },
  );
});

test('getOrder: throws with status 500 on server error', async () => {
  mockFetch(500, { message: 'Internal Server Error' });
  await assert.rejects(
    () => getOrder('user@example.com', 'ord-7'),
    (err) => {
      assert.equal(err.status, 500);
      return true;
    },
  );
});

// --- estimateShipping -------------------------------------------------------

test('estimateShipping: omits couponCode when not provided', async () => {
  mockFetch(200, { rates: [] });
  await estimateShipping('us', 'CA', []);
  const body = JSON.parse(lastInit.body);
  assert.ok(!Object.prototype.hasOwnProperty.call(body, 'couponCode'), 'couponCode should be absent');
});

test('estimateShipping: includes couponCode in request body when provided', async () => {
  mockFetch(200, { rates: [] });
  await estimateShipping('us', 'CA', [], 'FREESHIP');
  const body = JSON.parse(lastInit.body);
  assert.equal(body.couponCode, 'FREESHIP');
});

test('estimateShipping: includes couponSource when provided with couponCode', async () => {
  mockFetch(200, { rates: [] });
  await estimateShipping('us', 'CA', [], 'IDME10', 'auto');
  const body = JSON.parse(lastInit.body);
  assert.equal(body.couponCode, 'IDME10');
  assert.equal(body.couponSource, 'auto');
});

test('estimateShipping: sends correct country, shipping, and items', async () => {
  const items = [{ sku: 'abc', quantity: 1, price: { final: '50.00' } }];
  mockFetch(200, { rates: [] });
  await estimateShipping('ca', 'ON', items);
  const body = JSON.parse(lastInit.body);
  assert.equal(body.country, 'ca');
  assert.deepEqual(body.shipping, { country: 'ca', state: 'ON' });
  assert.deepEqual(body.items, items);
});

test('estimateShipping: returns rates array from response', async () => {
  const rates = [
    { id: '1', type: 'standard', rate: '0.00', label: 'Standard' },
    { id: '2', type: 'priority', rate: '25.00', label: 'Priority' },
  ];
  mockFetch(200, { rates });
  const result = await estimateShipping('us', 'NY', []);
  assert.deepEqual(result.rates, rates);
});

test('estimateShipping: sends BCP-47 locale from the store view', async () => {
  __setLocale({ locale: 'ca', language: 'fr_ca' });
  mockFetch(200, { rates: [] });
  await estimateShipping('ca', 'QC', []);
  const body = JSON.parse(lastInit.body);
  assert.equal(body.locale, 'fr-CA');
});

test('estimateShipping: defaults locale to en-US', async () => {
  mockFetch(200, { rates: [] });
  await estimateShipping('us', 'CA', []);
  const body = JSON.parse(lastInit.body);
  assert.equal(body.locale, 'en-US');
});

test('estimateExpressCheckout: sends locale and order shape', async () => {
  __setLocale({ locale: 'ca', language: 'fr_ca' });
  const items = [{ sku: 'abc', quantity: 1, price: { final: '50.00' } }];
  mockFetch(200, { subtotal: '50.00', shippingMethods: [] });
  await estimateExpressCheckout('ca', 'QC', 'H2X 1Y4', items);
  assert.equal(lastUrl, `${API_ORIGIN}/estimate/order`);
  const body = JSON.parse(lastInit.body);
  assert.equal(body.locale, 'fr-CA');
  assert.equal(body.country, 'ca');
  assert.deepEqual(body.shipping, { country: 'ca', state: 'QC', zip: 'H2X 1Y4' });
  assert.deepEqual(body.items, items);
});

test('estimateExpressCheckout: includes optional checkout context fields', async () => {
  const items = [{ sku: 'abc', quantity: 1, price: { final: '50.00' } }];
  mockFetch(200, { subtotal: '50.00', shippingMethods: [] });
  await estimateExpressCheckout('us', 'MN', '55441', items, {
    paymentMethod: 'apple-pay',
    checkoutFlow: 'express',
    entryPoint: 'cart',
  });

  const body = JSON.parse(lastInit.body);
  assert.equal(body.paymentMethod, 'apple-pay');
  assert.equal(body.checkoutFlow, 'express');
  assert.equal(body.entryPoint, 'cart');
});

test('estimatePrice: includes couponSource when provided with couponCode', async () => {
  mockFetch(200, { discounts: [], orderDiscountTotal: 0 });
  await estimatePrice('us', [], 'IDME10', 'auto');
  const body = JSON.parse(lastInit.body);
  assert.equal(lastUrl, `${API_ORIGIN}/estimate/price`);
  assert.equal(body.couponCode, 'IDME10');
  assert.equal(body.couponSource, 'auto');
});

// --- coupon code normalization ----------------------------------------------

test('normalizeCouponCode: uppercases the code', () => {
  assert.equal(normalizeCouponCode('save10'), 'SAVE10');
});

test('normalizeCouponCode: replaces legacy special chars with underscore', () => {
  assert.equal(normalizeCouponCode('SAVE*10#'), 'SAVE_10_');
});

test('normalizeCouponCode: preserves the accepted charset A-Z 0-9 - _ +', () => {
  assert.equal(normalizeCouponCode('SUMMER-2024_A+B'), 'SUMMER-2024_A+B');
});

test('normalizeCouponCode: keeps a shopper-entered + rather than mapping it to _', () => {
  assert.equal(normalizeCouponCode('deal+5'), 'DEAL+5');
});

test('normalizeCouponCode: coerces non-string input', () => {
  assert.equal(normalizeCouponCode(12345), '12345');
});

test('post: normalizes couponCode to the API charset before sending', async () => {
  mockFetch(200, { discounts: [], orderDiscountTotal: 0 });
  await estimatePrice('us', [], 'Save*10#');
  const body = JSON.parse(lastInit.body);
  assert.equal(body.couponCode, 'SAVE_10_');
});

test('post: sends a shopper-entered + through unchanged', async () => {
  mockFetch(200, { rates: [] });
  await estimateShipping('us', 'CA', [], 'free+ship');
  const body = JSON.parse(lastInit.body);
  assert.equal(body.couponCode, 'FREE+SHIP');
});

test('post: normalizes every code in a multi-coupon array', async () => {
  mockFetch(200, { discounts: [], orderDiscountTotal: 0, couponStatus: [] });
  await estimatePrice('us', [], ['save*10', 'idme20'], ['manual', 'auto']);
  const body = JSON.parse(lastInit.body);
  assert.deepEqual(body.couponCode, ['SAVE_10', 'IDME20']);
  assert.deepEqual(body.couponSource, ['manual', 'auto']);
});

test('post: does not mutate the caller-supplied coupon code', async () => {
  mockFetch(200, { subtotal: '0.00', shippingMethods: [] });
  const context = { couponCode: 'save*10' };
  await estimateExpressCheckout('us', 'MN', '55441', [], context);
  assert.equal(context.couponCode, 'save*10', 'original body should be untouched');
  const body = JSON.parse(lastInit.body);
  assert.equal(body.couponCode, 'SAVE_10');
});

test('parsePreview: returns zero shipping when a cart rule grants free shipping', () => {
  const preview = {
    subtotal: '379.95',
    taxAmount: '37.09',
    shippingMethod: { rate: '12.63' },
    discounts: [{ id: 'us-free-shipping', freeShipping: true, source: 'pricing_rule' }],
    total: '417.04',
  };
  assert.equal(parsePreview(preview, 379.95).shippingRate, 0);
});

test('parsePreview: preserves the quoted shipping rate without free shipping', () => {
  const preview = {
    shippingMethod: { rate: '12.63' },
    discounts: [{ id: 'save-10', amount: 10 }],
  };
  assert.equal(parsePreview(preview, 379.95).shippingRate, '12.63');
});

// --- createOrder affiliate code ---------------------------------------------

test('createOrder: sends the affiliate code in custom data', async () => {
  localStorage.setItem('auth_token', FUTURE_JWT);
  setAffiliateCode('06-affiliate');
  mockFetch(200, { order: {} });
  await createOrder({ items: [], couponCode: '06-affiliate' });
  const body = JSON.parse(lastInit.body);
  assert.equal(body.custom.affiliateCode, '06-AFFILIATE');
  assert.equal(body.custom.affiliateCode, body.couponCode);
});

test('createOrder: sends the affiliate code when no coupon is on the order', async () => {
  localStorage.setItem('auth_token', FUTURE_JWT);
  setAffiliateCode('06-AFFILIATE');
  mockFetch(200, { order: {} });
  await createOrder({ items: [], custom: { existing: 'value' } });
  const body = JSON.parse(lastInit.body);
  assert.ok(!('couponCode' in body));
  assert.deepEqual(body.custom, { existing: 'value', affiliateCode: '06-AFFILIATE' });
});

test('createOrder: preserves affiliate attribution alongside two manual coupons', async () => {
  localStorage.setItem('auth_token', FUTURE_JWT);
  setAffiliateCode('06-affiliate');
  setManualCoupon('MANUAL-FIRST');
  setManualCoupon('MANUAL-SECOND');
  mockFetch(200, { order: {} });
  await createOrder({ items: [], ...getCouponRequestFields(), custom: { existing: 'value' } });
  const body = JSON.parse(lastInit.body);
  assert.deepEqual(body.couponCode, ['MANUAL-FIRST', 'MANUAL-SECOND', '06-AFFILIATE']);
  assert.deepEqual(body.couponSource, ['manual', 'manual', 'auto']);
  assert.deepEqual(body.custom, { existing: 'value', affiliateCode: '06-AFFILIATE' });
});

test('createOrder: omits custom data when there is no affiliate code', async () => {
  localStorage.setItem('auth_token', FUTURE_JWT);
  mockFetch(200, { order: {} });
  const orderBody = { items: [] };
  await createOrder(orderBody);
  assert.ok(!('custom' in JSON.parse(lastInit.body)));
  assert.deepEqual(orderBody, { items: [] });
});

// --- PayPal session capability (HCA-01) ---------------------------------------

test('patchPayPalSession: sends x-paypal-session when a token is given', async () => {
  mockFetch(200, { ok: true });
  await patchPayPalSession('PP-1', { type: 'option' }, 'cap-1');
  assert.equal(lastInit.method, 'PATCH');
  assert.equal(lastInit.headers['x-paypal-session'], 'cap-1');
  assert.equal(lastInit.headers['Content-Type'], 'application/json');
});

test('patchPayPalSession: omits x-paypal-session without a token', async () => {
  mockFetch(200, { ok: true });
  await patchPayPalSession('PP-1', { type: 'option' });
  assert.equal('x-paypal-session' in lastInit.headers, false);
});

test('getPayPalSession: sends x-paypal-session and keeps the token out of the URL', async () => {
  mockFetch(200, { payer: {} });
  await getPayPalSession('PP-1', 'us', 'en_us', 'cap-1');
  assert.equal(lastInit.method, 'GET');
  assert.equal(lastInit.headers['x-paypal-session'], 'cap-1');
  assert.ok(!lastUrl.includes('cap-1'));
  assert.ok(lastUrl.includes('country=us'));
});

test('getPayPalSession: omits x-paypal-session without a token', async () => {
  mockFetch(200, { payer: {} });
  await getPayPalSession('PP-1', 'us', 'en_us');
  assert.equal('x-paypal-session' in lastInit.headers, false);
});

test('createOrder: sends a lone affiliate coupon as an array with the affiliate code', async () => {
  localStorage.setItem('auth_token', FUTURE_JWT);
  setAffiliateCode('06-AFFILIATE');
  mockFetch(200, { order: {} });
  await createOrder({ items: [], ...getCouponRequestFields() });
  const body = JSON.parse(lastInit.body);
  assert.deepEqual(body.couponCode, ['06-AFFILIATE']);
  assert.deepEqual(body.couponSource, ['auto']);
  assert.equal(body.custom.affiliateCode, '06-AFFILIATE');
});

// --- simulated date ------------------------------------------------------------

const SIMULATED = '2030-12-01T14:00:00.000Z';
const SIMULATED_QUERY = `simulateDate=${encodeURIComponent(SIMULATED)}`;

function simulate(hostname = 'main--site--org.aem.page') {
  globalThis.location = { hostname, search: '' };
  localStorage.setItem('vitamix.now', SIMULATED);
}

async function urlOf(call) {
  await call();
  return lastUrl;
}

/** URLs of the calls, made one after another. */
async function urlsOf(calls) {
  const urls = [];
  await calls.reduce((prev, [, call]) => prev.then(async () => {
    urls.push(await urlOf(call));
  }), Promise.resolve());
  return urls;
}

const pricingCalls = [
  ['estimateShipping', () => estimateShipping('us', 'CA', [])],
  ['estimatePrice', () => estimatePrice('us', [])],
  ['estimateExpressCheckout', () => estimateExpressCheckout('us', 'MN', '55441', [])],
  ['previewOrder', () => previewOrder({ items: [] })],
];

test('simulated date: sent on estimates and order preview', async () => {
  simulate();
  mockFetch(200, { simulatedAt: SIMULATED });
  const paths = ['/estimate/shipping', '/estimate/price', '/estimate/order', '/orders/preview'];
  assert.deepEqual(
    await urlsOf(pricingCalls),
    paths.map((path) => `${API_ORIGIN}${path}?${SIMULATED_QUERY}`),
  );
  assert.equal(getSimulationStatus(), true);
});

test('simulated date: a response without simulatedAt is flagged', async () => {
  simulate();
  mockFetch(200, { subtotal: 1 });
  await estimatePrice('us', []);
  assert.equal(getSimulationStatus(), false);
});

test('simulated date: never sent on order create, payments or other calls', async () => {
  simulate();
  mockFetch(200, { order: { id: 'o1' } });
  assert.equal(await urlOf(() => createOrder({ items: [] })), `${API_ORIGIN}/orders`);
  assert.equal(
    await urlOf(() => initiatePayment('o1', 'k1')),
    `${API_ORIGIN}/orders/o1/payments`,
  );
  assert.equal(
    await urlOf(() => getOrder('a@example.com', 'o1')),
    `${API_ORIGIN}/customers/a@example.com/orders/o1`,
  );
});

test('simulated date: not sent without a date or on production hosts', async () => {
  globalThis.location = { hostname: 'localhost', search: '' };
  mockFetch(200, {});
  assert.equal(await urlOf(() => estimatePrice('us', [])), `${API_ORIGIN}/estimate/price`);
  simulate('www.vitamix.com');
  localStorage.setItem('vitamix.now', SIMULATED);
  globalThis.location.search = `?${SIMULATED_QUERY}`;
  (await urlsOf(pricingCalls)).forEach((url) => assert.ok(!url.includes('simulateDate'), url));
});
