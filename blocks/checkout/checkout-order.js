import {
  createOrder,
  getCustomerTimezone,
  initiatePayment,
  previewOrder,
} from '../../scripts/commerce-api.js';
import { collectAddress } from './checkout-address.js';
import { updatePreview } from './checkout-shipping.js';
import { FORMS_ENDPOINT, getLocaleAndLanguage } from '../../scripts/scripts.js';
import { validateLinkIntegrity } from './link-integrity.js';
import { validateField, validateForm } from './checkout-validation.js';
import { logOperation, getCheckoutId } from '../../scripts/operations-log.js';
import resolvePaymentFailureMessage from '../../scripts/payment-failure.js';
import { getStandardCheckoutContext } from '../../scripts/checkout-context.js';
import { isEstimateExpiringSoon } from '../../scripts/estimate-token.js';
import { getCouponRequestFields } from '../../scripts/commerce/coupon-state.js';
import { previewWithPriceSync } from '../../scripts/commerce/price-correction.js';
import { resolveOrderEmail, syncAccountEmail } from './checkout-account-email.js';
import {
  createCheckedOrder,
  normalizeEmail,
  ORDER_DETAILS_INVALID,
  ORDER_REVIEW_REQUIRED,
  orderReviewRequiredError,
} from '../../scripts/commerce/order-details.js';

export { validateLinkIntegrity, isEstimateExpiringSoon };

/**
 * Returns the explicitly selected checkout payment method, if any.
 * @param {HTMLFormElement} form
 * @returns {string|null}
 */
export function getSelectedPaymentMethod(form) {
  return form.querySelector('[name="paymentMethod"]:checked')?.value || null;
}

/**
 * Writes checkout state to sessionStorage before a payment redirect.
 * @param {string} email
 * @param {Object} cart
 * @param {Object|null} preview
 * @param {Object|null} order
 */
export function saveCheckoutSession(email, cart, preview, order) {
  try {
    sessionStorage.setItem('checkout_email', email);
    sessionStorage.setItem('checkout_cart_items', JSON.stringify(cart.items));
    if (preview) sessionStorage.setItem('checkout_preview', JSON.stringify(preview));
    if (order) sessionStorage.setItem('checkout_order', JSON.stringify(order));
  } catch { /* ignore */ }
}

/**
 * Assembles the order JSON payload from form data, cart, and checkout state.
 * @param {FormData} formData
 * @param {HTMLFormElement} form
 * @param {Object} cart
 * @param {Object} state
 * @param {Object} config
 * @returns {Object}
 */
export function buildOrderJSON(formData, form, cart, state, config) {
  const email = resolveOrderEmail(formData);
  const locale = config.getLocale();
  const language = config.getLanguage();
  const country = locale;

  const shippingAddr = collectAddress(form, formData, 'shipping-', email, country);
  shippingAddr.isValidated = state.shippingAddressIsValidated !== false;

  // A wallet provider (Apple Pay/Google Pay/PayPal) hides the billing section
  // and supplies billing from the wallet, so on-page billing does not apply
  // even if the shopper had switched to "different billing" beforehand.
  const billingSection = form.querySelector('.billing-section');
  const billingApplies = !!billingSection && !billingSection.hidden;
  const sameAsBilling = !billingApplies
    || form.querySelector('[name="billing-choice"]:checked')?.value !== 'different';
  const billingAddr = sameAsBilling ? null : collectAddress(form, formData, 'billing-', email, country);
  if (billingAddr && state.billingAddressIsValidated !== undefined) {
    billingAddr.isValidated = state.billingAddressIsValidated !== false;
  }

  const cleanAddr = (addr) => Object.fromEntries(
    Object.entries(addr).filter(([, v]) => v !== ''),
  );

  const order = {
    customer: {
      firstName: formData.get('shipping-firstname') || '',
      lastName: formData.get('shipping-lastname') || '',
      email,
      phone: (formData.get('shipping-telephone') || '').replace(/\D/g, ''),
    },
    shipping: cleanAddr(shippingAddr),
    billing: cleanAddr(billingAddr ?? shippingAddr),
    items: cart.getItemsForAPI(),
  };

  if (state.selectedShippingMethodId) {
    order.shippingMethod = { id: state.selectedShippingMethodId };
  }
  if (state.currentEstimateToken) {
    order.estimateToken = state.currentEstimateToken;
  }

  const giftMessage = formData.get('gift-message');
  if (giftMessage?.trim()) {
    order.giftMessage = giftMessage.trim();
  }

  // couponCode + couponSource, sent identically (same array, same order) to the
  // one used at preview so the estimate token's consistency hash matches.
  Object.assign(order, getCouponRequestFields());

  order.locale = `${language.split('_')[0]}-${(language.split('_')[1] || locale).toUpperCase()}`;
  order.country = locale;

  const checkoutContext = getStandardCheckoutContext(formData.get('paymentMethod'));
  if (checkoutContext) Object.assign(order, checkoutContext);

  const customerTimezone = getCustomerTimezone();
  if (customerTimezone) order.customerTimezone = customerTimezone;

  return order;
}

/**
 * Re-checks the email against the current session right before an order is created.
 * Sign-out, expiry or an account switch can happen while earlier submit steps are pending.
 * @param {HTMLFormElement} form
 * @returns {boolean} whether the form, including the email, is still valid
 */
function confirmOrderEmail(form) {
  syncAccountEmail(form);
  return validateForm(form);
}

/**
 * Builds the error thrown when a form-based order fails the submit-time check,
 * using the first invalid field's message.
 * @param {HTMLFormElement} form
 * @param {Object} strings
 * @returns {Error}
 */
function orderFormError(form, strings) {
  const email = form.elements?.email;
  const emailError = email && validateField(email);
  const invalid = emailError ? email : [...(form.elements || [])].find((input) => (
    ['INPUT', 'SELECT', 'TEXTAREA'].includes(input.tagName) && !input.disabled
    && !['hidden', 'radio', 'checkbox'].includes(input.type)
    && !input.closest?.('[hidden]') && validateField(input)));
  const message = emailError || (invalid && validateField(invalid)) || strings.errorGeneric;
  const err = new Error(message);
  err.body = { message };
  err.code = emailError ? 'checkout-email-invalid' : ORDER_DETAILS_INVALID;
  return err;
}

// Checkout field names for order-body issues, so the shopper lands on the field to fix.
const ISSUE_FIELDS = {
  firstName: 'firstname',
  lastName: 'lastname',
  name: 'firstname',
  address1: 'street-0',
  city: 'city',
  state: 'state',
  zip: 'zip',
};

/**
 * Focuses the first form field named by an order-details error. Completed
 * sections are collapsed with `is-collapsed` (`display: none`), where `focus()`
 * does nothing, so the field's section is expanded first, as `validateForm` does.
 * The steps stay local because a new `checkout-validation.js` export would not
 * link against a browser-cached base module during a deployment.
 * @param {HTMLFormElement} form
 * @param {Array<{ section: string, field: string }>} issues
 */
function focusIssueField(form, issues = []) {
  const names = issues.map(({ section, field }) => {
    if (field === 'email') return 'email';
    const prefix = section === 'billing' ? 'billing-' : 'shipping-';
    return ISSUE_FIELDS[field] ? `${prefix}${ISSUE_FIELDS[field]}` : null;
  }).filter(Boolean);
  const input = names.map((name) => form.elements?.[name]).find((el) => el && !el.closest?.('[hidden]'));
  if (!input) return;
  const section = input.closest?.('.form-section');
  if (section?.classList?.contains('is-collapsed')) {
    section.querySelector('.section-edit-btn')?.click();
  }
  input.focus?.();
  section?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
}

/**
 * Whether the shopper already authorized a fixed amount for this order body.
 * @param {Object} orderBody
 * @param {boolean} isFormBody
 * @returns {boolean}
 */
function hasAuthorizedAmount(orderBody, isFormBody) {
  return !isFormBody || orderBody.paymentMethod === 'apple-pay';
}

const totalOf = (preview) => (preview ? parseFloat(preview.total).toFixed(2) : null);

/**
 * Shows an error message inside the form.
 * @param {HTMLFormElement} form
 * @param {string} message
 */
function showError(form, message) {
  const el = form.querySelector('.checkout-error');
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

/**
 * Clears the error message.
 * @param {HTMLFormElement} form
 */
function clearError(form) {
  const el = form.querySelector('.checkout-error');
  if (el) { el.hidden = true; el.textContent = ''; }
}

/**
 * Fire-and-forget newsletter subscription after order creation.
 * Reads the newsletter checkbox from formData; does nothing if unchecked.
 * @param {FormData} formData
 */
function subscribeNewsletter(formData) {
  if (!formData.get('newsletter')) return;

  const { locale, language } = getLocaleAndLanguage();
  const email = normalizeEmail(formData.get('email'));
  const firstName = formData.get('shipping-firstname') || '';
  const lastName = formData.get('shipping-lastname') || '';

  const url = `${FORMS_ENDPOINT}/${locale}/${language}/forms`;
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      formId: `${locale}/${language}/newsletter`,
      email,
      emailOptIn: true,
      firstName,
      lastName,
      country: locale,
      leadSource: `sub-em-cart-${locale}`,
    }),
  }).catch((err) => {
    // eslint-disable-next-line no-console
    console.error('newsletter subscription failed:', err);
  });
}

/**
 * Wires the Chase (credit card) submit button and provides a shared callbacks object
 * that payment providers can use.
 *
 * @param {HTMLFormElement} form
 * @param {Object} cart
 * @param {Object} state
 * @param {Object} config
 * @param {Object} strings
 * @returns {Object} callbacks
 */
export function initOrder(form, cart, state, config, strings) {
  // Order bodies built from the checkout form, as opposed to wallet express payloads.
  const formOrderBodies = new WeakSet();
  const callbacks = {
    expressEntryPoint: 'checkout',
    getCart: () => cart,
    getConfig: () => config,
    strings,
    getFormData: () => {
      syncAccountEmail(form);
      return new FormData(form);
    },
    getState: () => state,
    updatePreview: () => updatePreview(form, cart, state, config),
    previewOrderDirect: async (body) => {
      // Inject the stored coupon fields (scalar for one coupon, index-aligned
      // arrays for several) unless the caller already supplied them.
      const estimatePayload = {
        ...body,
        ...(body.couponCode ? {} : getCouponRequestFields()),
      };
      const result = await previewOrder(estimatePayload);
      if (result.estimateToken) {
        // Retain the exact payload that minted this token so a wallet express
        // order body can replay it verbatim (see buildExpressOrderPayload).
        state.currentEstimateToken = result.estimateToken;
        state.currentEstimatePayload = estimatePayload;
      }
      state.currentPreview = result;
      return result;
    },
    buildOrderJSON: (formData) => {
      const orderBody = buildOrderJSON(formData, form, cart, state, config);
      formOrderBodies.add(orderBody);
      return orderBody;
    },
    saveCheckoutSession: (email, c, preview, order) => (
      saveCheckoutSession(email, c, preview, order)
    ),
    createOrder: async (orderBody) => {
      const integrity = validateLinkIntegrity(orderBody.items || []);
      if (!integrity.valid) {
        // eslint-disable-next-line no-console
        console.error(integrity.error);
        throw new Error(integrity.error);
      }

      const isFormBody = formOrderBodies.has(orderBody);
      // Proactively refresh the estimate token if it is expired or about to
      // expire (e.g. the customer idled on the checkout page). Re-calling
      // preview is invisible to the user; if totals changed we surface the
      // updated amounts via the returned preview state.
      if (isEstimateExpiringSoon(orderBody.estimateToken)) {
        const authorizedTotal = totalOf(state.currentPreview);
        const refreshed = await previewWithPriceSync(
          callbacks.previewOrderDirect,
          () => ({ ...orderBody, items: cart.getItemsForAPI() }),
        );
        // eslint-disable-next-line no-param-reassign
        orderBody.items = cart.getItemsForAPI();
        // eslint-disable-next-line no-param-reassign
        orderBody.estimateToken = refreshed.estimateToken;
        if (authorizedTotal && hasAuthorizedAmount(orderBody, isFormBody)
          && totalOf(refreshed) !== authorizedTotal) {
          throw orderReviewRequiredError(config.getLanguage());
        }
      }

      if (isFormBody) {
        if (!confirmOrderEmail(form)) throw orderFormError(form, strings);
        const previous = orderBody.customer?.email;
        const email = resolveOrderEmail({ get: () => form.elements.email.value });
        // eslint-disable-next-line no-param-reassign
        orderBody.customer = { ...orderBody.customer, email };
        ['shipping', 'billing'].forEach((key) => {
          if (orderBody[key]?.email === previous) {
            // eslint-disable-next-line no-param-reassign
            orderBody[key] = { ...orderBody[key], email };
          }
        });
      }

      try {
        const result = await createCheckedOrder(orderBody, createOrder, config.getLanguage());
        subscribeNewsletter(new FormData(form));
        return result;
      } catch (err) {
        if (isFormBody && err?.code === ORDER_DETAILS_INVALID) focusIssueField(form, err.issues);
        throw err;
      }
    },
    initiatePayment: (...args) => initiatePayment(...args),
    showError: (msg) => showError(form, msg),
    clearError: () => clearError(form),
    onComplete: (createdOrder) => {
      const order = createdOrder?.order ?? createdOrder;
      const orderId = order?.id;
      const email = order?.customer?.email || '';
      saveCheckoutSession(email, cart, state.currentPreview, order);
      cart.clear();
      const path = config.getOrderPath('complete');
      window.location.href = orderId ? `${path}?orderId=${orderId}` : path;
    },
  };

  // Wire Chase submit button
  const submitBtn = form.querySelector('.checkout-submit-btn');
  const submitTextEl = submitBtn?.querySelector('.submit-btn-text');

  if (submitBtn) {
    submitBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      clearError(form);
      document.dispatchEvent(new CustomEvent('checkout:place-order-clicked'));

      // Another tab may have signed in, out or switched accounts.
      syncAccountEmail(form);
      if (!validateForm(form)) return;

      if (!state.shippingAddressValidated) {
        const validShippingAddress = await state.ensureValidShippingAddress?.();
        if (!validShippingAddress) {
          showError(
            form,
            strings.addressCompleteRequired || 'Please complete and verify your shipping address before continuing.',
          );
          return;
        }
      }

      // Skip billing validation when the billing section is hidden — a wallet
      // provider (Apple Pay/Google Pay/PayPal) collects billing itself, so a
      // stale/invalid on-page billing address must not block submit.
      const billingSection = form.querySelector('.billing-section');
      const billingApplies = !!billingSection && !billingSection.hidden;
      const useDifferentBilling = billingApplies
        && form.querySelector('[name="billing-choice"]:checked')?.value === 'different';
      if (useDifferentBilling && !state.billingAddressValidated) {
        const validBillingAddress = await state.ensureValidBillingAddress?.();
        if (!validBillingAddress) {
          showError(
            form,
            strings.addressCompleteRequired || 'Please complete and verify your billing address before continuing.',
          );
          return;
        }
      }

      if (!state.selectedShippingMethodId) {
        const checkedShippingMethod = form.querySelector('[name="shippingMethod"]:checked')?.value;
        if (checkedShippingMethod) state.selectedShippingMethodId = checkedShippingMethod;
      }

      if (!state.selectedShippingMethodId) {
        showError(form, strings.errorSelectShipping);
        return;
      }

      // Delegate to the selected provider's own button if not credit-card
      const selectedMethod = getSelectedPaymentMethod(form);
      if (!selectedMethod) {
        showError(form, strings.errorSelectPayment);
        return;
      }

      if (selectedMethod === 'apple-pay') {
        submitBtn.disabled = true;
        submitBtn.classList.add('is-loading');
        if (submitTextEl) submitTextEl.textContent = strings.processing;
        try {
          await callbacks.beginApplePay();
        } catch (err) {
          let msg = 'Apple Pay payment failed. Please try again.';
          if (err.checkoutFailure) {
            msg = resolvePaymentFailureMessage(
              { checkoutFailure: err.checkoutFailure },
              { contactSupport: strings.cancelContactSupport, retry: strings.cancelRetry },
            );
          }
          if (err.message === 'not-available') msg = 'Apple Pay is not available. Please try a different payment method.';
          if (err.message === 'no-preview') msg = 'Please complete your shipping information first.';
          if (err.message === 'recaptcha-blocked') msg = strings.errorRecaptcha;
          if ([ORDER_DETAILS_INVALID, ORDER_REVIEW_REQUIRED, 'checkout-email-invalid'].includes(err.code)) {
            msg = err.message;
          }
          callbacks.showError(msg);
        } finally {
          submitBtn.disabled = false;
          submitBtn.classList.remove('is-loading');
          if (submitTextEl) submitTextEl.textContent = strings.continueToPayment;
        }
        return;
      }

      if (selectedMethod !== config.cardProvider) {
        const providerBtn = form.querySelector(`.payment-button-container[data-provider="${selectedMethod}"] button`);
        if (providerBtn) {
          submitBtn.disabled = true;
          submitBtn.classList.add('is-loading');
          if (submitTextEl) submitTextEl.textContent = strings.processing;

          // Restore submit button when the provider re-enables its own button (on fail/close)
          const observer = new MutationObserver(() => {
            if (!providerBtn.disabled) {
              submitBtn.disabled = false;
              submitBtn.classList.remove('is-loading');
              if (submitTextEl) submitTextEl.textContent = strings.continueToPayment;
              observer.disconnect();
            }
          });
          observer.observe(providerBtn, { attributes: true, attributeFilter: ['disabled'] });

          providerBtn.click();
        }
        return;
      }

      // Disable immediately to prevent double-clicks from creating duplicate orders.
      // The button is re-enabled in every error / early-return path below.
      submitBtn.disabled = true;
      submitBtn.classList.add('is-loading');
      if (submitTextEl) submitTextEl.textContent = strings.processing;

      if (!state.currentEstimateToken
        || isEstimateExpiringSoon(state.currentEstimateToken)) {
        await callbacks.updatePreview();
        if (!state.currentEstimateToken) {
          showError(form, strings.errorCalculateTotals);
          submitBtn.disabled = false;
          submitBtn.classList.remove('is-loading');
          if (submitTextEl) submitTextEl.textContent = strings.continueToPayment;
          return;
        }
      }

      if (!confirmOrderEmail(form)) {
        submitBtn.disabled = false;
        submitBtn.classList.remove('is-loading');
        if (submitTextEl) submitTextEl.textContent = strings.continueToPayment;
        return;
      }
      const formData = new FormData(form);
      const orderBody = buildOrderJSON(formData, form, cart, state, config);
      const { email } = orderBody.customer;

      const integrity = validateLinkIntegrity(orderBody.items || []);
      if (!integrity.valid) {
        // eslint-disable-next-line no-console
        console.error(integrity.error);
        showError(form, integrity.error);
        submitBtn.disabled = false;
        submitBtn.classList.remove('is-loading');
        if (submitTextEl) submitTextEl.textContent = strings.continueToPayment;
        return;
      }

      try {
        const createdOrder = await createCheckedOrder(orderBody, createOrder, config.getLanguage());
        subscribeNewsletter(formData);
        saveCheckoutSession(email, cart, state.currentPreview, createdOrder.order ?? createdOrder);

        const orderId = createdOrder.order?.id ?? createdOrder.id;
        const fraudToken = config.getFraudToken?.();
        const idempotencyKey = crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;
        const payment = await initiatePayment(
          orderId,
          idempotencyKey,
          fraudToken,
          config.cardProvider || 'chase',
          'card',
        );

        if (payment.action === 'redirect' && payment.redirectUrl) {
          logOperation('checkout-redirect-start', {
            checkoutId: getCheckoutId(), orderId, provider: config.cardProvider || 'chase',
          });
          window.location.href = payment.redirectUrl;
        } else if (payment.status === 'completed') {
          callbacks.onComplete(createdOrder);
        } else {
          logOperation('checkout-failed', {
            checkoutId: getCheckoutId(),
            orderId,
            status: payment.status,
            checkoutFailure: payment.checkoutFailure,
          });
          showError(form, resolvePaymentFailureMessage(
            { checkoutFailure: payment.checkoutFailure },
            { contactSupport: strings.cancelContactSupport, retry: strings.cancelRetry },
          ));
          submitBtn.disabled = false;
          submitBtn.classList.remove('is-loading');
          if (submitTextEl) submitTextEl.textContent = strings.continueToPayment;
        }
      } catch (err) {
        if (err?.code === ORDER_DETAILS_INVALID) {
          focusIssueField(form, err.issues);
        } else {
          logOperation('checkout-failed', {
            checkoutId: getCheckoutId(),
            status: err?.status,
            message: err?.body?.message || err?.message,
          });
        }
        let msg = err.body?.message || strings.errorGeneric;
        if (err?.errorHeader?.toLowerCase().includes('recaptcha')) {
          msg = strings.errorRecaptcha;
        } else if (err?.body?.code === 'ADOBE_COMMERCE_CUSTOMER_EMAIL_MISMATCH') {
          msg = strings.errorCustomerEmailMismatch;
        }
        showError(form, msg);
        submitBtn.disabled = false;
        submitBtn.classList.remove('is-loading');
        if (submitTextEl) submitTextEl.textContent = strings.continueToPayment;
      }
    });
  }

  return callbacks;
}
