/**
 * Final wallet details are checked before POST /orders and payment initiation,
 * for PayPal and Apple Pay express (cart and checkout entry points) and
 * form-based Apple Pay.
 */
import {
  after, before, beforeEach, describe, test,
} from 'node:test';
import assert from 'node:assert/strict';
import paypal from '../../scripts/payments/paypal.js';
import applePay, { beginCheckoutSession } from '../../scripts/payments/apple-pay.js';
import { createOrder } from '../../scripts/commerce-api.js';
import {
  createCheckedOrder,
  ORDER_DETAILS_INVALID,
  ORDER_REVIEW_REQUIRED,
} from '../../scripts/commerce/order-details.js';
import { initOrder } from '../../blocks/checkout/checkout-order.js';

const ITEMS = [{
  sku: 'sku-1', path: '/products/sku-1', quantity: 1, price: { final: '10.00' },
}];
const METHODS = [{
  id: 'std', label: 'Standard', total: '10.00', taxAmount: '0.00', rate: '0.00',
}];

const inAnHour = () => JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 });
const futureToken = () => `h.${Buffer.from(inAnHour()).toString('base64')}.s`;
const ESTIMATE_TOKEN = futureToken();

const config = {
  getLocale: () => 'us',
  getLanguage: () => 'en_us',
  currency: 'USD',
  site: 'Store',
  getOrderPath: (key) => `/${key}`,
};

let requests;
let paypalSession;
let orderResponse;
let previewResponse;

const ordersPosted = () => requests.filter((r) => r.method === 'POST' && /\/orders$/.test(r.url));
const paymentsPosted = () => requests.filter((r) => /\/payments$/.test(r.url));

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function installFetch() {
  requests = [];
  globalThis.__setFetchMock(async (url, init = {}) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push({ url, method, body });
    if (url.endsWith('/payments/paypal/session') && method === 'POST') return json({ paypalOrderId: 'PP-1' });
    if (url.includes('/payments/paypal/session/') && method === 'PATCH') return json({ shippingMethods: METHODS });
    if (url.includes('/payments/paypal/session/') && method === 'GET') return json(paypalSession);
    if (url.endsWith('/estimate/order')) return json({ shippingMethods: METHODS });
    if (url.endsWith('/orders/preview')) return previewResponse();
    if (/\/orders$/.test(url)) return orderResponse();
    if (/\/payments$/.test(url)) return json({ status: 'completed' });
    throw new Error(`unexpected fetch ${method} ${url}`);
  });
}

function signIn(email) {
  const payload = Buffer.from(inAnHour()).toString('base64url');
  localStorage.setItem('auth_token', `header.${payload}.signature`);
  localStorage.setItem('auth_user', JSON.stringify({ email, roles: [] }));
}

function makeCart() {
  return {
    items: ITEMS,
    subtotal: 10,
    getItemsForAPI: () => ITEMS,
    cleared: 0,
    clear() { this.cleared += 1; },
  };
}

// Fake checkout form, enough for initOrder's submit-time checks.
function fakeInput(name, value = '') {
  return {
    name,
    value,
    tagName: 'INPUT',
    type: name === 'email' ? 'email' : 'text',
    required: name !== 'shipping-street-1',
    readOnly: false,
    disabled: false,
    closest: () => null,
    focus() { this.focused = true; },
    removeAttribute() {},
    addEventListener() {},
  };
}

const FORM_VALUES = {
  email: 'jane@example.com',
  'shipping-firstname': 'Jane',
  'shipping-lastname': 'Doe',
  'shipping-street-0': '1 Main St',
  'shipping-street-1': '',
  'shipping-city': 'Cleveland',
  'shipping-state': 'OH',
  'shipping-zip': '44114',
  'shipping-telephone': '2165550123',
  paymentMethod: 'apple-pay',
};

function checkoutForm(values = {}) {
  const inputs = Object.entries({ ...FORM_VALUES, ...values }).map(([k, v]) => fakeInput(k, v));
  const elements = Object.assign(inputs, Object.fromEntries(inputs.map((i) => [i.name, i])));
  const form = {
    elements,
    dataset: {},
    querySelectorAll: () => inputs,
    querySelector(selector) {
      if (selector === '[name="billing-choice"]:checked') return { value: 'same' };
      return null;
    },
  };
  inputs.forEach((input) => Object.assign(input, { form }));
  return form;
}

function serialize(form) {
  const entries = new Map([...form.elements].map((el) => [el.name, el.value]));
  return { get: (name) => entries.get(name) ?? null };
}

/**
 * Callbacks for an express entry point: cart mirrors cart-summary, checkout uses initOrder.
 */
function entryCallbacks(entryPoint, cart, state) {
  const errors = [];
  const completed = [];
  if (entryPoint === 'checkout') {
    const form = checkoutForm();
    const callbacks = initOrder(form, cart, state, config, { errorGeneric: 'An error occurred.' });
    Object.assign(callbacks, {
      showError: (msg) => errors.push(msg),
      onComplete: (order) => completed.push(order),
    });
    return {
      callbacks, errors, completed, form,
    };
  }
  const callbacks = {
    expressEntryPoint: 'cart',
    getCart: () => cart,
    getConfig: () => config,
    getState: () => state,
    strings: {},
    previewOrderDirect: async (body) => {
      const result = { estimateToken: ESTIMATE_TOKEN, total: '10.00', subtotal: '10.00' };
      state.currentEstimateToken = result.estimateToken;
      state.currentEstimatePayload = body;
      state.currentPreview = result;
      return result;
    },
    createOrder: (body) => createCheckedOrder(body, createOrder, config.getLanguage()),
    initiatePayment: async (...args) => { requests.push({ url: '/x/payments', args }); return { status: 'completed' }; },
    saveCheckoutSession: () => {},
    showError: (msg) => errors.push(msg),
    onComplete: (order) => completed.push(order),
  };
  return { callbacks, errors, completed };
}

let session;

function FakeApplePaySession(version, request) {
  Object.assign(this, { request, completed: [] });
  session = this;
}
FakeApplePaySession.STATUS_SUCCESS = 0;
FakeApplePaySession.STATUS_FAILURE = 1;
Object.assign(FakeApplePaySession.prototype, {
  begin() {},
  abort() { this.aborted = true; },
  completeShippingContactSelection(update) { this.contactUpdate = update; },
  completeShippingMethodSelection(update) { this.methodUpdate = update; },
  completePayment(result) { this.completed.push(result); },
});

function FakeApplePayError(code, contactField, message) {
  Object.assign(this, { code, contactField, message });
}

function installApplePay() {
  session = undefined;
  globalThis.window.ApplePaySession = FakeApplePaySession;
  globalThis.window.ApplePayError = FakeApplePayError;
}

const NodeFormData = globalThis.FormData;
before(() => {
  globalThis.FormData = function FormDataStub(form) { return serialize(form); };
});
after(() => { globalThis.FormData = NodeFormData; });

beforeEach(() => {
  globalThis.__resetTestState();
  installFetch();
  orderResponse = () => json({ order: { id: 'order-1', customer: { email: 'x@example.com' } } });
  previewResponse = () => json({
    estimateToken: ESTIMATE_TOKEN, total: '10.00', subtotal: '10.00', taxAmount: '0.00',
  });
});

describe('PayPal express final details', () => {
  let buttonConfig;

  beforeEach(() => {
    buttonConfig = undefined;
    globalThis.window.paypal = {
      FUNDING: { PAYPAL: 'paypal', PAYLATER: 'paylater' },
      Buttons: (cfg) => {
        buttonConfig ??= cfg;
        return { render: () => {}, isEligible: () => false };
      },
    };
    globalThis.document.createElement = () => ({ className: '' });
  });

  function payPalSession(overrides = {}) {
    return {
      payer: { email: 'payer@example.com', firstName: 'Jane', lastName: 'Doe' },
      shippingAddress: {
        address1: '1 Main St', city: 'Cleveland', state: 'OH', zip: '44114', country: 'us',
      },
      selectedOptionId: 'std',
      ...overrides,
    };
  }

  async function approve(entryPoint, sessionBody) {
    paypalSession = sessionBody;
    const state = {};
    const cart = makeCart();
    const ctx = entryCallbacks(entryPoint, cart, state);
    paypal.renderExpressButton({ appendChild: () => {} }, ctx.callbacks);
    await buttonConfig.createOrder();
    await buttonConfig.onShippingAddressChange({
      shippingAddress: {
        countryCode: 'US', state: 'OH', city: 'Cleveland', postalCode: '44114',
      },
      errors: { ADDRESS_ERROR: 'ADDRESS_ERROR' },
    }, { reject: () => 'rejected' });
    await buttonConfig.onApprove();
    return { ...ctx, cart, state };
  }

  ['cart', 'checkout'].forEach((entryPoint) => {
    describe(`from the ${entryPoint}`, () => {
      test('missing street and city never reach POST /orders', async () => {
        const { errors, cart, completed } = await approve(entryPoint, payPalSession({
          shippingAddress: { state: 'OH', zip: '44114', country: 'us' },
        }));
        assert.equal(ordersPosted().length, 0);
        assert.equal(paymentsPosted().length, 0);
        assert.equal(completed.length, 0);
        assert.equal(cart.cleared, 0, 'cart is kept');
        assert.equal(errors.length, 1);
        assert.match(errors[0], /PayPal did not provide complete checkout details \(street address, city\)/);
      });

      test('an invalid payer email is reported as a field to fix in PayPal', async () => {
        const { errors } = await approve(entryPoint, payPalSession({
          payer: { email: 'payer@example', firstName: 'Jane', lastName: 'Doe' },
        }));
        assert.equal(ordersPosted().length, 0);
        assert.match(errors[0], /\(email address\)/);
        assert.ok(!errors[0].includes('payer@example'), 'message never echoes the value');
      });

      test('a whitespace-padded payer email is trimmed on every order field', async () => {
        const { errors, completed } = await approve(entryPoint, payPalSession({
          payer: { email: '  payer@example.com ', firstName: ' Jane', lastName: 'Doe ' },
          shippingAddress: {
            address1: ' 1 Main St ', city: 'Cleveland ', state: 'OH', zip: '44114-1234', country: 'US',
          },
        }));
        assert.deepEqual(errors, []);
        const [{ body }] = ordersPosted();
        assert.equal(body.customer.email, 'payer@example.com');
        assert.equal(body.shipping.email, 'payer@example.com');
        assert.equal(body.billing.email, 'payer@example.com');
        assert.equal(body.customer.firstName, 'Jane');
        assert.equal(body.shipping.name, 'Jane Doe', 'payer name when PayPal has no ship-to name');
        assert.equal(body.shipping.address1, '1 Main St');
        assert.equal(body.shipping.city, 'Cleveland');
        assert.equal(body.shipping.zip, '44114-1234', 'full postal code from the final address');
        assert.equal(body.shipping.state, 'OH');
        assert.equal(body.entryPoint, entryPoint);
        assert.equal(completed.length, 1);
      });

      test('an address that no longer matches the estimate requires review', async () => {
        const { errors } = await approve(entryPoint, payPalSession({
          shippingAddress: {
            address1: '1 Main St', city: 'Columbus', state: 'OH', zip: '43004', country: 'us',
          },
        }));
        assert.equal(ordersPosted().length, 0);
        assert.match(errors[0], /review your order/);
      });

      test('a shipping option that differs from the estimate requires review', async () => {
        const { errors } = await approve(entryPoint, payPalSession({ selectedOptionId: 'express' }));
        assert.equal(ordersPosted().length, 0);
        assert.match(errors[0], /review your order/);
      });

      test('API field errors map to fields without a retry', async () => {
        orderResponse = () => json({
          message: 'Invalid order',
          errors: [{ path: '$.shipping.city', message: 'invalid type' }],
        }, 400);
        const { errors, cart } = await approve(entryPoint, payPalSession());
        assert.equal(ordersPosted().length, 1, 'no retry');
        assert.equal(paymentsPosted().length, 0);
        assert.equal(cart.cleared, 0);
        assert.match(errors[0], /\(city\)/);
      });
    });
  });

  test('signed in: the account owns the order, the payer email stays on the addresses', async () => {
    signIn(' account@example.com ');
    const { errors } = await approve('cart', payPalSession());
    assert.deepEqual(errors, []);
    const [{ body }] = ordersPosted();
    assert.equal(body.customer.email, 'account@example.com');
    assert.equal(body.shipping.email, 'payer@example.com');
    assert.equal(body.billing.email, 'payer@example.com');
  });
});

describe('Apple Pay express final details', () => {
  const REDACTED = { countryCode: 'US', administrativeArea: 'OH', postalCode: '44114' };
  const FULL = {
    givenName: 'Jane',
    familyName: 'Doe',
    addressLines: ['1 Main St'],
    locality: 'Cleveland',
    administrativeArea: 'OH',
    postalCode: '44114-1234',
    countryCode: 'US',
    phoneNumber: '2165550123',
    emailAddress: 'apple@example.com',
  };
  const BILLING = {
    addressLines: ['9 Card St'], locality: 'Akron', postalCode: '44308', countryCode: 'US',
  };

  beforeEach(() => {
    installApplePay();
    globalThis.document.createElement = () => {
      const listeners = {};
      return {
        setAttribute() {},
        addEventListener(type, fn) { listeners[type] = fn; },
        click() { listeners.click(); },
      };
    };
  });

  async function authorize(entryPoint, shippingContact, billingContact = BILLING) {
    const state = {};
    const cart = makeCart();
    const ctx = entryCallbacks(entryPoint, cart, state);
    let btn;
    applePay.renderExpressButton({ appendChild: (el) => { btn = el; } }, ctx.callbacks);
    btn.click();
    await session.onshippingcontactselected({ shippingContact: REDACTED });
    await session.onpaymentauthorized({
      payment: { token: { paymentData: {} }, shippingContact, billingContact },
    });
    return { ...ctx, cart, state };
  }

  ['cart', 'checkout'].forEach((entryPoint) => {
    describe(`from the ${entryPoint}`, () => {
      test('a redacted preview contact is enough to estimate', async () => {
        await authorize(entryPoint, FULL);
        const preview = requests.find((r) => r.url.endsWith('/estimate/order'));
        assert.deepEqual(preview.body.shipping, { country: 'US', state: 'OH', zip: '44114' });
        assert.equal(session.contactUpdate.errors, undefined);
        assert.equal(session.contactUpdate.newShippingMethods.length, 1);
      });

      test('missing street and city keep the sheet open with contact field errors', async () => {
        const { errors, cart } = await authorize(entryPoint, { ...FULL, addressLines: [' '], locality: '' });
        assert.equal(ordersPosted().length, 0);
        assert.equal(paymentsPosted().length, 0);
        assert.equal(cart.cleared, 0);
        assert.deepEqual(errors, []);
        const [result] = session.completed;
        assert.equal(result.status, FakeApplePaySession.STATUS_FAILURE);
        assert.deepEqual(
          result.errors.map((e) => `${e.code}:${e.contactField}`),
          ['shippingContactInvalid:addressLines', 'shippingContactInvalid:locality'],
        );
      });

      test('corrected contact details on the same session complete checkout once', async () => {
        const { errors, completed, cart } = await authorize(entryPoint, { ...FULL, locality: '' });
        assert.equal(session.completed[0].status, FakeApplePaySession.STATUS_FAILURE);

        const sameSession = session;
        await session.onshippingcontactselected({ shippingContact: REDACTED });
        await session.onpaymentauthorized({
          payment: { token: { paymentData: {} }, shippingContact: FULL, billingContact: BILLING },
        });
        assert.equal(session, sameSession, 'no new Apple Pay session');
        assert.equal(ordersPosted().length, 1);
        assert.equal(paymentsPosted().length, 1);
        assert.equal(ordersPosted()[0].body.shipping.city, 'Cleveland');
        assert.equal(session.completed[1], FakeApplePaySession.STATUS_SUCCESS);
        assert.equal(completed.length, 1);
        assert.deepEqual(errors, []);
        assert.equal(cart.cleared, 0, 'cart clearing is left to onComplete');
      });

      test('an invalid contact email is a contact field error', async () => {
        await authorize(entryPoint, { ...FULL, emailAddress: 'apple@example' });
        assert.equal(ordersPosted().length, 0);
        const [result] = session.completed;
        assert.deepEqual(result.errors.map((e) => e.contactField), ['emailAddress']);
        assert.equal(result.errors[0].message, 'Please enter a valid email address.');
      });

      test('a missing billing street is a billing contact error', async () => {
        await authorize(entryPoint, FULL, { ...BILLING, addressLines: [] });
        assert.equal(ordersPosted().length, 0);
        assert.deepEqual(
          session.completed[0].errors.map((e) => `${e.code}:${e.contactField}`),
          ['billingContactInvalid:addressLines'],
        );
      });

      test('a padded email is trimmed and the full postal code restored', async () => {
        const { errors, completed } = await authorize(entryPoint, { ...FULL, emailAddress: ' apple@example.com ' });
        assert.deepEqual(errors, []);
        const [{ body }] = ordersPosted();
        assert.equal(body.customer.email, 'apple@example.com');
        assert.equal(body.shipping.email, 'apple@example.com');
        assert.equal(body.shipping.zip, '44114-1234');
        assert.equal(body.entryPoint, entryPoint);
        assert.equal(session.completed[0], FakeApplePaySession.STATUS_SUCCESS);
        assert.equal(completed.length, 1);
      });

      test('a final address outside the previewed estimate requires review', async () => {
        const { errors } = await authorize(entryPoint, { ...FULL, administrativeArea: 'PA' });
        assert.equal(ordersPosted().length, 0);
        assert.equal(session.completed[0], FakeApplePaySession.STATUS_FAILURE);
        assert.match(errors[0], /review your order/);
      });

      test('API field errors become sheet errors without a retry', async () => {
        orderResponse = () => json({
          message: 'Invalid order',
          errors: [{ path: '$.billing.address1', message: 'invalid type' }],
        }, 400);
        await authorize(entryPoint, FULL);
        assert.equal(ordersPosted().length, 1);
        assert.equal(paymentsPosted().length, 0);
        assert.deepEqual(
          session.completed[0].errors.map((e) => `${e.code}:${e.contactField}`),
          ['shippingContactInvalid:addressLines'],
        );
      });
    });
  });

  test('Canadian redacted postal prefixes are restored to the full code', async () => {
    const caConfig = { ...config, getLocale: () => 'ca' };
    const state = {};
    const ctx = entryCallbacks('cart', makeCart(), state);
    ctx.callbacks.getConfig = () => caConfig;
    let btn;
    applePay.renderExpressButton({ appendChild: (el) => { btn = el; } }, ctx.callbacks);
    btn.click();
    await session.onshippingcontactselected({
      shippingContact: { countryCode: 'CA', administrativeArea: 'ON', postalCode: 'L4G ' },
    });
    await session.onpaymentauthorized({
      payment: {
        token: {},
        shippingContact: {
          ...FULL, countryCode: 'CA', administrativeArea: 'ON', postalCode: 'L4G 1A1',
        },
        billingContact: { ...BILLING, countryCode: 'CA', postalCode: 'L4G 1A1' },
      },
    });
    assert.deepEqual(ctx.errors, []);
    const [{ body }] = ordersPosted();
    assert.equal(body.shipping.zip, 'L4G 1A1');
    assert.equal(body.shipping.state, 'ON');
  });

  test('signed in: the account owns the order, the wallet email stays on the addresses', async () => {
    signIn('account@example.com');
    await authorize('cart', FULL);
    const [{ body }] = ordersPosted();
    assert.equal(body.customer.email, 'account@example.com');
    assert.equal(body.shipping.email, 'apple@example.com');
  });
});

describe('form-based Apple Pay revalidates at authorization', () => {
  beforeEach(installApplePay);

  function setup(values = {}) {
    const form = checkoutForm(values);
    const cart = makeCart();
    const state = {
      currentPreview: { total: '10.00' },
      currentEstimateToken: ESTIMATE_TOKEN,
      selectedShippingMethodId: 'std',
    };
    const callbacks = initOrder(form, cart, state, config, { errorGeneric: 'An error occurred.' });
    callbacks.onComplete = () => {};
    return {
      form, cart, state, callbacks,
    };
  }

  const payment = { token: {}, billingContact: { addressLines: ['9 Card St'], postalCode: '44308', countryCode: 'US' } };

  test('a field cleared after the sheet opened stops the order', async () => {
    const { form, callbacks } = setup();
    const pending = beginCheckoutSession(config, callbacks);
    form.elements['shipping-city'].value = '';
    await session.onpaymentauthorized({ payment });
    await assert.rejects(pending, (err) => err.message === 'This field is required.');
    assert.equal(ordersPosted().length, 0);
    assert.equal(session.completed[0], FakeApplePaySession.STATUS_FAILURE);
  });

  test('a padded guest email is trimmed in the order', async () => {
    const { callbacks } = setup({ email: '  jane@example.com  ' });
    const pending = beginCheckoutSession(config, callbacks);
    await session.onpaymentauthorized({ payment });
    assert.equal(await pending, 'success');
    const [{ body }] = ordersPosted();
    assert.equal(body.customer.email, 'jane@example.com');
    assert.equal(body.shipping.email, 'jane@example.com');
  });

  test('an invalid email stops the order', async () => {
    const { callbacks } = setup({ email: 'jane@example' });
    const pending = beginCheckoutSession(config, callbacks);
    await session.onpaymentauthorized({ payment });
    await assert.rejects(pending, { code: 'checkout-email-invalid' });
    assert.equal(ordersPosted().length, 0);
  });

  test('a total that changed after the sheet opened requires reauthorization', async () => {
    const { state, callbacks } = setup();
    const pending = beginCheckoutSession(config, callbacks);
    state.currentPreview = { total: '12.00' };
    await session.onpaymentauthorized({ payment });
    await assert.rejects(pending, { code: ORDER_REVIEW_REQUIRED });
    assert.equal(ordersPosted().length, 0);
  });

  test('a missing billing street keeps the sheet open with a billing error', async () => {
    const { callbacks } = setup();
    beginCheckoutSession(config, callbacks);
    await session.onpaymentauthorized({ payment: { ...payment, billingContact: { postalCode: '44308' } } });
    assert.equal(ordersPosted().length, 0);
    assert.deepEqual(session.completed[0].errors.map((e) => e.contactField), ['addressLines']);
  });

  test('a corrected billing contact on the same session completes checkout once', async () => {
    const { callbacks } = setup();
    const pending = beginCheckoutSession(config, callbacks);
    const sameSession = session;
    await session.onpaymentauthorized({ payment: { ...payment, billingContact: { postalCode: '44308' } } });
    assert.equal(session.completed[0].status, FakeApplePaySession.STATUS_FAILURE);

    await session.onpaymentauthorized({ payment });
    assert.equal(await pending, 'success');
    assert.equal(session, sameSession, 'no new Apple Pay session');
    assert.equal(ordersPosted().length, 1);
    assert.equal(paymentsPosted().length, 1);
    assert.equal(session.completed[1], FakeApplePaySession.STATUS_SUCCESS);
  });
});

describe('estimate refresh at order creation', () => {
  const ADDRESS = {
    name: 'Jane Doe',
    address1: '1 Main St',
    city: 'Cleveland',
    state: 'OH',
    zip: '44114',
    country: 'us',
    email: 'jane@example.com',
  };

  function setup(refreshedTotal, paymentMethod = 'paypal') {
    previewResponse = () => json({
      estimateToken: futureToken(), total: refreshedTotal, subtotal: refreshedTotal,
    });
    const state = { currentPreview: { total: '10.00' } };
    const form = checkoutForm({ paymentMethod });
    const callbacks = initOrder(form, makeCart(), state, config, { errorGeneric: 'x' });
    return { state, callbacks, form };
  }

  const expressBody = () => ({
    items: ITEMS,
    customer: { firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com' },
    shipping: ADDRESS,
    billing: ADDRESS,
    estimateToken: 'expired',
  });

  test('an authorized wallet order whose refreshed total changed is not created', async () => {
    const { callbacks } = setup('12.00');
    await assert.rejects(callbacks.createOrder(expressBody()), { code: ORDER_REVIEW_REQUIRED });
    assert.equal(ordersPosted().length, 0);
  });

  test('an authorized wallet order with an unchanged refreshed total is created', async () => {
    const { callbacks } = setup('10.00');
    await callbacks.createOrder(expressBody());
    assert.equal(ordersPosted().length, 1);
  });

  test('redirect payments take the refreshed total, since nothing is authorized yet', async () => {
    const { callbacks, form } = setup('12.00');
    const body = callbacks.buildOrderJSON(serialize(form));
    body.estimateToken = 'expired';
    await callbacks.createOrder(body);
    assert.equal(ordersPosted().length, 1);
  });

  test('a form Apple Pay order whose refreshed total changed is not created', async () => {
    const { callbacks, form } = setup('12.00', 'apple-pay');
    const body = callbacks.buildOrderJSON(serialize(form));
    assert.equal(body.paymentMethod, 'apple-pay');
    body.estimateToken = 'expired';
    await assert.rejects(callbacks.createOrder(body), { code: ORDER_REVIEW_REQUIRED });
    assert.equal(ordersPosted().length, 0);
  });
});

describe('form recovery from API field errors', () => {
  function setup() {
    orderResponse = () => json({
      message: 'Invalid order',
      errors: [
        { path: '$.billing.city', message: 'invalid type' },
        { path: '$.shipping.zip', message: 'invalid type' },
        { path: '$.shipping.city', message: 'invalid type' },
      ],
    }, 400);
    const form = checkoutForm({ paymentMethod: 'paypal', 'billing-city': 'Akron' });
    // Billing is hidden while a wallet supplies it.
    form.elements['billing-city'].closest = (sel) => (sel === '[hidden]' ? {} : null);
    const state = { currentPreview: { total: '10.00' }, currentEstimateToken: ESTIMATE_TOKEN };
    const callbacks = initOrder(form, makeCart(), state, config, { errorGeneric: 'x' });
    return { form, callbacks };
  }

  test('focuses the first visible field the API rejected, skipping hidden ones', async () => {
    const { form, callbacks } = setup();
    const body = callbacks.buildOrderJSON(serialize(form));
    await assert.rejects(callbacks.createOrder(body), (err) => (
      err.code === ORDER_DETAILS_INVALID && /\(city, ZIP or postal code\)/.test(err.message)
    ));
    assert.equal(ordersPosted().length, 1, 'no retry');
    assert.equal(form.elements['billing-city'].focused, undefined);
    assert.equal(form.elements['shipping-zip'].focused, true);
    assert.equal(form.elements['shipping-city'].focused, undefined);
  });

  /** Put `input` in a fake `.form-section`; `events` records expand/focus/scroll order. */
  function inSection(input, { collapsed }) {
    const events = [];
    const section = {
      collapsed,
      classList: { contains: (name) => name === 'is-collapsed' && section.collapsed },
      querySelector: (selector) => (selector === '.section-edit-btn' ? {
        click() { section.collapsed = false; events.push('expand'); },
      } : null),
      scrollIntoView() { events.push('scroll'); },
    };
    Object.assign(input, {
      closest: (selector) => (selector === '.form-section' ? section : null),
      focus() { events.push(section.collapsed ? 'focus-while-collapsed' : 'focus'); },
    });
    return events;
  }

  test('expands a collapsed section before focusing the rejected field', async () => {
    const { form, callbacks } = setup();
    const events = inSection(form.elements['shipping-zip'], { collapsed: true });
    const body = callbacks.buildOrderJSON(serialize(form));
    await assert.rejects(callbacks.createOrder(body), { code: ORDER_DETAILS_INVALID });
    assert.deepEqual(events, ['expand', 'focus', 'scroll']);
  });

  test('focuses a field in an expanded section without toggling it', async () => {
    const { form, callbacks } = setup();
    const events = inSection(form.elements['shipping-zip'], { collapsed: false });
    const body = callbacks.buildOrderJSON(serialize(form));
    await assert.rejects(callbacks.createOrder(body), { code: ORDER_DETAILS_INVALID });
    assert.deepEqual(events, ['focus', 'scroll']);
  });
});
