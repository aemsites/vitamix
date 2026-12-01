import { test, expect } from '@playwright/test';
import { getBaseUrl, getCurrentBranch } from '../utils/test-helpers.js';

/**
 * Two tabs share one cart through localStorage. When their gift-with-purchase
 * answers differ (one tab has the server answer, the other only the client
 * check), they must settle on one gift line instead of adding and removing it
 * in turn, which re-runs the cart summary estimate on every flip.
 *
 * Rules come from the non-prod stub; POST /estimate/price is mocked and always
 * grants the gift.
 */

const CART_KEY = 'cart:us';
const PAID_PATH = '/us/en_us/products/ascent-x2';
const GIFT_PATH = '/us/en_us/products/20-ounce-travel-cup';
const COUPON = 'TESTCODE';
const STORED_PRICE = '349.95';
const MINIMUM = 399.95;

function rulesStub(salePrice) {
  return {
    serverCheck: true,
    promotions: [
      {
        id: 'gwp-test',
        name: 'Test gift',
        country: 'us',
        conditions: { minimumSubtotal: MINIMUM, includedProducts: [PAID_PATH] },
        rules: [{ path: GIFT_PATH, price: '0' }],
      },
      ...(salePrice ? [{
        id: 'sale-test',
        country: 'us',
        rules: [{ path: PAID_PATH, price: String(salePrice) }],
      }] : []),
    ],
  };
}

/**
 * Seeds the cart, coupon and rules stub in every tab and mocks the estimate.
 * @returns {Promise<Array<{ summary: boolean, gift: boolean }>>} estimate requests
 */
async function setUp(context, salePrice) {
  const requests = [];
  await context.addInitScript(({
    cartKey, rules, paidPath, price, coupon,
  }) => {
    window.IS_TEST_MODE = true;
    localStorage.setItem('vitamix.priceRules.stub', JSON.stringify(rules));
    if (!localStorage.getItem(cartKey)) {
      localStorage.setItem(cartKey, JSON.stringify({
        version: 1,
        items: [{
          sku: 'gwp-test-paid', quantity: 1, price, name: 'Test Blender', path: paidPath,
        }],
      }));
    }
    sessionStorage.setItem('checkout_coupon_code', coupon);
  }, {
    cartKey: CART_KEY,
    rules: rulesStub(salePrice),
    paidPath: PAID_PATH,
    price: STORED_PRICE,
    coupon: COUPON,
  });
  await context.route('**/us/en_us/products/operations-log', (route) => route.fulfill({ status: 204, body: '' }));
  await context.route('**/estimate/price*', async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') {
      await route.fulfill({ status: 204, body: '' });
      return;
    }
    const body = request.postDataJSON() || {};
    requests.push({
      summary: !!body.couponCode,
      gift: (body.items || []).some((item) => item.custom?.giftWithPurchase),
    });
    await route.fulfill({
      json: {
        subtotal: STORED_PRICE,
        discounts: [],
        ...(body.couponCode ? { couponStatus: [{ code: COUPON, status: 'applied' }] } : {}),
        freeItems: [{ ruleId: 'gwp-test', path: GIFT_PATH, quantity: 1 }],
      },
    });
  });
  return requests;
}

const giftCount = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{"items":[]}')
  .items.filter((item) => item.custom?.giftWithPurchase).length, CART_KEY);

/** Waits until no estimate request arrives for `quietMs`; fails if that never happens. */
async function waitForQuiet(page, requests, quietMs = 2000, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const seen = requests.length;
    // eslint-disable-next-line no-await-in-loop
    await page.waitForTimeout(quietMs);
    if (requests.length === seen) return;
  }
  throw new Error(`estimate requests never stopped (${requests.length} so far)`);
}

test.describe('Gift with purchase across tabs', () => {
  test.describe.configure({ retries: 0, timeout: 90000 });

  let cartUrl;

  test.beforeAll(async () => {
    cartUrl = `${getBaseUrl(await getCurrentBranch())}/us/en_us/order/cart?cart=edge&martech=off`;
  });

  test('two tabs with different gift answers settle on one gift', async ({ context, page }) => {
    const requests = await setUp(context);
    await page.goto(cartUrl);
    await expect.poll(() => giftCount(page), { timeout: 15000 }).toBe(1);
    await waitForQuiet(page, requests);

    const before = requests.length;
    const second = await context.newPage();
    await second.goto(cartUrl);
    await waitForQuiet(page, requests);

    expect(requests.length - before).toBeLessThan(20);
    expect(await giftCount(page)).toBe(1);
    expect(await giftCount(second)).toBe(1);
    const settled = requests.length;
    await page.waitForTimeout(3000);
    expect(requests.length).toBe(settled);
  });

  test('a catalog promotion price keeps the gift in a new tab', async ({ context, page }) => {
    const requests = await setUp(context, 449.95);
    await page.goto(cartUrl);
    await expect.poll(() => giftCount(page), { timeout: 15000 }).toBe(1);
    await waitForQuiet(page, requests);

    const before = requests.length;
    const second = await context.newPage();
    await second.goto(cartUrl);
    await waitForQuiet(page, requests);

    const withoutGift = requests.slice(before).filter((r) => r.summary && !r.gift);
    expect(withoutGift).toHaveLength(0);
    expect(await giftCount(second)).toBe(1);
  });
});
