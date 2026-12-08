/**
 * Entry point for Adobe Analytics / Adobe Target instrumentation.
 *
 * Two responsibilities, split by *timing* not just page type:
 *  1. Early cross-page listeners registered before Adobe Launch loads
 *     (bootstrapEarlyTracking, trackCartChange, trackCheckoutShipping, trackLogin).
 *     These must be live immediately so a user action during the async script load
 *     (add-to-cart redirect, login, checkout address save) is never missed.
 *  2. initInstrumentation(): a page router that fires the page-view / conversion
 *     beacons for the current page only, after Launch is available.
 *
 * Order-success and checkout modules are loaded with dynamic import() on demand.
 * PDP variant listeners load eagerly so selection changes cannot race module loading.
 * Cart and auth listeners also load eagerly for redirect-sensitive paths.
 */
import {
  debugLog,
  isCartPage,
  isCheckoutPage,
  isErrorPage,
  isOrderSuccessPage,
  isPdpPage,
  isSearchResultsPage,
} from './shared.js';
import { trackScView } from './cart.js';
import { guardDigitalDataPageType } from './page-context.js';
import { trackVariantChange } from './page-events.js';

export {
  configureAnalyticsTrackingServers,
  ensureAnalyticsTrackingConfigured,
} from './adobe-runtime.js';
export { getDeploymentEnv } from './shared.js';
export { trackCartChange } from './cart.js';
export { trackLogin } from './auth.js';
export { initDigitalDataPage, syncDigitalDataPageContext } from './page-context.js';
export { trackSocialEvents, resetSocialEventsState } from './social.js';
export { trackFormEvents, resetFormEventsState } from './forms.js';

/**
 * Load order-success tracking early on confirmation pages (before Launch loads).
 * Also registers the PDP variant:change listener early so a fast color-swatch
 * click right after page load is never missed while Launch is still loading.
 * Called from consented.js at module load time.
 * @returns {void}
 */
export function bootstrapEarlyTracking() {
  if (typeof window !== 'undefined' && isOrderSuccessPage()) {
    import('./order-success.js');
  }
  if (typeof window !== 'undefined') {
    trackVariantChange();
  }
}

let checkoutShippingTrackingRequested = false;

/**
 * Register checkout address-validation and Place Order click listeners.
 * @returns {void}
 */
export function trackCheckoutShipping() {
  if (checkoutShippingTrackingRequested || typeof window === 'undefined' || !isCheckoutPage()) {
    return;
  }
  checkoutShippingTrackingRequested = true;
  import('./checkout.js').then((m) => {
    m.trackCheckoutShipping();
    m.trackPlaceOrderClick();
  });
}

let instrumentationInitialized = false;

/**
 * Initialize page-level Adobe Analytics (prodView on PDP, nullSearch/successfulSearch on
 * search results, scView on cart, scCheckout, pageError on 404, purchase on order success)
 * and Adobe Target orderConfirmPage on order success. Cart mutation listeners are
 * registered early via trackCartChange() in consented.js.
 * @returns {void}
 */
export async function initInstrumentation() {
  if (instrumentationInitialized || window.vitamixEdsAnalytics.instrumentationInitialized) {
    return;
  }
  instrumentationInitialized = true;
  window.vitamixEdsAnalytics.instrumentationInitialized = true;

  debugLog('Adobe Analytics instrumentation loaded');
  guardDigitalDataPageType();

  if (isPdpPage()) {
    const { trackProdView } = await import('./page-events.js');
    trackProdView();
  }
  if (isSearchResultsPage()) {
    const { trackSearchResults } = await import('./search.js');
    trackSearchResults();
  }
  if (isCartPage()) {
    trackScView();
  }
  if (isCheckoutPage()) {
    const { trackScCheckout } = await import('./checkout.js');
    trackScCheckout();
  }
  if (isErrorPage()) {
    const { trackPageError } = await import('./page-events.js');
    trackPageError();
  }
  if (isOrderSuccessPage()) {
    const {
      registerOrderPurchaseTracking,
      trackOrderConfirmTarget,
    } = await import('./order-success.js');
    registerOrderPurchaseTracking();
    trackOrderConfirmTarget();
  }
}
