import { isValidPostalCode } from '../address-validation.js';

// Same pattern the order API accepts
const ORDER_EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const EMAIL_MAX_LENGTH = 255;
const POSTAL_PREFIX_LENGTH = { ca: 3, us: 5 };

const ADDRESS_FIELDS = ['name', 'address1', 'city', 'state', 'zip', 'country', 'email'];

export const ORDER_DETAILS_INVALID = 'checkout-details-invalid';
export const ORDER_REVIEW_REQUIRED = 'checkout-review-required';

const MESSAGES = {
  en: {
    labels: {
      name: 'name',
      firstName: 'first name',
      lastName: 'last name',
      address1: 'street address',
      city: 'city',
      state: 'state or province',
      zip: 'ZIP or postal code',
      country: 'country',
      email: 'email address',
    },
    missing: {
      name: 'Please enter a name.',
      firstName: 'Please enter a first name.',
      lastName: 'Please enter a last name.',
      address1: 'Please enter a street address.',
      city: 'Please enter a city.',
      state: 'Please enter a state or province.',
      zip: 'Please enter a ZIP or postal code.',
      country: 'Please enter a country.',
      email: 'Please enter an email address.',
    },
    invalid: {
      zip: 'Please enter a valid ZIP or postal code.',
      email: 'Please enter a valid email address.',
    },
    invalidField: 'Please check the {field}.',
    summary: 'Some checkout details are missing or invalid ({fields}). Please update them and try again.',
    walletSummary: '{wallet} did not provide complete checkout details ({fields}). Please update them in {wallet} and try again.',
    reviewRequired: 'Your shipping details or order total changed during checkout. Please review your order and try again.',
  },
  fr: {
    labels: {
      name: 'nom',
      firstName: 'prénom',
      lastName: 'nom de famille',
      address1: 'adresse municipale',
      city: 'ville',
      state: 'province ou État',
      zip: 'code postal',
      country: 'pays',
      email: 'adresse courriel',
    },
    missing: {
      name: 'Veuillez entrer un nom.',
      firstName: 'Veuillez entrer un prénom.',
      lastName: 'Veuillez entrer un nom de famille.',
      address1: 'Veuillez entrer une adresse municipale.',
      city: 'Veuillez entrer une ville.',
      state: 'Veuillez entrer une province ou un État.',
      zip: 'Veuillez entrer un code postal.',
      country: 'Veuillez entrer un pays.',
      email: 'Veuillez entrer une adresse courriel.',
    },
    invalid: {
      zip: 'Veuillez entrer un code postal valide.',
      email: 'Veuillez entrer une adresse courriel valide.',
    },
    invalidField: 'Veuillez vérifier le champ « {field} ».',
    summary: 'Certains renseignements sont manquants ou invalides ({fields}). Veuillez les mettre à jour et réessayer.',
    walletSummary: '{wallet} n’a pas fourni tous les renseignements requis ({fields}). Veuillez les mettre à jour dans {wallet} et réessayer.',
    reviewRequired: 'Vos renseignements de livraison ou le total de la commande ont changé pendant le paiement. Veuillez vérifier votre commande et réessayer.',
  },
};

/**
 * @param {string} [language] e.g. 'en_us', 'fr-CA'
 * @returns {typeof MESSAGES.en}
 */
export function getOrderDetailMessages(language) {
  const lang = String(language || 'en').slice(0, 2).toLowerCase();
  return MESSAGES[lang] || MESSAGES.en;
}

/**
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeEmail(value) {
  return String(value ?? '').trim();
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidOrderEmail(value) {
  const email = normalizeEmail(value);
  return email.length <= EMAIL_MAX_LENGTH && ORDER_EMAIL_RE.test(email);
}

function isBlank(value) {
  return typeof value !== 'string' || !value.trim();
}

/**
 * Required fields of a final (non-preview) order address.
 * @param {Object|undefined} address
 * @param {'shipping'|'billing'} section
 * @returns {Array<{ section: string, field: string, reason: 'missing'|'invalid' }>}
 */
export function findAddressIssues(address, section) {
  const issues = [];
  const add = (field, reason) => issues.push({ section, field, reason });
  ['name', 'address1', 'city', 'state', 'zip', 'country'].forEach((field) => {
    if (isBlank(address?.[field])) add(field, 'missing');
  });
  const country = String(address?.country || '').toLowerCase();
  if (!isBlank(address?.zip) && (country === 'us' || country === 'ca')
    && !isValidPostalCode(address.zip, country === 'ca')) {
    add('zip', 'invalid');
  }
  if (isBlank(address?.email)) add('email', 'missing');
  else if (!isValidOrderEmail(address.email) || address.email !== address.email.trim()) add('email', 'invalid');
  return issues;
}

/**
 * Checks the serialized order body that would be sent to `POST /orders`.
 * @param {Object} order
 * @returns {Array<{ section: string, field: string, reason: 'missing'|'invalid' }>}
 */
export function findOrderDetailIssues(order) {
  const issues = [];
  const customer = order?.customer;
  if (typeof customer?.firstName !== 'string') issues.push({ section: 'customer', field: 'firstName', reason: 'missing' });
  if (typeof customer?.lastName !== 'string') issues.push({ section: 'customer', field: 'lastName', reason: 'missing' });
  if (isBlank(customer?.email)) {
    issues.push({ section: 'customer', field: 'email', reason: 'missing' });
  } else if (!isValidOrderEmail(customer.email) || customer.email !== customer.email.trim()) {
    issues.push({ section: 'customer', field: 'email', reason: 'invalid' });
  }
  issues.push(...findAddressIssues(order?.shipping, 'shipping'));
  issues.push(...findAddressIssues(order?.billing, 'billing'));
  return issues;
}

/**
 * Maps structured Commerce API validation errors (`$.shipping.city`) to issues.
 * @param {Object} err
 * @returns {Array<{ section: string, field: string, reason: 'invalid' }>}
 */
export function issuesFromApiError(err) {
  if (err?.status !== 400 || !Array.isArray(err.body?.errors)) return [];
  return err.body.errors.flatMap(({ path } = {}) => {
    const match = /^\$\.(customer|shipping|billing)\.(\w+)/.exec(String(path || ''));
    if (!match) return [];
    const [, section, field] = match;
    const known = section === 'customer'
      ? ['firstName', 'lastName', 'email'].includes(field)
      : ADDRESS_FIELDS.includes(field);
    return known ? [{ section, field, reason: 'invalid' }] : [];
  });
}

/**
 * Field labels for a list of issues, de-duplicated.
 * @param {Array<{ field: string }>} issues
 * @param {string} [language]
 * @returns {string[]}
 */
export function issueLabels(issues, language) {
  const { labels } = getOrderDetailMessages(language);
  return [...new Set(issues.map(({ field }) => labels[field] || field))];
}

/**
 * Message for one field issue, e.g. for an Apple Pay contact field error.
 * @param {{ field: string, reason: string }} issue
 * @param {string} [language]
 * @returns {string}
 */
export function issueMessage(issue, language) {
  const msgs = getOrderDetailMessages(language);
  const [label] = issueLabels([issue], language);
  if (issue.reason === 'invalid') {
    return msgs.invalid[issue.field] || msgs.invalidField.replace('{field}', label);
  }
  return msgs.missing[issue.field] || msgs.summary.replace('{fields}', label);
}

/**
 * Shopper-facing summary naming the fields to fix.
 * @param {Array} issues
 * @param {string} [language]
 * @param {string} [wallet] wallet name when the shopper must fix the details there
 * @returns {string}
 */
export function describeIssues(issues, language, wallet) {
  const msgs = getOrderDetailMessages(language);
  const fields = issueLabels(issues, language).join(', ');
  const template = wallet ? msgs.walletSummary : msgs.summary;
  return template.replaceAll('{fields}', fields).replaceAll('{wallet}', wallet || '');
}

/**
 * Error for order details that must be fixed before the order can be created.
 * Messages name fields only, never their values.
 * @param {Array} issues
 * @param {string} [language]
 * @param {Object} [cause] API error that reported the issues
 * @returns {Error}
 */
export function orderDetailsError(issues, language, cause) {
  const message = describeIssues(issues, language);
  return Object.assign(new Error(message), {
    code: ORDER_DETAILS_INVALID,
    issues,
    status: cause?.status,
    body: { message },
  });
}

/**
 * Error for a checkout whose estimate-relevant inputs or totals changed after
 * the shopper reviewed or authorized them.
 * @param {string} [language]
 * @returns {Error}
 */
export function orderReviewRequiredError(language) {
  const message = getOrderDetailMessages(language).reviewRequired;
  return Object.assign(new Error(message), { code: ORDER_REVIEW_REQUIRED, body: { message } });
}

/**
 * Creates an order only when the final body is complete; maps API field
 * errors to an order-details error. Never retries.
 * @param {Object} orderBody
 * @param {(body: Object) => Promise<Object>} create
 * @param {string} [language]
 * @returns {Promise<Object>}
 */
export async function createCheckedOrder(orderBody, create, language) {
  const issues = findOrderDetailIssues(orderBody);
  if (issues.length) throw orderDetailsError(issues, language);
  try {
    return await create(orderBody);
  } catch (err) {
    const apiIssues = issuesFromApiError(err);
    if (apiIssues.length) throw orderDetailsError(apiIssues, language, err);
    throw err;
  }
}

/**
 * Postal code part bound into the estimate token (format-insensitive for US/CA).
 * @param {string} [country]
 * @param {string} [zip]
 * @returns {string}
 */
export function postalPrefix(country, zip) {
  const value = String(zip ?? '');
  const length = POSTAL_PREFIX_LENGTH[String(country ?? '').toLowerCase()];
  if (length) return value.replace(/[\s-]/g, '').toUpperCase().slice(0, length);
  return value.trim().split(' ')[0].split('-')[0];
}

/**
 * Whether a wallet's final address still matches the previewed estimate's
 * country, state and postal prefix.
 * @param {Object} estimatePayload
 * @param {{ country?: string, state?: string, zip?: string }} address
 * @returns {boolean}
 */
export function walletAddressMatchesEstimate(estimatePayload, address) {
  const previewed = estimatePayload?.shipping;
  if (!previewed) return false;
  const norm = (v) => String(v ?? '').trim().toLowerCase();
  const country = norm(previewed.country || estimatePayload.country);
  if (norm(address?.country) !== country) return false;
  if (norm(address?.state) !== norm(previewed.state)) return false;
  if (!previewed.zip) return true;
  return postalPrefix(country, address?.zip) === postalPrefix(country, previewed.zip);
}
