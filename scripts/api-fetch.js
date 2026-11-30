/** Retries a Commerce API network failure once, then asks the shopper to try another network. */

export const API_UNREACHABLE_EVENT = 'commerce:api-unreachable';

const RETRY_DELAY_MS = 300;
const NOTICE_COOLDOWN_MS = 60_000;
const ALTERNATE_ORIGINS = {
  'https://api.adobecommerce.live': 'https://api-prod.adobecommerce.live',
};

const COPY = {
  en: {
    title: "We're having trouble connecting",
    message: "Your network may be blocking our store services, so features like checkout, sign-in and pricing might not work. If you're using a VPN, turn it off and try again, or switch to a different network, such as your mobile data.",
    close: 'Close',
  },
  fr: {
    title: 'Problème de connexion',
    message: 'Votre réseau bloque peut-être nos services en ligne. Le paiement, la connexion et les prix pourraient donc ne pas fonctionner. Si vous utilisez un RPV (VPN), désactivez-le et réessayez, ou passez à un autre réseau, comme vos données mobiles.',
    close: 'Fermer',
  },
  es: {
    title: 'Tenemos problemas para conectarnos',
    message: 'Es posible que tu red esté bloqueando los servicios de nuestra tienda, por lo que funciones como el pago, el inicio de sesión y los precios podrían no funcionar. Si usas una VPN, desactívala e inténtalo de nuevo, o cambia a otra red, como tus datos móviles.',
    close: 'Cerrar',
  },
};

let noticeOpen = false;
let noticeClosedAt = 0;
let preferAlternate = false;

/**
 * Whether a rejected fetch is a network failure rather than an abort or timeout.
 * @param {unknown} err
 * @param {RequestInit} [init]
 * @returns {boolean}
 */
export function isNetworkFailure(err, init) {
  return err instanceof TypeError && !init?.signal?.aborted;
}

function getCopy() {
  const language = window.location?.pathname?.split('/').filter(Boolean)[1] || '';
  return COPY[language.split('_')[0]] || COPY.en;
}

async function showNotice() {
  const copy = getCopy();
  const title = document.createElement('h2');
  title.textContent = copy.title;
  const message = document.createElement('p');
  message.textContent = copy.message;
  const actions = document.createElement('p');
  actions.className = 'button-wrapper';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'button';
  close.textContent = copy.close;
  actions.append(close);

  const { createModal } = await import(`${window.hlx?.codeBasePath || ''}/blocks/modal/modal.js`);
  const { block, showModal } = await createModal([title, message, actions], '/modals/network-error');
  const dialog = block.querySelector('dialog');
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    noticeOpen = false;
    noticeClosedAt = Date.now();
  });
  showModal();
}

function notifyUnreachable() {
  try {
    document.dispatchEvent(new CustomEvent(API_UNREACHABLE_EVENT));
  } catch { /* noop */ }
  if (noticeOpen || Date.now() - noticeClosedAt < NOTICE_COOLDOWN_MS) return;
  noticeOpen = true;
  showNotice().catch(() => { noticeOpen = false; });
}

/** URLs to try in order; the alternate host goes first once it is the one that works. */
function candidates(input) {
  let url = null;
  if (typeof input === 'string') url = input;
  else if (input instanceof URL) url = input.href;
  const origin = url && Object.keys(ALTERNATE_ORIGINS).find((o) => url.startsWith(`${o}/`));
  if (!origin) return { urls: [input, input], alternate: null };
  const alternate = `${ALTERNATE_ORIGINS[origin]}${url.slice(origin.length)}`;
  return { urls: preferAlternate ? [alternate, url] : [url, alternate], alternate };
}

/**
 * `fetch` for Commerce API calls: retries a network failure once (on the
 * alternate host when there is one), then shows the connection notice and
 * rethrows. HTTP error responses are returned as is.
 *
 * @param {RequestInfo|URL} input
 * @param {RequestInit} [init]
 * @param {{ retry?: boolean, fetchFn?: typeof fetch }} [options]
 *   `retry: false` for requests that must not be sent twice.
 * @returns {Promise<Response>}
 */
export async function apiFetch(input, init, { retry = true, fetchFn = fetch } = {}) {
  const { urls, alternate } = candidates(input);
  const attempts = retry ? 2 : 1;
  for (let attempt = 1; ; attempt += 1) {
    const url = urls[attempt - 1];
    try {
      // eslint-disable-next-line no-await-in-loop
      const resp = await fetchFn(url, init);
      if (alternate) preferAlternate = url === alternate;
      noticeClosedAt = 0;
      return resp;
    } catch (err) {
      if (!isNetworkFailure(err, init)) throw err;
      if (attempt >= attempts) {
        notifyUnreachable();
        throw err;
      }
    }
    if (urls[attempt] === url) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setTimeout(resolve, RETRY_DELAY_MS); });
    }
  }
}
