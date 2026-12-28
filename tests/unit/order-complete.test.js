import { test, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateConfirmationTotal,
  clearCheckoutCouponState,
  isAffiliateOverridden,
  normalizeTotalsDiscounts,
  cachedOrderMatches,
  resolveConfirmationOrder,
} from '../../blocks/order-complete/order-complete.js';
import resolvePaymentFailureMessage from '../../scripts/payment-failure.js';
import {
  clearAffiliateCode, getAffiliateCode, setAffiliateCode, setManualCoupon, updateAffiliateStatus,
} from '../../scripts/commerce/coupon-state.js';

beforeEach(() => {
  globalThis.__resetTestState();
});

describe('resolvePaymentFailureMessage', () => {
  const messages = {
    customerCancelled: 'cancelled',
    contactSupport: 'contact support',
    retry: 'retry later',
  };

  test('maps a buyer cancellation to the cancelled copy', () => {
    assert.equal(resolvePaymentFailureMessage({ reason: 'customer_cancelled' }, messages), 'cancelled');
  });

  test('maps the retry bucket to the retry copy', () => {
    assert.equal(resolvePaymentFailureMessage({ checkoutFailure: 'retry' }, messages), 'retry later');
  });

  test('maps the contact_support bucket to the support copy', () => {
    assert.equal(resolvePaymentFailureMessage({ checkoutFailure: 'contact_support' }, messages), 'contact support');
  });

  test('defaults an unknown or missing outcome to the contact_support copy', () => {
    assert.equal(resolvePaymentFailureMessage({}, messages), 'contact support');
    assert.equal(resolvePaymentFailureMessage({ checkoutFailure: 'weird' }, messages), 'contact support');
  });

  test('prioritizes a buyer cancellation over any bucket', () => {
    assert.equal(
      resolvePaymentFailureMessage({ reason: 'customer_cancelled', checkoutFailure: 'retry' }, messages),
      'cancelled',
    );
  });
});

describe('calculateConfirmationTotal', () => {
  test('subtracts coupon amount when the same discount also grants free shipping', () => {
    assert.equal(calculateConfirmationTotal({
      subtotal: 379.95,
      tax: 33.72,
      shippingRate: 9.95,
      discounts: [{ name: '25% off total order + Free Shipping', amount: 94.99, freeShipping: true }],
    }), 318.68);
  });

  test('includes paid shipping when no free-shipping discount applies', () => {
    assert.equal(calculateConfirmationTotal({
      subtotal: 100,
      tax: 8,
      shippingRate: 10,
      discounts: [{ name: 'SAVE20', amount: 20 }],
    }), 98);
  });
});

describe('clearCheckoutCouponState', () => {
  test('removes a completed manual coupon without clearing confirmation data', () => {
    sessionStorage.setItem('checkout_coupon_code', 'VITA2526CHAMP');
    sessionStorage.setItem('checkout_coupon_source', 'manual');
    sessionStorage.setItem('checkout_coupons', JSON.stringify([{ code: 'VITA2526CHAMP', source: 'manual' }]));
    sessionStorage.setItem('checkout_affiliate_code', '06-AFFILIATE');
    sessionStorage.setItem('checkout_order', JSON.stringify({ id: 'order-1' }));

    clearCheckoutCouponState();

    assert.equal(sessionStorage.getItem('checkout_coupon_code'), null);
    assert.equal(sessionStorage.getItem('checkout_coupon_source'), null);
    assert.equal(sessionStorage.getItem('checkout_coupons'), null);
    assert.equal(sessionStorage.getItem('checkout_affiliate_code'), null);
    assert.equal(sessionStorage.getItem('checkout_order'), '{"id":"order-1"}');
  });
});

describe('isAffiliateOverridden', () => {
  test('flags an order placed without the recorded affiliate code', () => {
    setAffiliateCode('AFFIL-1');
    assert.equal(isAffiliateOverridden({ couponCodes: ['CORP-1'] }), true);
    assert.equal(isAffiliateOverridden({ couponCodes: ['CORP-1'], custom: {} }), true);
  });

  test('does not flag an order carrying the affiliate code', () => {
    setAffiliateCode('AFFIL-1');
    assert.equal(isAffiliateOverridden({ custom: { affiliateCode: 'AFFIL-1' } }), false);
  });

  test('flags the order even when a pricing response on this page overrode the code', () => {
    setAffiliateCode('AFFIL-1');
    setManualCoupon('CORP-1');
    updateAffiliateStatus([
      { code: 'CORP-1', status: 'applied' },
      { code: 'AFFIL-1', status: 'rejected_invalid' },
    ]);
    assert.equal(getAffiliateCode(), '');
    assert.equal(isAffiliateOverridden({ couponCodes: ['CORP-1'] }), true);
    clearAffiliateCode();
  });

  test('does not flag an order without a recorded affiliate code', () => {
    clearAffiliateCode();
    assert.equal(isAffiliateOverridden({ couponCodes: ['CORP-1'] }), false);
  });
});

describe('cachedOrderMatches', () => {
  test('matches when cached order id equals the URL orderId', () => {
    assert.equal(cachedOrderMatches({ id: 'order-1' }, 'order-1'), true);
  });

  test('does not match a different orderId', () => {
    assert.equal(cachedOrderMatches({ id: 'order-1' }, 'order-2'), false);
  });

  test('does not match when cached order or id is missing', () => {
    assert.equal(cachedOrderMatches(null, 'order-1'), false);
    assert.equal(cachedOrderMatches({ id: 'order-1' }, undefined), false);
    assert.equal(cachedOrderMatches({}, 'order-1'), false);
  });
});

describe('resolveConfirmationOrder', () => {
  test('renders the API order when present (authoritative)', () => {
    const apiOrder = { id: 'order-1' };
    assert.deepEqual(
      resolveConfirmationOrder({ apiOrder, cachedOrder: { id: 'order-1' }, cacheMatches: true }),
      { order: apiOrder, redirect: false },
    );
  });

  test('redirects on a 404 without falling back to cache', () => {
    assert.deepEqual(
      resolveConfirmationOrder({
        apiOrder: null,
        apiError: { status: 404 },
        cachedOrder: { id: 'order-1' },
        cacheMatches: true,
      }),
      { order: null, redirect: true },
    );
  });

  test('redirects on a 403 (not ours) without falling back to cache', () => {
    assert.deepEqual(
      resolveConfirmationOrder({
        apiOrder: null,
        apiError: { status: 403 },
        cachedOrder: { id: 'order-1' },
        cacheMatches: true,
      }),
      { order: null, redirect: true },
    );
  });

  test('falls back to a matching cached order on a transient error', () => {
    const cachedOrder = { id: 'order-1' };
    assert.deepEqual(
      resolveConfirmationOrder({
        apiOrder: null,
        apiError: { status: 503 },
        cachedOrder,
        cacheMatches: true,
      }),
      { order: cachedOrder, redirect: false },
    );
  });

  test('falls back to the cached order when the API was not called (no email)', () => {
    const cachedOrder = { id: 'order-1' };
    assert.deepEqual(
      resolveConfirmationOrder({
        apiOrder: null,
        apiError: null,
        cachedOrder,
        cacheMatches: true,
      }),
      { order: cachedOrder, redirect: false },
    );
  });

  test('redirects on a transient error when the cache does not match', () => {
    assert.deepEqual(
      resolveConfirmationOrder({
        apiOrder: null,
        apiError: { status: 503 },
        cachedOrder: { id: 'other-order' },
        cacheMatches: false,
      }),
      { order: null, redirect: true },
    );
  });

  test('redirects when there is no API order and no usable cache', () => {
    assert.deepEqual(
      resolveConfirmationOrder({
        apiOrder: null,
        apiError: null,
        cachedOrder: null,
        cacheMatches: false,
      }),
      { order: null, redirect: true },
    );
  });
});

describe('normalizeTotalsDiscounts', () => {
  test('omits free-shipping-only discounts from discount rows', () => {
    const discounts = [
      { name: 'Free shipping coupon', freeShipping: true },
      { name: 'Automatic free shipping', freeShipping: true },
      { name: 'SAVE10', amount: 10 },
    ];

    assert.deepEqual(normalizeTotalsDiscounts(discounts), [discounts[2]]);
  });

  test('keeps coupon amount when the same discount also grants free shipping', () => {
    const discounts = [
      { name: '25% off total order + Free Shipping', amount: 94.99, freeShipping: true },
    ];

    assert.deepEqual(normalizeTotalsDiscounts(discounts), discounts);
  });

  test('keeps non-free-shipping discounts unchanged', () => {
    const discounts = [
      { name: 'SAVE10', amount: 10 },
      { name: 'VIP', amount: 5 },
    ];

    assert.deepEqual(normalizeTotalsDiscounts(discounts), discounts);
  });
});
