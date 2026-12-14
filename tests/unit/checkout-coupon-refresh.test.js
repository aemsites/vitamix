import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../../blocks/checkout/checkout.js', import.meta.url), 'utf8');

test('coupon changes clear the signed preview before refreshing shipping', () => {
  const listener = source.match(/document\.addEventListener\('checkout:coupon-apply', \(\) => \{[\s\S]*?\n {2}\}\);/);
  assert.ok(listener, 'coupon refresh listener exists');
  const state = {
    previewGeneration: 7,
    currentEstimateToken: 'old-token',
    currentEstimatePayload: { couponCode: ['FIRST', 'SECOND'] },
    currentPreview: { estimateToken: 'old-token' },
  };
  let onCouponApply;
  let refreshed = false;
  runInNewContext(listener[0], {
    document: { addEventListener: (type, handler) => { onCouponApply = handler; } },
    state,
    refreshShipping: () => {
      assert.equal(state.previewGeneration, 8, 'pending previews are invalidated before shipping refresh');
      assert.equal(state.currentEstimateToken, null);
      assert.equal(state.currentEstimatePayload, null);
      assert.equal(state.currentPreview, null);
      refreshed = true;
    },
  });
  onCouponApply();
  assert.equal(refreshed, true);
  assert.equal(state.previewGeneration, 8);
});
