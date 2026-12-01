import { AUTH_EVENT, getUser, isLoggedIn } from '../../scripts/auth-api.js';
import { clearFieldError } from './checkout-validation.js';

/**
 * Returns the signed-in account email, or '' for guests.
 * @returns {string}
 */
export function getAccountEmail() {
  if (!isLoggedIn()) return '';
  return String(getUser()?.email || '').trim();
}

/**
 * Email that owns the order: the signed-in account, else the guest's entry.
 * @param {FormData|{ get(name: string): unknown }} formData
 * @returns {string}
 */
export function resolveOrderEmail(formData) {
  return getAccountEmail() || formData?.get?.('email') || '';
}

/**
 * Fills and locks the email field for a signed-in account; unlocks it for guests.
 * Uses `readonly`, not `disabled`, so the value stays in FormData.
 * @param {HTMLFormElement} form
 * @returns {boolean} whether the field value or lock state changed
 */
export function syncAccountEmail(form) {
  const input = form?.elements?.email;
  if (!input) return false;
  const accountEmail = getAccountEmail();
  const { value, readOnly } = input;

  if (accountEmail) {
    if (value !== accountEmail) input.value = accountEmail;
    input.readOnly = true;
    if (typeof input.closest === 'function') clearFieldError(input);
  } else if (readOnly) {
    // Guest checkout keeps the last email, now editable.
    input.readOnly = false;
  }

  return input.value !== value || input.readOnly !== readOnly;
}

/**
 * Keeps the email field in sync with the account through sign-in, sign-out,
 * account switches (including other tabs) and autofill of the locked field.
 * @param {HTMLFormElement} form
 * @param {Object} [options]
 * @param {Document|EventTarget} [options.eventTarget]
 * @param {() => void} [options.onChange] called when the field value or lock changes
 * @returns {() => void} removes the listeners
 */
export function watchAccountEmail(form, { eventTarget = document, onChange = () => {} } = {}) {
  const sync = () => {
    if (syncAccountEmail(form)) onChange();
  };
  const input = form?.elements?.email;
  const resyncLocked = () => {
    if (input?.readOnly || getAccountEmail()) sync();
  };

  eventTarget.addEventListener(AUTH_EVENT, sync);
  input?.addEventListener?.('input', resyncLocked);
  input?.addEventListener?.('change', resyncLocked);
  sync();

  return () => {
    eventTarget.removeEventListener(AUTH_EVENT, sync);
    input?.removeEventListener?.('input', resyncLocked);
    input?.removeEventListener?.('change', resyncLocked);
  };
}
