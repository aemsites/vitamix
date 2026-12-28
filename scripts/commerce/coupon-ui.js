/**
 * Shared DOM helpers for the multi-coupon entry UI, used by the cart-summary and
 * order-summary blocks: coupon pills and per-code rejection messages.
 */
import {
  AUTO_COUPON_SOURCE, getStatusMessage, isAffiliateCode, isAffiliateIneligible,
} from './coupon-state.js';

/**
 * Renders coupon pills; only manually entered coupons have remove buttons.
 * @param {HTMLElement} container
 * @param {Array<{code: string}>} coupons
 * @param {(code: string) => void} onRemove
 * @param {{removeCoupon?: string}} [strings]
 */
export function renderCouponPills(container, coupons, onRemove, strings = {}) {
  if (!container) return;
  container.innerHTML = '';
  container.hidden = coupons.length === 0;
  coupons.forEach(({ code, source, applied }) => {
    const affiliate = isAffiliateCode(code);
    const ineligible = affiliate && isAffiliateIneligible();
    const notApplied = ineligible || applied === false;
    const pill = document.createElement('span');
    pill.className = notApplied ? 'coupon-pill coupon-pill-ineligible' : 'coupon-pill';

    const label = document.createElement('span');
    label.className = 'coupon-pill-label';
    label.textContent = code;
    pill.append(label);

    if (!affiliate && source !== AUTO_COUPON_SOURCE) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'coupon-pill-remove';
      remove.setAttribute('aria-label', `${strings.removeCoupon || 'Remove coupon'} ${code}`);
      remove.textContent = '×';
      remove.addEventListener('click', () => onRemove(code));
      pill.append(remove);
    }
    container.appendChild(pill);
  });
}

/**
 * Renders per-code rejection messages from a response `couponStatus[]` into
 * `container` (hidden when every code applied). Applied codes produce no message
 * — they show up as discount rows / pills instead. The API withholds the reason
 * for `rejected_invalid`, so the copy is generic per status.
 * @param {HTMLElement} container
 * @param {Array<{code: string, status: string}>} couponStatus
 * @param {{couponRejectedInvalid?: string, couponRejectedNotCombinable?: string,
 *   couponRejectedPromotion?: string}} strings
 * @returns {boolean} whether any message was rendered
 */
export function renderCouponStatus(container, couponStatus, strings = {}) {
  if (!container) return false;
  container.innerHTML = '';
  const otherApplied = (couponStatus || [])
    .some((entry) => entry?.status === 'applied' && !isAffiliateCode(entry.code));
  (couponStatus || [])
    .filter((entry) => entry?.status && entry.status !== 'applied')
    // Affiliate eligibility is reflected only by its pill, which another applied code hides.
    .filter((entry) => !(isAffiliateCode(entry.code) && (otherApplied
      || ['rejected_invalid', 'rejected_not_combinable_with_promotion'].includes(entry.status))))
    .forEach(({ code, status }) => {
      const message = getStatusMessage(status, strings);
      if (!message) return;
      const line = document.createElement('p');
      line.className = 'coupon-status-message';
      line.textContent = `${code}: ${message}`;
      container.appendChild(line);
    });
  const shown = container.childElementCount > 0;
  container.hidden = !shown;
  return shown;
}

/**
 * Extracts the coupon code from a `discounts[]` descriptor whose id is
 * `coupon:CODE`, or null for non-coupon discounts.
 * @param {{id?: string, source?: string}} discount
 * @returns {string|null}
 */
export function couponCodeFromDiscount(discount) {
  if (discount?.source !== 'coupon') return null;
  const id = discount.id || '';
  return id.startsWith('coupon:') ? id.slice('coupon:'.length) : null;
}
