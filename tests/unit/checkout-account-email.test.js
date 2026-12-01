import {
  after, before, beforeEach, describe, test,
} from 'node:test';
import assert from 'node:assert/strict';
import {
  getAccountEmail,
  resolveOrderEmail,
  syncAccountEmail,
  watchAccountEmail,
} from '../../blocks/checkout/checkout-account-email.js';
import { AUTH_EVENT } from '../../scripts/auth-api.js';
import { buildOrderJSON, initOrder } from '../../blocks/checkout/checkout-order.js';
import { restoreFormState, saveFormState } from '../../blocks/checkout/checkout-session-state.js';
import { populateDefaultShippingAddress } from '../../blocks/checkout/checkout-customer-address.js';
import { buildApplePayExpressOrderPayload } from '../../scripts/payments/apple-pay-context.js';

function signIn(email) {
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }))
    .toString('base64url');
  localStorage.setItem('auth_token', `header.${payload}.signature`);
  localStorage.setItem('auth_user', JSON.stringify({ email, roles: [] }));
}

function signOut() {
  localStorage.removeItem('auth_token');
  localStorage.removeItem('auth_user');
}

class Target {
  constructor() { this.listeners = new Map(); }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }

  dispatch(type, detail) {
    [...(this.listeners.get(type) || [])].forEach((fn) => fn({ type, detail }));
  }
}

function fakeInput(name, value = '') {
  return Object.assign(new Target(), {
    name,
    type: name === 'email' ? 'email' : 'text',
    tagName: 'INPUT',
    value,
    readOnly: false,
    disabled: false,
    required: name !== 'shipping-street-1',
    closest: () => null,
    focus() {},
    removeAttribute() {},
  });
}

const FIELDS = [
  'email',
  'shipping-firstname',
  'shipping-lastname',
  'shipping-street-0',
  'shipping-street-1',
  'shipping-city',
  'shipping-state',
  'shipping-zip',
  'shipping-telephone',
];

function checkoutForm(values = {}) {
  const inputs = FIELDS.map((name) => fakeInput(name, values[name] ?? ''));
  const elements = Object.fromEntries(inputs.map((input) => [input.name, input]));
  const form = {
    elements: Object.assign(inputs, elements),
    dataset: {},
    querySelectorAll: () => inputs,
    querySelector(selector) {
      if (selector === '[name="billing-choice"]:checked') return { value: 'same' };
      return null;
    },
  };
  inputs.forEach((el) => { Object.assign(el, { form }); });
  return form;
}

// Mirrors browser FormData: readonly fields serialize, disabled fields don't.
function serialize(form) {
  const entries = new Map();
  [...form.elements].forEach((el) => {
    if (!el.disabled) entries.set(el.name, el.value);
  });
  return { get: (name) => entries.get(name) ?? null };
}

const config = { getLocale: () => 'us', getLanguage: () => 'en_us' };
const cart = { getItemsForAPI: () => [] };

function orderFor(form) {
  syncAccountEmail(form);
  return buildOrderJSON(serialize(form), form, cart, {}, config);
}

describe('checkout account email', () => {
  beforeEach(() => globalThis.__resetTestState());

  test('signed-in email is populated, readonly and serialized', () => {
    signIn('account@example.com');
    const form = checkoutForm({ email: '' });

    assert.equal(syncAccountEmail(form), true);

    const { email } = form.elements;
    assert.equal(email.value, 'account@example.com');
    assert.equal(email.readOnly, true);
    assert.equal(email.disabled, false);
    assert.equal(serialize(form).get('email'), 'account@example.com');
    assert.equal(syncAccountEmail(form), false, 'second sync is a no-op');
  });

  test('guest checkout stays editable and keeps the entered email', () => {
    const form = checkoutForm({ email: 'guest@example.com' });

    assert.equal(syncAccountEmail(form), false);
    assert.equal(form.elements.email.readOnly, false);
    assert.equal(form.elements.email.value, 'guest@example.com');
    assert.equal(orderFor(form).customer.email, 'guest@example.com');
  });

  test('sign-in, account switch and sign-out update the field via the auth event', () => {
    const form = checkoutForm({ email: 'guest@example.com' });
    const target = new Target();
    let changes = 0;
    watchAccountEmail(form, { eventTarget: target, onChange: () => { changes += 1; } });
    assert.equal(changes, 0);

    signIn('first@example.com');
    target.dispatch(AUTH_EVENT, { loggedIn: true, email: 'first@example.com' });
    assert.equal(form.elements.email.value, 'first@example.com');
    assert.equal(form.elements.email.readOnly, true);

    signIn('second@example.com');
    target.dispatch(AUTH_EVENT, { loggedIn: true, email: 'second@example.com' });
    assert.equal(form.elements.email.value, 'second@example.com');

    signOut();
    target.dispatch(AUTH_EVENT, { loggedIn: false, email: null });
    assert.equal(form.elements.email.readOnly, false);
    assert.equal(form.elements.email.value, '', 'sign-out clears the account email');
    assert.equal(changes, 3);

    form.elements.email.value = 'guest@example.com';
    form.elements.email.dispatch('input');
    assert.equal(form.elements.email.value, 'guest@example.com', 'guest edits are kept');
  });

  test('autofill into the locked field is reverted', () => {
    signIn('account@example.com');
    const form = checkoutForm();
    watchAccountEmail(form, { eventTarget: new Target() });

    form.elements.email.value = 'autofill@example.com';
    form.elements.email.dispatch('change');
    assert.equal(form.elements.email.value, 'account@example.com');
  });

  test('restored form state cannot replace the account email', () => {
    sessionStorage.setItem('checkout_form_state_us', JSON.stringify({ email: 'old@example.com' }));
    signIn('account@example.com');
    const form = checkoutForm();

    restoreFormState(form, 'us');
    assert.equal(form.elements.email.value, 'old@example.com');
    syncAccountEmail(form);
    saveFormState(form, 'us');

    assert.equal(form.elements.email.value, 'account@example.com');
    assert.equal(JSON.parse(sessionStorage.getItem('checkout_form_state_us')).email, undefined);
  });

  test('saved state never brings the account email back after sign-out', () => {
    signIn('account@example.com');
    const form = checkoutForm({ 'shipping-city': 'Cleveland' });
    syncAccountEmail(form);
    saveFormState(form, 'us');

    signOut();
    const reloaded = checkoutForm();
    restoreFormState(reloaded, 'us');
    syncAccountEmail(reloaded);

    assert.equal(reloaded.elements.email.value, '');
    assert.equal(reloaded.elements.email.readOnly, false);
    assert.equal(reloaded.elements['shipping-city'].value, 'Cleveland');
  });

  test('saved-address prefill does not overwrite the account email', () => {
    signIn('account@example.com');
    const form = checkoutForm();
    syncAccountEmail(form);
    form.elements['shipping-state'].classList = { toggle() {} };

    populateDefaultShippingAddress(form, {
      email: 'saved@example.com',
      name: 'Jane Doe',
      address1: '1 Main St',
      city: 'Cleveland',
      state: 'OH',
      zip: '44114',
      country: 'us',
    }, 'us');

    assert.equal(form.elements.email.value, 'account@example.com');
    assert.equal(orderFor(form).customer.email, 'account@example.com');
  });

  test('order email follows the current account even when the DOM is stale', () => {
    signIn('account@example.com');
    const stale = { get: (name) => (name === 'email' ? 'stale@example.com' : '') };
    const order = buildOrderJSON(stale, { querySelector: () => null }, cart, {}, config);

    assert.equal(order.customer.email, 'account@example.com');
    assert.equal(order.shipping.email, 'account@example.com');
  });

  test('account changes in another tab are picked up at submission', () => {
    signIn('first@example.com');
    const form = checkoutForm();
    syncAccountEmail(form);

    // Another tab switches accounts; no event reached this tab yet.
    signIn('second@example.com');
    assert.equal(orderFor(form).customer.email, 'second@example.com');
    assert.equal(form.elements.email.value, 'second@example.com');

    // Another tab signs out: the field clears, so required-field validation stops submission.
    signOut();
    const order = orderFor(form);
    assert.equal(form.elements.email.readOnly, false);
    assert.equal(form.elements.email.value, '');
    assert.equal(order.customer.email, '');
  });

  test('expired sessions count as signed out', () => {
    const payload = Buffer.from(JSON.stringify({ exp: 1 })).toString('base64url');
    localStorage.setItem('auth_token', `header.${payload}.signature`);
    localStorage.setItem('auth_user', JSON.stringify({ email: 'account@example.com' }));

    assert.equal(getAccountEmail(), '');
    assert.equal(resolveOrderEmail(serialize(checkoutForm({ email: 'guest@example.com' }))), 'guest@example.com');
  });

  test('wallet contact email stays on the address while the account owns the order', () => {
    const order = buildApplePayExpressOrderPayload({
      payment: {
        shippingContact: {
          givenName: 'Jane',
          familyName: 'Doe',
          emailAddress: 'wallet@example.com',
          addressLines: ['1 Main St'],
          locality: 'Cleveland',
          administrativeArea: 'OH',
          postalCode: '44114',
          countryCode: 'US',
        },
      },
      estimatePayload: { items: [], country: 'us', shipping: { country: 'us', state: 'OH' } },
      estimateToken: 'token',
      customerEmail: 'account@example.com',
    });

    assert.equal(order.customer.email, 'account@example.com');
    assert.equal(order.shipping.email, 'wallet@example.com');
    assert.equal(order.billing.email, 'wallet@example.com');
  });

  describe('submit-time check for form-based wallet orders', () => {
    const FILLED = {
      'shipping-firstname': 'Jane',
      'shipping-lastname': 'Doe',
      'shipping-street-0': '1 Main St',
      'shipping-city': 'Cleveland',
      'shipping-state': 'OH',
      'shipping-zip': '44114',
      'shipping-telephone': '2165550123',
    };
    const orderCart = { getItemsForAPI: () => [], clear() {} };
    const strings = { errorGeneric: 'An error occurred.' };
    const NodeFormData = globalThis.FormData;
    before(() => {
      // Browser FormData reads form controls; Node's can't take the fake form.
      globalThis.FormData = function FormDataStub(form) { return serialize(form); };
    });
    after(() => { globalThis.FormData = NodeFormData; });

    function setup() {
      const form = checkoutForm(FILLED);
      const callbacks = initOrder(form, orderCart, {}, config, strings);
      const posted = [];
      globalThis.__setFetchMock(async (url, init) => {
        posted.push({ url, body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ order: { id: 'order-1' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });
      return { form, callbacks, posted };
    }

    test('sign-out while a step is pending stops the order', async () => {
      signIn('account@example.com');
      const { form, callbacks, posted } = setup();
      const orderBody = callbacks.buildOrderJSON(serialize(form));
      assert.equal(orderBody.customer.email, 'account@example.com');

      signOut();
      await assert.rejects(callbacks.createOrder(orderBody), { code: 'checkout-email-invalid' });
      assert.equal(form.elements.email.value, '');
      assert.equal(posted.filter(({ url }) => url.endsWith('/orders')).length, 0);
    });

    test('an account switch while a step is pending orders with the new account', async () => {
      signIn('first@example.com');
      const { form, callbacks, posted } = setup();
      const orderBody = callbacks.buildOrderJSON(serialize(form));

      signIn('second@example.com');
      await callbacks.createOrder(orderBody);
      const created = posted.find(({ url }) => url.endsWith('/orders'));
      assert.equal(created.body.customer.email, 'second@example.com');
      assert.equal(created.body.shipping.email, 'second@example.com');
      assert.equal(form.elements.email.value, 'second@example.com');
    });

    test('express wallet payloads are not checked against the form', async () => {
      const { callbacks, posted } = setup();
      const address = {
        name: 'Jane Doe',
        address1: '1 Main St',
        city: 'Cleveland',
        state: 'OH',
        zip: '44114',
        country: 'us',
        email: 'wallet@example.com',
      };
      await callbacks.createOrder({
        items: [],
        customer: { firstName: 'Jane', lastName: 'Doe', email: 'wallet@example.com' },
        shipping: address,
        billing: address,
      });
      const created = posted.find(({ url }) => url.endsWith('/orders'));
      assert.equal(created.body.customer.email, 'wallet@example.com');
    });
  });
});
