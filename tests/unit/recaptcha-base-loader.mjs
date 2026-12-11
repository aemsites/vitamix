/**
 * Node ESM loader hook that resolves production imports of `scripts/recaptcha.js`
 * to the base-shaped mock, simulating a browser-cached copy after a deployment.
 *
 * Register it from a test file before dynamically importing the module under
 * test. Each test file runs in its own process, so the redirect does not leak.
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve as resolvePath } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const baseRecaptchaUrl = pathToFileURL(resolvePath(here, 'mocks', 'recaptcha-base.mjs')).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === './recaptcha.js' || specifier.endsWith('/scripts/recaptcha.js')) {
    return { url: baseRecaptchaUrl, shortCircuit: true, format: 'module' };
  }
  return nextResolve(specifier, context);
}
