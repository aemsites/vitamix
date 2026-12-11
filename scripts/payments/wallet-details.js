import { issueMessage, normalizeEmail } from '../commerce/order-details.js';

const APPLE_PAY_CONTACT_FIELDS = {
  name: 'name',
  firstName: 'name',
  lastName: 'name',
  address1: 'addressLines',
  city: 'locality',
  state: 'administrativeArea',
  zip: 'postalCode',
  country: 'countryCode',
  email: 'emailAddress',
};

const trim = (value) => String(value ?? '').trim();

/**
 * Order address from an authorized Apple Pay contact.
 * @param {Object} contact ApplePayPaymentContact
 * @param {string} [fallbackCountry]
 * @returns {Object}
 */
export function applePayContactAddress(contact, fallbackCountry) {
  const lines = (contact?.addressLines || []).map(trim);
  return {
    name: `${trim(contact?.givenName)} ${trim(contact?.familyName)}`.trim(),
    address1: lines[0] || '',
    address2: lines[1] || '',
    city: trim(contact?.locality),
    state: trim(contact?.administrativeArea),
    zip: trim(contact?.postalCode),
    country: trim(contact?.countryCode).toLowerCase() || fallbackCountry,
    phone: trim(contact?.phoneNumber),
    email: normalizeEmail(contact?.emailAddress),
  };
}

/**
 * Billing details the card payment needs from the Apple Pay billing contact.
 * @param {Object} contact ApplePayPaymentContact
 * @returns {Array<{ section: string, field: string, reason: string }>}
 */
export function findApplePayBillingIssues(contact) {
  const issues = [];
  if (!trim(contact?.addressLines?.[0])) issues.push({ section: 'billing', field: 'address1', reason: 'missing' });
  const country = trim(contact?.countryCode).toLowerCase();
  if ((!country || country === 'us' || country === 'ca') && !trim(contact?.postalCode)) {
    issues.push({ section: 'billing', field: 'zip', reason: 'missing' });
  }
  return issues;
}

/**
 * Converts issues to ApplePayError objects so the sheet highlights the fields.
 * @param {Array<{ section: string, field: string, reason: string }>} issues
 * @param {string} [language]
 * @returns {Array} ApplePayError instances
 */
export function toApplePayErrors(issues, language) {
  const seen = new Set();
  return issues.flatMap((issue) => {
    const contactField = APPLE_PAY_CONTACT_FIELDS[issue.field];
    if (!contactField) return [];
    const code = issue.section === 'billing' ? 'billingContactInvalid' : 'shippingContactInvalid';
    const key = `${code}:${contactField}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [new window.ApplePayError(code, contactField, issueMessage(issue, language))];
  });
}

/**
 * Order address from a retrieved PayPal session.
 * @param {Object} session normalized PayPal session
 * @returns {Object}
 */
export function payPalSessionAddress(session) {
  const address = session?.shippingAddress || {};
  const payerName = `${trim(session?.payer?.firstName)} ${trim(session?.payer?.lastName)}`.trim();
  return {
    name: trim(address.name) || payerName,
    address1: trim(address.address1),
    ...(trim(address.address2) ? { address2: trim(address.address2) } : {}),
    city: trim(address.city),
    state: trim(address.state),
    zip: trim(address.zip),
    country: trim(address.country).toLowerCase(),
    email: normalizeEmail(session?.payer?.email),
  };
}
