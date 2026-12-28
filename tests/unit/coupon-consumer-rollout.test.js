import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import cart from '../../scripts/cart.js';
import { setManualCoupon, setCoupons, getCoupons, getCouponRequestFields, clearCoupons, clearAffiliateCode, setAffiliateCode, updateAffiliateStatus, removeCoupon } from '../../scripts/commerce/coupon-state.js';
import { __setMetadata } from './mocks/aem.mjs';

globalThis.window.location = new URL('https://example.com/us/en_us/order/cart');
const { default: decorateCart } = await import('../../blocks/cart-summary/cart-summary.js');
const { default: decorateOrder } = await import('../../blocks/order-summary/order-summary.js');

function element() {
  const parts = new Map();
  const listeners = new Map();
  let text = '';
  return {
    children: [],
    hidden: false,
    value: '',
    className: '',
    classList: { add() {}, remove() {} },
    get textContent() { return text + this.children.map((child) => child.textContent || '').join(''); },
    set textContent(value) { text = String(value); this.children = []; },
    set innerHTML(value) { this.textContent = value; },
    get childElementCount() { return this.children.length; },
    append(...children) { this.children.push(...children); },
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren(...children) { this.textContent = ''; this.append(...children); },
    setAttribute() {},
    insertAdjacentElement() {},
    closest() { return null; },
    querySelector(selector) {
      if (selector === 'a' || selector === '.order-summary-toggle') return null;
      if (!parts.has(selector)) parts.set(selector, element());
      return parts.get(selector);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    emit(type, detail) {
      listeners.get(type)?.forEach((fn) => fn({ type, detail }));
    },
  };
}

let events;
let requests;
let response;

beforeEach(() => {
  globalThis.__resetTestState();
  clearCoupons();
  clearAffiliateCode();
  globalThis.HTMLElement = class HTMLElement {};
  cart.clear();
  __setMetadata({ 'disabled-providers': 'apple-pay,google-pay,paypal' });
  const eventTarget = element();
  document.createElement = element;
  document.addEventListener = eventTarget.addEventListener;
  document.querySelectorAll = () => [];
  document.getElementById = () => ({});
  events = eventTarget;
  document.dispatchEvent = (e) => { events.emit(e.type, e.detail); return true; };
  requests = [];
  globalThis.__setFetchMock(async (url, init) => {
    assert.ok(url.endsWith('/estimate/price'), `Unexpected request: ${url}`);
    requests.push(JSON.parse(init.body));
    return { ok: true, json: async () => response };
  });
});

function seedCart(price = '200.00', coupon = 'SAVE') {
  cart.addItem({
    sku: 'test-sku', name: 'Test Product', path: '/products/test-product', quantity: 1, price,
  });
  if (coupon) setManualCoupon(coupon);
}

test('verification stays available for a rejected affiliate and hides for a verified coupon', async () => {
  const { syncIDMeVisibility } = await import('../../scripts/commerce/idme.js');
  const verify = { hidden: true };
  document.querySelectorAll = () => [verify];
  setAffiliateCode('PARTNER');
  updateAffiliateStatus([{ code: 'PARTNER', status: 'rejected_invalid' }]);
  syncIDMeVisibility();
  assert.equal(verify.hidden, false);
  setCoupons([{ code: 'VERIFIED', source: 'auto' }]);
  syncIDMeVisibility();
  assert.equal(verify.hidden, true);
});

[['cart-summary', decorateCart], ['order-summary', decorateOrder]].forEach(([prefix, decorate]) => {
  const mount = async () => {
    const block = element();
    await decorate(block);
    await setImmediate();
    return block;
  };

  test(`${prefix}: seeded manual pair renders removable pills and ordered estimate fields`, async () => {
    seedCart('200.00', '');
    setCoupons([{ code: 'FIRST', source: 'manual' }, { code: 'SECOND', source: 'manual' }]);
    response = { subtotal: 200, discounts: [] };
    const block = await mount();
    const fields = getCouponRequestFields();
    assert.deepEqual(requests[0].couponCode, fields.couponCode);
    assert.deepEqual(requests[0].couponSource, fields.couponSource);
    const pills = block.querySelector('.coupon-pills').children;
    assert.equal(pills.length, 2);
    pills.forEach((pill) => assert.equal(pill.children[1].className, 'coupon-pill-remove'));
  });

  test(`${prefix}: invalid validation leaves a seeded manual pair intact`, async () => {
    seedCart('200.00', '');
    setCoupons([{ code: 'FIRST', source: 'manual' }, { code: 'SECOND', source: 'manual' }]);
    response = { subtotal: 200, discounts: [] };
    const block = await mount();
    const before = getCouponRequestFields();
    globalThis.__setFetchMock(async () => ({
      ok: true,
      json: async () => ({ couponStatus: [{ code: 'BAD', status: 'rejected_invalid' }] }),
    }));
    block.querySelector('.discount-input').value = 'BAD';
    block.querySelector('.discount-apply').emit('click');
    await setImmediate();
    assert.deepEqual(getCouponRequestFields(), before);
    assert.equal(block.querySelector(`.${prefix}-coupon-error`).hidden, false);
  });

  test(`${prefix}: valid input from an empty state clears the input and renders a pill`, async () => {
    seedCart('200.00', '');
    response = { subtotal: 200, discounts: [] };
    const block = await mount();
    const input = block.querySelector('.discount-input');
    input.value = 'SAVE';
    block.querySelector('.discount-apply').emit('click');
    await setImmediate();
    assert.equal(input.value, '');
    assert.equal(getCoupons().some((entry) => entry.code === 'SAVE'), true);
    assert.equal(block.querySelector('.coupon-pills').children.length, 1);
  });

  test(`${prefix}: affiliate beside a manual pair is code-only without a discount or notice`, async () => {
    seedCart('200.00', '');
    setCoupons([{ code: 'FIRST', source: 'manual' }, { code: 'SECOND', source: 'manual' }]);
    setAffiliateCode('PARTNER');
    updateAffiliateStatus([{ code: 'PARTNER', status: 'rejected_invalid' }]);
    response = {
      subtotal: 200,
      discounts: [],
      couponStatus: [{ code: 'PARTNER', status: 'rejected_invalid' }],
    };
    const block = await mount();
    assert.doesNotMatch(block.querySelector(`.${prefix}-discounts`).textContent, /PARTNER/);
    const pills = block.querySelector('.coupon-pills').children;
    const affiliate = pills.find((pill) => pill.children[0].textContent === 'PARTNER');
    assert.ok(affiliate);
    assert.equal(affiliate.children.length, 1);
    assert.equal(affiliate.textContent, 'PARTNER');
  });

  test(`${prefix}: an affiliate overridden by an applied code has no pill or notice`, async () => {
    seedCart('200.00', 'CORP-1');
    setAffiliateCode('AFFIL-1');
    response = {
      subtotal: 200,
      discounts: [{
        id: 'coupon:CORP-1', source: 'coupon', amount: '20.00',
      }],
      couponStatus: [
        { code: 'CORP-1', status: 'applied' },
        { code: 'AFFIL-1', status: 'rejected_invalid' },
      ],
    };
    const block = await mount();
    assert.deepEqual(requests[0].couponCode, ['CORP-1', 'AFFIL-1']);
    const pills = block.querySelector('.coupon-pills').children;
    assert.deepEqual(pills.map((pill) => pill.children[0].textContent), ['CORP-1']);
    assert.doesNotMatch(block.querySelector('.coupon-status').textContent, /AFFIL-1/);
    assert.doesNotMatch(block.querySelector(`.${prefix}-discounts`).textContent, /AFFIL-1/);
  });

  test(`${prefix}: editing input invalidates pending validation`, async () => {
    seedCart();
    response = { subtotal: 200, discounts: [] };
    const block = await mount();
    let finish;
    globalThis.__setFetchMock(() => new Promise((resolve) => { finish = resolve; }));
    const input = block.querySelector('.discount-input');
    input.value = 'NEW';
    block.querySelector('.discount-apply').emit('click');
    await setImmediate();
    input.value = 'EDITED';
    input.emit('input');
    finish({ ok: true, json: async () => response });
    await setImmediate();
    assert.equal(getCoupons().some((entry) => entry.code === 'NEW'), false);
    assert.equal(input.value, 'EDITED');
  });

  test(`${prefix}: removing a seeded manual preserves the other pill and request alignment`, async () => {
    seedCart('200.00', '');
    setCoupons([{ code: 'FIRST', source: 'manual' }, { code: 'SECOND', source: 'manual' }]);
    response = { subtotal: 200, discounts: [] };
    const block = await mount();
    removeCoupon('FIRST');
    events.emit('checkout:coupon-apply');
    await setImmediate();
    assert.deepEqual(requests.at(-1).couponCode, getCouponRequestFields().couponCode);
    const pills = block.querySelector('.coupon-pills').children;
    assert.equal(pills.length, 1);
    assert.equal(pills[0].children[0].textContent, 'SECOND');
  });
});
