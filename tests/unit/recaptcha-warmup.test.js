/**
 * Checkout and the cart summary warm up the reCAPTCHA SDK for guests and
 * signed-in shoppers. What a warm-up does is tested in recaptcha.test.js.
 *
 * Run with `npm run test:unit`.
 */
import { register } from 'node:module';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { __setMetadata } from './mocks/aem.mjs';

register('./recaptcha-warm-loader.mjs', import.meta.url);

globalThis.window.location = new URL('https://example.com/us/en_us/order/checkout');

const { default: cart } = await import('../../scripts/cart.js');
const { isLoggedIn } = await import('../../scripts/auth-api.js');
const { default: decorateCheckout } = await import('../../blocks/checkout/checkout.js');
const { default: decorateCartSummary } = await import('../../blocks/cart-summary/cart-summary.js');
const { __getWarmCalls, __resetWarmCalls } = await import('./mocks/recaptcha-warm.mjs');

function element() {
  const parts = new Map();
  return {
    children: [],
    dataset: {},
    elements: {},
    style: {},
    hidden: false,
    id: '',
    name: '',
    value: '',
    className: '',
    textContent: '',
    innerHTML: '',
    classList: {
      add() {}, remove() {}, toggle() {}, contains: () => false,
    },
    append(...nodes) { this.children.push(...nodes); },
    appendChild(node) { this.children.push(node); return node; },
    replaceChildren() {},
    insertAdjacentElement() {},
    insertBefore() {},
    prepend() {},
    before() {},
    after() {},
    checkValidity: () => false,
    focus() {},
    remove() {},
    removeAttribute() {},
    getAttribute: () => null,
    contains: () => false,
    get parentElement() { return element(); },
    get parentNode() { return element(); },
    setAttribute() {},
    addEventListener() {},
    closest: () => null,
    querySelectorAll: () => [],
    querySelector(selector) {
      if (!parts.has(selector)) parts.set(selector, element());
      return parts.get(selector);
    },
  };
}

function signIn() {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const payload = Buffer.from(JSON.stringify({ exp })).toString('base64url');
  localStorage.setItem('auth_token', `eyJhbGciOiJIUzI1NiJ9.${payload}.sig`);
}

beforeEach(() => {
  globalThis.__resetTestState();
  __resetWarmCalls();
  __setMetadata({});
  globalThis.HTMLElement = function HTMLElement() {};
  globalThis.FormData = function FormData() { this.get = () => null; };
  // Makes Apple Pay available, so the cart summary renders an express button
  globalThis.window.ApplePaySession = { canMakePayments: () => true };
  globalThis.window.addEventListener = () => {};
  document.createElement = element;
  document.addEventListener = () => {};
  document.dispatchEvent = () => true;
  document.querySelector = () => null;
  document.querySelectorAll = () => [];
  document.getElementById = element;
  globalThis.__setFetchMock(async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => ({ subtotal: 200, discounts: [] }),
  }));
  cart.clear();
  cart.addItem({
    sku: 'test-sku', name: 'Test Product', path: '/products/test-product', quantity: 1, price: '200.00',
  });
});

[['checkout', decorateCheckout], ['cart-summary', decorateCartSummary]].forEach(([name, decorate]) => {
  [false, true].forEach((signedIn) => {
    test(`${name}: warms up reCAPTCHA (${signedIn ? 'signed in' : 'guest'})`, async () => {
      if (signedIn) signIn();
      assert.equal(isLoggedIn(), signedIn);

      await decorate(element());

      assert.equal(__getWarmCalls(), 1);
    });
  });
});
