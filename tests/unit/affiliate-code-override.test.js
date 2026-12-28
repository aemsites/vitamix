import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createOrder, estimatePrice, previewOrder } from '../../scripts/commerce-api.js';
import {
  addCoupon, clearAffiliateCode, clearCoupons, getAffiliateCode, getAutoCoupons, getCoupons,
  getCouponRequestFields, isAffiliateCode, isAffiliateIneligible, removeCoupon,
  setAffiliateCode, setManualCoupon, updateAffiliateStatus,
} from '../../scripts/commerce/coupon-state.js';
import { renderCouponPills, renderCouponStatus } from '../../scripts/commerce/coupon-ui.js';

function el(tag) {
  return {
    tag,
    children: [],
    className: '',
    hidden: false,
    textContent: '',
    set innerHTML(v) { this.children = []; },
    append(...c) { this.children.push(...c); },
    appendChild(c) { this.children.push(c); return c; },
    setAttribute() {},
    addEventListener() {},
    get childElementCount() { return this.children.length; },
  };
}

const strings = {
  couponRejectedInvalid: 'not valid',
  couponRejectedNotCombinable: 'cannot combine',
  couponRejectedPromotion: 'sale',
};

const requests = [];
let responses = {};

function mockApi() {
  globalThis.__setFetchMock(async (url, init) => {
    const path = new URL(url).pathname.replace(/^.*\/sites\/[^/]+/, '');
    const body = JSON.parse(init.body);
    requests.push({ path, body });
    return {
      ok: true,
      status: 200,
      json: async () => responses[path] || {},
      headers: { get: () => null },
    };
  });
}

function pillCodes() {
  const container = el('div');
  renderCouponPills(container, getAutoCoupons(), () => {}, strings);
  return container.children.map((pill) => pill.children[0].textContent);
}

function statusLines(couponStatus) {
  const container = el('div');
  renderCouponStatus(container, couponStatus, strings);
  return container.children.map((line) => line.textContent);
}

async function orderBody() {
  requests.length = 0;
  await createOrder({ items: [], ...getCouponRequestFields() });
  return requests.find((r) => r.path === '/orders').body;
}

beforeEach(() => {
  globalThis.__resetTestState();
  clearAffiliateCode();
  clearCoupons();
  globalThis.document.createElement = el;
  requests.length = 0;
  responses = {};
  mockApi();
});

['rejected_invalid', 'rejected_not_combinable', 'rejected_not_combinable_with_promotion']
  .forEach((status) => {
    test(`affiliate ${status} while another code applied is overridden`, async () => {
      setAffiliateCode('AFFIL-1');
      setManualCoupon('CORP-1');
      const couponStatus = [
        { code: 'CORP-1', status: 'applied' },
        { code: 'AFFIL-1', status },
      ];
      updateAffiliateStatus(couponStatus);

      assert.equal(getAffiliateCode(), '');
      assert.equal(isAffiliateCode('AFFIL-1'), true);
      assert.deepEqual(pillCodes(), []);
      assert.deepEqual(statusLines(couponStatus), []);
      const body = await orderBody();
      assert.deepEqual(body.couponCode, ['CORP-1', 'AFFIL-1']);
      assert.equal(body.custom, undefined);
    });
  });

test('affiliate missing from a response where another code applied is overridden', () => {
  setAffiliateCode('AFFIL-1');
  setManualCoupon('CORP-1');
  updateAffiliateStatus([{ code: 'CORP-1', status: 'applied' }]);
  assert.equal(getAffiliateCode(), '');
});

test('a stacked affiliate code is kept', async () => {
  setAffiliateCode('AFFIL-1');
  setManualCoupon('WELCOME-1');
  updateAffiliateStatus([
    { code: 'WELCOME-1', status: 'applied' },
    { code: 'AFFIL-1', status: 'applied' },
  ]);
  assert.equal(getAffiliateCode(), 'AFFIL-1');
  assert.deepEqual(pillCodes(), ['AFFIL-1']);
  assert.deepEqual((await orderBody()).custom, { affiliateCode: 'AFFIL-1' });
});

test('an affiliate code that beat the other code is kept', async () => {
  setAffiliateCode('AFFIL-1');
  setManualCoupon('CORP-1');
  const couponStatus = [
    { code: 'CORP-1', status: 'rejected_not_combinable' },
    { code: 'AFFIL-1', status: 'applied' },
  ];
  updateAffiliateStatus(couponStatus);
  assert.equal(getAffiliateCode(), 'AFFIL-1');
  assert.deepEqual(pillCodes(), ['AFFIL-1']);
  assert.deepEqual(statusLines(couponStatus), ['CORP-1: cannot combine']);
  assert.deepEqual((await orderBody()).custom, { affiliateCode: 'AFFIL-1' });
});

test('a rejected affiliate code is kept when nothing else applied', async () => {
  setAffiliateCode('AFFIL-1');
  updateAffiliateStatus([{ code: 'AFFIL-1', status: 'rejected_invalid' }]);
  assert.equal(getAffiliateCode(), 'AFFIL-1');
  assert.equal(isAffiliateIneligible(), true);
  const container = el('div');
  renderCouponPills(container, getAutoCoupons(), () => {}, strings);
  assert.equal(container.children[0].className, 'coupon-pill coupon-pill-ineligible');
  assert.deepEqual((await orderBody()).custom, { affiliateCode: 'AFFIL-1' });

  setManualCoupon('CORP-1');
  const couponStatus = [
    { code: 'CORP-1', status: 'rejected_invalid' },
    { code: 'AFFIL-1', status: 'rejected_not_combinable' },
  ];
  updateAffiliateStatus(couponStatus);
  assert.equal(getAffiliateCode(), 'AFFIL-1');
  assert.deepEqual(statusLines(couponStatus), ['CORP-1: not valid', 'AFFIL-1: cannot combine']);
});

test('two manual codes and the affiliate code are sent as three aligned inputs', async () => {
  setAffiliateCode('AFFIL-1');
  setManualCoupon('CORP-1');
  setManualCoupon('FRIENDS-1');
  const fields = getCouponRequestFields();
  assert.deepEqual(fields, {
    couponCode: ['CORP-1', 'FRIENDS-1', 'AFFIL-1'],
    couponSource: ['manual', 'manual', 'auto'],
  });

  await previewOrder({ items: [], ...fields });
  await createOrder({ items: [], ...getCouponRequestFields() });
  const preview = requests.find((r) => r.path === '/orders/preview').body;
  const order = requests.find((r) => r.path === '/orders').body;
  assert.deepEqual(
    { couponCode: order.couponCode, couponSource: order.couponSource },
    { couponCode: preview.couponCode, couponSource: preview.couponSource },
  );
});

test('another auto code and the affiliate code fill the request in a stable order', () => {
  addCoupon('VERIFIED-1', 'auto');
  setAffiliateCode('AFFIL-1');
  setManualCoupon('CORP-1');
  assert.deepEqual(getCouponRequestFields().couponCode, ['CORP-1', 'VERIFIED-1', 'AFFIL-1']);
  addCoupon('AFFIL-1', 'auto');
  assert.deepEqual(getCouponRequestFields().couponCode, ['CORP-1', 'VERIFIED-1', 'AFFIL-1']);
});

test('removing the winning code restores the affiliate on the next response', async () => {
  setAffiliateCode('AFFIL-1');
  setManualCoupon('CORP-1');
  updateAffiliateStatus([
    { code: 'CORP-1', status: 'applied' },
    { code: 'AFFIL-1', status: 'rejected_invalid' },
  ]);
  assert.equal(getAffiliateCode(), '');

  removeCoupon('CORP-1');
  assert.deepEqual(getCoupons(), [{ code: 'AFFIL-1', source: 'auto' }]);
  updateAffiliateStatus([{ code: 'AFFIL-1', status: 'rejected_invalid' }]);
  assert.equal(getAffiliateCode(), 'AFFIL-1');
  assert.deepEqual(pillCodes(), ['AFFIL-1']);
  assert.deepEqual((await orderBody()).custom, { affiliateCode: 'AFFIL-1' });
});

test('a response without couponStatus leaves the override as is', () => {
  setAffiliateCode('AFFIL-1');
  setManualCoupon('CORP-1');
  updateAffiliateStatus([
    { code: 'CORP-1', status: 'applied' },
    { code: 'AFFIL-1', status: 'rejected_invalid' },
  ]);
  updateAffiliateStatus(undefined);
  assert.equal(getAffiliateCode(), '');

  updateAffiliateStatus([{ code: 'AFFIL-1', status: 'applied' }]);
  updateAffiliateStatus(undefined);
  assert.equal(getAffiliateCode(), 'AFFIL-1');
});

test('recording or clearing the affiliate code resets the override', () => {
  setAffiliateCode('AFFIL-1');
  setManualCoupon('CORP-1');
  const lost = [
    { code: 'CORP-1', status: 'applied' },
    { code: 'AFFIL-1', status: 'rejected_invalid' },
  ];
  updateAffiliateStatus(lost);
  setAffiliateCode('AFFIL-1');
  assert.equal(getAffiliateCode(), 'AFFIL-1');

  updateAffiliateStatus(lost);
  clearAffiliateCode();
  setAffiliateCode('AFFIL-1');
  assert.equal(getAffiliateCode(), 'AFFIL-1');
});

test('previewOrder statuses update the override for express checkout', async () => {
  setAffiliateCode('AFFIL-1');
  setManualCoupon('CORP-1');
  responses['/orders/preview'] = {
    estimateToken: 't',
    couponStatus: [
      { code: 'CORP-1', status: 'applied' },
      { code: 'AFFIL-1', status: 'rejected_invalid' },
    ],
  };
  await previewOrder({ items: [], ...getCouponRequestFields() });
  assert.equal(getAffiliateCode(), '');
  assert.equal((await orderBody()).custom, undefined);

  responses['/orders/preview'] = {
    estimateToken: 't',
    couponStatus: [
      { code: 'CORP-1', status: 'rejected_not_combinable' },
      { code: 'AFFIL-1', status: 'applied' },
    ],
  };
  await previewOrder({ items: [], ...getCouponRequestFields() });
  assert.equal(getAffiliateCode(), 'AFFIL-1');
});

test('a stale preview for changed coupons does not change the override', async () => {
  setAffiliateCode('AFFIL-1');
  setManualCoupon('CORP-1');
  const staleBody = { items: [], ...getCouponRequestFields() };
  let release;
  globalThis.__setFetchMock((url, init) => new Promise((resolve) => {
    release = () => resolve({
      ok: true,
      status: 200,
      json: async () => ({
        estimateToken: 'stale',
        couponStatus: [
          { code: 'CORP-1', status: 'applied' },
          { code: 'AFFIL-1', status: 'rejected_invalid' },
        ],
      }),
      headers: { get: () => null },
    });
    requests.push({ url, body: JSON.parse(init.body) });
  }));
  const pending = previewOrder(staleBody);
  await new Promise((resolve) => { setImmediate(resolve); });
  removeCoupon('CORP-1');
  updateAffiliateStatus([{ code: 'AFFIL-1', status: 'applied' }]);
  release();
  await pending;
  assert.equal(getAffiliateCode(), 'AFFIL-1');
});

test('single-code validation does not change the override', async () => {
  setAffiliateCode('AFFIL-1');
  responses['/estimate/price'] = { couponStatus: [{ code: 'CORP-1', status: 'applied' }] };
  await estimatePrice('us', [], 'CORP-1');
  assert.equal(getAffiliateCode(), 'AFFIL-1');

  setManualCoupon('CORP-1');
  updateAffiliateStatus([
    { code: 'CORP-1', status: 'applied' },
    { code: 'AFFIL-1', status: 'rejected_invalid' },
  ]);
  responses['/estimate/price'] = { couponStatus: [{ code: 'FRIENDS-1', status: 'rejected_invalid' }] };
  await estimatePrice('us', [], 'FRIENDS-1');
  assert.equal(getAffiliateCode(), '');
});
