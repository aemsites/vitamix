/**
 * Node ESM loader hook that resolves production imports of `scripts/recaptcha.js`
 * to a mock that counts SDK warm-ups. Register it from a test file before
 * dynamically importing the block under test.
 */
const warmRecaptchaUrl = new URL('./mocks/recaptcha-warm.mjs', import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === './recaptcha.js' || specifier.endsWith('/scripts/recaptcha.js')) {
    return { url: warmRecaptchaUrl, shortCircuit: true, format: 'module' };
  }
  return nextResolve(specifier, context);
}
