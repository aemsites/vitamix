import { isValidPostalCode } from '../../scripts/address-validation.js';

const MESSAGES = {
  en: {
    required: 'This field is required.',
    name: 'Please use letters, spaces, hyphens, or apostrophes (no accented letters).',
    zip: 'Please enter a valid 5-digit ZIP code.',
    postalCode: 'Please enter a valid postal code (e.g. A1B 2C3).',
    phone: 'Please enter a valid 10-digit phone number.',
    email: 'Please enter a valid email address.',
    maxLength: 'Maximum {max} characters.',
  },
  fr: {
    required: 'Ce champ est requis.',
    name: 'Veuillez utiliser des lettres, espaces, traits d’union ou apostrophes (sans lettres accentuées).',
    zip: 'Veuillez entrer un code postal à 5 chiffres valide.',
    postalCode: 'Veuillez entrer un code postal valide (ex. A1B 2C3).',
    phone: 'Veuillez entrer un numéro de téléphone à 10 chiffres valide.',
    email: 'Veuillez entrer une adresse courriel valide.',
    maxLength: 'Maximum {max} caractères.',
  },
};

// Cardholder names are forwarded to Chase as AVS fields, and Chase rejects the
// payment outright when they contain accented letters — the customer sees a hard
// decline on the hosted payment page, not a field error. The legacy Magento
// checkout avoids this with its `validate-alpha` rule (/^[a-zA-Z]+$/), which is
// why accented names never reach Chase there.
//
// We allow considerably more than Magento, based on what Chase was observed to
// accept in UAT (names below are stand-ins for the values actually tested):
//   "Dupont-L'Ecuyer"  accepted  -> hyphen and straight apostrophe are fine
//   "D’Arcy"           accepted  -> curly apostrophe (U+2019) is fine, despite
//                                   being non-ASCII, so iOS/macOS autocorrect
//                                   does not trap the customer
//   "Dupont-L'Écuyer"  DECLINED  -> the accented letter is the only difference
//
// So the exclusion is narrow and specific: accented/diacritic letters, not
// non-ASCII as a class.
const NAME_RE = /^[A-Za-z][A-Za-z '’-]*$/;
// Same pattern the order API accepts
const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

/**
 * Strict NANP phone check (shared with the account forms): strip non-digits,
 * allow an optional leading country code (1), and require exactly 10 digits.
 * @param {string} value
 * @returns {boolean}
 */
export function isValidPhone(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  const nanp = digits.length === 11 && digits[0] === '1' ? digits.slice(1) : digits;
  return nanp.length === 10;
}

function getMessages(form) {
  const lang = form?.dataset.lang || 'en';
  return MESSAGES[lang] || MESSAGES.en;
}

function showFieldError(input, message) {
  const wrapper = input.closest('.form-field');
  if (!wrapper) return;
  wrapper.classList.add('has-error');
  let errorEl = wrapper.querySelector('.field-error');
  if (!errorEl) {
    errorEl = document.createElement('span');
    errorEl.className = 'field-error';
    // Insert after the label so it appears below the input/label stack
    const label = wrapper.querySelector('label');
    if (label) label.after(errorEl);
    else wrapper.appendChild(errorEl);
  }
  errorEl.textContent = message;
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', `${input.id}-error`);
  errorEl.id = `${input.id}-error`;
}

export function clearFieldError(input) {
  const wrapper = input.closest('.form-field');
  if (!wrapper) return;
  wrapper.classList.remove('has-error');
  wrapper.querySelector('.field-error')?.remove();
  input.removeAttribute('aria-invalid');
  input.removeAttribute('aria-describedby');
}

/**
 * Validates a single form input. Returns an error message string, or null if valid.
 * Reads locale/language from the ancestor form's dataset.
 */
export function validateField(input) {
  const { name, value, required } = input;
  const trimmed = value.trim();
  const isCanada = input.form?.dataset.locale === 'ca';
  const msgs = getMessages(input.form);

  if (required && !trimmed) return msgs.required;
  if (!trimmed) return null;

  const baseName = name.replace(/^(shipping-|billing-)/, '');

  switch (baseName) {
    case 'firstname':
    case 'lastname':
      return NAME_RE.test(trimmed) ? null : msgs.name;

    case 'zip': {
      if (isValidPostalCode(trimmed, isCanada)) return null;
      return isCanada ? msgs.postalCode : msgs.zip;
    }

    case 'telephone':
      return isValidPhone(trimmed) ? null : msgs.phone;

    case 'email':
      return EMAIL_RE.test(trimmed) ? null : msgs.email;

    default:
      // Street and city are free-text fields in Magento, with no character allowlist.
      return null;
  }
}

/**
 * Attaches blur/input/change validation handlers to a form input or select.
 */
export function attachFieldValidation(input) {
  const isSelect = input.tagName === 'SELECT';

  // Validate on blur (text) or change (select)
  input.addEventListener(isSelect ? 'change' : 'blur', () => {
    const error = validateField(input);
    if (error) showFieldError(input, error);
    else clearFieldError(input);
  });

  // Show max-length error when the limit is hit; clear it (or any other error) on input below limit
  if (!isSelect) {
    input.addEventListener('input', () => {
      const atMax = input.maxLength > 0 && input.value.length >= input.maxLength;
      if (atMax && !input.dataset.phoneFormatter) {
        const msgs = getMessages(input.form);
        showFieldError(input, msgs.maxLength.replace('{max}', input.maxLength));
      } else if (input.closest('.form-field')?.classList.contains('has-error')) {
        clearFieldError(input);
      }
    });
  }
}

/**
 * Validates the entire form. Shows inline errors for all invalid fields,
 * clears errors for valid fields, focuses the first invalid field.
 * Returns true if the form is valid.
 */
export function validateForm(form) {
  let firstInvalid = null;

  form.querySelectorAll('input, select, textarea').forEach((input) => {
    if (input.disabled || input.type === 'hidden' || input.type === 'radio' || input.type === 'checkbox') return;
    // Skip fields inside a hidden section (e.g. billing is hidden when a
    // provider that collects it itself — Apple Pay, Google Pay, PayPal — is
    // selected). Leftover values in these fields must not block submit or
    // surface an error the user can't see. Collapsed (`is-collapsed`) sections
    // use a class, not the `hidden` attribute, so they are still validated.
    if (input.closest('[hidden]')) return;

    const error = validateField(input);
    if (error) {
      showFieldError(input, error);
      if (!firstInvalid) firstInvalid = input;
    } else {
      clearFieldError(input);
    }
  });

  if (firstInvalid) {
    const section = firstInvalid.closest('.form-section');
    if (section?.classList.contains('is-collapsed')) {
      section.querySelector('.section-edit-btn')?.click();
    }
    firstInvalid.focus();
    section?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  return !firstInvalid;
}
