/**
 * Export shape of the base (pre-#1067) `scripts/recaptcha.js`. Browsers can keep
 * that module cached for up to two hours after a deployment, so modules that
 * import it must still link and work against this shape.
 *
 * Loaded in place of `recaptcha.js` by `tests/unit/recaptcha-base-loader.mjs`.
 */
export const RECAPTCHA_SITE_KEY = 'base-site-key';

export const RECAPTCHA_ACTIONS = Object.freeze({
  AUTH_LOGIN: 'auth_login',
  ORDERS_PREVIEW: 'orders_preview',
  ORDERS_CREATE: 'orders_create',
});

export const RECAPTCHA_HEADER = 'X-Recaptcha-Token';

/** Arguments of each `mintRecaptchaToken` call, in order. */
export const mintCalls = [];

/** Tokens returned by successive `mintRecaptchaToken` calls; '' once exhausted. */
const tokens = [];

/**
 * Queue the tokens the next mints return and clear the recorded calls.
 * @param {string[]} next
 */
export function __resetBaseRecaptcha(next = []) {
  mintCalls.length = 0;
  tokens.splice(0, tokens.length, ...next);
}

export function loadRecaptchaSdk() {
  return Promise.resolve();
}

/**
 * Base signature: `(action, siteKey = RECAPTCHA_SITE_KEY, grecaptcha)`.
 * @returns {Promise<string>}
 */
export async function mintRecaptchaToken(...args) {
  mintCalls.push(args);
  return tokens.shift() ?? '';
}
