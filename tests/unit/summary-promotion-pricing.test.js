import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import cart from '../../scripts/cart.js';
import {
  setManualCoupon, getCouponRequestFields, removeCoupon, setAffiliateCode,
  updateAffiliateStatus, getCoupons, getAutoCoupons, clearCoupons, clearAffiliateCode,
} from '../../scripts/commerce/coupon-state.js';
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
  document.dispatchEvent = () => true;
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

const promotion = (amount = 40) => ({
  id: 'test-promo', name: 'Test promotion', source: 'promotion', amount,
});
const coupon = (amount = 30) => ({
  id: 'coupon:SAVE', name: 'Test coupon', source: 'coupon', amount,
});

[['cart-summary', decorateCart], ['order-summary', decorateOrder]].forEach(([prefix, decorate]) => {
  const mount = async () => {
    const block = element();
    await decorate(block);
    await setImmediate();
    return {
      block,
      subtotal: block.querySelector(`.${prefix}-subtotal`),
      total: block.querySelector(`.${prefix}-grand-total`),
      discounts: block.querySelector(`.${prefix}-discounts`),
    };
  };

  test(`${prefix}: successful input appends a pill and clears the input`, async () => {
    seedCart();
    response = { subtotal: 200, discounts: [] };
    const { block } = await mount();
    const input = block.querySelector('.discount-input');
    input.value = 'SECOND';
    block.querySelector('.discount-apply').emit('click');
    await setImmediate();
    assert.equal(input.value, '');
    assert.deepEqual(getCouponRequestFields().couponCode, ['SAVE', 'SECOND']);
    events.emit('checkout:coupon-apply');
    const pillList = block.querySelector('.coupon-pills');
    assert.equal(pillList.children.length, 2);
    assert.equal(pillList.children[0].children[1].className, 'coupon-pill-remove');
  });

  test(`${prefix}: affiliate beside two manual codes is a third input without an eligibility notice`, async () => {
    seedCart();
    setAffiliateCode('PARTNER');
    updateAffiliateStatus([{ code: 'PARTNER', status: 'rejected_invalid' }]);
    setManualCoupon('SECOND');
    globalThis.__setFetchMock(async () => { throw new Error('Offline'); });
    const { block, discounts } = await mount();
    assert.equal(discounts.children.length, 3);
    assert.match(discounts.children[2].textContent, /PARTNER/);
    const pillList = block.querySelector('.coupon-pills');
    assert.equal(pillList.children.length, 3);
    assert.equal(pillList.children[2].children.length, 1);
    assert.equal(pillList.children[2].textContent, 'PARTNER');
  });

  if (prefix === 'order-summary') {
    ['checkout:preview-loading', 'checkout:preview'].forEach((event) => {
      test(`${prefix}: ${event} invalidates pending estimate status`, async () => {
        seedCart();
        setAffiliateCode('PARTNER');
        let finish;
        globalThis.__setFetchMock(() => new Promise((resolve) => { finish = resolve; }));
        await mount();
        events.emit(event, { preview: null });
        finish({
          ok: true,
          json: async () => ({
            subtotal: 200,
            discounts: [],
            couponStatus: [
              { code: 'SAVE', status: 'rejected_invalid' },
              { code: 'PARTNER', status: 'rejected_invalid' },
            ],
          }),
        });
        await setImmediate();
        assert.equal(getCoupons().some((c) => c.code === 'SAVE'), true);
        assert.equal(getAutoCoupons()[0].applied, true);
      });
    });
  }

  test(`${prefix}: invalid new input does not evict existing manuals`, async () => {
    seedCart();
    setManualCoupon('SECOND');
    response = { subtotal: 200, discounts: [] };
    const { block } = await mount();
    globalThis.__setFetchMock(async () => { throw new Error('Rejected'); });
    block.querySelector('.discount-input').value = 'BAD';
    block.querySelector('.discount-apply').emit('click');
    await setImmediate();
    assert.deepEqual(getCouponRequestFields().couponCode, ['SAVE', 'SECOND']);
  });

  ['422', 'status'].forEach((kind) => {
    test(`${prefix}: invalid validation ${kind} preserves both manuals and shows message`, async () => {
      seedCart();
      setManualCoupon('SECOND');
      response = { subtotal: 200, discounts: [] };
      const { block } = await mount();
      globalThis.__setFetchMock(async () => (kind === '422' ? {
        ok: false,
        status: 422,
        headers: new Headers({ 'x-error': 'coupon_not_found' }),
        json: async () => ({ code: 'ADOBE_COMMERCE_COUPON_NOT_FOUND' }),
      } : {
        ok: true,
        json: async () => ({
          couponStatus: [{ code: 'BAD', status: 'rejected_invalid' }],
        }),
      }));
      block.querySelector('.discount-input').value = 'BAD';
      block.querySelector('.discount-apply').emit('click');
      await setImmediate();
      assert.deepEqual(getCouponRequestFields().couponCode, ['SAVE', 'SECOND']);
      const error = block.querySelector(`.${prefix}-coupon-error`);
      assert.equal(error.hidden, false);
      assert.equal(error.textContent, 'This coupon code is not valid.');
    });
  });

  ['cart:change', 'checkout:coupon-apply', 'remove-other', 'input'].forEach((event) => {
    test(`${prefix}: pending validation handles ${event}`, async () => {
      seedCart();
      response = { subtotal: 200, discounts: [] };
      const { block } = await mount();
      let finish;
      globalThis.__setFetchMock(async (url, init) => {
        if (JSON.parse(init.body).couponCode === 'NEW') {
          return new Promise((resolve) => { finish = resolve; });
        }
        return { ok: true, json: async () => response };
      });
      const input = block.querySelector('.discount-input');
      input.value = 'NEW';
      block.querySelector('.discount-apply').emit('click');
      await setImmediate();
      if (event === 'remove-other') {
        removeCoupon('SAVE');
        events.emit('checkout:coupon-apply');
      } else if (event === 'input') {
        input.value = 'EDITED';
        input.emit('input');
      } else events.emit(event, { source: 'gwp-preview' });
      finish({ ok: true, json: async () => response });
      await setImmediate();
      assert.equal(getCoupons().some((c) => c.code === 'NEW'), event !== 'input');
    });
  });

  test(`${prefix}: latest rejection status styles manual pills`, async () => {
    seedCart();
    response = {
      subtotal: 200,
      discounts: [],
      couponStatus: [{ code: 'SAVE', status: 'rejected_not_combinable' }],
    };
    const { block } = await mount();
    assert.match(block.querySelector('.coupon-pills').children[0].className, /ineligible/);
    response = { subtotal: 200, discounts: [], couponStatus: [{ code: 'SAVE', status: 'applied' }] };
    events.emit('checkout:coupon-apply');
    await setImmediate();
    assert.equal(block.querySelector('.coupon-pills').children[0].className, 'coupon-pill');
  });

  test(`${prefix}: rejected invalid removal requests a fresh estimate after mutation`, async () => {
    seedCart();
    setManualCoupon('SECOND');
    setAffiliateCode('PARTNER');
    response = { subtotal: 200, discounts: [] };
    const { block } = await mount();
    let changes = 0;
    document.dispatchEvent = (e) => {
      if (e.type === 'checkout:coupon-apply') {
        changes += 1;
        assert.deepEqual(getCouponRequestFields().couponCode, ['SAVE', 'PARTNER']);
        assert.equal(block.querySelector('.coupon-pills').children.length, 2);
      }
      events.emit(e.type, e.detail);
    };
    response = {
      subtotal: 200,
      discounts: [],
      couponStatus: [{ code: 'SECOND', status: 'rejected_invalid' }],
    };
    if (prefix === 'order-summary') events.emit('checkout:preview', { preview: response });
    else events.emit('checkout:coupon-apply');
    await setImmediate();
    assert.equal(changes, 1);
    assert.deepEqual(getCouponRequestFields().couponCode, ['SAVE', 'PARTNER']);
  });

  test(`${prefix}: removal then re-addition cannot revive an older validation`, async () => {
    seedCart();
    setManualCoupon('SECOND');
    response = { subtotal: 200, discounts: [] };
    const { block } = await mount();
    let finish;
    globalThis.__setFetchMock(async (url, init) => {
      if (JSON.parse(init.body).couponCode === 'SAVE') {
        return new Promise((resolve) => { finish = resolve; });
      }
      return { ok: true, json: async () => response };
    });
    const input = block.querySelector('.discount-input');
    input.value = 'SAVE';
    block.querySelector('.discount-apply').emit('click');
    await setImmediate();
    removeCoupon('SAVE');
    events.emit('checkout:coupon-apply');
    setManualCoupon('SAVE');
    events.emit('checkout:coupon-apply');
    finish({ ok: true, json: async () => response });
    await setImmediate();
    assert.equal(input.value, 'SAVE');
    assert.deepEqual(getCouponRequestFields().couponCode, ['SECOND', 'SAVE']);
  });

  test(`${prefix}: duplicate submits and removal during validation cannot resurrect a code`, async () => {
    seedCart();
    response = { subtotal: 200, discounts: [] };
    const { block } = await mount();
    let finish;
    let validations = 0;
    globalThis.__setFetchMock(() => {
      validations += 1;
      return new Promise((resolve) => { finish = resolve; });
    });
    block.querySelector('.discount-input').value = 'SAVE';
    const apply = block.querySelector('.discount-apply');
    apply.emit('click');
    apply.emit('click');
    await setImmediate();
    assert.equal(validations, 1);
    removeCoupon('SAVE');
    events.emit('checkout:coupon-apply');
    finish({ ok: true, json: async () => response });
    await setImmediate();
    assert.deepEqual(getCouponRequestFields(), {});
  });

  [
    ['regular-price cart', '200.00', 40, 70],
    ['promotional-price cart', '160.00', 0, 30],
    ['normalized API total', '200.00', 40, 30],
  ].forEach(([label, price, promoAmount, scalar]) => {
    test(`${prefix}: ${label} counts the promotion only once`, async () => {
      seedCart(price);
      response = {
        subtotal: 160, orderDiscountTotal: scalar, discounts: [promotion(promoAmount), coupon()],
      };
      const summary = await mount();
      assert.equal(requests[0].items[0].price.final, price);
      assert.equal(cart.items[0].price, price);
      assert.equal(summary.subtotal.textContent, `$${price}`);
      assert.equal(summary.total.textContent, '130.00');
      assert.equal(summary.discounts.childElementCount, promoAmount ? 2 : 1);
      if (promoAmount) assert.match(summary.discounts.textContent, /Test promotion.*-\$40.00/);
      else assert.doesNotMatch(summary.discounts.textContent, /Test promotion/);
      if (prefix === 'order-summary') {
        const line = summary.block.querySelector('.order-summary-items').children[0];
        assert.equal(line.querySelector('.cart-item-price').textContent, `$${price}`);
      }
      assert.match(summary.discounts.textContent, /-\$30.00/);
      assert.equal(summary.discounts.hidden, false);
    });
  });

  test(`${prefix}: promotion-only savings explain the difference from stored line prices`, async () => {
    seedCart();
    response = { subtotal: 160, orderDiscountTotal: 40, discounts: [promotion()] };
    const summary = await mount();
    assert.equal(summary.subtotal.textContent, '$200.00');
    assert.equal(summary.total.textContent, '160.00');
    assert.equal(summary.discounts.childElementCount, 1);
    assert.match(summary.discounts.textContent, /Test promotion.*-\$40.00/);
    assert.equal(summary.discounts.hidden, false);
  });

  test(`${prefix}: coupon and cart-rule discounts still reduce the subtotal`, async () => {
    seedCart('160.00');
    response = {
      subtotal: '160.00',
      orderDiscountTotal: 35.25,
      discounts: [coupon('30.00'), { id: 'cart-rule', source: 'auto', name: 'Cart savings', amount: '5.25' }],
    };
    const summary = await mount();
    assert.equal(summary.total.textContent, '124.75');
    assert.equal(summary.discounts.childElementCount, 2);
    assert.match(summary.discounts.textContent, /-\$30.00/);
    assert.match(summary.discounts.textContent, /-\$5.25/);
  });

  test(`${prefix}: sums additional discounts in cents`, async () => {
    seedCart('1.00');
    response = { subtotal: '1.00', discounts: [coupon('0.10'), { amount: '0.20' }] };
    const summary = await mount();
    assert.equal(summary.total.textContent, '0.70');
  });

  test(`${prefix}: preserves a zero net subtotal with a full promotional deduction`, async () => {
    seedCart();
    response = { subtotal: '0.00', orderDiscountTotal: 200, discounts: [promotion(200)] };
    const summary = await mount();
    assert.equal(summary.subtotal.textContent, '$200.00');
    assert.match(summary.discounts.textContent, /-\$200.00/);
    assert.equal(summary.total.textContent, '0.00');
  });

  test(`${prefix}: preserves a zero subtotal without promotional deductions`, async () => {
    seedCart();
    response = { subtotal: '0.00', discounts: [] };
    const summary = await mount();
    assert.equal(summary.subtotal.textContent, '$0.00');
    assert.equal(summary.total.textContent, '0.00');
  });

  [['missing', undefined], ['non-numeric', 'invalid'], ['non-finite', Infinity]]
    .forEach(([label, subtotal]) => {
      test(`${prefix}: ${label} subtotal falls back to the stored cart subtotal`, async () => {
        seedCart();
        response = { subtotal, discounts: [coupon()] };
        const summary = await mount();
        assert.equal(summary.subtotal.textContent, '$200.00');
        assert.equal(summary.total.textContent, '170.00');
      });
    });

  test(`${prefix}: mixed regular and promoted lines retain an additive summary`, async () => {
    seedCart();
    cart.addItem({
      sku: 'second-sku', name: 'Second Product', quantity: 1, price: '100.00',
    });
    response = {
      subtotal: 260, discounts: [promotion('40.00'), promotion('0.00'), coupon()],
    };
    const summary = await mount();
    assert.equal(summary.subtotal.textContent, '$300.00');
    assert.equal(summary.total.textContent, '230.00');
    assert.equal(summary.discounts.childElementCount, 2);
    assert.equal(cart.subtotal, 300);
  });

  test(`${prefix}: promotion savings cover the full line quantity`, async () => {
    seedCart();
    cart.updateItem('test-sku', 2);
    response = { subtotal: 320, discounts: [promotion(80), coupon()] };
    const summary = await mount();
    assert.equal(summary.subtotal.textContent, '$400.00');
    assert.equal(summary.total.textContent, '290.00');
    assert.match(summary.discounts.textContent, /-\$80.00/);
    assert.equal(cart.subtotal, 400);
  });

  test(`${prefix}: missing discounts do not reuse the aggregate discount total`, async () => {
    seedCart('160.00');
    response = { subtotal: 160, orderDiscountTotal: 40 };
    const summary = await mount();
    assert.equal(summary.total.textContent, '160.00');
    assert.equal(summary.discounts.hidden, true);
  });

  test(`${prefix}: no coupon keeps the initial cart total without a price request`, async () => {
    seedCart('160.00', '');
    const summary = await mount();
    assert.equal(summary.total.textContent, '160.00');
    assert.equal(requests.length, 0);
  });

  test(`${prefix}: labels coupon rows with the code, other rows with their name`, async () => {
    seedCart('160.00');
    response = {
      subtotal: '160.00',
      discounts: [coupon('30.00'), { id: 'cart-rule', source: 'auto', name: 'Cart savings', amount: '5.25' }],
    };
    const summary = await mount();
    assert.match(summary.discounts.textContent, /\(SAVE\).*-\$30\.00/);
    assert.doesNotMatch(summary.discounts.textContent, /Test coupon/);
    assert.match(summary.discounts.textContent, /Cart savings.*-\$5\.25/);
  });

  test(`${prefix}: additional discounts cannot make the estimated total negative`, async () => {
    seedCart('10.00');
    response = { subtotal: 10, discounts: [coupon(20)] };
    const summary = await mount();
    assert.equal(summary.total.textContent, '0.00');
  });
});

['remove', 'replace', 'reject'].forEach((change) => {
  test(`order-summary: ${change} resets obsolete preview totals before a replacement`, async () => {
    seedCart();
    response = { subtotal: 160, discounts: [promotion(), coupon()] };
    const block = element();
    await decorateOrder(block);
    await setImmediate();
    const oldPreview = {
      subtotal: '160.00',
      total: '147.23',
      taxAmount: '7.23',
      shippingMethod: { rate: '10.00' },
      discounts: [promotion(), coupon()],
    };
    events.emit('checkout:preview', { preview: oldPreview });
    assert.equal(block.querySelector('.order-summary-grand-total').textContent, '147.23');
    let finish;
    globalThis.__setFetchMock(() => new Promise((resolve) => { finish = resolve; }));
    document.dispatchEvent = (e) => events.emit(e.type, e.detail);
    if (change === 'reject') {
      events.emit('checkout:preview', {
        preview: {
          ...oldPreview,
          couponStatus: [{ code: 'SAVE', status: 'rejected_invalid' }],
        },
      });
    } else {
      removeCoupon('SAVE');
      if (change === 'replace') setManualCoupon('NEW');
      events.emit('checkout:coupon-apply');
    }
    const assertReset = () => {
      assert.equal(block.querySelector('.order-summary-subtotal').textContent, '$200.00');
      assert.equal(block.querySelector('.order-summary-grand-total').textContent, '200.00');
      assert.equal(block.querySelector('.order-summary-header-total').textContent, '$200.00');
      assert.equal(block.querySelector('.order-summary-shipping').textContent, '--');
      assert.equal(block.querySelector('.order-summary-taxes').textContent, '--');
      const discounts = block.querySelector('.order-summary-discounts');
      assert.doesNotMatch(discounts.textContent, /SAVE|Test promotion|30\.00|40\.00/);
      if (change === 'replace') assert.match(discounts.textContent, /NEW.*--/);
      else assert.equal(discounts.hidden, true);
    };
    assertReset();
    if (change === 'replace') {
      await setImmediate();
      finish({ ok: false, status: 503, json: async () => ({}) });
      await setImmediate();
      assertReset();
    }
    events.emit('checkout:preview-loading');
    events.emit('checkout:preview', { preview: null });
    assertReset();
  });
});

test('order-summary: promotion rows stay additive through shipping selection and preview', async () => {
  seedCart();
  response = { subtotal: 160, orderDiscountTotal: 70, discounts: [promotion(), coupon()] };
  const block = element();
  await decorateOrder(block);
  await setImmediate();
  const total = block.querySelector('.order-summary-grand-total');
  assert.equal(total.textContent, '130.00');

  events.emit('checkout:shipping-selected', { shippingMethod: { rate: '10.00' } });
  assert.equal(total.textContent, '140.00');
  assert.equal(block.querySelector('.order-summary-header-total').textContent, '$140.00');

  events.emit('checkout:preview', {
    preview: {
      subtotal: '160.00',
      total: '147.23',
      taxAmount: '7.23',
      shippingMethod: { rate: '10.00' },
      discounts: [promotion(), coupon()],
    },
  });
  assert.equal(total.textContent, '147.23');
  assert.equal(block.querySelector('.order-summary-subtotal').textContent, '$200.00');
  assert.equal(block.querySelector('.order-summary-header-total').textContent, '$147.23');
  assert.equal(block.querySelector('.order-summary-taxes').textContent, '$7.23');
  const discounts = block.querySelector('.order-summary-discounts');
  assert.equal(discounts.childElementCount, 2);
  assert.match(discounts.textContent, /Test promotion.*-\$40.00/);
  assert.match(discounts.textContent, /\(SAVE\).*-\$30.00/);
  assert.doesNotMatch(discounts.textContent, /Test coupon/);

  events.emit('checkout:preview', {
    preview: {
      subtotal: '160.00',
      total: '147.23',
      taxAmount: '7.23',
      shippingMethod: { rate: '10.00' },
      discounts: [promotion(0), coupon()],
    },
  });
  assert.equal(block.querySelector('.order-summary-subtotal').textContent, '$160.00');
  assert.equal(total.textContent, '147.23');
  assert.equal(discounts.childElementCount, 1);
  assert.doesNotMatch(discounts.textContent, /Test promotion/);
});
