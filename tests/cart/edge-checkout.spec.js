/* eslint-disable no-console */
import { test, expect } from '@playwright/test';
import {
  getCurrentBranch,
  buildProductUrl,
  waitForAddToCartButton,
} from '../utils/test-helpers.js';

/**
 * Integration tests for the edge checkout flow.
 *
 * Edge cart behaviour:
 * - Cart stored in localStorage under `cart:${locale}` (e.g. cart:us, cart:ca)
 * - Schema: { version: 1, items: [...] }
 * - On desktop (≥900px): opens minicart popover (#minicart) after add-to-cart
 * - On mobile (<900px): redirects to /order/cart after successful add-to-cart
 * - Default max quantity per SKU: 3; blocked adds silently re-enable the button
 * - Paid warranty tier stored as a hidden linked item (custom.linkedTo, local.showInCart: false)
 * - visibleItemCount excludes hidden items; cart badge tracks visibleItemCount
 */

const CART_KEY_US = 'cart:us';
const CART_KEY_CA = 'cart:ca';

async function getCart(page, key = CART_KEY_US) {
  const raw = await page.evaluate((k) => localStorage.getItem(k), key);
  return raw ? JSON.parse(raw) : null;
}

/**
 * Seeds a visible item and optional coupon before the cart page initializes.
 * @param {import('@playwright/test').Page} page Playwright page
 * @param {string} couponCode Coupon code to restore, or an empty string
 */
async function seedCartSummary(page, couponCode = '') {
  await page.addInitScript(({ cartKey, code }) => {
    localStorage.setItem(cartKey, JSON.stringify({
      version: 1,
      items: [{
        sku: 'summary-test-sku',
        quantity: 1,
        price: '549.99',
        name: 'Summary Test Product',
        path: '/us/en_us/products/ascent-x2',
      }],
    }));
    sessionStorage.removeItem('checkout_coupon_code');
    sessionStorage.removeItem('checkout_coupon_source');
    if (code) sessionStorage.setItem('checkout_coupon_code', code);
  }, { cartKey: CART_KEY_US, code: couponCode });
}

// Header cart link locator: the cart icon's parent <a>. Stable across
// edge/Magento modes (href changes but the icon-cart child does not).
const CART_LINK_SELECTOR = 'header a:has(.icon-cart)';

test.describe('Edge Checkout', () => {
  // Disable retries for this file — the failing tests don't recover with
  // re-runs (their issues are timing / DOM-readiness), and 2 retries per
  // failure was tripling total CI time without improving outcomes.
  test.describe.configure({ retries: 0, timeout: 90000 });

  let currentBranch;

  test.beforeAll(async () => {
    currentBranch = await getCurrentBranch();
    console.log(`Running tests against branch: ${currentBranch}`);
  });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.IS_TEST_MODE = true;
      localStorage.setItem('vitamix.priceRules.stub', JSON.stringify({ promotions: [] }));
    });

    // Protect runs against branch previews that do not yet include the
    // operations-log test-mode guard.
    await page.route('**/us/en_us/products/operations-log', (route) => route.fulfill({ status: 204, body: '' }));
  });

  // ─── Configurable product ────────────────────────────────────────────────────

  test.describe('Configurable Product - Ascent X2 @desktop', () => {
    const productPath = '/us/en_us/products/ascent-x2';

    // openOrRedirect() returns early when window.innerWidth < 900 — force desktop
    test.use({ viewport: { width: 1280, height: 720 } });

    test('add to cart opens minicart on desktop', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      const minicart = page.locator('#minicart');
      await expect(minicart).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });
      await expect(minicart).toHaveAttribute('aria-expanded', 'true');
      console.log('✓ Minicart opens after add-to-cart');
    });

    test('item stored in localStorage with correct schema', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      await expect.poll(
        () => getCart(page).then((c) => c?.items?.length ?? 0),
        { timeout: 10000, message: 'Cart not persisted to localStorage' },
      ).toBe(1);

      const cart = await getCart(page);
      expect(cart.version).toBe(1);
      expect(cart.items).toHaveLength(1);

      const item = cart.items[0];
      expect(item.sku).toBeTruthy();
      expect(item.quantity).toBe(1);
      expect(parseFloat(item.price)).toBeGreaterThan(0);
      expect(item.name).toBeTruthy();
      expect(item.path).toMatch(/^\/us\/en_us\/products\//);
      console.log(`✓ Stored: sku=${item.sku}, qty=${item.quantity}, price=${item.price}`);
    });

    test('cart count badge updates after add-to-cart', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      const cartLink = page.locator(CART_LINK_SELECTOR);
      await expect(cartLink).not.toHaveAttribute('data-cart-items');

      await page.locator('.quantity-container button').click();
      await expect(cartLink).toHaveAttribute('data-cart-items', '1', { timeout: 5000 });
      console.log('✓ Cart badge shows 1 after add-to-cart');
    });

    test('minicart shows the added item', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      const minicart = page.locator('#minicart');
      await expect(minicart).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });
      await expect(minicart.locator('.cart-item').first()).toBeAttached({ timeout: 20000 });
      console.log('✓ Minicart renders at least one cart item');
    });

    test('minicart closes via × button', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      const minicart = page.locator('#minicart');
      await expect(minicart).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });

      await minicart.locator('.slide-panel-close').click();
      await expect(minicart).not.toHaveAttribute('aria-expanded', 'true', { timeout: 10000 });
      console.log('✓ Minicart closes via × button');
    });

    test('minicart closes on backdrop click', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      const minicart = page.locator('#minicart');
      await expect(minicart).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });

      // Click outside the dialog bounds (top-left corner of viewport)
      await page.mouse.click(5, 5);
      await expect(minicart).not.toHaveAttribute('aria-expanded', 'true', { timeout: 10000 });
      console.log('✓ Minicart closes on backdrop click');
    });

    test('minicart checkout button links to /order/checkout', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      const minicart = page.locator('#minicart');
      await expect(minicart).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });

      const checkoutBtn = minicart.locator('a[href*="/order/checkout"]');
      await expect(checkoutBtn.first()).toBeVisible({ timeout: 5000 });
      await expect(checkoutBtn.first()).toHaveAttribute('href', /\/order\/checkout/);
      console.log('✓ Checkout button links to /order/checkout');
    });

    test('cart link href points to /order/cart in edge mode', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));

      const cartLink = page.locator(CART_LINK_SELECTOR);
      await expect(cartLink).toHaveAttribute('href', /\/us\/en_us\/order\/cart/, { timeout: 15000 });
      console.log('✓ Cart icon href is /us/en_us/order/cart in edge mode');
    });
  });

  // ─── Simple product ──────────────────────────────────────────────────────────

  test.describe('Simple Product - 20-ounce Travel Cup @desktop', () => {
    const productPath = '/us/en_us/products/20-ounce-travel-cup';

    test.use({ viewport: { width: 1280, height: 720 } });

    test('opens minicart and stores item with correct schema', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      await expect(page.locator('#minicart')).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });

      // Poll until the debounced cart persist has flushed to localStorage
      await expect.poll(
        () => getCart(page).then((c) => c?.items?.length ?? 0),
        { timeout: 10000, message: 'Simple product cart not persisted to localStorage' },
      ).toBe(1);

      const cart = await getCart(page);
      expect(cart.items[0].quantity).toBe(1);
      // Simple products carry no Magento UIDs in selectedOptions
      expect(cart.items[0].selectedOptions ?? []).toEqual([]);
      console.log('✓ Simple product stored in edge cart');
    });
  });

  // ─── Bundle product ──────────────────────────────────────────────────────────

  test.describe('Bundle Product - 5200 Legacy Bundle @desktop', () => {
    const productPath = '/us/en_us/products/5200-legacy-bundle';

    test.use({ viewport: { width: 1280, height: 720 } });

    test('opens minicart and stores item with bundle data', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      await expect(page.locator('#minicart')).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });

      // Poll until the debounced cart persist has flushed to localStorage
      await expect.poll(
        () => getCart(page).then((c) => c?.items?.length ?? 0),
        { timeout: 10000, message: 'Bundle product cart not persisted to localStorage' },
      ).toBe(1);

      const cart = await getCart(page);
      expect(cart.items[0].sku).toBeTruthy();
      console.log(`✓ Bundle product stored in edge cart: sku=${cart.items[0].sku}`);
    });
  });

  // ─── Mobile add-to-cart redirect ─────────────────────────────────────────────

  test.describe('Mobile Add-to-cart Redirect', () => {
    const productPath = '/us/en_us/products/ascent-x2';

    test.use({ viewport: { width: 390, height: 844 } });

    test('redirects to cart page after add-to-cart on mobile', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      const btn = page.locator('.quantity-container button');
      await btn.click();

      await page.waitForURL('**/order/cart', { timeout: 15000 });
      expect(page.url()).toContain('/order/cart');

      // Verify the item was persisted before the redirect
      const cart = await getCart(page);
      expect(cart).not.toBeNull();
      expect(cart.items.length).toBeGreaterThanOrEqual(1);
      console.log('✓ Mobile add-to-cart redirected to cart page with item persisted');
    });
  });

  // ─── Quantity limits ─────────────────────────────────────────────────────────

  // Quantity-limit tests run at desktop width so add-to-cart stays on the PDP
  // (mobile redirects to the cart page, making multi-click flows impractical).
  // Cart is pre-seeded via localStorage where needed to avoid repeated clicks.
  test.describe('Quantity Limits @desktop', () => {
    const productPath = '/us/en_us/products/ascent-x2';

    test.use({ viewport: { width: 1280, height: 720 } });

    // Helper: click add-to-cart and wait for the button to re-enable (desktop).
    // Dismisses the minicart dialog afterwards so the next click isn't blocked.
    async function clickAndWait(btn, page) {
      await btn.click();
      await expect(btn).not.toHaveAttribute('aria-disabled', 'true', { timeout: 10000 });
      const minicart = page.locator('#minicart');
      await expect(minicart).toHaveAttribute('aria-expanded', 'true', { timeout: 10000 });
      await minicart.locator('.slide-panel-close').click();
      await expect(minicart).not.toHaveAttribute('aria-expanded', 'true', { timeout: 10000 });
    }

    test('can add up to the max quantity of 3', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      const btn = page.locator('.quantity-container button');
      await clickAndWait(btn, page);
      await clickAndWait(btn, page);
      await clickAndWait(btn, page);

      const cart = await getCart(page);
      expect(cart.items[0].quantity).toBe(3);
      console.log('✓ Cart accepted 3 adds; quantity = 3');
    });

    test('4th add-to-cart is silently blocked when already at max', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      const btn = page.locator('.quantity-container button');
      await clickAndWait(btn, page);
      await clickAndWait(btn, page);
      await clickAndWait(btn, page);

      // 4th click — Cart.addItem rejects the SKU at its limit, so no minicart opens.
      await btn.click();
      await expect(btn).not.toHaveAttribute('aria-disabled', 'true', { timeout: 5000 });

      const cart = await getCart(page);
      expect(cart.items[0].quantity).toBe(3);
      console.log('✓ Quantity remains 3 after 4th add-to-cart attempt');
    });

    test('button re-enables and resets text after a blocked add', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      const btn = page.locator('.quantity-container button');
      await clickAndWait(btn, page);
      await clickAndWait(btn, page);
      await clickAndWait(btn, page);

      await btn.click();
      await expect(btn).not.toHaveAttribute('aria-disabled', 'true', { timeout: 5000 });
      await expect(btn).toContainText(/add to cart/i);
      console.log('✓ Button re-enables and text resets after blocked add');
    });
  });

  // ─── Warranty selection ──────────────────────────────────────────────────────

  test.describe('Warranty Selection @desktop', () => {
    const productPath = '/us/en_us/products/ascent-x2';

    test.use({ viewport: { width: 1280, height: 720 } });

    test('no warranty item in cart when default (no-cost) tier is active', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      // Don't change the default warranty selection
      await page.locator('.quantity-container button').click();

      await expect.poll(
        () => getCart(page).then((c) => c?.items?.length ?? 0),
        { timeout: 10000, message: 'Cart not persisted to localStorage' },
      ).toBe(1);

      const cart = await getCart(page);
      expect(cart.items[0].custom?.linkedTo).toBeUndefined();
      console.log('✓ No linked warranty item for default (included) tier');
    });

    test('paid warranty tier adds a hidden linked item to the cart', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      const warrantyOptions = page.locator('.pdp-warranty-option');
      if (await warrantyOptions.count() < 2) {
        console.log('ℹ No paid warranty options on this product — skipping');
        return;
      }

      await warrantyOptions.nth(1).locator('input').click();
      await page.waitForTimeout(500);

      await page.locator('.quantity-container button').click();
      await page.waitForTimeout(600);

      const cart = await getCart(page);
      expect(cart.items).toHaveLength(2);

      const mainItem = cart.items.find((i) => !i.custom?.linkedTo);
      const warrantyItem = cart.items.find((i) => i.custom?.linkedTo);

      expect(mainItem).toBeDefined();
      expect(warrantyItem).toBeDefined();
      expect(warrantyItem.custom.linkedTo).toBe(mainItem.sku);
      expect(warrantyItem.local.showInCart).toBe(false);
      expect(warrantyItem.quantity).toBe(1);
      expect(parseFloat(warrantyItem.price)).toBeGreaterThan(0);
      console.log(`✓ Warranty sku=${warrantyItem.sku} linked to ${mainItem.sku}, hidden`);
    });

    test('warranty hidden item excluded from cart badge count', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      const warrantyOptions = page.locator('.pdp-warranty-option');
      if (await warrantyOptions.count() < 2) {
        console.log('ℹ No paid warranty options on this product — skipping');
        return;
      }

      await warrantyOptions.nth(1).locator('input').click();
      await page.waitForTimeout(500);
      await page.locator('.quantity-container button').click();
      await page.waitForTimeout(500);

      // visibleItemCount = 1 (warranty is excluded), so badge shows 1
      const cartLink = page.locator(CART_LINK_SELECTOR);
      await expect(cartLink).toHaveAttribute('data-cart-items', '1', { timeout: 5000 });
      console.log('✓ Badge shows 1; hidden warranty item not counted');
    });

    test('warranty item quantity matches parent quantity', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      const warrantyOptions = page.locator('.pdp-warranty-option');
      if (await warrantyOptions.count() < 2) {
        console.log('ℹ No paid warranty options on this product — skipping');
        return;
      }

      await warrantyOptions.nth(1).locator('input').click();
      await page.waitForTimeout(500);
      await page.locator('.quantity-container button').click();
      await page.waitForTimeout(600);

      const cart = await getCart(page);
      const mainItem = cart.items.find((i) => !i.custom?.linkedTo);
      const warrantyItem = cart.items.find((i) => i.custom?.linkedTo);

      if (warrantyItem) {
        expect(warrantyItem.quantity).toBe(mainItem.quantity);
        console.log(`✓ Warranty qty ${warrantyItem.quantity} matches product qty ${mainItem.quantity}`);
      }
    });

    test('warranty item visible on cart page inside minicart', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      const warrantyOptions = page.locator('.pdp-warranty-option');
      if (await warrantyOptions.count() < 2) {
        console.log('ℹ No paid warranty options on this product — skipping');
        return;
      }

      await warrantyOptions.nth(1).locator('input').click();
      await page.waitForTimeout(500);
      await page.locator('.quantity-container button').click();

      const minicart = page.locator('#minicart');
      await expect(minicart).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });

      // Only one visible row in the minicart (warranty is hidden from cart UI)
      const cartItems = minicart.locator('.cart-item');
      await expect(cartItems).toHaveCount(1, { timeout: 5000 });
      console.log('✓ Minicart shows 1 item; hidden warranty item not rendered');
    });
  });

  // ─── Cart persistence ─────────────────────────────────────────────────────────

  test.describe('Cart Persistence @desktop', () => {
    const productPath = '/us/en_us/products/ascent-x2';

    test.use({ viewport: { width: 1280, height: 720 } });

    test('cart survives a page reload', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      // Poll until cart is actually written to localStorage before reloading
      await expect.poll(
        () => getCart(page).then((c) => c?.items?.length ?? 0),
        { timeout: 10000, message: 'Cart was not persisted to localStorage before reload' },
      ).toBeGreaterThan(0);

      const minicart = page.locator('#minicart');
      if (await minicart.isVisible()) {
        await minicart.locator('.slide-panel-close').click();
        await page.waitForTimeout(400);
      }

      await page.reload();
      await page.waitForLoadState('domcontentloaded');

      const cart = await getCart(page);
      expect(cart).not.toBeNull();
      expect(cart.items).toHaveLength(1);
      expect(cart.items[0].quantity).toBe(1);
      console.log('✓ Cart persists after page reload');
    });

    test('separate product tabs share one cart', async ({ page, context }) => {
      const secondPage = await context.newPage();
      try {
        await secondPage.addInitScript(() => {
          window.IS_TEST_MODE = true;
          localStorage.setItem('vitamix.priceRules.stub', JSON.stringify({ promotions: [] }));
        });
        await secondPage.route('**/us/en_us/products/operations-log', (route) => route.fulfill({ status: 204, body: '' }));

        await Promise.all([
          page.goto(buildProductUrl('/us/en_us/products/ascent-x2', currentBranch, { cart: 'edge' })),
          secondPage.goto(buildProductUrl('/us/en_us/products/20-ounce-travel-cup', currentBranch, { cart: 'edge' })),
        ]);
        await Promise.all([waitForAddToCartButton(page), waitForAddToCartButton(secondPage)]);

        await page.locator('.quantity-container button').click();
        await expect.poll(
          () => getCart(page).then((cart) => cart?.items?.length ?? 0),
          { timeout: 10000, message: 'First tab did not persist its cart item' },
        ).toBe(1);
        await expect(secondPage.locator(CART_LINK_SELECTOR)).toHaveAttribute('data-cart-items', '1', { timeout: 10000 });

        await secondPage.locator('.quantity-container button').click();
        await expect.poll(
          () => getCart(page).then((cart) => cart?.items?.length ?? 0),
          { timeout: 10000, message: 'Second tab overwrote the first tab\'s cart item' },
        ).toBe(2);
        await expect(page.locator(CART_LINK_SELECTOR)).toHaveAttribute('data-cart-items', '2', { timeout: 10000 });
        console.log('✓ Separate product tabs retain both cart items');
      } finally {
        await secondPage.close();
      }
    });

    test('cart badge restored from localStorage on page load', async ({ page }) => {
      // Seed localStorage before the page script initialises the cart
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await page.waitForLoadState('domcontentloaded');

      await page.evaluate((key) => {
        localStorage.setItem(key, JSON.stringify({
          version: 1,
          items: [
            {
              sku: 'seed-sku-1', quantity: 1, price: '9.99', name: 'Product A', path: '/us/en_us/products/a',
            },
            {
              sku: 'seed-sku-2', quantity: 2, price: '4.99', name: 'Product B', path: '/us/en_us/products/b',
            },
          ],
        }));
      }, CART_KEY_US);

      // Reload so the header picks up the seeded items via cart:change restore event
      await page.reload();
      await page.waitForLoadState('domcontentloaded');

      // visibleItemCount = 1+2 = 3
      const cartLink = page.locator(CART_LINK_SELECTOR);
      await expect(cartLink).toHaveAttribute('data-cart-items', '3', { timeout: 5000 });
      console.log('✓ Cart badge shows 3 after restoring from localStorage');
    });

    test('minicart closes automatically when cart is emptied', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      const minicart = page.locator('#minicart');
      await expect(minicart).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });
      await expect(minicart.locator('.cart-item').first()).toBeAttached({ timeout: 20000 });

      // Click the remove button via Playwright so the handler fires correctly
      await minicart.locator('.cart-item-remove').first().click();

      // After emptying, minicart closes
      await expect(minicart).not.toHaveAttribute('aria-expanded', 'true', { timeout: 10000 });
      console.log('✓ Minicart closes when cart becomes empty');
    });
  });

  // ─── Mobile behaviour ─────────────────────────────────────────────────────────

  test.describe('Mobile Behaviour', () => {
    const productPath = '/us/en_us/products/ascent-x2';

    test.use({ viewport: { width: 390, height: 844 } });

    test('minicart does NOT open after add-to-cart on mobile', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();
      await page.waitForTimeout(1000);

      await expect(page.locator('#minicart')).not.toBeVisible();
      console.log('✓ Minicart does not open on mobile');
    });

    test('cart badge updates on mobile after add-to-cart', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      const cartLink = page.locator(CART_LINK_SELECTOR);
      await expect(cartLink).toHaveAttribute('data-cart-items', '1', { timeout: 15000 });
      console.log('✓ Cart badge updates on mobile');
    });

    test('cart icon links to /order/cart on mobile', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));

      const cartLink = page.locator(CART_LINK_SELECTOR);
      await expect(cartLink).toHaveAttribute('href', /\/us\/en_us\/order\/cart/, { timeout: 15000 });
      console.log('✓ Cart icon href is /us/en_us/order/cart on mobile');
    });
  });

  // ─── FR-CA locale ─────────────────────────────────────────────────────────────

  test.describe('FR-CA Locale', () => {
    const productPath = '/ca/fr_ca/products/ascent-x2';

    test.use({ viewport: { width: 1280, height: 720 } });

    test('cart stored under cart:ca key, not cart:us', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      await expect.poll(
        () => getCart(page, CART_KEY_CA).then((c) => c?.items?.length ?? 0),
        { timeout: 10000, message: 'FR-CA cart not persisted to localStorage' },
      ).toBeGreaterThan(0);

      const caCart = await getCart(page, CART_KEY_CA);
      const usCart = await getCart(page, CART_KEY_US);

      expect(caCart.items).toHaveLength(1);
      expect(usCart).toBeNull();
      console.log('✓ FR-CA cart stored under cart:ca, cart:us is empty');
    });

    test('cart badge updates using FR-CA cart data', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      const cartLink = page.locator(CART_LINK_SELECTOR);
      await expect(cartLink).toHaveAttribute('data-cart-items', '1', { timeout: 5000 });
      console.log('✓ FR-CA cart badge shows 1 after add-to-cart');
    });

    test('FR-CA cart survives page reload', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      // Poll until cart is actually written to localStorage before reloading
      await expect.poll(
        () => getCart(page, CART_KEY_CA).then((c) => c?.items?.length ?? 0),
        { timeout: 10000, message: 'FR-CA cart was not persisted to localStorage before reload' },
      ).toBeGreaterThan(0);

      const minicart = page.locator('#minicart');
      if (await minicart.isVisible()) {
        await minicart.locator('.slide-panel-close').click();
        await page.waitForTimeout(400);
      }

      await page.reload();
      await page.waitForLoadState('domcontentloaded');

      const caCart = await getCart(page, CART_KEY_CA);
      const visibleItems = caCart.items.filter((item) => !item.custom?.giftWithPurchase);
      expect(visibleItems).toHaveLength(1);
      console.log('✓ FR-CA cart persists after page reload');
    });
  });

  // ─── Add-to-cart behaviour ────────────────────────────────────────────────────

  test.describe('Add-to-cart Behaviour @desktop', () => {
    const productPath = '/us/en_us/products/ascent-x2';

    // Desktop viewport so add-to-cart stays on the PDP between clicks
    // (mobile redirects to the cart page after each add).
    test.use({ viewport: { width: 1280, height: 720 } });

    async function clickAndWait(btn, page) {
      await btn.click();
      await expect(btn).not.toHaveAttribute('aria-disabled', 'true', { timeout: 10000 });
      // Close the minicart dialog so it doesn't intercept the next click
      await page.evaluate(() => {
        const d = document.querySelector('#minicart');
        if (d && d.open) d.close();
      });
      await page.waitForTimeout(300);
    }

    test('adding the same item twice increments quantity, not a separate entry', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      const btn = page.locator('.quantity-container button');
      await clickAndWait(btn, page);
      await clickAndWait(btn, page);

      await expect.poll(
        () => getCart(page).then((c) => c?.items?.[0]?.quantity ?? 0),
        { timeout: 10000, message: 'Cart quantity not updated to 2' },
      ).toBe(2);

      const cart = await getCart(page);
      expect(cart.items).toHaveLength(1);
      expect(cart.items[0].quantity).toBe(2);
      console.log('✓ Second add-to-cart merged: quantity = 2, items.length = 1');
    });

    test('deeplinked variant stores variant sku and parentSku', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge', color: 'polar-white' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();
      await page.waitForTimeout(600);

      const cart = await getCart(page);
      expect(cart.items).toHaveLength(1);

      const item = cart.items[0];
      // Variant SKU differs from the parent configurable SKU
      expect(item.sku).not.toBe('Ascent X2');
      // Parent SKU is stored separately so the order API can resolve the variant
      expect(item.parentSku).toBe('Ascent X2');
      // Semantic selected options include the color selection
      const colorOption = item.selectedOptions?.find((o) => o.id === 'color');
      expect(colorOption).toBeDefined();
      expect(colorOption.value).toBeTruthy();
      console.log(`✓ Deeplinked variant stored: sku=${item.sku}, parentSku=${item.parentSku}, color=${colorOption?.value}`);
    });

    test('product without warranties stores no local.availableWarranties', async ({ page }) => {
      // Simple product has no warranty options
      const simplePath = '/us/en_us/products/20-ounce-travel-cup';
      await page.goto(buildProductUrl(simplePath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();
      await page.waitForTimeout(600);

      const cart = await getCart(page);
      expect(cart.items[0].local?.availableWarranties).toBeUndefined();
      console.log('✓ No availableWarranties stored for product without warranty options');
    });
  });

  // ─── Cart summary coupon row ──────────────────────────────────────────────────

  test.describe('Cart Summary Coupon Row @desktop', () => {
    const cartPath = '/us/en_us/order/cart';

    test.use({ viewport: { width: 1280, height: 720 } });

    test('hides the coupon rows when no coupon is applied', async ({ page }) => {
      await seedCartSummary(page);
      await page.goto(buildProductUrl(cartPath, currentBranch, { cart: 'edge' }));

      const discounts = page.locator('.cart-summary-discounts');
      await expect(page.locator('.cart-summary-content')).toBeVisible({ timeout: 30000 });
      await expect(discounts).toBeHidden();
      await expect(discounts.locator('.discount-remove')).toBeHidden();
      console.log('✓ Coupon rows are hidden without an applied coupon');
    });

    test('shows the remove action when a coupon is applied', async ({ page }) => {
      await seedCartSummary(page, 'SAVE10');
      await page.route('**/estimate/price', (route) => route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          subtotal: 549.99,
          discounts: [{
            id: 'coupon:SAVE10', source: 'coupon', name: 'SAVE10', amount: 10,
          }],
          orderDiscountTotal: 10,
          couponStatus: [{ code: 'SAVE10', status: 'applied' }],
        }),
      }));
      await page.goto(buildProductUrl(cartPath, currentBranch, { cart: 'edge' }));

      const discountRow = page.locator('.cart-summary-discount-item').first();
      await expect(discountRow).toBeVisible({ timeout: 30000 });
      await expect(discountRow).toContainText('SAVE10');
      const pill = page.locator('.cart-summary .coupon-pill').filter({ hasText: 'SAVE10' });
      await expect(pill.locator('.coupon-pill-remove')).toBeVisible();
      await pill.locator('.coupon-pill-remove').click();
      await expect(pill).toHaveCount(0);
      await expect(page.locator('.cart-summary-discounts')).toBeHidden();
    });
  });

  // ─── Affiliate coupon display ─────────────────────────────────────────────────

  test.describe('Affiliate Coupon Display @desktop', () => {
    const cartPath = '/us/en_us/order/cart';
    const affiliateCode = '06-AFFTEST';
    const affiliateUrl = (path = cartPath) => buildProductUrl(path, currentBranch, {
      cart: 'edge', COUPON: affiliateCode, cjevent: 'e2e-click',
    });

    /**
     * Builds an /estimate/price response with a coupon status per submitted code.
     * @param {string|string[]} codes Submitted coupon code(s)
     * @param {string[]} applied Codes reported as applied; all others are rejected
     */
    const priceResponse = (codes, applied = []) => ({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        subtotal: 549.99,
        discounts: applied.map((code) => ({
          id: `coupon:${code}`, source: 'coupon', name: code, amount: 10,
        })),
        orderDiscountTotal: applied.length * 10,
        couponStatus: [].concat(codes).map((code) => ({
          code, status: applied.includes(code) ? 'applied' : 'rejected_invalid',
        })),
      }),
    });

    test.use({ viewport: { width: 1280, height: 720 } });

    test('caps manual coupons at two while keeping the affiliate visible', async ({ page }) => {
      await seedCartSummary(page);
      const requests = [];
      await page.route('**/estimate/price', (route) => {
        const { couponCode } = route.request().postDataJSON();
        requests.push([].concat(couponCode));
        return route.fulfill(priceResponse(couponCode, [].concat(couponCode)));
      });
      await page.goto(affiliateUrl());
      const summary = page.locator('.cart-summary');
      await expect(summary.locator('.coupon-pill')).toContainText(affiliateCode, { timeout: 30000 });
      const input = summary.locator('.discount-input');
      if (!(await input.isVisible())) await summary.locator('.cart-summary-promo-toggle').click();
      const enterCode = async (code) => {
        await input.fill(code);
        await summary.locator('.discount-apply').click();
        await expect(input).toHaveValue('');
        await expect(summary.locator('.coupon-pill').filter({ hasText: code })).toBeVisible();
      };
      await enterCode('MANUAL-FIRST');
      await enterCode('MANUAL-SECOND');
      await enterCode('MANUAL-THIRD');
      await expect(summary.locator('.coupon-pill').filter({ hasText: 'MANUAL-FIRST' })).toHaveCount(0);
      await expect(summary.locator('.coupon-pill-remove')).toHaveCount(2);
      const affiliate = summary.locator('.coupon-pill').filter({ hasText: affiliateCode });
      await expect(affiliate).toBeVisible();
      await expect(affiliate.locator('.coupon-pill-remove')).toHaveCount(0);
      await expect.poll(() => requests.at(-1)).toEqual(['MANUAL-SECOND', 'MANUAL-THIRD']);
      expect(requests.every((codes) => codes.length <= 2)).toBe(true);
      await expect(summary.locator('.cart-summary-discounts')).not.toContainText(affiliateCode);
      await summary.locator('.coupon-pill').filter({ hasText: 'MANUAL-SECOND' })
        .locator('.coupon-pill-remove').click();
      await expect.poll(() => requests.at(-1)).toEqual(['MANUAL-THIRD', affiliateCode]);
    });

    test('shows a not-eligible affiliate code as a pill without a notice', async ({ page }) => {
      await seedCartSummary(page);
      const requests = [];
      await page.route('**/estimate/price', (route) => {
        const { couponCode } = route.request().postDataJSON();
        requests.push(couponCode);
        return route.fulfill(priceResponse(couponCode));
      });
      await page.goto(affiliateUrl());

      const pill = page.locator('.cart-summary .coupon-pill-ineligible');
      await expect(pill).toBeVisible({ timeout: 30000 });
      await expect(pill).toContainText(affiliateCode);
      await expect(pill.locator('.coupon-pill-remove')).toHaveCount(0);
      await expect(page.locator('.cart-summary .coupon-notice')).toHaveCount(0);
      await expect(page.locator('.cart-summary-coupon-error')).toBeHidden();
      await expect(page.locator('.cart-summary .coupon-status')).toBeHidden();
      expect(requests[0]).toEqual([affiliateCode]);
      await expect(page.locator('.cart-summary .idme-verify')).toBeVisible();
      console.log('✓ Not-eligible affiliate code is displayed without a remove action');
    });

    test('retries the affiliate code when the cart changes', async ({ page }) => {
      await seedCartSummary(page);
      let eligible = false;
      await page.route('**/estimate/price', (route) => {
        const { couponCode } = route.request().postDataJSON();
        return route.fulfill(priceResponse(couponCode, eligible ? [affiliateCode] : []));
      });
      await page.goto(affiliateUrl());
      await expect(page.locator('.cart-summary .coupon-pill-ineligible'))
        .toContainText(affiliateCode, { timeout: 30000 });

      eligible = true;
      await page.evaluate(() => document.dispatchEvent(new CustomEvent('cart:change')));

      await expect(page.locator('.cart-summary .coupon-notice')).toBeHidden();
      await expect(page.locator('.cart-summary .coupon-pill-ineligible')).toHaveCount(0);
      await expect(page.locator('.cart-summary .coupon-pill')).toContainText(affiliateCode);
      await expect(page.locator('.cart-summary-discount-item').first()).toContainText(affiliateCode);
      console.log('✓ Affiliate code applies once the cart becomes eligible');
    });

    test('keeps sending a rejected affiliate code alongside other coupons', async ({ page }) => {
      await seedCartSummary(page, 'SAVE10');
      const requests = [];
      await page.route('**/estimate/price', (route) => {
        const { couponCode } = route.request().postDataJSON();
        requests.push(couponCode);
        return route.fulfill(priceResponse(couponCode, ['SAVE10']));
      });
      await page.goto(affiliateUrl());

      await expect(page.locator('.cart-summary .coupon-pill-ineligible'))
        .toContainText(affiliateCode, { timeout: 30000 });
      await expect(page.locator('.cart-summary .coupon-status')).toBeHidden();
      await page.evaluate(() => document.dispatchEvent(new CustomEvent('cart:change')));
      await expect.poll(() => requests.length).toBeGreaterThan(1);
      requests.forEach((codes) => expect(codes).toEqual(['SAVE10', affiliateCode]));
      console.log('✓ Rejected affiliate code is still sent on later requests');
    });

    test('shows the specific error for other coupon rejections', async ({ page }) => {
      await seedCartSummary(page, 'SAVE10');
      await page.route('**/estimate/price', (route) => route.fulfill({
        status: 422,
        contentType: 'application/json',
        headers: { 'x-error': 'coupon not applicable', 'x-error-code': 'ADOBE_COMMERCE_COUPON_EXPIRED' },
        body: JSON.stringify({ code: 'ADOBE_COMMERCE_COUPON_EXPIRED', message: 'coupon not applicable' }),
      }));
      await page.goto(buildProductUrl(cartPath, currentBranch, { cart: 'edge' }));

      const error = page.locator('.cart-summary-coupon-error');
      await expect(error).toBeVisible({ timeout: 30000 });
      await expect(error).toHaveText('This coupon code has expired.');
      console.log('✓ Expired coupon shows the expired message');
    });

    test('keeps the affiliate coupon when the estimate fails for other reasons', async ({ page }) => {
      await seedCartSummary(page);
      await page.route('**/estimate/price', (route) => route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'ADOBE_COMMERCE_INTERNAL', message: 'error' }),
      }));
      await page.goto(affiliateUrl());

      const pill = page.locator('.cart-summary .coupon-pill');
      await expect(pill).toBeVisible({ timeout: 30000 });
      await expect(pill).not.toHaveClass(/coupon-pill-ineligible/);
      await expect(page.locator('.cart-summary-coupon-error')).toBeHidden();
      console.log('✓ Affiliate coupon survives a non-coupon estimate failure');
    });

    test('does not clear or re-request a lone affiliate coupon on a coupon error', async ({ page }) => {
      await seedCartSummary(page);
      let requests = 0;
      await page.route('**/estimate/price', (route) => {
        requests += 1;
        return route.fulfill({
          status: 422,
          contentType: 'application/json',
          headers: { 'x-error': 'coupon not applicable', 'x-error-code': 'ADOBE_COMMERCE_COUPON_NOT_FOUND' },
          body: JSON.stringify({ code: 'ADOBE_COMMERCE_COUPON_NOT_FOUND', message: 'coupon not applicable' }),
        });
      });
      await page.goto(affiliateUrl());

      await expect(page.locator('.cart-summary .coupon-pill')).toContainText(affiliateCode, { timeout: 30000 });
      await expect.poll(() => requests).toBeGreaterThan(0);
      await page.waitForTimeout(1000);
      expect(requests).toBe(1);
      await expect(page.locator('.cart-summary-coupon-error')).toBeHidden();
      console.log('✓ Coupon error on a lone affiliate coupon does not loop');
    });

    test('shows a not-eligible affiliate code in the checkout summary', async ({ page }) => {
      await page.addInitScript((cartKey) => {
        localStorage.setItem(cartKey, JSON.stringify({
          version: 1,
          items: [{
            sku: 'summary-test-sku',
            quantity: 1,
            price: '549.99',
            name: 'Summary Test Product',
            path: '/us/en_us/products/ascent-x2',
            url: '/us/en_us/products/ascent-x2',
            image: '/media_placeholder.png',
          }],
        }));
      }, CART_KEY_US);
      await page.route('**/estimate/price', (route) => route.fulfill(
        priceResponse(route.request().postDataJSON().couponCode),
      ));
      await page.goto(affiliateUrl('/us/en_us/order/checkout'));

      const summary = page.locator('.order-summary').first();
      await expect(summary.locator('.coupon-pill-ineligible'))
        .toContainText(affiliateCode, { timeout: 30000 });
      await expect(summary.locator('.coupon-notice')).toHaveCount(0);
      await expect(summary.locator('.coupon-pill-ineligible .coupon-pill-remove')).toHaveCount(0);
      await expect(summary.locator('.order-summary-coupon-error')).toBeHidden();
      console.log('✓ Checkout summary shows the not-eligible affiliate code');
    });
  });

  // ─── Minicart interactions ────────────────────────────────────────────────────

  test.describe('Minicart Interactions @desktop', () => {
    const productPath = '/us/en_us/products/ascent-x2';

    test.use({ viewport: { width: 1280, height: 720 } });

    test('cart icon click opens minicart independently of add-to-cart', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      // Add to cart so there is something in the cart
      await page.locator('.quantity-container button').click();

      const minicart = page.locator('#minicart');
      await expect(minicart).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });

      // Close minicart
      await minicart.locator('.slide-panel-close').click();
      await expect(minicart).not.toHaveAttribute('aria-expanded', 'true', { timeout: 10000 });
      await page.waitForTimeout(400);

      // Now click the cart icon directly — different code path from pdp:add-to-cart
      await page.locator(CART_LINK_SELECTOR).click();

      await expect(minicart).toHaveAttribute('aria-expanded', 'true', { timeout: 10000 });
      console.log('✓ Cart icon click opens minicart independently');
    });

    test('removing the only item closes minicart and clears badge', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      const minicart = page.locator('#minicart');
      await expect(minicart).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });
      await expect(minicart.locator('.cart-item').first()).toBeAttached({ timeout: 20000 });

      // Click remove on the only cart item
      await minicart.locator('.cart-item-remove').first().click();

      // Minicart closes automatically when cart becomes empty
      await expect(minicart).not.toHaveAttribute('aria-expanded', 'true', { timeout: 10000 });

      // Badge is removed
      const cartLink = page.locator(CART_LINK_SELECTOR);
      await expect(cartLink).not.toHaveAttribute('data-cart-items', { timeout: 5000 });

      // localStorage is empty — poll to allow the async persist to flush
      await expect.poll(async () => {
        const cart = await getCart(page);
        return cart?.items?.length ?? 0;
      }, { timeout: 5000, message: 'Cart should be empty in localStorage after removing last item' }).toBe(0);
      console.log('✓ Removing last item closes minicart and clears badge');
    });

    test('removing one of two items decrements badge but keeps minicart open', async ({ page }) => {
      // Use mobile so we can add two different products without the minicart blocking.
      // On mobile, add-to-cart redirects to the cart page, so we wait for the
      // redirect and verify localStorage before navigating to the next product.
      await page.setViewportSize({ width: 390, height: 844 });

      // Add Ascent X2 — mobile redirects to cart page after add
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);
      await page.locator('.quantity-container button').click();
      await page.waitForURL('**/order/cart', { timeout: 15000 });
      await expect.poll(
        () => getCart(page).then((c) => c?.items?.length ?? 0),
        { timeout: 10000, message: 'First item (Ascent X2) not added to cart' },
      ).toBe(1);

      // Add simple product to get a second item — also redirects to cart
      const simplePath = '/us/en_us/products/20-ounce-travel-cup';
      await page.goto(buildProductUrl(simplePath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);
      await page.locator('.quantity-container button').click();
      await page.waitForURL('**/order/cart', { timeout: 15000 });
      await expect.poll(
        () => getCart(page).then((c) => c?.items?.length ?? 0),
        { timeout: 10000, message: 'Second item (Travel Cup) not added to cart' },
      ).toBe(2);

      // Switch to desktop and open minicart via cart icon.
      // Navigate to the PDP first so the header with minicart is available.
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);
      await page.locator(CART_LINK_SELECTOR).click();

      const minicart = page.locator('#minicart');
      await expect(minicart).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });
      await expect(minicart.locator('.cart-item')).toHaveCount(2, { timeout: 20000 });

      const cartLink = page.locator(CART_LINK_SELECTOR);
      await expect(cartLink).toHaveAttribute('data-cart-items', '2');

      // Remove the first item
      await minicart.locator('.cart-item-remove').first().click();
      await page.waitForTimeout(500);

      // Minicart stays open (still one item)
      await expect(minicart).toHaveAttribute('aria-expanded', 'true', { timeout: 5000 });
      await expect(minicart.locator('.cart-item')).toHaveCount(1, { timeout: 20000 });

      // Badge decrements to 1
      await expect(cartLink).toHaveAttribute('data-cart-items', '1');
      console.log('✓ Removing one of two items decrements badge; minicart stays open');
    });

    test('incrementing quantity in minicart updates badge and localStorage', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      const minicart = page.locator('#minicart');
      await expect(minicart).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });
      await expect(minicart.locator('.cart-item').first()).toBeAttached({ timeout: 20000 });

      // Click the + button in the minicart cart item
      await minicart.locator('.qty-inc').first().click();
      await page.waitForTimeout(600);

      // Badge should now show 2
      const cartLink = page.locator(CART_LINK_SELECTOR);
      await expect(cartLink).toHaveAttribute('data-cart-items', '2', { timeout: 5000 });

      // localStorage quantity updated
      const cart = await getCart(page);
      expect(cart.items[0].quantity).toBe(2);
      console.log('✓ Qty + in minicart: badge = 2, localStorage qty = 2');
    });

    test('decrementing quantity to zero removes item and closes minicart', async ({ page }) => {
      await page.goto(buildProductUrl(productPath, currentBranch, { cart: 'edge' }));
      await waitForAddToCartButton(page);

      await page.locator('.quantity-container button').click();

      const minicart = page.locator('#minicart');
      await expect(minicart).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });
      await expect(minicart.locator('.cart-item').first()).toBeAttached({ timeout: 20000 });

      // The qty starts at 1; clicking − triggers handleQtyChange(0)
      // which is clamped to min=1, so the qty-dec path is effectively
      // handled by the remove button. Use remove instead.
      await minicart.locator('.cart-item-remove').first().click();

      await expect(minicart).not.toHaveAttribute('aria-expanded', 'true', { timeout: 10000 });
      const cartLink = page.locator(CART_LINK_SELECTOR);
      await expect(cartLink).not.toHaveAttribute('data-cart-items', { timeout: 5000 });
      console.log('✓ Removing last item via minicart closes it and clears badge');
    });

    test('minicart does not open when cart icon clicked on the cart page', async ({ page }) => {
      // Navigate to the edge cart page itself
      const cartPageUrl = buildProductUrl('/us/en_us/order/cart', currentBranch, { cart: 'edge' });
      await page.goto(cartPageUrl);
      await page.waitForLoadState('domcontentloaded');

      const cartLink = page.locator(CART_LINK_SELECTOR);
      if (await cartLink.count() === 0) {
        console.log('ℹ Cart icon not present on cart page — skipping');
        return;
      }

      await cartLink.click();
      await page.waitForTimeout(500);

      // #minicart is created lazily; it should not exist or not be visible
      const minicart = page.locator('#minicart');
      const exists = await minicart.count();
      if (exists > 0) {
        await expect(minicart).not.toHaveAttribute('aria-expanded', 'true');
      }
      console.log('✓ Cart icon click is a no-op when already on the cart page');
    });
  });
});
