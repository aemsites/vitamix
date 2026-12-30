import { getConfig } from './commerce-config.js';
import { getToken } from './auth-api.js';
// Namespace import, not named imports: a browser can keep a cached base
// `recaptcha.js` for up to two hours after a deployment. A named import of an
// export that module lacks would stop this module, and every cart and checkout
// block that imports it, from linking. See `mintRecaptcha`.
import * as recaptchaApi from './recaptcha.js';
import { getLocaleAndLanguage, hasSimulatedDate, loggedFetch } from './scripts.js';
import { logApiError, logNetworkError } from './operations-log.js';
import { apiFetch } from './api-fetch.js';
import { getAffiliateCode, normalizeCouponCode } from './commerce/coupon-state.js';
import { applyPriceCorrection } from './commerce/price-correction.js';

/**
 * Error thrown when the Commerce API returns a non-2xx response.
 * Carries the HTTP status code and the parsed response body so callers
 * can inspect the error detail without re-parsing the response.
 */
class CommerceApiError extends Error {
  constructor(status, body, errorHeader, errorCode) {
    super(body?.message || `API error ${status}`);
    this.status = status;
    this.body = body;
    this.errorHeader = errorHeader || null;
    this.code = body?.code || errorCode || null;
  }
}

const PRICING_PATHS = ['/estimate/price', '/estimate/shipping', '/estimate/order', '/orders/preview'];

/**
 * Read the shopper browser timezone for Commerce API order payloads, when available.
 *
 * @returns {string|undefined}
 */
export function getCustomerTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/** API error code for every reCAPTCHA rejection (403). */
const RECAPTCHA_FAILED_CODE = 'ADOBE_COMMERCE_RECAPTCHA_FAILED';

/**
 * reCAPTCHA rejection reasons that get one retry with a fresh token:
 * `token_required` (the browser could not mint a token in time) and `invalid`
 * (Google rejected the token, e.g. BROWSER_ERROR, which Google documents as
 * retriable). Low scores and action/hostname mismatches are never retried.
 */
const RETRYABLE_RECAPTCHA_REASONS = new Set(['token_required', 'invalid']);

/**
 * Whether an error thrown by this module is a reCAPTCHA rejection.
 * @param {*} err
 * @returns {boolean}
 */
export function isRecaptchaError(err) {
  return err?.code === RECAPTCHA_FAILED_CODE
    || Boolean(err?.errorHeader?.toLowerCase().includes('recaptcha'));
}

/**
 * Mints a reCAPTCHA token with diagnostics. When a cached base `recaptcha.js`
 * lacks `mintRecaptchaTokenDetailed`, falls back to its `mintRecaptchaToken`,
 * which takes only the action and reports no diagnostics.
 *
 * @param {string} action - One of RECAPTCHA_ACTIONS
 * @param {Object} [options] - Passed to `mintRecaptchaTokenDetailed`
 * @returns {Promise<{ token: string, diagnostics?: Object }>}
 */
async function mintRecaptcha(action, options) {
  if (typeof recaptchaApi.mintRecaptchaTokenDetailed === 'function') {
    return recaptchaApi.mintRecaptchaTokenDetailed(action, options);
  }
  return { token: await recaptchaApi.mintRecaptchaToken(action) };
}

/**
 * Error for a session that changed (sign-out, expiry, account switch) while an
 * order was waiting to be sent.
 * @returns {Promise<Error>}
 */
async function sessionChangedError() {
  const { ORDER_REVIEW_REQUIRED } = await import('./commerce/order-details.js');
  const message = getLocaleAndLanguage().language.startsWith('fr')
    ? 'Votre session a changé pendant le paiement. Veuillez vérifier votre commande et réessayer.'
    : 'Your sign-in status changed during checkout. Please review your order and try again.';
  return Object.assign(new Error(message), { code: ORDER_REVIEW_REQUIRED, body: { message } });
}

/**
 * Makes an authenticated POST request to the Commerce API.
 * Attaches a Bearer token from localStorage if one is present, so orders
 * created while a user is logged in are associated with their account.
 * When `recaptchaAction` is provided, mints a reCAPTCHA Enterprise token and
 * attaches it as `X-Recaptcha-Token`, alongside the Bearer token when signed in.
 * If minting fails, the request still goes out without the token.
 * The session is read again before each send because minting can take seconds:
 * an order is not sent if it changed, other requests use the current one.
 *
 * If the API rejects the request with a retryable reCAPTCHA failure, mints a
 * fresh token and sends the request once more. This is safe for every gated
 * endpoint because the API checks reCAPTCHA before any side effect. Mint
 * diagnostics (never the token) are attached to the error log.
 *
 * @param {string} path - API path relative to ORDERS_API_ORIGIN (e.g. '/orders')
 * @param {Object} body - Request payload, serialised as JSON
 * @param {string} [recaptchaAction] - One of RECAPTCHA_ACTIONS, or undefined to skip
 * @returns {Promise<Object>} Parsed JSON response body
 * @throws {CommerceApiError} If the response status is not 2xx
 * @throws {Error} With code ORDER_REVIEW_REQUIRED if the session changed before an order was sent
 */
async function post(path, body, recaptchaAction) {
  const headers = { 'Content-Type': 'application/json' };
  const initialSession = getToken();

  const useRecaptcha = Boolean(recaptchaAction);
  let recaptcha;
  if (useRecaptcha) {
    const minted = await mintRecaptcha(recaptchaAction);
    if (minted.token) headers[recaptchaApi.RECAPTCHA_HEADER] = minted.token;
    recaptcha = minted.diagnostics;
  }

  // Normalize the coupon code to the API charset at the single request boundary,
  // so every endpoint (estimate/price, estimate/shipping, estimate/order, order
  // preview/create) sends a normalized value without each builder repeating it.
  // Handles both a single code and the multi-coupon array. Copy rather than
  // mutate the caller's body, which may be reused elsewhere.
  const { couponCode } = body || {};
  let payload = body;
  if (typeof couponCode === 'string') {
    payload = { ...body, couponCode: normalizeCouponCode(couponCode) };
  } else if (Array.isArray(couponCode)) {
    payload = { ...body, couponCode: couponCode.map(normalizeCouponCode) };
  }

  const simulation = PRICING_PATHS.includes(path) && hasSimulatedDate()
    ? await import('./simulate-date.js') : null;
  const url = `${getConfig().apiOrigin}${path}`;
  const send = async () => {
    const session = getToken();
    if (path === '/orders' && session !== initialSession) throw await sessionChangedError();
    try {
      const resp = await apiFetch(simulation ? simulation.withSimulatedDate(url) : url, {
        method: 'POST',
        headers: session ? { ...headers, Authorization: `Bearer ${session}` } : headers,
        body: JSON.stringify(payload),
      }, { retry: path !== '/orders', fetchFn: loggedFetch });
      return { resp, data: await resp.json() };
    } catch (err) {
      logNetworkError({
        method: 'POST', path, error: err, requestBody: payload,
      });
      throw err;
    }
  };

  let { resp, data } = await send();

  const rejectedReason = data?.details?.reason;
  if (useRecaptcha && resp.status === 403 && data?.code === RECAPTCHA_FAILED_CODE
    && RETRYABLE_RECAPTCHA_REASONS.has(rejectedReason)) {
    const retry = await mintRecaptcha(recaptchaAction, {
      timeoutMs: recaptchaApi.RECAPTCHA_RETRY_MINT_TIMEOUT_MS,
    });
    recaptcha = { ...recaptcha, rejectedReason, retry: retry.diagnostics };
    // Without a fresh token the retry would fail the same way, so only resend
    // when one was minted.
    if (retry.token) {
      headers[recaptchaApi.RECAPTCHA_HEADER] = retry.token;
      ({ resp, data } = await send());
    }
  }

  if (!resp.ok) {
    logApiError({
      method: 'POST', path, status: resp.status, responseBody: data, requestBody: payload, recaptcha,
    });
    throw new CommerceApiError(resp.status, data, resp.headers.get('x-error'), resp.headers.get('x-error-code'));
  }
  simulation?.noteSimulatedAt(data);
  return data;
}

/**
 * Fetches available shipping rates for a given destination and cart contents.
 * Used to populate the shipping method selector on the checkout form before
 * the order is previewed or placed.
 *
 * @param {string} country - ISO 3166-1 alpha-2 country code (e.g. 'ca', 'us')
 * @param {string} state - State or province code (e.g. 'QC', 'CA')
 * @param {Array<{sku: string, path: string, quantity: number, price: Object}>} items
 *   Cart items in API format
 * @param {string|string[]} [couponCode] - coupon code(s); free-shipping discounts
 *   apply when provided. An array (max 5) submits multiple coupons.
 * @param {string|string[]} [couponSource] - coupon source(s); a single value applies
 *   to all codes, an array is index-aligned with couponCode ('auto' for verified coupons)
 * @returns {Promise<{ rates: Array<{ id: string, label: string, rate: string }> }>}
 * @throws {CommerceApiError}
 */
export async function estimateShipping(country, state, items, couponCode, couponSource) {
  // BCP-47 store-view locale (e.g. 'fr-CA') so the API can localize method labels.
  const { language: locale } = getLocaleAndLanguage(false, true);
  return post('/estimate/shipping', {
    country,
    locale,
    shipping: { country, state },
    items,
    ...(couponCode ? { couponCode } : {}),
    ...(couponCode && couponSource ? { couponSource } : {}),
  });
}

/**
 * Validates a coupon code and returns the resulting discounts without requiring
 * a shipping method. Backed by POST /estimate/price — throws CommerceApiError
 * on any coupon validation failure (see getCouponErrorCode).
 *
 * @param {string} country - ISO 3166-1 alpha-2 country code (e.g. 'us', 'ca')
 * @param {Array} items - Cart items in API format
 * @param {string|string[]} couponCode - The coupon code(s) to validate. An array
 *   (max 5) validates multiple coupons; invalid codes are reported in couponStatus
 *   rather than failing the request.
 * @param {string|string[]} [couponSource] - coupon source(s); a single value applies
 *   to all codes, an array is index-aligned with couponCode ('auto' for verified coupons)
 * @returns {Promise<{ subtotal: number, discounts: Array, orderDiscountTotal: number,
 *   couponStatus?: Array<{ code: string, status: string }> }>}
 * @throws {CommerceApiError}
 */
export async function estimatePrice(country, items, couponCode, couponSource) {
  return post('/estimate/price', {
    country,
    items,
    couponCode,
    ...(couponCode && couponSource ? { couponSource } : {}),
  });
}

/**
 * Fetches fully computed totals for all shipping methods at an address during Apple Pay
 * express checkout. Called inside `onshippingcontactselected` where only a partial address
 * (city, state, country, zip — no street) is available.
 *
 * @param {string} country - ISO 3166-1 alpha-2 country code (e.g. 'us', 'ca')
 * @param {string} state - State or province code (e.g. 'QC', 'CA')
 * @param {string} zip - Postal/ZIP code
 * @param {Array<{sku: string, path: string, quantity: number, price: Object}>} items
 * @param {Object} [context={}] - Optional checkout context fields for tax rules
 * @returns {Promise<{ subtotal: number, shippingMethods: Array<Object> }>}
 * @throws {CommerceApiError}
 */
export async function estimateExpressCheckout(country, state, zip, items, context = {}) {
  // BCP-47 store-view locale (e.g. 'fr-CA') so the API can localize method labels.
  const { language: locale } = getLocaleAndLanguage(false, true);
  return post('/estimate/order', {
    country,
    locale,
    shipping: { country, state, zip },
    items,
    ...context,
  });
}

async function sendPreview(orderBody) {
  try {
    return await post('/orders/preview', orderBody, recaptchaApi.RECAPTCHA_ACTIONS.ORDERS_PREVIEW);
  } catch (err) {
    // Sync cart prices with the price returned in the error, if any.
    if (applyPriceCorrection(err)) err.cartRepriced = true;
    throw err;
  }
}

const withoutGifts = (items) => JSON.stringify(items.filter((i) => !i.custom?.giftWithPurchase));

/**
 * Settles free-gift lines with the server, then copies the cart's gift lines
 * into `orderBody.items` when its other lines match the cart. Updated in place
 * because callers keep this object as the payload behind the estimate token.
 *
 * @param {Object} orderBody
 * @param {boolean} force
 * @returns {Promise<boolean>} true when `orderBody.items` changed
 */
async function syncGiftLines(orderBody, force) {
  const { cart } = window;
  if (typeof cart?.getItemsForAPI !== 'function' || !Array.isArray(orderBody?.items)) return false;
  try {
    // Dynamic and guarded: a cached older module may lack this export.
    const { ensureGWPReconciled } = await import('./gift-with-purchase.js');
    if (typeof ensureGWPReconciled !== 'function') return false;
    await ensureGWPReconciled({ force });
    const after = cart.getItemsForAPI();
    if (withoutGifts(after) !== withoutGifts(orderBody.items)) return false;
    if (JSON.stringify(after) === JSON.stringify(orderBody.items)) return false;
    // eslint-disable-next-line no-param-reassign
    orderBody.items = after;
    return true;
  } catch {
    return false;
  }
}

/**
 * Moves catalog promotion discounts in a preview into the cart line prices, so
 * a line added before a promotion started shows its promotional price. The
 * repriced lines are written to `orderBody.items` in place.
 *
 * @param {Object} preview - `/orders/preview` response
 * @param {Object} orderBody
 * @returns {boolean} true when `orderBody.items` changed
 */
function syncPromotionPrices(preview, orderBody) {
  const { cart } = window;
  const promotionIds = new Set((preview?.discounts ?? [])
    .filter((d) => d.source === 'promotion')
    .map((d) => d.id));
  if (!promotionIds.size || typeof cart?.updateItemPrice !== 'function'
    || !Array.isArray(preview.lineItems) || !Array.isArray(orderBody?.items)) return false;

  let changed = false;
  const items = orderBody.items.map((item, idx) => {
    const amount = (preview.lineItems[idx]?.discounts ?? [])
      .filter((d) => promotionIds.has(d.id))
      .reduce((sum, d) => sum + (parseFloat(d.amount) || 0), 0);
    const price = parseFloat(item.price?.final ?? item.price?.regular);
    const quantity = item.quantity || 1;
    if (!(amount > 0) || !Number.isFinite(price) || item.custom?.giftWithPurchase) return item;
    const next = Math.round((price - amount / quantity) * 100) / 100;
    if (next < 0) return item;

    const cartItem = cart.items?.find((i) => i.sku === item.sku);
    const regular = Math.max(price, parseFloat(cartItem?.local?.regularPrice) || 0);
    cart.updateItemPrice(item.sku, next.toFixed(2), { regularPrice: regular.toFixed(2) });
    changed = true;
    return { ...item, price: { ...item.price, final: next.toFixed(2) } };
  });
  // eslint-disable-next-line no-param-reassign
  if (changed) orderBody.items = items;
  return changed;
}

function isUnauthorizedFreeItem(err) {
  return err?.status === 422 && err.body?.details?.rule === 'unauthorized_free_item';
}

/**
 * Previews an order to lock in tax, discounts, and shipping cost, and
 * obtain an `estimateToken` that must be included when placing the order.
 * Call this after the user selects a shipping method and before payment.
 *
 * Free-gift lines are settled with the server first; when the body's other
 * lines match the cart, its gift lines are updated in place. A rejected free gift
 * triggers one more server check and one retry. Lines discounted by a catalog
 * promotion are repriced in the cart and in `orderBody.items`, then previewed
 * again so the estimate token matches the cart.
 *
 * @param {Object} orderBody - Full order body including customer, shipping, items,
 *   and shippingMethod.id
 * @returns {Promise<{ subtotal: number, taxAmount: number, taxRate: number,
 *   shippingMethod: Object, discounts: Array, total: number, estimateToken: string }>}
 * @throws {CommerceApiError}
 */
export async function previewOrder(orderBody) {
  await syncGiftLines(orderBody, false);
  let preview;
  try {
    preview = await sendPreview(orderBody);
  } catch (err) {
    if (!isUnauthorizedFreeItem(err) || !(await syncGiftLines(orderBody, true))) throw err;
    preview = await sendPreview(orderBody);
  }
  return syncPromotionPrices(preview, orderBody) ? sendPreview(orderBody) : preview;
}

/**
 * Places an order. The request body must include the `estimateToken` returned
 * by `previewOrder` to confirm the quoted totals. If the user is logged in,
 * the order is automatically associated with their account via the Bearer token.
 *
 * @param {Object} orderBody - Full order body including customer, shipping, items,
 *   shippingMethod, and estimateToken
 * @returns {Promise<{ order: Object }>}
 * @throws {CommerceApiError}
 */
export async function createOrder(orderBody) {
  // Report the affiliate coupon code on every order, whether or not the coupon
  // was applied. Normalized so it matches the code stored on the order.
  const affiliateCode = getAffiliateCode();
  const body = affiliateCode
    ? {
      ...orderBody,
      custom: { ...orderBody?.custom, affiliateCode: normalizeCouponCode(affiliateCode) },
    }
    : orderBody;
  return post('/orders', body, recaptchaApi.RECAPTCHA_ACTIONS.ORDERS_CREATE);
}

/**
 * Initiates a payment for a placed order.
 * The idempotency key ensures that retrying the same request (e.g. after a
 * network failure) does not result in a duplicate charge.
 *
 * @param {string} orderId - The order ID returned by `createOrder`
 * @param {string} idempotencyKey - A unique key for this payment attempt (e.g. a UUID)
 * @param {string} [fraudToken] - Optional fraud provider session token
 * @param {string} [provider='chase'] - Payment provider ('chase', 'paypal', 'chase-wallet')
 * @param {string} [paymentMethod='card'] - Payment method ('card', 'paypal', 'apple-pay')
 * @param {Object} [extra={}] - Additional provider-specific fields (e.g. token, billingContact)
 * @returns {Promise<{ orderId: string, paymentAttemptId: string, status: string,
 *   action?: string, redirectUrl?: string, transactionId?: string, reason?: string }>}
 * @throws {CommerceApiError}
 */
export async function initiatePayment(orderId, idempotencyKey, fraudToken, provider = 'chase', paymentMethod = 'card', extra = {}) {
  return post(`/orders/${orderId}/payments`, {
    provider,
    paymentMethod,
    idempotencyKey,
    ...(fraudToken ? { fraudToken } : {}),
    ...extra,
  });
}

/**
 * Confirms (captures) a payment for an order that is awaiting confirmation on
 * the order-review page. The order arrives in state `payment_requires_confirmation`
 * after PayPal authorization; this endpoint finalizes the charge.
 *
 * The idempotency key ensures retrying the same request (e.g. after a network
 * failure or a retryable 5xx) does not result in a duplicate capture.
 *
 * @param {string} orderId - The order ID returned by createOrder
 * @param {string} idempotencyKey - A unique key for this confirmation attempt (a UUID)
 * @returns {Promise<{ status: 'completed'|'pending'|'failed', transactionId?: string,
 *   amount?: number, currency?: string, reason?: string }>}
 * @throws {CommerceApiError}
 */
export async function confirmPayment(orderId, idempotencyKey) {
  return post(`/orders/${orderId}/payments/confirm`, { idempotencyKey });
}

/**
 * Cancels the pending payment for an order awaiting confirmation, releasing the
 * PayPal authorization. Called when the buyer leaves the order-review page
 * without completing (explicit "Cancel and return to cart" or abandonment).
 *
 * Idempotent: safe to call more than once for the same order/attempt.
 *
 * @param {string} orderId - The order ID returned by createOrder
 * @param {string} idempotencyKey - A unique key for this cancellation attempt (a UUID)
 * @returns {Promise<{ status: 'cancelled' }>}
 * @throws {CommerceApiError}
 */
export async function cancelPayment(orderId, idempotencyKey) {
  return post(`/orders/${orderId}/payments/cancel`, { idempotencyKey });
}

/**
 * Makes an authenticated HTTP request to the Commerce API.
 * Attaches a Bearer token from localStorage when present.
 * No reCAPTCHA support — PayPal session endpoints are Cloudflare-rate-limited.
 *
 * @param {string} path - API path relative to config.apiOrigin
 * @param {object|null} body - Request payload; omitted when null
 * @param {string} method - HTTP verb (GET, POST, PATCH, etc.)
 * @param {Record<string, string>} [extraHeaders] - Additional request headers
 * @returns {Promise<object>} Parsed JSON response body
 * @throws {CommerceApiError} If the response status is not 2xx
 */
async function request(path, body, method, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (body !== null) headers['Content-Type'] = 'application/json';
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let resp;
  let data;
  try {
    resp = await apiFetch(`${getConfig().apiOrigin}${path}`, {
      method,
      headers,
      ...(body !== null ? { body: JSON.stringify(body) } : {}),
    });
    data = await resp.json();
  } catch (err) {
    logNetworkError({
      method, path, error: err, requestBody: body,
    });
    throw err;
  }
  if (!resp.ok) {
    logApiError({
      method, path, status: resp.status, responseBody: data, requestBody: body,
    });
    throw new CommerceApiError(resp.status, data, resp.headers.get('x-error'), resp.headers.get('x-error-code'));
  }
  return data;
}

/**
 * Header carrying the PayPal session capability returned by createPayPalSession.
 * The Commerce API requires it on session PATCH/GET (HCA-01).
 */
const PAYPAL_SESSION_HEADER = 'x-paypal-session';

/**
 * @param {string} [sessionToken]
 * @returns {Record<string, string>} the capability header, or nothing without a token
 */
function paypalSessionHeaders(sessionToken) {
  return sessionToken ? { [PAYPAL_SESSION_HEADER]: sessionToken } : {};
}

/**
 * Creates a PayPal order via the commerce API session endpoint.
 * Called in the PayPal SDK's createOrder callback before a shipping address is known.
 * The response includes `sessionToken`, the capability for later session calls and
 * PayPal Express payment initiation (absent from APIs that predate it).
 *
 * @param {Array<object>} items - Cart line items in API format
 * @param {object} config - Commerce config with getLocale(), getLanguage(), currency
 * @returns {Promise<{paypalOrderId: string, sessionToken?: string}>}
 * @throws {CommerceApiError}
 */
export async function createPayPalSession(items, config) {
  const currency = typeof config.currency === 'function'
    ? config.currency(config.getLocale())
    : config.currency;
  const { locale: country, language: locale } = getLocaleAndLanguage(false, true);
  return request('/payments/paypal/session', {
    items,
    currency,
    country,
    locale,
  }, 'POST');
}

/**
 * Patches a PayPal order with updated shipping address or selected option data.
 * Called in onShippingAddressChange and onShippingOptionsChange SDK callbacks.
 *
 * @param {string} paypalOrderId - PayPal order ID from createPayPalSession
 * @param {object} data - Patch payload ({ type, address?, items?,
 *   selectedOptionId?, total?, taxAmount?, shippingRate? })
 * @param {string} [sessionToken] - Capability from createPayPalSession; sent as
 *   `x-paypal-session` when present
 * @returns {Promise<object>} API response
 * @throws {CommerceApiError}
 */
export async function patchPayPalSession(paypalOrderId, data, sessionToken) {
  return request(
    `/payments/paypal/session/${paypalOrderId}`,
    data,
    'PATCH',
    paypalSessionHeaders(sessionToken),
  );
}

/**
 * Retrieves the normalized payer and shipping details from a completed PayPal order.
 * Called in onApprove after the buyer has authenticated.
 *
 * @param {string} paypalOrderId - PayPal order ID from createPayPalSession
 * @param {string} [country] - Store country code for provider config resolution
 * @param {string} [locale] - Store locale for provider config resolution
 * @param {string} [sessionToken] - Capability from createPayPalSession; sent as
 *   `x-paypal-session` when present (never in the URL)
 * @returns {Promise<{payer: object, shippingAddress: object,
 *   selectedOptionId: string|undefined}>}
 * @throws {CommerceApiError}
 */
export async function getPayPalSession(paypalOrderId, country, locale, sessionToken) {
  const params = new URLSearchParams();
  if (country) params.set('country', country);
  if (locale) params.set('locale', locale);
  const qs = params.size ? `?${params}` : '';
  return request(
    `/payments/paypal/session/${paypalOrderId}${qs}`,
    null,
    'GET',
    paypalSessionHeaders(sessionToken),
  );
}

/**
 * Requests an Apple Pay merchant session from the Commerce API.
 * Called inside `ApplePaySession.onvalidatemerchant` — the API makes a mutual-TLS
 * POST to Apple's gateway and returns the opaque merchant session object.
 *
 * @param {string} validationUrl - The URL provided by Apple in the onvalidatemerchant event
 * @param {string} [country] - ISO country code (e.g. 'us', 'ca') for provider config resolution
 * @param {string} [locale] - BCP-47 locale string (e.g. 'en-US') for provider config resolution
 * @returns {Promise<{ merchantSession: Object }>}
 * @throws {CommerceApiError}
 */
export async function validateApplePayMerchant(validationUrl, country, locale) {
  return post('/payments/apple-pay/validate-merchant', {
    validationUrl,
    ...(country ? { country } : {}),
    ...(locale ? { locale } : {}),
  });
}

/**
 * Fetches a single order by order ID and customer email.
 * No authentication required — knowing the email and order ID is sufficient
 * proof for guest order lookups (post-checkout confirmation, order status).
 *
 * @param {string} email - Customer email address
 * @param {string} orderId - The order ID returned by createOrder
 * @returns {Promise<{ order: Object }>}
 * @throws {CommerceApiError} If order not found or email doesn't match
 */
export async function getOrder(email, orderId) {
  return request(`/customers/${email}/orders/${orderId}`, null, 'GET');
}

/**
 * Normalises a checkout:preview payload into scalar price values.
 * @param {Object} preview
 * @param {number} cartSubtotal - fallback when preview.subtotal is absent
 * @returns {{ subtotal: number, taxAmount: number, shippingRate: number, total: number }}
 */
export function parsePreview(preview, cartSubtotal) {
  const subtotal = parseFloat(preview.subtotal) || cartSubtotal;
  const taxAmount = parseFloat(preview.taxAmount) || 0;
  const rawRate = preview.shippingMethod?.rate ?? 0;
  const discounts = preview.discounts ?? [];
  const hasFreeShipping = discounts.some((d) => d.freeShipping);
  const shippingRate = hasFreeShipping ? 0 : rawRate;
  const total = parseFloat(preview.total) || (subtotal + taxAmount + shippingRate);
  return {
    subtotal, taxAmount, shippingRate, total, discounts,
  };
}
