import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearPreviewState,
  findShippingMethodRadio,
  findShippingMethodRate,
  hasExplicitPaymentSelection,
  shouldUpdatePreviewAfterPaymentSelection,
  updatePreview,
} from '../../blocks/checkout/checkout-shipping.js';
import { getCoupons, setCoupons } from '../../scripts/commerce/coupon-state.js';

function radio(value, type, label) {
  return {
    value,
    dataset: {
      ...(type ? { shippingType: type } : {}),
      ...(label ? { shippingLabel: label } : {}),
    },
  };
}

function container(radios) {
  return {
    querySelectorAll(selector) {
      assert.equal(selector, 'input[type="radio"]');
      return radios;
    },
  };
}

test('findShippingMethodRadio prefers exact shipping method id', () => {
  const standard = radio('219', 'standard', 'Standard Shipping');
  const priority = radio('2275', 'priority', 'Priority Shipping');

  const selected = findShippingMethodRadio(container([standard, priority]), {
    id: '2275',
    type: 'standard',
    label: 'Standard Shipping',
  });

  assert.equal(selected, priority);
});

test('findShippingMethodRadio preserves selection by method type when provider id changes', () => {
  const standard = radio('220', 'standard', 'Standard Shipping');
  const priority = radio('2276', 'priority', 'Priority Shipping');

  const selected = findShippingMethodRadio(container([standard, priority]), {
    id: '2275',
    type: 'priority',
    label: 'Priority Shipping',
  });

  assert.equal(selected, priority);
});

test('findShippingMethodRadio falls back to label, then first method', () => {
  const standard = radio('220', null, 'Standard Shipping');
  const priority = radio('2276', null, 'Priority Shipping');

  assert.equal(
    findShippingMethodRadio(container([standard, priority]), { id: '218', label: 'Priority Shipping' }),
    priority,
  );
  assert.equal(
    findShippingMethodRadio(container([standard, priority]), { id: '218', label: 'Missing' }),
    standard,
  );
  assert.equal(findShippingMethodRadio(container([]), { id: '218' }), null);
});

test('findShippingMethodRate returns selected estimated shipping method details', () => {
  const rates = [
    { id: '220', type: 'standard', label: 'Standard Shipping', rate: '0.00' },
    { id: '2276', type: 'priority', label: 'Priority Shipping', rate: '9.95' },
  ];

  assert.equal(findShippingMethodRate(rates, radio('2276')), rates[1]);
  assert.equal(findShippingMethodRate(rates, radio('missing', 'standard')), rates[0]);
  assert.equal(findShippingMethodRate(rates, radio('missing', null, 'Priority Shipping')), rates[1]);
  assert.equal(findShippingMethodRate(rates, null), null);
});

test('clearPreviewState clears signed estimate state', () => {
  const state = {
    currentEstimateToken: 'token', currentPreview: { total: 10 }, previewGeneration: 7,
  };

  clearPreviewState(state);

  assert.equal(state.currentEstimateToken, null);
  assert.equal(state.currentPreview, null);
  assert.equal(state.previewGeneration, 8);
});

test('hasExplicitPaymentSelection is true only after explicit payment selection', () => {
  assert.equal(hasExplicitPaymentSelection({}), false);
  assert.equal(hasExplicitPaymentSelection({ paymentMethodSelected: false }), false);
  assert.equal(hasExplicitPaymentSelection({ paymentMethodSelected: true }), true);
});

test('shouldUpdatePreviewAfterPaymentSelection requires payment and shipping selection', () => {
  assert.equal(shouldUpdatePreviewAfterPaymentSelection({}), false);
  assert.equal(shouldUpdatePreviewAfterPaymentSelection({
    paymentMethodSelected: true,
  }), false);
  assert.equal(shouldUpdatePreviewAfterPaymentSelection({
    selectedShippingMethodId: 'standard',
  }), false);
  assert.equal(shouldUpdatePreviewAfterPaymentSelection({
    paymentMethodSelected: true,
    selectedShippingMethodId: 'standard',
  }), true);
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function previewHarness(t) {
  globalThis.__resetTestState();
  const originalFormData = globalThis.FormData;
  globalThis.FormData = function TestFormData() { return new Map(); };
  t.after(() => {
    globalThis.FormData = originalFormData;
    globalThis.__resetTestState();
  });
  const state = {
    selectedShippingMethodId: 'standard',
    currentEstimateToken: null,
    currentPreview: null,
    previewGeneration: 0,
  };
  const requests = [];
  const arrivals = [];
  globalThis.__setFetchMock((url, init) => {
    assert.ok(url.endsWith('/orders/preview'), `unexpected request: ${url}`);
    const response = deferred();
    requests.push({ body: JSON.parse(init.body), response });
    arrivals[requests.length - 1]?.resolve();
    return response.promise;
  });
  const cart = { getItemsForAPI: () => [{ sku: 'TEST', quantity: 1 }] };
  const config = { getLocale: () => 'us', getLanguage: () => 'en_US' };
  return {
    state,
    requests,
    async start() {
      const arrived = deferred();
      arrivals.push(arrived);
      const pending = updatePreview({}, cart, state, config);
      await arrived.promise;
      return { pending };
    },
    respond(index, body, status = 200) {
      requests[index].response.resolve(new Response(JSON.stringify(body), { status }));
    },
    previews: () => globalThis.__events.filter((event) => event.type === 'checkout:preview'),
  };
}

function applySecondCoupon(state) {
  setCoupons([{ code: 'FIRST' }, { code: 'SECOND' }]);
  state.previewGeneration += 1;
  state.currentEstimateToken = null;
  state.currentPreview = null;
}

test('stale preview success after a second coupon cannot restore the signed preview', async (t) => {
  const harness = previewHarness(t);
  setCoupons([{ code: 'FIRST' }]);
  const { pending } = await harness.start();
  assert.equal(harness.requests[0].body.couponCode, 'FIRST');

  applySecondCoupon(harness.state);
  harness.respond(0, { estimateToken: 'stale-token', total: 100 });
  await pending;

  assert.equal(harness.requests.length, 1, 'replacement preview has not started yet');
  assert.equal(harness.state.currentEstimateToken, null);
  assert.equal(harness.state.currentPreview, null);
  assert.deepEqual(harness.previews(), []);
  assert.deepEqual(getCoupons().map(({ code }) => code), ['FIRST', 'SECOND']);
});

test('stale scalar coupon 422 cannot clear the newly applied coupon pair', async (t) => {
  const harness = previewHarness(t);
  setCoupons([{ code: 'FIRST' }]);
  const { pending } = await harness.start();
  assert.equal(harness.requests[0].body.couponCode, 'FIRST');

  applySecondCoupon(harness.state);
  harness.respond(0, { code: 'ADOBE_COMMERCE_COUPON_EXPIRED' }, 422);
  await pending;

  assert.equal(harness.requests.length, 1, 'replacement preview has not started yet');
  assert.deepEqual(getCoupons().map(({ code }) => code), ['FIRST', 'SECOND']);
  assert.equal(harness.state.currentEstimateToken, null);
  assert.equal(harness.state.currentPreview, null);
  assert.deepEqual(harness.previews(), []);
});

[200, 422].forEach((status) => {
  test(`changed coupon fields reject a stale ${status} response without a generation event`, async (t) => {
    const harness = previewHarness(t);
    setCoupons([{ code: 'FIRST' }]);
    const { pending } = await harness.start();
    setCoupons([{ code: 'FIRST' }, { code: 'SECOND' }]);
    harness.respond(0, status === 200
      ? { estimateToken: 'stale-token', total: 100 }
      : { code: 'ADOBE_COMMERCE_COUPON_EXPIRED' }, status);
    await pending;
    assert.equal(harness.state.currentEstimateToken, null);
    assert.deepEqual(harness.previews(), []);
    assert.deepEqual(getCoupons().map(({ code }) => code), ['FIRST', 'SECOND']);
  });
});

test('overlapping previews retain the newest result when the older request finishes last', async (t) => {
  const harness = previewHarness(t);
  setCoupons([{ code: 'FIRST' }]);
  const older = await harness.start();
  applySecondCoupon(harness.state);
  const newer = await harness.start();
  assert.deepEqual(harness.requests[1].body.couponCode, ['FIRST', 'SECOND']);

  const newestPreview = { estimateToken: 'newest-token', total: 80 };
  harness.respond(1, newestPreview);
  await newer.pending;
  assert.equal(harness.state.currentEstimateToken, 'newest-token');
  assert.deepEqual(harness.state.currentPreview, newestPreview);
  assert.equal(harness.previews().length, 1);

  harness.respond(0, { estimateToken: 'older-token', total: 100 });
  await older.pending;
  assert.equal(harness.state.currentEstimateToken, 'newest-token');
  assert.deepEqual(harness.state.currentPreview, newestPreview);
  assert.deepEqual(harness.previews().map((event) => event.detail.preview), [newestPreview]);
});
