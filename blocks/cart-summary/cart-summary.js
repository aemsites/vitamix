import { loadCSS } from '../../scripts/aem.js';
import { getConfig, formatPrice, formatPriceAmount } from '../../scripts/commerce-config.js';
import cart from '../../scripts/cart.js';
import {
  previewOrder, createOrder, initiatePayment, estimatePrice,
} from '../../scripts/commerce-api.js';
import applePay from '../../scripts/payments/apple-pay.js';
import googlePay from '../../scripts/payments/google-pay.js';
import paypal from '../../scripts/payments/paypal.js';
import { getActiveProviders } from '../checkout/checkout-payment.js';
import { initIDMe, syncIDMeVisibility } from '../../scripts/commerce/idme.js';
import { getLocaleAndLanguage } from '../../scripts/scripts.js';
import { createCheckedOrder } from '../../scripts/commerce/order-details.js';
import { isLoggedIn } from '../../scripts/auth-api.js';
// Namespace import: a cached base `recaptcha.js` lacks `warmRecaptchaOnInteraction`,
// and a named import of it would stop this block from linking after a deployment.
import * as recaptchaApi from '../../scripts/recaptcha.js';
import {
  AUTO_COUPON_SOURCE, getCoupons, getAutoCoupons, setManualCoupon, removeCoupon,
  getCouponRequestFields, clearCoupons, getCouponErrorCode, updateAffiliateStatus,
} from '../../scripts/commerce/coupon-state.js';
import { renderCouponPills, renderCouponStatus, couponCodeFromDiscount } from '../../scripts/commerce/coupon-ui.js';

const ALL_PROVIDERS = [applePay, googlePay, paypal];

const LOCAL_STRINGS = {
  'en-us': {
    havePromoCode: 'Have a promo code?',
    shippingPlaceholder: 'Calculated at checkout',
    checkoutSecurely: 'Checkout securely',
    applied: 'Code saved',
    discountPending: 'Applied at checkout',
    removeCoupon: 'Remove coupon',
    couponRejectedInvalid: 'isn\'t a valid coupon code.',
    couponRejectedNotCombinable: 'can\'t be combined with your other offers.',
    couponRejectedPromotion: 'can\'t be combined with the sale prices in your cart.',
  },
  'fr-ca': {
    havePromoCode: 'Vous avez un code promo?',
    shippingPlaceholder: 'Calculée à la caisse',
    checkoutSecurely: 'Payer en toute sécurité',
    applied: 'Code sauvegardé',
    discountPending: 'Appliqué à la caisse',
    removeCoupon: 'Retirer le coupon',
    couponRejectedInvalid: 'n\'est pas un code promo valide.',
    couponRejectedNotCombinable: 'ne peut pas être combiné avec vos autres offres.',
    couponRejectedPromotion: 'ne peut pas être combiné avec les prix soldés de votre panier.',
  },
};

const COUPON_ERROR_MESSAGES = {
  'en-us': {
    coupon_invalid_format: 'Please enter a valid coupon code.',
    coupon_not_found: 'This coupon code is not valid.',
    coupon_inactive: 'This coupon code is no longer active.',
    coupon_expired: 'This coupon code has expired.',
    coupon_exhausted: 'This coupon has reached its usage limit.',
    coupon_country_mismatch: 'This coupon is not available in your region.',
    coupon_minimum_not_met: 'Your order total doesn\'t meet the minimum required for this coupon.',
    coupon_product_not_eligible: 'No items in your cart are eligible for this coupon.',
    coupon_manual_entry_rejected: 'This coupon cannot be entered manually.',
    coupon_not_combinable_with_promotion: 'This coupon can\'t be combined with the sale prices in your cart.',
    default: 'This coupon code could not be applied.',
  },
  'fr-ca': {
    coupon_invalid_format: 'Veuillez entrer un code promo valide.',
    coupon_not_found: 'Ce code promo n\'est pas valide.',
    coupon_inactive: 'Ce code promo n\'est plus actif.',
    coupon_expired: 'Ce code promo a expiré.',
    coupon_exhausted: 'Ce coupon a atteint sa limite d\'utilisation.',
    coupon_country_mismatch: 'Ce coupon n\'est pas disponible dans votre région.',
    coupon_minimum_not_met: 'Le total de votre commande est inférieur au minimum requis pour ce coupon.',
    coupon_product_not_eligible: 'Aucun article de votre panier n\'est éligible à ce coupon.',
    coupon_manual_entry_rejected: 'Ce coupon ne peut pas être saisi manuellement.',
    coupon_not_combinable_with_promotion: 'Ce coupon ne peut pas être combiné avec les prix soldés de votre panier.',
    default: 'Ce code promo n\'a pas pu être appliqué.',
  },
};

function getStrings() {
  const config = getConfig();
  const lang = config.getLanguage().toLowerCase().replace('_', '-');
  return { ...config.getStrings(), ...(LOCAL_STRINGS[lang] || LOCAL_STRINGS['en-us']) };
}

function getCouponErrorMessage(errorCode) {
  const config = getConfig();
  const lang = config.getLanguage().toLowerCase().replace('_', '-');
  const msgs = COUPON_ERROR_MESSAGES[lang] || COUPON_ERROR_MESSAGES['en-us'];
  return msgs[errorCode] || msgs.default;
}

function getDiscountTotal(discounts) {
  return discounts.reduce(
    (sum, d) => sum + Math.round((parseFloat(d.amount) || 0) * 100),
    0,
  ) / 100;
}

function getCurrencyCode() {
  const config = getConfig();
  return typeof config.currency === 'function' ? config.currency(config.getLocale()) : config.currency;
}

/**
 * If cart-summary is authored in its own section, move its wrapper into the
 * adjacent section containing the cart block so the CSS two-column layout fires.
 * @param {HTMLDivElement} block
 */
function colocateWithCart(block) {
  const wrapper = block.closest('.cart-summary-wrapper');
  const mySection = wrapper?.closest('.section');
  if (!wrapper || !mySection) return;
  if (mySection.querySelector('.cart-wrapper')) return;

  const main = mySection.closest('main') || document;
  const target = [...main.querySelectorAll('.section')]
    .find((s) => s !== mySection && s.querySelector('.cart-wrapper'));
  if (!target) return;

  target.appendChild(wrapper);
  if (!mySection.children.length) mySection.remove();
}

function buildTemplate(s) {
  return /* html */`
<div class="cart-summary">
  <div class="cart-summary-header">
    <h3>${s.orderSummary}</h3>
  </div>
  <div class="cart-summary-content">
    <div class="cart-summary-express-section" hidden>
      <div class="cart-summary-express-buttons"></div>
      <div class="cart-summary-express-divider"><span>${s.or}</span></div>
    </div>
    <div class="cart-summary-promo">
      <div class="cart-summary-promo-toggle">${s.havePromoCode}</div>
      <div class="cart-summary-discount">
        <input type="text" placeholder="${s.discountPlaceholder}"
          class="discount-input" autocomplete="off">
        <button class="discount-apply">${s.apply}</button>
        <div class="coupon-pills" hidden></div>
        <p class="cart-summary-coupon-error" hidden></p>
        <div class="coupon-status" hidden></div>
      </div>
    </div>
    <div class="cart-summary-totals">
      <div class="cart-summary-row">
        <span>${s.subtotal}</span>
        <span class="cart-summary-subtotal"></span>
      </div>
      <div class="cart-summary-discounts" hidden></div>
      <div class="cart-summary-row">
        <span>${s.shipping}</span>
        <span class="cart-summary-shipping">${s.shippingPlaceholder}</span>
      </div>
      <div class="cart-summary-row">
        <span>${s.estimatedTaxes}</span>
        <span class="cart-summary-taxes">--</span>
      </div>
      <div class="cart-summary-row cart-summary-final">
        <strong>${s.total}</strong>
        <div class="cart-summary-final-amount">
          <span class="currency"></span>
          <strong class="cart-summary-grand-total"></strong>
        </div>
      </div>
    </div>
    <div class="cart-summary-error" hidden></div>
    <a href="#" class="cart-summary-checkout-btn button emphasis">${s.checkoutSecurely}</a>
  </div>
</div>
`;
}

/**
 * Decorates the cart-summary block.
 *
 * 1. Colocate with the cart section for two-column CSS layout
 * 2. Build template with i18n strings, set checkout href and currency
 * 3. Bind cart:change to keep subtotal and total in sync
 * 4. Restore saved promo code; persist to sessionStorage on apply
 * 5. Build express-checkout callbacks, load SDKs, render available wallet buttons
 *
 * @param {HTMLDivElement} block
 */
export default async function decorate(block) {
  await loadCSS('/styles/commerce-tokens.css');
  const config = getConfig();
  const s = getStrings();

  // Capture any authored link (e.g. Terms and Conditions) before innerHTML is replaced
  const authoredLink = block.querySelector('a');
  const termsLink = authoredLink
    ? { href: authoredLink.href, text: authoredLink.textContent.trim() }
    : null;

  // 1. Colocate with the cart section for two-column CSS layout
  colocateWithCart(block);
  block.innerHTML = buildTemplate(s);

  const subtotalEl = block.querySelector('.cart-summary-subtotal');
  const grandTotalEl = block.querySelector('.cart-summary-grand-total');
  const currencyEl = block.querySelector('.currency');
  const expressSection = block.querySelector('.cart-summary-express-section');
  const expressContainer = block.querySelector('.cart-summary-express-buttons');
  const discountInput = block.querySelector('.discount-input');
  const discountApply = block.querySelector('.discount-apply');
  const discountsEl = block.querySelector('.cart-summary-discounts');
  const pillsEl = block.querySelector('.coupon-pills');
  const statusEl = block.querySelector('.coupon-status');
  const couponErrorEl = block.querySelector('.cart-summary-coupon-error');
  const errorEl = block.querySelector('.cart-summary-error');
  const checkoutBtn = block.querySelector('.cart-summary-checkout-btn');

  // 2. Set checkout href and currency
  checkoutBtn.href = config.getOrderPath('checkout');
  currencyEl.textContent = getCurrencyCode();

  // Render terms link below the checkout button if authored
  if (termsLink) {
    const termsEl = document.createElement('p');
    termsEl.className = 'cart-summary-terms';
    const a = document.createElement('a');
    a.href = termsLink.href;
    a.textContent = termsLink.text;
    termsEl.appendChild(a);
    checkoutBtn.insertAdjacentElement('afterend', termsEl);
  }

  // 3. Bind cart:change to keep totals in sync
  const updateTotals = () => {
    const currency = getCurrencyCode();
    subtotalEl.textContent = formatPrice(cart.subtotal, currency);
    grandTotalEl.textContent = formatPriceAmount(cart.subtotal, currency);
  };
  updateTotals();
  document.addEventListener('cart:change', updateTotals);

  // 4. Restore saved coupons; persist via the coupon-state store on apply.

  let couponRevision = 0;
  let validatingCoupon = false;
  const invalidateCouponValidation = () => { couponRevision += 1; };
  discountInput.addEventListener('input', invalidateCouponValidation);
  let pendingStoredCode;
  const checkPendingRemoval = () => {
    const stillStored = getCoupons().some((c) => c.code.toLowerCase() === pendingStoredCode);
    if (pendingStoredCode && !stillStored) {
      invalidateCouponValidation();
      pendingStoredCode = null;
    }
  };
  document.addEventListener('checkout:coupon-apply', checkPendingRemoval);
  document.addEventListener('cart:change', checkPendingRemoval);
  let latestCouponStatus = [];

  const renderPills = () => renderCouponPills(pillsEl, [
    ...getCoupons().filter((c) => c.source !== AUTO_COUPON_SOURCE).map((c) => ({
      ...c,
      applied: !latestCouponStatus.some((entry) => (
        entry.code?.toLowerCase() === c.code.toLowerCase()
        && entry.status?.startsWith('rejected_')
      )),
    })),
    ...getAutoCoupons(),
  ], (code) => {
    removeCoupon(code);
    document.dispatchEvent(new CustomEvent('checkout:coupon-apply'));
  }, s);

  const buildDiscountRow = (labelText, amountText, extraClass = '') => {
    const row = document.createElement('div');
    row.className = `cart-summary-row cart-summary-discount-item${extraClass ? ` ${extraClass}` : ''}`;
    const amount = document.createElement('span');
    amount.textContent = amountText;
    const labelGroup = document.createElement('span');
    labelGroup.className = 'discount-label-group';
    const label = document.createElement('span');
    label.textContent = labelText;
    labelGroup.append(label);
    row.append(labelGroup, amount);
    return row;
  };

  const renderDiscountRows = (discounts, currency) => {
    discountsEl.innerHTML = '';
    const rows = discounts.filter((d) => parseFloat(d.amount) > 0);
    discountsEl.hidden = rows.length === 0;
    rows.forEach((d) => {
      const code = couponCodeFromDiscount(d);
      const label = code ? `${s.discount} (${code})` : (d.name || s.discount);
      discountsEl.appendChild(buildDiscountRow(
        label,
        `-${formatPrice(parseFloat(d.amount), currency)}`,
      ));
    });
  };

  // Placeholder rows (one per stored coupon) shown while an estimate is in flight.
  const showPendingDiscounts = () => {
    const { couponCode } = getCouponRequestFields();
    const coupons = [couponCode].flat().filter(Boolean);
    discountsEl.innerHTML = '';
    discountsEl.hidden = coupons.length === 0;
    coupons.forEach((code) => {
      discountsEl.appendChild(buildDiscountRow(
        `${s.discount} (${code})`,
        s.discountPending,
        'cart-summary-discount-pending',
      ));
    });
  };

  // Reject only the invalid manual code, preserving the other coupons.
  const handleCouponStatus = (couponStatus) => {
    latestCouponStatus = couponStatus || [];
    updateAffiliateStatus(couponStatus);
    let removed = false;
    latestCouponStatus.filter((entry) => entry.status === 'rejected_invalid')
      .forEach((entry) => {
        if (getCoupons().some((c) => c.source !== AUTO_COUPON_SOURCE
          && c.code.toLowerCase() === entry.code?.toLowerCase())) {
          removeCoupon(entry.code);
          removed = true;
        }
      });
    syncIDMeVisibility();
    renderPills();
    renderCouponStatus(statusEl, couponStatus, s);
    if (removed) document.dispatchEvent(new CustomEvent('checkout:coupon-apply'));
  };

  let priceEstimateRequest = 0;
  const renderPriceEstimate = (estimate) => {
    const currency = getCurrencyCode();
    const parsedSubtotal = parseFloat(estimate.subtotal);
    const subtotal = Number.isFinite(parsedSubtotal) ? parsedSubtotal : cart.subtotal;
    const discounts = estimate.discounts ?? [];
    const promotionTotal = getDiscountTotal(discounts.filter((d) => d.source === 'promotion'));
    const discountTotal = getDiscountTotal(discounts.filter((d) => d.source !== 'promotion'));
    const total = Math.max(0, subtotal - discountTotal);
    // Show promotion savings against the submitted line prices, not the net subtotal.
    subtotalEl.textContent = formatPrice(subtotal + promotionTotal, currency);
    grandTotalEl.textContent = formatPriceAmount(total, currency);
    renderDiscountRows(discounts, currency);
  };

  const updatePriceEstimate = async () => {
    priceEstimateRequest += 1;
    const requestId = priceEstimateRequest;
    renderPills();
    const { couponCode, couponSource } = getCouponRequestFields();
    if (!couponCode || !cart.itemCount) {
      discountsEl.innerHTML = '';
      discountsEl.hidden = true;
      renderCouponStatus(statusEl, [], s);
      updateTotals();
      return;
    }

    showPendingDiscounts();

    try {
      const estimate = await estimatePrice(
        config.getLocale(),
        cart.getItemsForAPI(),
        couponCode,
        couponSource,
      );
      if (requestId !== priceEstimateRequest) return;
      renderPriceEstimate(estimate);
      handleCouponStatus(estimate.couponStatus);
    } catch (err) {
      if (requestId !== priceEstimateRequest) return;
      // Only a single-string coupon fails the request with a 422. Drop it and
      // surface the error; other failures keep the coupon so it is retried.
      const errorCode = getCouponErrorCode(err);
      if (errorCode && typeof couponCode === 'string') {
        removeCoupon(couponCode);
        discountInput.value = '';
        discountsEl.innerHTML = '';
        discountsEl.hidden = true;
        renderCouponStatus(statusEl, [], s);
        updateTotals();
        couponErrorEl.textContent = getCouponErrorMessage(errorCode);
        couponErrorEl.hidden = false;
        renderPills();
        document.dispatchEvent(new CustomEvent('checkout:coupon-apply'));
      } else {
        showPendingDiscounts();
      }
    }
  };

  document.addEventListener('cart:change', updatePriceEstimate);
  document.addEventListener('checkout:coupon-apply', () => {
    syncIDMeVisibility();
    renderPills();
    updatePriceEstimate();
  });

  renderPills();
  if (getCoupons().length) {
    showPendingDiscounts();
    updatePriceEstimate();
  }

  discountApply.addEventListener('click', async () => {
    if (validatingCoupon) return;
    couponErrorEl.hidden = true;
    const code = discountInput.value.trim();
    if (!code) return;
    const revision = couponRevision;
    pendingStoredCode = getCoupons().some((c) => c.code.toLowerCase() === code.toLowerCase())
      ? code.toLowerCase() : null;
    validatingCoupon = true;
    discountApply.disabled = true;
    discountApply.classList.add('loading');
    try {
      // Validate the typed code on its own so a bad single code returns the
      // usual 422; if valid, store it and let the coupon-apply listener
      // re-estimate the full set (manual + any auto coupons).
      const country = config.getLocale();
      const validation = await estimatePrice(country, cart.getItemsForAPI(), code);
      if (validation.couponStatus?.some((entry) => entry.status === 'rejected_invalid')) {
        throw Object.assign(new Error('Invalid coupon'), { errorHeader: 'coupon_not_found' });
      }
      if (revision !== couponRevision || discountInput.value.trim() !== code) return;
      setManualCoupon(code);
      discountInput.value = '';
      syncIDMeVisibility();
      document.dispatchEvent(new CustomEvent('checkout:coupon-apply'));
    } catch (err) {
      if (revision !== couponRevision) return;
      couponErrorEl.textContent = getCouponErrorMessage(getCouponErrorCode(err));
      couponErrorEl.hidden = false;
    } finally {
      pendingStoredCode = null;
      validatingCoupon = false;
      discountApply.disabled = false;
      discountApply.classList.remove('loading');
    }
  });

  // 5. Build express-checkout callbacks, load SDKs, render available wallet buttons
  const state = { currentEstimateToken: null, currentEstimatePayload: null, currentPreview: null };

  // A cart or coupon change invalidates the wallet express estimate captured by
  // previewOrderDirect. Clear the token/payload/preview so a wallet approval can
  // never replay a stale snapshot (ordering the wrong items and clearing the
  // newly changed cart on success); the next wallet interaction re-previews.
  const invalidateExpressEstimate = () => {
    state.currentEstimateToken = null;
    state.currentEstimatePayload = null;
    state.currentPreview = null;
  };
  document.addEventListener('cart:change', invalidateExpressEstimate);
  document.addEventListener('checkout:coupon-apply', invalidateExpressEstimate);

  const callbacks = {
    expressEntryPoint: 'cart',
    getCart: () => cart,
    getConfig: () => config,
    getState: () => state,
    strings: getStrings(),
    previewOrderDirect: async (body) => {
      const estimatePayload = {
        ...body,
        ...(body.couponCode ? {} : getCouponRequestFields()),
      };
      try {
        const result = await previewOrder(estimatePayload);
        if (result.estimateToken) {
          // Retain the exact payload that minted this token so the wallet order
          // body can replay it verbatim (see buildExpressOrderPayload). Set as a
          // matched pair with the token so the two can never drift.
          state.currentEstimateToken = result.estimateToken;
          state.currentEstimatePayload = estimatePayload;
        }
        state.currentPreview = result;
        return result;
      } catch (err) {
        // Only a single-string coupon fails the request with a 422. Drop it and
        // surface the error.
        const errorCode = getCouponErrorCode(err);
        if (errorCode && typeof estimatePayload.couponCode === 'string') {
          clearCoupons();
          discountInput.value = '';
          discountsEl.innerHTML = '';
          discountsEl.hidden = true;
          renderPills();
          couponErrorEl.textContent = getCouponErrorMessage(errorCode);
          couponErrorEl.hidden = false;
          document.dispatchEvent(new CustomEvent('checkout:coupon-apply'));
        }
        throw err;
      }
    },
    createOrder: (orderBody) => createCheckedOrder(orderBody, createOrder, config.getLanguage()),
    initiatePayment: (...args) => initiatePayment(...args),
    // Persist the checkout session so the order-review page (express review
    // flow) can resolve the order via getOrder + the email proof. The express
    // onApprove handler calls this before routing to the review page; the
    // checkout-page flow provides the same callback from checkout-order.js.
    saveCheckoutSession: (email, c, preview, order) => {
      try {
        if (email) sessionStorage.setItem('checkout_email', email);
        sessionStorage.setItem('checkout_cart_items', JSON.stringify(c.items));
        if (preview) sessionStorage.setItem('checkout_preview', JSON.stringify(preview));
        if (order) sessionStorage.setItem('checkout_order', JSON.stringify(order));
      } catch { /* ignore */ }
    },
    showError: (msg) => {
      errorEl.textContent = msg;
      errorEl.hidden = false;
    },
    onComplete: (createdOrder) => {
      const order = createdOrder?.order ?? createdOrder;
      const orderId = order?.id;
      try {
        if (order?.customer?.email) sessionStorage.setItem('checkout_email', order.customer.email);
        sessionStorage.setItem('checkout_cart_items', JSON.stringify(cart.items));
        if (state.currentPreview) sessionStorage.setItem('checkout_preview', JSON.stringify(state.currentPreview));
        if (order) sessionStorage.setItem('checkout_order', JSON.stringify(order));
      } catch { /* ignore */ }
      cart.clear();
      const path = config.getOrderPath('complete');
      window.location.href = orderId ? `${path}?orderId=${orderId}` : path;
    },
  };

  const active = getActiveProviders(ALL_PROVIDERS).filter((p) => p.supportsExpress);
  await Promise.all(active.map(async (p) => {
    try { await p.load(config); } catch { /* provider load failure handled by isAvailable check */ }
  }));
  const available = active.filter((p) => {
    try { return p.isAvailable(); } catch { return false; }
  });
  if (available.length) {
    available.forEach((p) => p.renderExpressButton(expressContainer, callbacks));
    expressSection.hidden = false;
    // Express previews need a reCAPTCHA token (signed-out shoppers only). Start
    // the SDK download on the first interaction so a slow connection has a
    // head start before the wallet sheet asks for one; LCP is final by then.
    if (!isLoggedIn()) recaptchaApi.warmRecaptchaOnInteraction?.();
  }

  if (getLocaleAndLanguage().locale === 'us') {
    const promoEl = block.querySelector('.cart-summary-promo');
    const returnedCoupon = initIDMe(promoEl);
    if (returnedCoupon) {
      renderPills();
      updatePriceEstimate();
    }
  }
}
