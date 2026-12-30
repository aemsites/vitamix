/**
 * `scripts/recaptcha.js` with a warm-up that only counts its calls. The real
 * one arms once per page, so it can't be checked for several blocks in one
 * process. Loaded by `tests/unit/recaptcha-warm-loader.mjs`.
 */
export * from './recaptcha-base.mjs';

let warmCalls = 0;

export function warmRecaptchaOnInteraction() {
  warmCalls += 1;
}

export function __getWarmCalls() {
  return warmCalls;
}

export function __resetWarmCalls() {
  warmCalls = 0;
}
