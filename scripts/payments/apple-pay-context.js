import { getExpressCheckoutContext, buildExpressOrderPayload } from '../checkout-context.js';
import { normalizeEmail } from '../commerce/order-details.js';
import { applePayContactAddress } from './wallet-details.js';

export const APPLE_PAY_CART_CONTEXT = getExpressCheckoutContext('apple-pay', 'cart');

/**
 * Builds Apple Pay express context for the page where the button is rendered.
 * @param {'cart'|'checkout'|'pdp'} entryPoint
 * @returns {Object}
 */
export function getApplePayExpressContext(entryPoint) {
  return getExpressCheckoutContext('apple-pay', entryPoint);
}

/**
 * Builds the Apple Pay express preview payload for a selected shipping method.
 * @param {Object} cart
 * @param {string} shippingMethodId
 * @param {string} locale
 * @param {Object|null} contact
 * @param {Object} checkoutContext
 * @returns {Object}
 */
export function buildApplePayExpressPreviewPayload(
  cart,
  shippingMethodId,
  locale,
  contact,
  checkoutContext,
) {
  if (!checkoutContext) {
    throw new Error('Apple Pay express preview requires checkout context');
  }
  const countryCode = contact?.countryCode?.toLowerCase();
  return {
    ...checkoutContext,
    items: cart.getItemsForAPI(),
    shippingMethod: { id: shippingMethodId },
    locale,
    ...(countryCode ? {
      country: countryCode,
      shipping: {
        country: countryCode,
        state: contact.administrativeArea,
        zip: contact.postalCode || '',
      },
    } : {}),
  };
}

/**
 * Builds the Apple Pay express order payload from the authorized payment
 * contact by replaying the previewed estimate payload and overlaying the
 * wallet-provided identity + token (see `buildExpressOrderPayload`).
 *
 * @param {Object} params
 * @param {Object} params.payment - the authorized ApplePayPayment
 * @param {Object} params.estimatePayload - the payload sent to `/orders/preview`
 * @param {string} params.estimateToken
 * @param {string} params.customerEmail
 * @param {string} [params.customerTimezone]
 * @returns {Object}
 */
export function buildApplePayExpressOrderPayload(params) {
  const {
    payment,
    estimatePayload,
    estimateToken,
    customerEmail,
    customerTimezone,
  } = params;
  const contact = payment.shippingContact;
  // Billing reuses this address, so country falls back to the previewed store country.
  const shippingAddr = applePayContactAddress(contact, estimatePayload?.country);

  return buildExpressOrderPayload(estimatePayload, {
    customer: {
      firstName: String(contact.givenName ?? '').trim(),
      lastName: String(contact.familyName ?? '').trim(),
      email: normalizeEmail(customerEmail),
      phone: shippingAddr.phone,
    },
    shipping: shippingAddr,
    billing: shippingAddr,
    estimateToken,
    customerTimezone,
  });
}
