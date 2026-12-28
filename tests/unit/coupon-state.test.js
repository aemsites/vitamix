import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import {
  getCoupons,
  setCoupons,
  addCoupon,
  setManualCoupon,
  removeCoupon,
  clearCoupons,
  getManualCoupon,
  getAutoCoupons,
  getCouponRequestFields,
  getStatusMessage,
  setAffiliateCode,
  getAffiliateCode,
  clearAffiliateCode,
  isAffiliateCode,
  updateAffiliateStatus,
  isAffiliateIneligible,
  getCouponErrorCode,
} from '../../scripts/commerce/coupon-state.js';

beforeEach(() => {
  globalThis.__resetTestState();
  clearAffiliateCode();
});

test('setCoupons de-duplicates case-insensitively, keeping the first occurrence', () => {
  const stored = setCoupons([
    { code: 'SAVE10', source: 'manual' },
    { code: 'save10', source: 'auto' },
  ]);
  assert.deepEqual(stored, [{ code: 'SAVE10', source: 'manual' }]);
});

test('setCoupons retains the two newest manual codes', () => {
  const stored = setCoupons(
    ['A', 'B', 'C', 'D', 'E', 'F'].map((code) => ({ code, source: 'manual' })),
  );
  assert.deepEqual(stored.map((c) => c.code), ['E', 'F']);
});

test('setCoupons drops blank codes and trims whitespace', () => {
  const stored = setCoupons([{ code: '  SAVE10 ' }, { code: '   ' }, { code: '' }]);
  assert.deepEqual(stored, [{ code: 'SAVE10', source: 'manual' }]);
});

test('getCoupons falls back to the legacy scalar keys when the array key is absent', () => {
  sessionStorage.setItem('checkout_coupon_code', 'IDME20');
  sessionStorage.setItem('checkout_coupon_source', 'auto');
  assert.deepEqual(getCoupons(), [{ code: 'IDME20', source: 'auto' }]);
});

test('setCoupons syncs the legacy scalars to the first submitted candidate', () => {
  setCoupons([{ code: 'IDME20', source: 'auto' }, { code: 'SAVE10', source: 'manual' }]);
  assert.equal(sessionStorage.getItem('checkout_coupon_code'), 'SAVE10');
  assert.equal(sessionStorage.getItem('checkout_coupon_source'), null);
});

test('a manual first entry clears the legacy source key', () => {
  setCoupons([{ code: 'SAVE10', source: 'manual' }]);
  assert.equal(sessionStorage.getItem('checkout_coupon_code'), 'SAVE10');
  assert.equal(sessionStorage.getItem('checkout_coupon_source'), null);
});

test('addCoupon appends in order and ignores duplicates', () => {
  addCoupon('IDME20', 'auto');
  addCoupon('SAVE10', 'manual');
  addCoupon('idme20', 'manual');
  assert.deepEqual(getCoupons(), [
    { code: 'IDME20', source: 'auto' },
    { code: 'SAVE10', source: 'manual' },
  ]);
});

test('setManualCoupon appends manual codes and makes auto coupons yield', () => {
  addCoupon('IDME20', 'auto');
  addCoupon('OLD', 'manual');
  setManualCoupon('NEW');
  assert.deepEqual(getCoupons(), [
    { code: 'IDME20', source: 'auto' },
    { code: 'OLD', source: 'manual' },
    { code: 'NEW', source: 'manual' },
  ]);
  assert.equal(getManualCoupon(), 'OLD');
  assert.deepEqual(getAutoCoupons(), [
    { code: 'IDME20', source: 'auto', applied: false },
  ]);
});

test('setManualCoupon with an empty code clears only the manual entry', () => {
  addCoupon('IDME20', 'auto');
  addCoupon('SAVE10', 'manual');
  setManualCoupon('');
  assert.deepEqual(getCoupons(), [{ code: 'IDME20', source: 'auto' }]);
  assert.equal(getManualCoupon(), '');
});

test('removeCoupon removes case-insensitively', () => {
  setCoupons([{ code: 'IDME20', source: 'auto' }, { code: 'SAVE10', source: 'manual' }]);
  removeCoupon('save10');
  assert.deepEqual(getCoupons(), [{ code: 'IDME20', source: 'auto' }]);
});

test('clearCoupons wipes the array key and both legacy scalars', () => {
  setCoupons([{ code: 'IDME20', source: 'auto', applied: true }]);
  clearCoupons();
  assert.deepEqual(getCoupons(), []);
  assert.equal(sessionStorage.getItem('checkout_coupon_code'), null);
  assert.equal(sessionStorage.getItem('checkout_coupon_source'), null);
});

test('getCouponRequestFields: empty when no coupons', () => {
  assert.deepEqual(getCouponRequestFields(), {});
});

test('getCouponRequestFields: single manual coupon → scalar code, no source', () => {
  setManualCoupon('SAVE10');
  assert.deepEqual(getCouponRequestFields(), { couponCode: 'SAVE10' });
});

test('getCouponRequestFields: single auto coupon → scalar code + auto source', () => {
  addCoupon('IDME20', 'auto');
  assert.deepEqual(getCouponRequestFields(), { couponCode: 'IDME20', couponSource: 'auto' });
});

test('getCouponRequestFields: multiple coupons → index-aligned arrays', () => {
  addCoupon('IDME20', 'auto');
  addCoupon('SAVE10', 'manual');
  assert.deepEqual(getCouponRequestFields(), {
    couponCode: ['SAVE10', 'IDME20'],
    couponSource: ['manual', 'auto'],
  });
});

test('getStatusMessage maps rejected statuses and is empty for applied', () => {
  const strings = {
    couponRejectedInvalid: 'invalid',
    couponRejectedNotCombinable: 'not combinable',
  };
  assert.equal(getStatusMessage('rejected_invalid', strings), 'invalid');
  assert.equal(getStatusMessage('rejected_not_combinable', strings), 'not combinable');
  assert.equal(getStatusMessage('rejected_not_combinable_with_promotion', strings), 'not combinable');
  assert.equal(
    getStatusMessage('rejected_not_combinable_with_promotion', { ...strings, couponRejectedPromotion: 'sale' }),
    'sale',
  );
  assert.equal(getStatusMessage('applied', strings), '');
});

test('the affiliate coupon stays in the list when coupons are cleared or removed', () => {
  addCoupon('06-AFFILIATE', 'auto');
  setAffiliateCode(' 06-AFFILIATE ');
  clearCoupons();
  assert.deepEqual(getCoupons(), [{ code: '06-AFFILIATE', source: 'auto' }]);
  removeCoupon('06-AFFILIATE');
  assert.deepEqual(getCoupons(), [{ code: '06-AFFILIATE', source: 'auto' }]);
  clearAffiliateCode();
  assert.equal(getAffiliateCode(), '');
  assert.deepEqual(getCoupons(), []);
});

test('setAffiliateCode ignores blank codes', () => {
  setAffiliateCode('06-FIRST');
  setAffiliateCode('  ');
  assert.equal(getAffiliateCode(), '06-FIRST');
});

test('getCouponErrorCode maps API error codes to coupon rejection codes', () => {
  assert.equal(
    getCouponErrorCode({ body: { code: 'ADOBE_COMMERCE_COUPON_PRODUCT_NOT_ELIGIBLE' }, errorHeader: 'coupon not applicable' }),
    'coupon_product_not_eligible',
  );
  assert.equal(getCouponErrorCode({ code: 'ADOBE_COMMERCE_COUPON_EXPIRED' }), 'coupon_expired');
  assert.equal(getCouponErrorCode({ errorHeader: 'coupon_not_found' }), 'coupon_not_found');
  assert.equal(
    getCouponErrorCode({ body: { code: 'ADOBE_COMMERCE_COUPON_NOT_COMBINABLE_WITH_PROMOTION' } }),
    'coupon_not_combinable_with_promotion',
  );
});

test('getCouponErrorCode returns null for non-coupon failures', () => {
  assert.equal(getCouponErrorCode(new Error('fetch failed')), null);
  assert.equal(getCouponErrorCode({ status: 500, body: { code: 'ADOBE_COMMERCE_INTERNAL' } }), null);
  assert.equal(getCouponErrorCode({ status: 401, body: { code: 'ADOBE_COMMERCE_UNAUTHORIZED' } }), null);
  assert.equal(getCouponErrorCode({ errorHeader: 'unauthorized' }), null);
  assert.equal(getCouponErrorCode(undefined), null);
  assert.equal(getCouponErrorCode({ name: 'AbortError', code: 20 }), null);
  assert.equal(getCouponErrorCode({ body: { code: 400 }, code: 'ADOBE_COMMERCE_COUPON_EXPIRED' }), 'coupon_expired');
});

test('isAffiliateCode compares normalized codes', () => {
  assert.equal(isAffiliateCode('06-AFF'), false);
  setAffiliateCode('06-aff');
  assert.equal(isAffiliateCode('06-AFF'), true);
  assert.equal(isAffiliateCode(' 06-aff '), true);
  assert.equal(isAffiliateCode('SAVE10'), false);
});

test('getCoupons adds the affiliate code as an auto coupon', () => {
  setCoupons([{ code: 'SAVE10', source: 'manual' }]);
  setAffiliateCode('06-AFF');
  assert.deepEqual(getCoupons(), [
    { code: '06-AFF', source: 'auto' },
    { code: 'SAVE10', source: 'manual' },
  ]);
  assert.deepEqual(getAutoCoupons(), [
    { code: '06-AFF', source: 'auto', applied: true },
  ]);
  assert.equal(getManualCoupon(), 'SAVE10');
});

test('getCoupons keeps the stored position of the affiliate code and marks it auto', () => {
  setCoupons([{ code: '06-aff', source: 'manual' }, { code: 'SAVE10', source: 'manual' }]);
  setAffiliateCode('06-AFF');
  assert.deepEqual(getCoupons(), [
    { code: '06-aff', source: 'auto' },
    { code: 'SAVE10', source: 'manual' },
  ]);
});

test('getCoupons keeps the affiliate code when the list is full', () => {
  setCoupons(['A1', 'A2', 'A3', 'A4', 'A5'].map((code) => ({ code, source: 'manual' })));
  setAffiliateCode('06-AFF');
  const coupons = getCoupons();
  assert.equal(coupons.length, 3);
  assert.deepEqual(coupons[0], { code: '06-AFF', source: 'auto' });
});

test('getCouponRequestFields sends a lone affiliate coupon as an array', () => {
  setAffiliateCode('06-AFF');
  assert.deepEqual(getCouponRequestFields(), { couponCode: ['06-AFF'], couponSource: ['auto'] });
});

test('updateAffiliateStatus tracks whether the affiliate coupon applied', () => {
  setAffiliateCode('06-AFF');
  assert.equal(isAffiliateIneligible(), false);
  updateAffiliateStatus([{ code: '06-AFF', status: 'rejected_invalid' }]);
  assert.equal(isAffiliateIneligible(), true);
  updateAffiliateStatus([{ code: 'SAVE10', status: 'applied' }]);
  assert.equal(isAffiliateIneligible(), true);
  updateAffiliateStatus([{ code: '06-aff', status: 'applied' }]);
  assert.equal(isAffiliateIneligible(), false);
  updateAffiliateStatus([{ code: '06-AFF', status: 'rejected_not_combinable_with_promotion' }]);
  assert.equal(isAffiliateIneligible(), true);
});

test('isAffiliateIneligible is false without an affiliate code', () => {
  setAffiliateCode('06-AFF');
  updateAffiliateStatus([{ code: '06-AFF', status: 'rejected_invalid' }]);
  clearAffiliateCode();
  assert.equal(isAffiliateIneligible(), false);
});

test('getAutoCoupons marks codes rejected by the last response as not applied', () => {
  setAffiliateCode('06-AFF');
  addCoupon('IDME10', 'auto');
  assert.deepEqual(getAutoCoupons().map((c) => c.applied), [true, true]);

  updateAffiliateStatus([
    { code: '06-AFF', status: 'applied' },
    { code: 'IDME10', status: 'rejected_not_combinable' },
  ]);
  assert.deepEqual(getAutoCoupons().map((c) => [c.code, c.applied]), [['06-AFF', true], ['IDME10', false]]);

  updateAffiliateStatus([
    { code: '06-AFF', status: 'rejected_not_combinable' },
    { code: 'IDME10', status: 'rejected_not_combinable' },
  ]);
  assert.deepEqual(getAutoCoupons().map((c) => [c.code, c.applied]), [['06-AFF', false], ['IDME10', false]]);
  assert.equal(isAffiliateIneligible(), false);

  updateAffiliateStatus([{ code: '06-aff', status: 'applied' }]);
  assert.equal(getAutoCoupons().find((c) => c.code === '06-AFF').applied, true);
});

test('removing or clearing a coupon forgets its status', () => {
  addCoupon('IDME10', 'auto');
  updateAffiliateStatus([{ code: 'IDME10', status: 'rejected_not_combinable' }]);
  removeCoupon('IDME10');
  addCoupon('IDME10', 'auto');
  assert.equal(getAutoCoupons()[0].applied, true);

  updateAffiliateStatus([{ code: 'IDME10', status: 'rejected_not_combinable' }]);
  clearCoupons();
  addCoupon('IDME10', 'auto');
  assert.equal(getAutoCoupons()[0].applied, true);

  setAffiliateCode('06-AFF');
  updateAffiliateStatus([{ code: '06-AFF', status: 'rejected_not_combinable' }]);
  clearAffiliateCode();
  setAffiliateCode('06-AFF');
  assert.equal(getAutoCoupons().find((c) => c.code === '06-AFF').applied, true);
});

test('replacing the manual coupon forgets the dropped code status', () => {
  setManualCoupon('SAVE10');
  updateAffiliateStatus([{ code: 'SAVE10', status: 'rejected_invalid' }]);
  setManualCoupon('');
  addCoupon('SAVE10', 'auto');
  assert.equal(getAutoCoupons()[0].applied, true);
});

test('third manual evicts oldest manual while affiliate stays visible and attributed', () => {
  setAffiliateCode('PARTNER');
  addCoupon('VERIFIED', 'auto');
  setManualCoupon('FIRST');
  setManualCoupon('SECOND');
  setManualCoupon('THIRD');
  assert.deepEqual(getCouponRequestFields(), {
    couponCode: ['SECOND', 'THIRD', 'PARTNER'], couponSource: ['manual', 'manual', 'auto'],
  });
  assert.equal(getCoupons().some((c) => c.code === 'FIRST'), false);
  assert.equal(getAffiliateCode(), 'PARTNER');
  assert.equal(getAutoCoupons().find((c) => c.code === 'PARTNER').applied, true);
  assert.equal(getAutoCoupons().find((c) => c.code === 'VERIFIED').applied, false);
  removeCoupon('SECOND');
  assert.deepEqual(getCouponRequestFields(), {
    couponCode: ['THIRD', 'VERIFIED', 'PARTNER'], couponSource: ['manual', 'auto', 'auto'],
  });
});

test('auto history is bounded, newest wins spare slots, and attribution survives eviction', () => {
  setAffiliateCode('PARTNER');
  addCoupon('PARTNER', 'auto');
  ['OLD', 'RECENT', 'LATEST'].forEach((code) => addCoupon(code, 'auto'));
  setManualCoupon('MANUAL');
  assert.deepEqual(JSON.parse(sessionStorage.getItem('checkout_coupons')), [
    { code: 'RECENT', source: 'auto' },
    { code: 'LATEST', source: 'auto' },
    { code: 'MANUAL', source: 'manual' },
  ]);
  assert.equal(getAffiliateCode(), 'PARTNER');
  assert.deepEqual(getCouponRequestFields(), {
    couponCode: ['MANUAL', 'LATEST', 'PARTNER'], couponSource: ['manual', 'auto', 'auto'],
  });
  assert.equal(getAutoCoupons().every((c) => c.source === 'auto'), true);
  assert.equal(getAutoCoupons().find((c) => c.code === 'RECENT').applied, false);
  addCoupon('recent', 'auto');
  assert.deepEqual(getCouponRequestFields().couponCode, ['MANUAL', 'recent', 'PARTNER']);
});

test('legacy mirrors follow manual priority and newest autos as slots become free', () => {
  setAffiliateCode('PARTNER');
  addCoupon('PARTNER', 'auto');
  setManualCoupon('FIRST');
  setManualCoupon('SECOND');
  assert.equal(sessionStorage.getItem('checkout_coupon_code'), 'FIRST');
  assert.equal(sessionStorage.getItem('checkout_coupon_source'), null);
  removeCoupon('FIRST');
  assert.equal(sessionStorage.getItem('checkout_coupon_code'), 'SECOND');
  removeCoupon('SECOND');
  assert.equal(sessionStorage.getItem('checkout_coupon_code'), 'PARTNER');
  assert.equal(sessionStorage.getItem('checkout_coupon_source'), 'auto');
  addCoupon('NEW', 'auto');
  assert.equal(sessionStorage.getItem('checkout_coupon_code'), 'NEW');
});

test('removing a rejected manual leaves the other manual intact', () => {
  setManualCoupon('FIRST');
  setManualCoupon('SECOND');
  removeCoupon('first');
  assert.deepEqual(getCouponRequestFields(), { couponCode: 'SECOND' });
});
