import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { renderCouponPills, renderCouponStatus } from '../../scripts/commerce/coupon-ui.js';
import {
  addCoupon, clearAffiliateCode, clearCoupons, getAutoCoupons, setAffiliateCode,
  updateAffiliateStatus,
} from '../../scripts/commerce/coupon-state.js';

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

const strings = { affiliateNotEligible: 'Not eligible', couponRejectedNotCombinable: 'cannot combine' };

function pills(container) {
  return container.children.filter((c) => c.tag === 'span');
}

beforeEach(() => {
  globalThis.__resetTestState();
  clearAffiliateCode();
  clearCoupons();
  globalThis.document.createElement = el;
});

test('an affiliate pill that lost is styled not applied without the not-eligible notice', () => {
  setAffiliateCode('06-AFF');
  updateAffiliateStatus([{ code: '06-AFF', status: 'rejected_not_combinable' }]);
  const container = el('div');
  renderCouponPills(container, getAutoCoupons(), () => {}, strings);
  assert.equal(pills(container)[0].className, 'coupon-pill coupon-pill-ineligible');
  assert.equal(container.children.some((c) => c.tag === 'p'), false);
});

test('a rejected affiliate pill is code-only without an eligibility notice', () => {
  setAffiliateCode('06-AFF');
  updateAffiliateStatus([{ code: '06-AFF', status: 'rejected_invalid' }]);
  const container = el('div');
  renderCouponPills(container, getAutoCoupons(), () => {}, strings);
  assert.equal(pills(container)[0].className, 'coupon-pill coupon-pill-ineligible');
  assert.equal(container.children.filter((c) => c.tag === 'p').length, 0);
  assert.equal(pills(container)[0].children.length, 1);
  assert.equal(pills(container)[0].children[0].textContent, '06-AFF');
});

test('an auto pill that lost is styled not applied without a remove button', () => {
  addCoupon('IDME10', 'auto');
  updateAffiliateStatus([{ code: 'IDME10', status: 'rejected_not_combinable' }]);
  const container = el('div');
  renderCouponPills(container, getAutoCoupons(), () => {}, strings);
  const [pill] = pills(container);
  assert.equal(pill.className, 'coupon-pill coupon-pill-ineligible');
  assert.equal(pill.children.some((c) => c.className === 'coupon-pill-remove'), false);
});

test('pills render as applied without a status, and again once the code applies', () => {
  addCoupon('IDME10', 'auto');
  const container = el('div');
  renderCouponPills(container, getAutoCoupons(), () => {}, strings);
  assert.equal(pills(container)[0].className, 'coupon-pill');

  updateAffiliateStatus([{ code: 'IDME10', status: 'rejected_not_combinable' }]);
  renderCouponPills(container, getAutoCoupons(), () => {}, strings);
  assert.equal(pills(container).length, 1);
  assert.equal(pills(container)[0].className, 'coupon-pill coupon-pill-ineligible');

  updateAffiliateStatus([{ code: 'IDME10', status: 'applied' }]);
  renderCouponPills(container, getAutoCoupons(), () => {}, strings);
  assert.equal(pills(container).length, 1);
  assert.equal(pills(container)[0].className, 'coupon-pill');
});

test('a rejected manual pill keeps its remove control', () => {
  const container = el('div');
  renderCouponPills(container, [{ code: 'SAVE', source: 'manual', applied: false }], () => {}, strings);
  const [pill] = pills(container);
  assert.equal(pill.className, 'coupon-pill coupon-pill-ineligible');
  assert.equal(pill.children[1].className, 'coupon-pill-remove');
});

test('pills from an older state module (no applied flag) render as applied', () => {
  const container = el('div');
  renderCouponPills(container, [{ code: 'IDME10' }], () => {}, strings);
  assert.equal(pills(container)[0].className, 'coupon-pill');
});

test('renderCouponStatus shows the combine message once for a lost code', () => {
  const container = el('div');
  renderCouponStatus(container, [{ code: '06-AFF', status: 'rejected_not_combinable' }], strings);
  assert.equal(container.hidden, false);
  assert.equal(container.children.length, 1);
  assert.match(container.children[0].textContent, /06-AFF/);
});
