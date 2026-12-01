import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toApplePayErrors } from '../../scripts/payments/wallet-details.js';
import {
  createCheckedOrder,
  describeIssues,
  findAddressIssues,
  findOrderDetailIssues,
  isValidOrderEmail,
  issueMessage,
  issuesFromApiError,
  normalizeEmail,
  ORDER_DETAILS_INVALID,
  postalPrefix,
  walletAddressMatchesEstimate,
} from '../../scripts/commerce/order-details.js';

const ADDRESS = {
  name: 'Jane Doe',
  address1: '1 Main St',
  city: 'Cleveland',
  state: 'OH',
  zip: '44114',
  country: 'us',
  email: 'jane@example.com',
};

function order(overrides = {}) {
  return {
    items: [{ sku: 'sku-1', quantity: 1 }],
    customer: { firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com' },
    shipping: { ...ADDRESS },
    billing: { ...ADDRESS },
    ...overrides,
  };
}

const fields = (issues) => issues.map(({ section, field, reason }) => `${section}.${field}:${reason}`);

test('a complete final order has no issues', () => {
  assert.deepEqual(findOrderDetailIssues(order()), []);
});

test('missing or blank street and city are reported per section', () => {
  const issues = findOrderDetailIssues(order({
    shipping: { ...ADDRESS, address1: '', city: undefined },
    billing: { ...ADDRESS, city: '   ' },
  }));
  assert.deepEqual(fields(issues), [
    'shipping.address1:missing',
    'shipping.city:missing',
    'billing.city:missing',
  ]);
});

test('invalid and whitespace-padded emails are rejected in the order body', () => {
  assert.deepEqual(fields(findOrderDetailIssues(order({
    customer: { firstName: 'Jane', lastName: 'Doe', email: ' jane@example.com ' },
    shipping: { ...ADDRESS, email: 'jane@example' },
    billing: { ...ADDRESS, email: '' },
  }))), [
    'customer.email:invalid',
    'shipping.email:invalid',
    'billing.email:missing',
  ]);
});

test('email helpers trim once and match the order API pattern', () => {
  assert.equal(normalizeEmail('  jane@example.com\n'), 'jane@example.com');
  assert.equal(normalizeEmail(undefined), '');
  assert.equal(isValidOrderEmail(' jane@example.com '), true);
  assert.equal(isValidOrderEmail('jane@example.c'), false);
  assert.equal(isValidOrderEmail('jané@example.com'), false);
  assert.equal(isValidOrderEmail('jane@@example.com'), false);
});

test('US and Canadian postal codes are format-checked; redacted Canadian prefixes fail', () => {
  assert.deepEqual(findAddressIssues({ ...ADDRESS, zip: '44114-1234' }, 'shipping'), []);
  assert.deepEqual(fields(findAddressIssues({ ...ADDRESS, zip: '441' }, 'shipping')), ['shipping.zip:invalid']);
  const ca = {
    ...ADDRESS, state: 'ON', country: 'ca', zip: 'L4G 1A1',
  };
  assert.deepEqual(findAddressIssues(ca, 'shipping'), []);
  assert.deepEqual(fields(findAddressIssues({ ...ca, zip: 'L4G' }, 'shipping')), ['shipping.zip:invalid']);
});

test('missing customer names are reported; blank strings are left to the API', () => {
  assert.deepEqual(fields(findOrderDetailIssues(order({ customer: { email: 'jane@example.com' } }))), [
    'customer.firstName:missing',
    'customer.lastName:missing',
  ]);
  assert.deepEqual(findOrderDetailIssues(order({ customer: { firstName: '', lastName: '', email: 'jane@example.com' } })), []);
});

test('structured API validation paths map to field issues', () => {
  const err = {
    status: 400,
    body: {
      errors: [
        { path: '$.shipping.city', message: 'invalid type' },
        { path: '$.billing.address1', message: 'invalid type' },
        { path: '$.customer.email', message: 'must match pattern' },
        { path: '$.estimateToken', message: 'invalid or expired' },
        { path: '$.shipping.isValidated', message: 'x' },
      ],
    },
  };
  assert.deepEqual(fields(issuesFromApiError(err)), [
    'shipping.city:invalid',
    'billing.address1:invalid',
    'customer.email:invalid',
  ]);
  assert.deepEqual(issuesFromApiError({ status: 422, body: err.body }), []);
  assert.deepEqual(issuesFromApiError({ status: 400, body: {} }), []);
});

test('messages name fields, never values, and are localized', () => {
  const issues = [
    { section: 'shipping', field: 'address1', reason: 'missing' },
    { section: 'billing', field: 'address1', reason: 'missing' },
    { section: 'shipping', field: 'email', reason: 'invalid' },
  ];
  const en = describeIssues(issues, 'en_us', 'PayPal');
  assert.match(en, /PayPal did not provide complete checkout details \(street address, email address\)/);
  assert.match(describeIssues(issues, 'fr_ca'), /adresse municipale, adresse courriel/);
  assert.equal(issueMessage(issues[2], 'en_us'), 'Please enter a valid email address.');
  assert.equal(issueMessage({ field: 'city', reason: 'missing' }, 'fr_ca'), 'Veuillez entrer une ville.');
});

test('createCheckedOrder never sends an incomplete final order', async () => {
  let calls = 0;
  const create = async () => { calls += 1; return { order: { id: 'o' } }; };
  await assert.rejects(
    createCheckedOrder(order({ shipping: { ...ADDRESS, city: '' } }), create, 'en_us'),
    (err) => err.code === ORDER_DETAILS_INVALID && err.issues[0].field === 'city'
      && !err.message.includes('Cleveland'),
  );
  assert.equal(calls, 0);
  assert.deepEqual(await createCheckedOrder(order(), create, 'en_us'), { order: { id: 'o' } });
  assert.equal(calls, 1);
});

test('createCheckedOrder maps API field errors once, without retrying', async () => {
  let calls = 0;
  const apiError = Object.assign(new Error('Invalid order'), {
    status: 400,
    body: { message: 'Invalid order', errors: [{ path: '$.shipping.address1', message: 'invalid type' }] },
  });
  const create = async () => { calls += 1; throw apiError; };
  await assert.rejects(createCheckedOrder(order(), create, 'en_us'), (err) => (
    err.code === ORDER_DETAILS_INVALID && err.status === 400 && /street address/.test(err.body.message)
  ));
  assert.equal(calls, 1);

  const other = Object.assign(new Error('boom'), { status: 409, body: {} });
  await assert.rejects(createCheckedOrder(order(), async () => { throw other; }, 'en_us'), other);
});

test('postal prefix and estimate matching follow the estimate token rules', () => {
  assert.equal(postalPrefix('ca', 'l4g 1a1'), 'L4G');
  assert.equal(postalPrefix('us', '44114-1234'), '44114');
  const estimate = { country: 'ca', shipping: { country: 'ca', state: 'ON', zip: 'L4G' } };
  assert.equal(walletAddressMatchesEstimate(estimate, { country: 'CA', state: 'on', zip: 'L4G 1A1' }), true);
  assert.equal(walletAddressMatchesEstimate(estimate, { country: 'ca', state: 'ON', zip: 'M5V 2T6' }), false);
  assert.equal(walletAddressMatchesEstimate(estimate, { country: 'ca', state: 'QC', zip: 'L4G 1A1' }), false);
  assert.equal(walletAddressMatchesEstimate(estimate, { country: 'us', state: 'ON', zip: 'L4G 1A1' }), false);
  assert.equal(walletAddressMatchesEstimate(null, ADDRESS), false);
});

test('API-rejected filled fields ask the shopper to check the field, not to enter it', () => {
  globalThis.window.ApplePayError = function ApplePayError(code, contactField, message) {
    Object.assign(this, { code, contactField, message });
  };
  const [cityIssue] = issuesFromApiError({ status: 400, body: { errors: [{ path: '$.shipping.city' }] } });
  assert.equal(issueMessage(cityIssue, 'en_us'), 'Please check the city.');
  assert.equal(issueMessage(cityIssue, 'fr_ca'), 'Veuillez vérifier le champ « ville ».');
  assert.equal(issueMessage({ field: 'city', reason: 'missing' }, 'en_us'), 'Please enter a city.');
  assert.deepEqual(
    toApplePayErrors([cityIssue], 'en_us').map(({ contactField, message }) => `${contactField}:${message}`),
    ['locality:Please check the city.'],
  );
});
