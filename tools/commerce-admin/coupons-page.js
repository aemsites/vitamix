/**
 * Coupons — ProductBus: types at …/coupons/types; codes at …/coupons;
 * batch at …/coupons/batch. UI: “coupon” / “code”; nav on selected coupon.
 * Coupon type bodies use camelCase fields such as `excludedCategories`, `includedCategories`,
 * `includedProducts`, `excludedProducts`, `excludeDiscountedProducts`, and `applyToSalePrice`;
 * the API may also return snake_case — the form normalizes on read. Included/excluded product
 * lists are mutually exclusive.
 */
/* eslint-disable no-use-before-define, no-console */
// render, bindCodesEvents, and open* dialogs reference each other.
// console: intentional debug logs for ProductBus coupon API failures.
import {
  easternDatetimeLocalToIso,
  formatInstantInEastern,
  isoToEasternDatetimeLocal,
} from './commerce-eastern-time.js';
import {
  apiFetch, getApiEnvironment, getAuthState, commerceExportFilename,
} from './commerce-otp-api.js';
import waitForCommerceAuthReady from './commerce-wait-auth-ready.js';
import {
  COUPON_GENERATE_MAX,
  COUPON_IMPORT_BATCH_SIZE,
  COUPON_IMPORT_FIELD_LABELS,
  couponImportFailuresTsv,
  couponImportSettings,
  couponImportZeroLimit,
  couponCodesCsv,
  decodeCouponImportFile,
  formatCouponImportValue,
  parseCouponCodeImport,
  planCouponCodeGeneration,
  planCouponCodeImport,
  summarizeCouponCodeImport,
} from './coupon-code-import.js';
import { wireDialogEscapeDismiss } from './commerce-dialog-dismiss.js';
import { createDetailModalHeaderShell } from './commerce-detail-modal-json.js';
import { mountCrossEnvCopyInToolbar } from './commerce-promote-production.js';
import { PB_ORG, PB_SITE } from './commerce-pbus-config.js';
import {
  commerceGroupBadgeHtml,
  commerceMarketEmojiHtml,
  escapeHtml,
  showToast,
} from './commerce-otp-ui.js';
import { highlightMatch } from './search-highlight.js';
import {
  COUPON_SHIPPING_NONE_LABEL,
  couponShippingModeFromRow,
  normalizeShippingBenefitMode,
  shippingBenefitFieldsFromMode,
  shippingBenefitModeLabel,
  shippingBenefitModeSortRank,
  shippingBenefitSelectOptionsHtml,
} from './shipping-benefit.js';
import {
  formatProductConditionsForForm,
  parseProductConditionsInput,
} from './product-conditions.js';
import {
  hydrateProductScopePills,
  mountProductSelectionField,
} from './product-selection-field.js';
import {
  buildThumbUrlMapForCouponEntries,
  couponDiscountedProductsDetailSectionHtml,
  couponOverviewProductListDiscountHtml,
  couponProductListSectionHtml,
  fillCouponProductList,
  hydrateCouponOverviewProductListThumbs,
  readCouponDiscountedProductsFromDom,
  wireCouponProductListRows,
} from './coupons-product-list.js';
import { jsonDiffLines, jsonEqual, renderJsonDiffHtml } from './commerce-json-diff.js';
import {
  collectCouponGroups,
  couponGroupBadgesHtml,
  couponGroupsOf,
  mountCouponGroupsField,
  normalizeCouponGroups,
} from './coupon-groups-field.js';
import {
  applyCouponBulkGroupEdit,
  couponGroupCounts,
  couponSelectAllState,
  mapWithConcurrency,
  normalizeCouponBulkGroupEdit,
  parseCouponGroupList,
  planCouponBulkGroupEdit,
  sameCouponGroupSet,
  sharedCouponGroupSet,
} from './coupon-bulk-groups.js';

/**
 * ProductBus coupon type (`…/coupons/types`). Shapes match **helix-commerce-api**.
 *
 * @typedef {{ path: string; sku?: string }} ProductCondition
 *
 * @typedef {object} CouponType
 * @property {string} id
 * @property {string} name
 * @property {'percentage'|'fixed'} discountType
 * @property {number} discountValue
 * @property {number} [minimumOrderAmount]
 * @property {number|null} [maximumDiscountAmount]
 * @property {boolean} [freeShipping]
 * @property {string[]} [includedShippingTypes] e.g. `standard`, `priority`
 * @property {string[]} [includedCategories]
 * @property {string[]} [excludedCategories]
 * @property {ProductCondition[]} [includedProducts]
 * @property {ProductCondition[]} [excludedProducts]
 * @property {boolean} [stackable]
 * @property {string[]} [includeStackableCouponTypes]
 * @property {string[]} [groups] Free-form labels; promotions can allow or block coupons by group
 * @property {boolean} [autoApply]
 * @property {boolean} [allowManualEntry]
 * @property {boolean} [excludeDiscountedProducts] When true, blocks coupon on
 *   catalog price-rule discounted products
 * @property {boolean} [applyToSalePrice] When true, discount is computed from
 *   the sale price; default false uses regular price with whichever-cheaper wins
 * @property {number|null} [defaultUsageLimit]
 * @property {number|null} [defaultUsesPerCode]
 * @property {string} [notes]
 * @property {string} [country]
 * @property {string[]} [countries]
 * @property {string} [createdAt]
 * @property {string} [updatedAt]
 * @property {Record<string, unknown>} [custom]
 */

async function readRespError(resp) {
  return resp.headers.get('x-error')
    || (await resp.text().catch(() => '')).trim()
    || `HTTP ${resp.status}`;
}

/** @type {{ locale: string, slugs: string[] }} */
/**
 * Map market tab + new-coupon country to AEM products index path (see catalog).
 * @returns {string} e.g. us/en_us
 */
/** @param {HTMLDialogElement | null | undefined} dlg */
function localePathForCouponCategoryIndex(dlg) {
  const c = primaryCouponCountryForCategoryIndex(dlg);
  if (c === 'ca') return 'ca/en_ca';
  if (c === 'mx') return 'us/en_us';
  return 'us/en_us';
}

/** @param {Record<string, unknown>} d */
function localePathFromCouponRecord(d) {
  const seg = parseCouponTypePath(String(d?.id || ''));
  const c = seg?.country || 'us';
  if (c === 'ca') return 'ca/en_ca';
  return 'us/en_us';
}

/** @param {ParentNode} root @param {Record<string, unknown>} d */
function hydrateCouponDetailScopePills(root, d) {
  const localePath = localePathFromCouponRecord(d);
  root.querySelectorAll('[data-cp-scope-pills]').forEach((el) => {
    if (!(el instanceof HTMLElement)) return;
    const kind = el.getAttribute('data-cp-scope-pills');
    const emptyText = el.getAttribute('data-cp-scope-empty') || 'None';
    const productsRaw = kind === 'included'
      ? (d.includedProducts ?? d.included_products)
      : (d.excludedProducts ?? d.excluded_products);
    const categoriesRaw = kind === 'included'
      ? (d.includedCategories ?? d.included_categories)
      : (d.excludedCategories ?? d.excluded_categories);
    hydrateProductScopePills(el, {
      productsRaw,
      categoriesRaw,
      localePath,
      emptyText,
    }).catch(() => {});
  });
}

/** @type {Array<{ destroy: () => void; refresh: () => Promise<void> }>} */
let couponProductSelectionFields = [];
/** @type {Array<{ destroy: () => void }>} */
let couponStackableSelectionFields = [];
/** @type {{ destroy: () => void }[]} */
let couponGroupsFields = [];

/**
 * @param {HTMLDialogElement} dlg
 */
function wireCouponProductSelectionFields(dlg) {
  couponProductSelectionFields.forEach((f) => f.destroy());
  couponProductSelectionFields = [];

  const includedMount = dlg.querySelector('[data-cp-psf-mount="included"]');
  const excludedMount = dlg.querySelector('[data-cp-psf-mount="excluded"]');
  const productsIncluded = /** @type {HTMLInputElement | null} */ (
    dlg.querySelector('#cp-form-included-products')
  );
  const categoriesIncluded = /** @type {HTMLInputElement | null} */ (
    dlg.querySelector('#cp-form-included')
  );
  const productsExcluded = /** @type {HTMLInputElement | null} */ (
    dlg.querySelector('#cp-form-excluded-products')
  );
  const categoriesExcluded = /** @type {HTMLInputElement | null} */ (
    dlg.querySelector('#cp-form-excluded')
  );

  if (includedMount && productsIncluded && categoriesIncluded) {
    couponProductSelectionFields.push(mountProductSelectionField(includedMount, {
      productsInput: productsIncluded,
      categoriesInput: categoriesIncluded,
      getLocalePath: () => localePathForCouponCategoryIndex(dlg),
      label: 'Included products',
      emptyText: 'None — click to add products or categories.',
    }));
  }
  if (excludedMount && productsExcluded && categoriesExcluded) {
    couponProductSelectionFields.push(mountProductSelectionField(excludedMount, {
      productsInput: productsExcluded,
      categoriesInput: categoriesExcluded,
      getLocalePath: () => localePathForCouponCategoryIndex(dlg),
      label: 'Excluded products',
      emptyText: 'None — click to add products or categories.',
    }));
  }

  dlg.querySelectorAll('input.cp-new-country-cb, input.cp-edit-country-cb').forEach((el) => {
    el.addEventListener('change', () => {
      couponProductSelectionFields.forEach((f) => {
        f.refresh().catch(() => {});
      });
    });
  });

  couponProductSelectionFields.forEach((f) => {
    f.refresh().catch(() => {});
  });
}

/** Decoded coupon type id when `path` is `coupons/types/{segment}`. */
function decodeTypeIdFromCouponsTypesPath(path) {
  const m = String(path).match(/^coupons\/types\/([^?]+)/);
  if (!m) return '';
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

/** `type` query value from `coupons?type=…` (decoded). */
function typeIdFromCouponsQueryPath(path) {
  const s = String(path);
  if (!s.startsWith('coupons?')) return '';
  try {
    const q = s.indexOf('?');
    return new URLSearchParams(s.slice(q + 1)).get('type') || '';
  } catch {
    return '';
  }
}

/** Extra hint when path shape is likely wrong (omit 404 — often a plain “not found”). */
function appendUnsafeCouponIdHint(decodedTypeId, status) {
  if (!decodedTypeId || !/[\\/]/.test(decodedTypeId)) return '';
  if (![400, 405].includes(status)) return '';
  return ' — Tip: "/" or "\\" in a coupon id breaks REST paths. Prefer us-2026-my-promo (hyphens only).';
}

/** Persisted market filter (All, US, CA, MX). */
const COUPON_MARKET_STORAGE_KEY = 'vitamix-coupons-market-filter';

const COUPON_MARKETS = /** @type {const} */ ([
  { key: 'all', label: 'All' },
  { key: 'us', label: 'United States' },
  { key: 'ca', label: 'Canada' },
  { key: 'mx', label: 'Mexico' },
]);

const COUPON_OVERVIEW_SORT_KEYS = /** @type {const} */ ([
  'title', 'id', 'discount', 'min', 'cap', 'freeship', 'stack', 'year', 'market', 'modified',
]);
const COUPON_OVERVIEW_SORT_DEFAULT_KEY = 'title';
const COUPON_OVERVIEW_SORT_DEFAULT_DIR = 'asc';

/** @param {string} raw */
function isCouponOverviewSortKey(raw) {
  return COUPON_OVERVIEW_SORT_KEYS.some((k) => k === raw);
}

/** API / id segment order — single `country` or multi `countries` (mutually exclusive). */
const COUPON_API_COUNTRIES = /** @type {const} */ (['us', 'ca', 'mx']);

/**
 * @param {string[]} selected lower-case country keys (any order)
 * @returns {string} first among {@link COUPON_API_COUNTRIES} present in `selected`, else `us`
 */
function firstCouponCountryInApiOrder(selected) {
  const set = new Set(selected.map((s) => String(s || '').trim().toLowerCase()));
  const hit = COUPON_API_COUNTRIES.find((k) => set.has(k));
  return hit || 'us';
}

/**
 * @param {HTMLDialogElement} dlg
 * @param {string} checkboxSelector e.g. `input.cp-new-country-cb`
 */
function readCouponCountryCheckboxValues(dlg, checkboxSelector) {
  const allowed = new Set(COUPON_API_COUNTRIES);
  return [...dlg.querySelectorAll(checkboxSelector)]
    .filter((el) => el instanceof HTMLInputElement && el.checked && !el.disabled)
    .map((el) => String(el.value || '').trim().toLowerCase())
    .filter((k) => allowed.has(k));
}

/**
 * @param {Record<string, unknown>} [d] coupon type list row or detail
 * @returns {string[]} `us` | `ca` | `mx` in API order
 */
function normalizeCouponCountries(d) {
  if (!d || typeof d !== 'object') return [];
  const rawCountries = d.countries ?? d.country_codes ?? d.markets ?? d.countryCodes;
  let keys = [];
  if (Array.isArray(rawCountries) && rawCountries.length) {
    const allowed = new Set(COUPON_API_COUNTRIES);
    keys = rawCountries
      .map((x) => String(x).trim().toLowerCase())
      .filter((k) => allowed.has(k));
  } else {
    const single = d.country ?? d.market;
    if (single != null && String(single).trim() !== '') {
      const k = String(single).trim().toLowerCase();
      if (COUPON_API_COUNTRIES.includes(k)) keys = [k];
    }
  }
  if (!keys.length) {
    const id = String(d.id ?? d.typeId ?? '').trim();
    const seg = parseCouponTypePath(id);
    if (seg) keys = seg.countries;
    else {
      const prefix = couponMarketPrefixFromId(id);
      if (prefix) keys = [prefix];
    }
  }
  const set = new Set(keys);
  return COUPON_API_COUNTRIES.filter((k) => set.has(k));
}

/**
 * @param {HTMLDialogElement} dlg
 * @returns {string[]}
 */
function readCouponCountriesFromForm(dlg) {
  const newSel = readCouponCountryCheckboxValues(dlg, 'input.cp-new-country-cb');
  const editSel = readCouponCountryCheckboxValues(dlg, 'input.cp-edit-country-cb');
  const raw = newSel.length ? newSel : editSel;
  const set = new Set(raw);
  return COUPON_API_COUNTRIES.filter((k) => set.has(k));
}

/**
 * @param {HTMLDialogElement} dlg
 */
function wireCouponCountryCheckboxGuards(dlg) {
  const groups = [
    dlg.querySelectorAll('input.cp-new-country-cb'),
    dlg.querySelectorAll('input.cp-edit-country-cb'),
  ];
  const guard = (/** @type {NodeListOf<HTMLInputElement>} */ list) => {
    if (!list.length) return;
    if (![...list].some((cb) => cb.checked)) {
      const first = list[0];
      if (first) first.checked = true;
    }
  };
  groups.forEach((list) => {
    [...list].forEach((cb) => {
      cb.addEventListener('change', () => guard(list));
    });
  });
}

/**
 * @param {HTMLDialogElement} dlg
 * @returns {string} first country for category index locale (us|ca|mx)
 */
function primaryCouponCountryForCategoryIndex(dlg) {
  if (dlg) {
    const fromNew = readCouponCountryCheckboxValues(dlg, 'input.cp-new-country-cb');
    if (fromNew.length) return firstCouponCountryInApiOrder(fromNew);
    const fromEdit = readCouponCountryCheckboxValues(dlg, 'input.cp-edit-country-cb');
    if (fromEdit.length) return firstCouponCountryInApiOrder(fromEdit);
  }
  const m = state.marketFilter;
  if (m === 'ca' || m === 'mx') return m;
  return 'us';
}

/**
 * Coupon type ids use selected market codes, year, and slug, e.g.
 * `us-2026-my-promo` or `us-ca-2026-my-promo`.
 */
function assertCouponIdMarketPath(id) {
  const t = String(id || '').trim();
  if (!t) throw new Error('Coupon ID is required');
  const parsed = parseCouponTypePath(t);
  if (!parsed || new Set(parsed.countries).size !== parsed.countries.length) {
    throw new Error(
      'Coupon ID must look like us-2026-my-promo or us-ca-2026-my-promo — one or more country codes (us, ca, mx), a 4-digit year, and a slug (letters, numbers, hyphens only).',
    );
  }
  if (/[\s?#%\\]/.test(t)) {
    throw new Error('Coupon ID cannot contain spaces, ?, #, %, or backslashes.');
  }
}

function couponMarketPrefixFromId(id) {
  const s = String(id).trim().toLowerCase();
  if (s.startsWith('us-')) return 'us';
  if (s.startsWith('ca-')) return 'ca';
  if (s.startsWith('mx-')) return 'mx';
  return '';
}

function couponsVisibleForMarket() {
  if (state.marketFilter === 'all') return state.coupons;
  return state.coupons.filter((row) => {
    const countries = normalizeCouponCountries(row);
    if (countries.length) return countries.includes(state.marketFilter);
    const prefix = couponMarketPrefixFromId(couponIdFromRow(row));
    return prefix === state.marketFilter;
  });
}

/** Case-insensitive match on coupon title (`name`) or id. */
function couponMatchesOverviewSearch(row, q) {
  const needle = String(q || '').trim().toLowerCase();
  if (!needle) return true;
  const id = couponIdFromRow(row).toLowerCase();
  const name = String(row?.name ?? '').toLowerCase();
  return name.includes(needle) || id.includes(needle)
    || couponGroupsOf(row).some((g) => g.toLowerCase().includes(needle));
}

function couponsVisibleForOverview() {
  const group = state.groupFilter;
  return couponsVisibleForMarket().filter((row) => (
    couponMatchesOverviewSearch(row, state.overviewSearch)
    && (!group || couponGroupsOf(row).includes(group))
  ));
}

/**
 * When id matches `countries-year-slug`, return its market codes and parts.
 */
function parseCouponTypePath(id) {
  const s = String(id).trim();
  const hy = s.match(/^((?:us|ca|mx)(?:-(?:us|ca|mx))*)-(\d{4})-([a-z0-9-]+)$/i);
  if (hy) {
    const countries = hy[1].toLowerCase().split('-');
    return {
      country: countries[0],
      countries,
      year: hy[2],
      name: hy[3],
    };
  }
  return null;
}

/** @param {string} raw */
function slugifyCouponLabelSegment(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * @param {string[]} countries
 * @param {string} year
 * @param {string} labelSlug
 */
function buildCouponIdFromParts(countries, year, labelSlug) {
  const countryPart = COUPON_API_COUNTRIES.filter((country) => countries.includes(country)).join('-');
  return `${countryPart}-${String(year).trim()}-${labelSlug}`;
}

function couponYearSelectOptionsHtml() {
  const y = new Date().getFullYear();
  const years = [y, y + 1];
  return years
    .map((yr) => {
      const s = String(yr);
      return `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`;
    })
    .join('');
}

/** Countries as market-style toggles (new coupon id builder). */
function newCouponCountryCheckboxesHtml() {
  const tabs = COUPON_MARKETS.filter((m) => m.key !== 'all')
    .map(({ key, label }) => `
      <label class="coupons-market-tab coupons-market-tab-toggle">
        <input type="checkbox" class="cp-new-country-cb" value="${escapeHtml(key)}" />
        <span class="coupons-market-tab-label">${escapeHtml(label)}</span>
      </label>`)
    .join('');
  return `
      <div class="coupons-field coupons-field-full cp-new-country-field" data-cp-new-countries>
        <span class="coupons-country-field-label" id="cp-new-country-legend">Countries</span>
        <div class="coupons-market-tabs coupons-market-tabs-form" role="group" aria-labelledby="cp-new-country-legend">
          ${tabs}
        </div>
      </div>`;
}

/** Country toggles shown on the details step in edit and new-coupon dialogs. */
function editCouponCountryFieldsHtml() {
  const tabs = COUPON_MARKETS.filter((m) => m.key !== 'all')
    .map(({ key, label }) => `
      <label class="coupons-market-tab coupons-market-tab-toggle">
        <input type="checkbox" class="cp-edit-country-cb" value="${escapeHtml(key)}" />
        <span class="coupons-market-tab-label">${escapeHtml(label)}</span>
      </label>`)
    .join('');
  return `
      <div class="coupons-field coupons-field-full cp-edit-country-field" data-cp-edit-countries>
        <span class="coupons-country-field-label" id="cp-edit-country-legend">Countries</span>
        <div class="coupons-market-tabs coupons-market-tabs-form" role="group" aria-labelledby="cp-edit-country-legend">
          ${tabs}
        </div>
      </div>`;
}

/** First step for a new coupon: identity and coupon type. */
function newCouponSetupFieldsHtml() {
  const y0 = new Date().getFullYear();
  return `
    <div class="cp-new-coupon-setup" data-cp-setup-step>
      <p class="coupons-page-lead">Start with the coupon ID and choose the kind of coupon to create.</p>
      <div class="coupons-form-grid">
      <div class="coupons-field coupons-field-full cp-new-coupon-name-field">
        <label for="cp-new-name">Name</label>
        <input type="text" id="cp-new-name" autocomplete="off" required placeholder="Corporate Coupon" />
      </div>
      ${newCouponCountryCheckboxesHtml()}
      <div class="coupons-field cp-new-coupon-slug-field">
        <label for="cp-new-slug">Coupon slug</label>
        <input type="text" id="cp-new-slug" autocomplete="off" required placeholder="corporate-coupon" />
        <p class="coupons-field-hint">Lowercase letters, numbers, and hyphens only.</p>
      </div>
      <div class="coupons-field">
        <label for="cp-new-year">Year</label>
        <select id="cp-new-year" required>${couponYearSelectOptionsHtml()}</select>
      </div>
      <div class="coupons-field coupons-field-full cp-new-coupon-id-preview">
        <span class="coupons-country-field-label">Coupon ID</span>
        <code id="cp-new-id-preview">${escapeHtml(`us-${y0}-…`)}</code>
        <p class="coupons-field-hint">Built from country, year, and coupon slug.</p>
      </div>
      <div class="coupons-field coupons-field-full cp-new-coupon-type-field">
        <span class="coupons-country-field-label">Coupon type</span>
        <div class="pim-io-choice-options cp-new-coupon-type-options" role="group" aria-label="Coupon type">
          <button type="button" class="pim-io-choice-option cp-coupon-type-discount" data-cp-new-type="discount" aria-pressed="false">
            <strong>Discount</strong>
            <span>Apply a percentage or fixed amount off eligible products.</span>
          </button>
          <button type="button" class="pim-io-choice-option cp-coupon-type-productlist" data-cp-new-type="productlist" aria-pressed="false">
            <strong>Product list</strong>
            <span>Show a configured list of discounted products.</span>
          </button>
        </div>
        <input type="text" class="cp-new-type-state" readonly aria-hidden="true" tabindex="-1" />
      </div>
      </div>
    </div>`;
}

function couponEditIdentityHeaderHtml() {
  return `<div class="cp-edit-coupon-header" role="group" aria-label="Coupon identity">
    <div class="coupons-modal-badges" data-cp-identity-badges></div>
    <input type="hidden" id="cp-form-id" />
    <div class="cp-edit-coupon-name-field">
      <label for="cp-form-name">Name</label>
      <input type="text" id="cp-form-name" autocomplete="off" required />
    </div>
    <p class="coupons-modal-idline"><code data-cp-identity-id></code></p>
  </div>`;
}

function marketTagHtml(market) {
  const m = String(market || '').toLowerCase();
  const labels = { us: 'US', ca: 'CA', mx: 'MX' };
  const classes = { us: 'coupons-tag-us', ca: 'coupons-tag-ca', mx: 'coupons-tag-mx' };
  const label = labels[m];
  if (!label) return '<span class="coupons-tag coupons-tag-muted">—</span>';
  return `<span class="coupons-tag ${classes[m]}">${label}</span>`;
}

function pillHtml(label, on) {
  const cl = on ? 'coupons-pill coupons-pill-on' : 'coupons-pill coupons-pill-off';
  return `<span class="${cl}">${escapeHtml(label)}</span>`;
}

/** @param {unknown} raw */
function normalizeStackableCouponTypeIds(raw) {
  const source = Array.isArray(raw) ? raw : String(raw || '').split(',');
  const seen = new Set();
  const out = [];
  source.forEach((item) => {
    const id = String(item || '').trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    out.push(id);
  });
  return out;
}

/** @param {Record<string, unknown>} row */
function couponStackableCouponTypeIds(row) {
  if (!row || typeof row !== 'object') return [];
  return normalizeStackableCouponTypeIds(
    row.includeStackableCouponTypes ?? row.include_stackable_coupon_types,
  );
}

function stackableCouponLabelById(id) {
  const rawId = String(id || '').trim();
  if (!rawId) return '';
  const row = state.coupons.find((c) => couponIdFromRow(c) === rawId);
  const name = row && typeof row === 'object' ? String(row.name || '').trim() : '';
  return name ? `${name} (${rawId})` : rawId;
}

function sortedCouponTypeRowsForStacking() {
  return state.coupons
    .filter((row) => couponIdFromRow(row))
    .slice()
    .sort((a, b) => stackableCouponLabelById(couponIdFromRow(a)).localeCompare(
      stackableCouponLabelById(couponIdFromRow(b)),
      undefined,
      { sensitivity: 'base', numeric: true },
    ));
}

/** @param {string[]} ids */
function formatStackableCouponTypeIds(ids) {
  return normalizeStackableCouponTypeIds(ids).join(', ');
}

/** @param {string} raw */
function parseStackableCouponTypeInput(raw) {
  return normalizeStackableCouponTypeIds(raw);
}

/** @param {string} id */
function couponStackablePillHtml(id) {
  return `<span class="ps-pill ps-pill-category cp-coupon-pill">
    <span class="ps-pill-text">
      <span class="ps-pill-label">${escapeHtml(stackableCouponLabelById(id))}</span>
      <span class="ps-pill-meta">${escapeHtml(id)}</span>
    </span>
  </span>`;
}

/** @param {string} id @param {{ selected?: boolean; remove?: boolean; query?: string }} opts */
function couponStackablePillButtonHtml(id, opts = {}) {
  const selected = opts.selected === true;
  const attr = opts.remove ? 'data-cp-stackable-remove' : 'data-cp-stackable-toggle';
  const ariaAction = selected ? 'Remove' : 'Add';
  const labelHtml = opts.query
    ? highlightMatch(stackableCouponLabelById(id), opts.query)
    : escapeHtml(stackableCouponLabelById(id));
  const idHtml = opts.query ? highlightMatch(id, opts.query) : escapeHtml(id);
  return `<button type="button" class="ps-pill ps-pill-category ps-picker-pill cp-coupon-pill${selected ? ' ps-pill-is-selected' : ''}" ${attr}="${escapeHtml(id)}" aria-pressed="${selected ? 'true' : 'false'}" aria-label="${escapeHtml(`${ariaAction} ${stackableCouponLabelById(id)}`)}">
    <span class="ps-pill-text">
      <span class="ps-pill-label">${labelHtml}</span>
      <span class="ps-pill-meta">${idHtml}</span>
    </span>
    ${opts.remove ? '<span class="ps-pill-remove" aria-hidden="true">&times;</span>' : ''}
  </button>`;
}

/**
 * @param {{ title: string; selectedIds: string[]; currentId?: string }} options
 * @returns {Promise<string[] | null>}
 */
function openCouponTypeSelectorModal(options) {
  const { title, currentId = '' } = options;
  const selectedIds = new Set(
    normalizeStackableCouponTypeIds(options.selectedIds).filter((id) => id !== currentId),
  );

  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'ps-modal-dialog cp-coupon-selector-dialog';
    dialog.innerHTML = `
      <div class="ps-modal-inner">
        <h2 class="ps-modal-title"></h2>
        <div class="ps-modal-body">
          <div class="ps-root cp-coupon-selector">
            <div class="ps-layout">
              <div class="ps-toolbar-row">
                <div class="ps-toolbar">
                  <span class="ps-status" data-cp-stackable-status aria-live="polite"></span>
                </div>
                <button type="button" class="ps-clear-btn" data-cp-stackable-clear>Clear all</button>
              </div>
              <section class="ps-panel ps-panel-selection" aria-label="Selected stackable coupons">
                <div class="ps-pills" data-cp-stackable-selection></div>
              </section>
              <section class="ps-panel ps-panel-picker" aria-label="Browse coupon types">
                <input type="search" class="ps-search" data-cp-stackable-search placeholder="Filter by coupon name or id…" autocomplete="off" aria-label="Filter coupon types" />
                <div class="ps-pills ps-picker-list" data-cp-stackable-picker role="listbox" aria-label="Matching coupon types"></div>
              </section>
            </div>
          </div>
        </div>
        <div class="ps-modal-actions">
          <button type="button" class="ps-modal-btn" data-cp-stackable-cancel>Cancel</button>
          <button type="button" class="ps-modal-btn ps-modal-btn-primary" data-cp-stackable-apply>Apply</button>
        </div>
      </div>`;

    const titleEl = dialog.querySelector('.ps-modal-title');
    const statusEl = dialog.querySelector('[data-cp-stackable-status]');
    const clearBtn = dialog.querySelector('[data-cp-stackable-clear]');
    const searchEl = /** @type {HTMLInputElement | null} */ (
      dialog.querySelector('[data-cp-stackable-search]')
    );
    const selectionEl = dialog.querySelector('[data-cp-stackable-selection]');
    const pickerEl = dialog.querySelector('[data-cp-stackable-picker]');
    if (titleEl) titleEl.textContent = title;

    const allRows = sortedCouponTypeRowsForStacking()
      .filter((row) => couponIdFromRow(row) !== currentId);
    let searchQuery = '';
    let settled = false;

    const finish = (/** @type {string[] | null} */ result) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(result);
    };

    const sortedSelectedIds = () => [...selectedIds].sort((a, b) => stackableCouponLabelById(a)
      .localeCompare(stackableCouponLabelById(b), undefined, {
        sensitivity: 'base',
        numeric: true,
      }));

    const matchesSearch = (/** @type {Record<string, unknown>} */ row) => {
      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      const id = couponIdFromRow(row);
      return `${stackableCouponLabelById(id)} ${id}`.toLowerCase().includes(q);
    };

    const renderSelection = () => {
      if (!selectionEl) return;
      const ids = sortedSelectedIds();
      selectionEl.innerHTML = ids.length
        ? ids.map((id) => couponStackablePillButtonHtml(id, { selected: true, remove: true })).join('')
        : '<span class="ps-pills-empty">Nothing selected yet — pick coupon types below.</span>';
    };

    const renderPicker = () => {
      if (!pickerEl) return;
      const rows = allRows.filter(matchesSearch);
      pickerEl.innerHTML = rows.length
        ? rows.map((row) => {
          const id = couponIdFromRow(row);
          return couponStackablePillButtonHtml(id, {
            selected: selectedIds.has(id),
            query: searchQuery,
          });
        }).join('')
        : '<span class="ps-picker-empty">No coupon types match this search.</span>';
    };

    const renderAll = () => {
      renderSelection();
      renderPicker();
      if (statusEl) statusEl.textContent = `${selectedIds.size} selected / ${allRows.length} available`;
      if (clearBtn instanceof HTMLButtonElement) clearBtn.disabled = selectedIds.size === 0;
    };

    const toggleId = (id) => {
      if (!id) return;
      if (selectedIds.has(id)) selectedIds.delete(id);
      else selectedIds.add(id);
      renderAll();
    };

    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) {
        finish(null);
        return;
      }
      const target = /** @type {HTMLElement | null} */ (e.target)?.closest(
        '[data-cp-stackable-toggle], [data-cp-stackable-remove]',
      );
      if (!target) return;
      const id = target.getAttribute('data-cp-stackable-toggle')
        || target.getAttribute('data-cp-stackable-remove')
        || '';
      toggleId(id);
    });
    searchEl?.addEventListener('input', () => {
      searchQuery = searchEl.value;
      renderPicker();
    });
    clearBtn?.addEventListener('click', () => {
      selectedIds.clear();
      renderAll();
    });
    dialog.querySelector('[data-cp-stackable-cancel]')?.addEventListener('click', () => finish(null));
    dialog.querySelector('[data-cp-stackable-apply]')?.addEventListener('click', () => {
      finish(sortedSelectedIds());
    });
    wireDialogEscapeDismiss(dialog, () => finish(null));

    renderAll();
    document.body.appendChild(dialog);
    dialog.showModal();
    searchEl?.focus();
  });
}

/**
 * @param {Element | null} container
 * @param {HTMLInputElement | null} input
 * @param {{ label?: string; emptyText?: string; currentId?: string }} options
 */
function mountCouponStackableSelectionField(container, input, options = {}) {
  if (!(container instanceof HTMLElement) || !(input instanceof HTMLInputElement)) return null;
  const {
    label = 'Stackable coupons',
    emptyText = 'None — click to select coupon types.',
    currentId = '',
  } = options;
  input.classList.add('psf-value-input');
  input.readOnly = true;
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');

  const root = document.createElement('div');
  root.className = 'psf-root cp-stackable-coupon-root';
  root.innerHTML = `
    <div class="psf-display psf-display-editable" role="button" tabindex="0">
      <div class="ps-pills psf-pills" aria-live="polite"></div>
      <span class="psf-empty"></span>
    </div>`;

  const displayEl = root.querySelector('.psf-display');
  const pillsEl = root.querySelector('.psf-pills');
  const emptyEl = root.querySelector('.psf-empty');
  if (emptyEl) emptyEl.textContent = emptyText;
  container.replaceChildren(root);

  const renderDisplay = () => {
    if (!displayEl || !pillsEl || !emptyEl) return;
    const ids = parseStackableCouponTypeInput(input.value);
    if (!ids.length) {
      emptyEl.hidden = false;
      displayEl.classList.add('psf-display-empty');
      pillsEl.replaceChildren();
      return;
    }
    emptyEl.hidden = true;
    displayEl.classList.remove('psf-display-empty');
    pillsEl.innerHTML = ids.map((id) => couponStackablePillHtml(id)).join('');
  };

  const openEditor = async () => {
    const result = await openCouponTypeSelectorModal({
      title: label,
      selectedIds: parseStackableCouponTypeInput(input.value),
      currentId,
    });
    if (!result) return;
    input.value = formatStackableCouponTypeIds(result);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    renderDisplay();
  };

  const onKeydown = (/** @type {KeyboardEvent} */ e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    openEditor().catch(() => {});
  };
  displayEl?.addEventListener('click', () => { openEditor().catch(() => {}); });
  displayEl?.addEventListener('keydown', onKeydown);
  input.addEventListener('input', renderDisplay);
  renderDisplay();

  return {
    destroy() {
      input.removeEventListener('input', renderDisplay);
    },
  };
}

/** @param {HTMLElement} dlg */
function wireCouponGroupsField(dlg) {
  couponGroupsFields.forEach((f) => f.destroy());
  couponGroupsFields = [];
  const field = mountCouponGroupsField(
    dlg.querySelector('[data-cp-groups-mount]'),
    dlg.querySelector('#cp-form-groups'),
    {
      suggestions: collectCouponGroups(state.coupons),
      couponRows: state.coupons,
      browser: true,
    },
  );
  if (field) couponGroupsFields.push(field);
}

/** @param {HTMLElement} dlg */
function readCouponGroupsFromForm(dlg) {
  const raw = dlg.querySelector('#cp-form-groups')?.value || '';
  if (!raw.trim()) return [];
  try {
    return normalizeCouponGroups(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** @param {HTMLDialogElement} dlg */
function wireCouponStackableSelectionField(dlg) {
  couponStackableSelectionFields.forEach((f) => f.destroy());
  couponStackableSelectionFields = [];
  const field = mountCouponStackableSelectionField(
    dlg.querySelector('[data-cp-stackable-coupons-mount]'),
    dlg.querySelector('#cp-form-stackable-coupons'),
    { currentId: String(state.selectedCouponId || '').trim() },
  );
  if (field) couponStackableSelectionFields.push(field);
}

function inboundStackableCouponRows(couponId) {
  const id = String(couponId || '').trim();
  if (!id) return [];
  return sortedCouponTypeRowsForStacking().filter((row) => {
    const rowId = couponIdFromRow(row);
    return rowId !== id && couponStackableCouponTypeIds(row).includes(id);
  });
}

/** Compact discount summary for a stackable-reference card. */
function stackableRefDiscountText(row) {
  if (!row || typeof row !== 'object') return '';
  if (row.discountType === 'fixed' && row.discountValue != null) return `$${row.discountValue} off`;
  if (row.discountType === 'percentage' && row.discountValue != null) return `${row.discountValue}% off`;
  return '';
}

/**
 * A single clickable card for a stackable-reference coupon. Resolves the id to
 * its list row (already in memory via state.coupons) to show the coupon's name,
 * market, id, and discount. Clicking navigates to that coupon (data attribute
 * handled by the [data-cp-open-ref-coupon] wiring).
 * @param {string} id
 */
function couponStackableReferenceCardHtml(id) {
  const rawId = String(id || '').trim();
  const row = state.coupons.find((c) => couponIdFromRow(c) === rawId);
  const name = (row && typeof row === 'object' && String(row.name || '').trim()) || rawId;
  const path = parseCouponTypePath(rawId);
  const emoji = path && path.country ? commerceMarketEmojiHtml(path.country) : '';
  const discount = stackableRefDiscountText(row);
  return `<button type="button" class="coupons-stackable-ref-card" data-cp-open-ref-coupon="${escapeHtml(rawId)}" aria-label="${escapeHtml(`Open ${name}`)}">
    <span class="coupons-stackable-ref-card-label">${emoji ? `${emoji} ` : ''}${escapeHtml(name)}</span>
    <span class="coupons-stackable-ref-card-meta">${escapeHtml(rawId)}</span>
    ${discount ? `<span class="coupons-stackable-ref-card-note">${escapeHtml(discount)}</span>` : ''}
  </button>`;
}

/** @param {string[]} ids @param {string} emptyText */
function couponStackableReferenceListHtml(ids, emptyText) {
  if (!ids.length) return `<p class="coupons-muted">${escapeHtml(emptyText)}</p>`;
  const cards = ids.map((id) => couponStackableReferenceCardHtml(id)).join('');
  return `<div class="coupons-stackable-reference-list">${cards}</div>`;
}

/** Single state badge (not an on/off pair). */
function statePillHtml(label) {
  return `<span class="coupons-pill coupons-pill-state">${escapeHtml(label)}</span>`;
}

/** @param {Record<string, unknown>} d */
function couponApplyToSalePrice(d) {
  return !!(d?.applyToSalePrice ?? d?.apply_to_sale_price);
}

/** @param {Record<string, unknown>} d */
function couponDiscountBasisStatePill(d) {
  return statePillHtml(
    couponApplyToSalePrice(d) ? 'Sale price' : 'Regular price',
  );
}

/** @param {Record<string, unknown>} d */
function couponOnSaleEligibilityStatePill(d) {
  return statePillHtml(
    couponExcludesOnSaleProducts(d)
      ? 'Excludes products on sale'
      : 'Includes products on sale',
  );
}

/** @param {Record<string, unknown>} d coupon detail/list row */
function couponExcludesOnSaleProducts(d) {
  return !!(d.excludeDiscountedProducts ?? d.exclude_discounted_products);
}

/** @param {string} label @param {string} pillsHtml */
function couponDetailPillGroupHtml(label, pillsHtml) {
  return `<div class="coupons-modal-pill-group">
    <span class="coupons-modal-pill-group-label">${escapeHtml(label)}</span>
    <div class="coupons-modal-pills">${pillsHtml}</div>
  </div>`;
}

/**
 * Read-only table of a product-list coupon's discounted products for the detail
 * modal (replaces the included/excluded scope sections, which don't apply).
 * @param {Array<{ path?: string, sku?: string, price?: string|number }>} entries
 * @param {Map<string, string>} [thumbByPath]
 */
function couponDiscountedProductsSectionHtml(entries, thumbByPath) {
  return couponDiscountedProductsDetailSectionHtml(entries, thumbByPath);
}

/** @param {Record<string, unknown>} row */
function couponCountryKeyForThumbLookup(row) {
  const countries = normalizeCouponCountries(row);
  if (countries.length) return countries[0];
  return couponMarketPrefixFromId(couponIdFromRow(row));
}

function couponDetailModalInnerHtml(d, thumbByPath) {
  const id = String(d.id ?? state.selectedCouponId ?? '');
  const name = d.name != null ? String(d.name) : '';
  const pathSeg = parseCouponTypePath(id);
  const countries = normalizeCouponCountries(d);
  const year = pathSeg ? pathSeg.year : '';

  const discountedProducts = Array.isArray(d.discountedProducts ?? d.discounted_products)
    ? (d.discountedProducts ?? d.discounted_products)
    : [];
  const isProductList = discountedProducts.length > 0;

  let heroMain = '—';
  let heroSub = '';
  if (isProductList) {
    heroMain = 'Product list';
    heroSub = `${discountedProducts.length} product${discountedProducts.length === 1 ? '' : 's'}`;
  } else if (d.discountType === 'fixed' && d.discountValue != null) {
    heroMain = `$${d.discountValue}`;
    heroSub = 'off order subtotal';
  } else if (d.discountType === 'percentage' && d.discountValue != null) {
    heroMain = `${d.discountValue}%`;
    heroSub = 'off order subtotal';
  } else if (d.discountType) {
    heroMain = String(d.discountType);
    heroSub = d.discountValue != null ? String(d.discountValue) : '';
  }

  const min = d.minimumOrderAmount != null && d.minimumOrderAmount !== ''
    ? `$${Number(d.minimumOrderAmount).toFixed(2)}`
    : 'None';
  const cap = d.maximumDiscountAmount != null && d.maximumDiscountAmount !== ''
    ? `$${Number(d.maximumDiscountAmount).toFixed(2)}`
    : 'No cap';

  const listBanner = state.detailFromListFallback
    ? '<div class="coupons-modal-banner">List snapshot only — edit and delete use the API path and may be unavailable.</div>'
    : '';
  const outboundStackableIds = couponStackableCouponTypeIds(d);
  const inboundStackableIds = inboundStackableCouponRows(id).map((row) => couponIdFromRow(row));

  return `
    ${listBanner}
    <div class="coupons-modal-head">
      <div class="coupons-modal-badges">
        <span class="coupons-tag ${isProductList ? 'cp-coupon-type-productlist' : 'cp-coupon-type-discount'}">${isProductList ? 'Product list' : 'Discount'}</span>
        ${countries.map((k) => marketTagHtml(k)).join('')}
        ${year ? commerceGroupBadgeHtml(year) : ''}
      </div>
      <h2 class="coupons-modal-title">${escapeHtml(name || id || 'Coupon')}</h2>
      <p class="coupons-modal-idline"><code>${escapeHtml(id)}</code></p>
    </div>
    <div class="coupons-modal-hero">
      <div class="coupons-modal-hero-inner">
        <span class="coupons-modal-hero-kicker">Discount</span>
        <span class="coupons-modal-hero-value">${escapeHtml(heroMain)}</span>
        ${heroSub ? `<span class="coupons-modal-hero-note">${escapeHtml(heroSub)}</span>` : ''}
      </div>
    </div>
    <div class="coupons-modal-stats" role="list">
      <div class="coupons-modal-stat" role="listitem"><span class="coupons-modal-stat-label">Minimum order</span><span class="coupons-modal-stat-value">${escapeHtml(min)}</span></div>
      <div class="coupons-modal-stat" role="listitem"><span class="coupons-modal-stat-label">Discount cap</span><span class="coupons-modal-stat-value">${escapeHtml(cap)}</span></div>
      <div class="coupons-modal-stat" role="listitem"><span class="coupons-modal-stat-label">Shipping benefit</span><span class="coupons-modal-stat-value">${escapeHtml(shippingBenefitModeLabel(couponShippingModeFromRow(d), { noneLabel: COUPON_SHIPPING_NONE_LABEL }))}</span></div>
      <div class="coupons-modal-stat" role="listitem"><span class="coupons-modal-stat-label">Total cap per code</span><span class="coupons-modal-stat-value">${escapeHtml(d.defaultUsageLimit != null ? String(d.defaultUsageLimit) : '—')}</span></div>
      <div class="coupons-modal-stat" role="listitem"><span class="coupons-modal-stat-label">Cap per customer</span><span class="coupons-modal-stat-value">${escapeHtml(d.defaultUsesPerCode != null ? String(d.defaultUsesPerCode) : '—')}</span></div>
    </div>
    <div class="coupons-modal-pill-groups" aria-label="Coupon behavior">
      ${isProductList ? '' : couponDetailPillGroupHtml('Discount calculation', couponDiscountBasisStatePill(d))}
      ${isProductList ? '' : couponDetailPillGroupHtml('On-sale products', couponOnSaleEligibilityStatePill(d))}
      ${couponDetailPillGroupHtml(
    'Program',
    [
      pillHtml('Shipping benefit', couponShippingModeFromRow(d) !== 'none'),
      pillHtml('Stacks with Cart Rules', d.stackable !== false),
      pillHtml('Auto-apply', !!d.autoApply),
      pillHtml('Manual entry', d.allowManualEntry !== false),
    ].join(''),
  )}
      ${couponDetailPillGroupHtml('Groups', couponGroupBadgesHtml(couponGroupsOf(d), '<span class="coupons-modal-groups-empty">None</span>'))}
    </div>
    <section class="coupons-modal-section coupons-stackable-section">
      <h3 class="coupons-modal-section-title">Stackable coupons</h3>
      <div class="coupons-stackable-reference-grid">
        <div>
          <h4 class="coupons-stackable-reference-title">Can stack with</h4>
          <p class="coupons-field-hint coupons-stackable-reference-hint">Coupon types this one is configured to stack with.</p>
          ${couponStackableReferenceListHtml(outboundStackableIds, 'No stackable coupon types selected.')}
        </div>
        <div>
          <h4 class="coupons-stackable-reference-title">Stackable from</h4>
          <p class="coupons-field-hint coupons-stackable-reference-hint">Other coupon types that list this one as stackable. Open one to manage its stacking.</p>
          ${couponStackableReferenceListHtml(inboundStackableIds, 'No other coupon types reference this coupon.')}
        </div>
      </div>
    </section>
    ${isProductList ? couponDiscountedProductsSectionHtml(discountedProducts, thumbByPath) : `<section class="coupons-modal-section">
      <h3 class="coupons-modal-section-title">Included products</h3>
      <p class="coupons-field-hint" style="margin:0 0 8px">Products and categories the coupon applies to. Leave empty to allow any product unless excluded below.</p>
      <div class="coupons-modal-tags ps-pills" data-cp-scope-pills="included" data-cp-scope-empty="None (any product unless excluded below)"></div>
    </section>
    <section class="coupons-modal-section">
      <h3 class="coupons-modal-section-title">Excluded products</h3>
      <p class="coupons-field-hint" style="margin:0 0 8px">Products and categories that disqualify the coupon when present in the cart.</p>
      <div class="coupons-modal-tags ps-pills" data-cp-scope-pills="excluded" data-cp-scope-empty="None"></div>
    </section>`}
    ${d.notes && String(d.notes).trim()
    ? `<section class="coupons-modal-section"><h3 class="coupons-modal-section-title">Notes</h3><div class="coupons-modal-notes">${escapeHtml(String(d.notes).trim())}</div></section>`
    : ''}
    <div class="coupons-modal-codes" data-cp-modal-codes-mount>${renderCodesSection()}</div>`;
}

/**
 * Ref-counted body scroll lock: several coupon dialogs can be open/opening at
 * once (e.g. a New/Edit dialog whose submit handler opens the detail modal
 * before the outer dialog finishes closing). A plain "capture then restore"
 * per-dialog is order-dependent and can leave `overflow: hidden` stuck once
 * the outer dialog's stale restore runs after the inner one already unlocked.
 */
let couponsScrollLockCount = 0;
let couponsScrollLockPrevOverflow = '';

function lockCouponsBodyScroll() {
  if (couponsScrollLockCount === 0) {
    couponsScrollLockPrevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  couponsScrollLockCount += 1;
}

function unlockCouponsBodyScroll() {
  couponsScrollLockCount = Math.max(0, couponsScrollLockCount - 1);
  if (couponsScrollLockCount === 0) {
    document.body.style.overflow = couponsScrollLockPrevOverflow;
  }
}

function closeCouponDetailDialog() {
  const el = document.querySelector('dialog.coupons-detail-dialog');
  if (!el) return;
  if (el.open) el.close();
  el.remove();
}

function afterCodesRefresh() {
  const dlg = document.querySelector('dialog.coupons-detail-dialog');
  const host = dlg?.querySelector('[data-cp-modal-codes-mount]');
  if (host) {
    host.innerHTML = renderCodesSection();
    bindCodesEvents(dlg);
    return;
  }
  render();
}

function wireCouponDetailModal(dialog) {
  const shut = () => {
    dialog.close();
    dialog.remove();
  };
  wireDialogEscapeDismiss(dialog, shut);
  dialog.querySelector('[data-cp-modal-close-secondary]')?.addEventListener('click', shut);
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) shut();
  });
  dialog.querySelector('[data-cp-modal-edit]')?.addEventListener('click', () => {
    shut();
    openEditCouponDialog();
  });
  dialog.querySelectorAll('[data-cp-open-ref-coupon]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-cp-open-ref-coupon') || '';
      if (!id || id === state.selectedCouponId) return;
      try {
        state.selectedCouponId = id;
        await refreshSelection();
        render();
        shut();
        await openCouponDetailModal();
      } catch (err) {
        console.warn('[commerce-admin/coupons] open referenced coupon failed', {
          couponId: id,
          message: err?.message,
        });
        showToast(err.message || 'Failed to load referenced coupon', 'error');
      }
    });
  });
  dialog.querySelector('[data-cp-modal-delete]')?.addEventListener('click', async () => {
    if (!state.selectedCouponId) return;
    if (state.detailFromListFallback) {
      showToast('Delete is unavailable for list-only snapshots.', 'error');
      return;
    }
    /* eslint-disable-next-line no-alert -- destructive action needs explicit confirmation */
    if (!window.confirm(`Delete coupon "${state.selectedCouponId}"?`)) return;
    try {
      await couponsApiFetch(
        `coupons/types/${encodeURIComponent(state.selectedCouponId)}`,
        { method: 'DELETE' },
      );
      showToast('Coupon deleted', 'success');
      state.selectedCouponId = '';
      state.couponDetail = null;
      state.codes = [];
      shut();
      await refreshCouponList();
      render();
    } catch (err) {
      console.warn('[commerce-admin/coupons] delete coupon failed', {
        couponId: state.selectedCouponId,
        message: err?.message,
      });
      setError(err.message || 'Delete failed.');
      showToast(err.message || 'Delete failed', 'error');
    }
  });
}

async function openCouponDetailModal(options = {}) {
  closeCouponDetailDialog();
  const d = state.couponDetail;
  if (!d || !state.selectedCouponId) return;
  try {
    await fetchCodesForCoupon();
  } catch (err) {
    console.warn('[commerce-admin/coupons] load codes on modal open failed', {
      couponId: state.selectedCouponId,
      message: err?.message,
    });
    state.codes = [];
    state.codesNextCursor = '';
    setError(err.message || 'Could not load codes for this coupon.');
    showToast(err.message || 'Failed to load codes', 'error');
  }
  const dialog = document.createElement('dialog');
  dialog.className = 'coupons-detail-dialog';

  const toolbar = document.createElement('div');
  toolbar.className = 'commerce-detail-modal-toolbar';

  const shut = () => {
    dialog.close();
    dialog.remove();
  };

  const toolbarMain = document.createElement('div');
  toolbarMain.className = 'commerce-detail-modal-toolbar-main';

  mountCrossEnvCopyInToolbar(toolbarMain, {
    org: PB_ORG,
    site: PB_SITE,
    entityKind: 'coupon',
    getPayload: () => ({ ...state.couponDetail, id: state.selectedCouponId }),
  });

  const { headerRight, jsonLink } = createDetailModalHeaderShell(shut);

  toolbar.append(toolbarMain, headerRight);

  const scroll = document.createElement('div');
  scroll.className = 'coupons-detail-dialog-scroll';

  const humanWrap = document.createElement('div');
  humanWrap.setAttribute('data-cp-human', '');
  const discountedProducts = Array.isArray(d.discountedProducts ?? d.discounted_products)
    ? (d.discountedProducts ?? d.discounted_products)
    : [];
  const thumbByPath = discountedProducts.length
    ? await buildThumbUrlMapForCouponEntries(discountedProducts, couponCountryKeyForThumbLookup(d))
    : undefined;
  humanWrap.innerHTML = couponDetailModalInnerHtml(d, thumbByPath);
  hydrateCouponDetailScopePills(humanWrap, d);

  const jsonPre = document.createElement('pre');
  jsonPre.className = 'commerce-detail-modal-json-pre';
  jsonPre.hidden = true;
  jsonPre.textContent = JSON.stringify(d, null, 2);

  scroll.append(humanWrap, jsonPre);

  jsonLink.addEventListener('click', () => {
    const showJson = jsonPre.hidden;
    jsonPre.hidden = !showJson;
    humanWrap.hidden = showJson;
    jsonLink.textContent = showJson ? 'Details' : 'JSON';
    jsonLink.setAttribute('aria-pressed', showJson ? 'true' : 'false');
  });

  const footer = document.createElement('footer');
  footer.className = 'coupons-modal-footer';
  footer.innerHTML = `
      <button type="button" class="coupons-btn" data-cp-modal-edit ${state.detailFromListFallback ? 'disabled' : ''}>Edit…</button>
      <button type="button" class="coupons-btn coupons-btn-danger" data-cp-modal-delete ${state.detailFromListFallback ? 'disabled' : ''}>Delete</button>
      <button type="button" class="coupons-btn coupons-btn-primary" data-cp-modal-close-secondary>Done</button>`;

  dialog.append(toolbar, scroll, footer);
  document.body.appendChild(dialog);
  lockCouponsBodyScroll();
  dialog.addEventListener('close', () => {
    unlockCouponsBodyScroll();
    couponDetailUrlId = '';
    syncCouponsListUrl();
  }, { once: true });
  wireCouponDetailModal(dialog);
  bindCodesEvents(dialog);
  dialog.showModal();
  couponDetailUrlId = state.selectedCouponId;
  syncCouponsListUrl({ push: !options.fromUrl });
}

function renderMarketTabs() {
  return COUPON_MARKETS.map(({ key, label }) => {
    const sel = key === state.marketFilter ? 'true' : 'false';
    return `<button type="button" class="coupons-market-tab" role="tab" aria-selected="${sel}" data-cp-market="${escapeHtml(key)}">${escapeHtml(label)}</button>`;
  }).join('');
}

function renderGroupFilterSelect() {
  const groups = collectCouponGroups(state.coupons);
  if (state.groupFilter && !groups.includes(state.groupFilter)) groups.push(state.groupFilter);
  if (!groups.length) return '';
  const options = groups.map((g) => {
    const sel = g === state.groupFilter ? ' selected' : '';
    return `<option value="${escapeHtml(g)}"${sel}>${escapeHtml(g)}</option>`;
  }).join('');
  return `<select id="coupons-group-filter" class="coupons-group-filter" aria-label="Filter by group">
    <option value="">All groups</option>${options}
  </select>`;
}

async function alignSelectionToMarketFilter() {
  closeCouponDetailDialog();
  const visible = couponsVisibleForMarket();
  const ids = new Set(visible.map((row) => couponIdFromRow(row)));
  if (state.selectedCouponId && ids.has(state.selectedCouponId)) {
    await refreshSelection();
    return;
  }
  state.selectedCouponId = couponIdFromRow(visible[0]) || '';
  await refreshSelection();
}

/**
 * Wraps ProductBus calls: logs failed requests to the console for debugging.
 */
async function couponsApiFetch(path, fetchInit = {}) {
  const method = (fetchInit && fetchInit.method) || 'GET';
  let resp;
  try {
    resp = await apiFetch(PB_ORG, PB_SITE, path, fetchInit);
  } catch (e) {
    console.warn('[commerce-admin/coupons] request failed (network or auth)', {
      method,
      path,
      message: e?.message || String(e),
    });
    throw e;
  }
  if (resp.ok) return resp;
  const errText = await readRespError(resp);
  const decodedType = decodeTypeIdFromCouponsTypesPath(path)
    || typeIdFromCouponsQueryPath(path);
  console.warn('[commerce-admin/coupons] API error response', {
    method,
    path,
    status: resp.status,
    statusText: resp.statusText,
    error: errText,
    couponTypeId: decodedType || undefined,
  });
  const hint = appendUnsafeCouponIdHint(decodedType, resp.status);
  throw new Error(`${errText}${hint}`);
}

function asArray(data, keys) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  const key = keys.find((k) => Array.isArray(data[k]));
  return key ? data[key] : [];
}

/** Coupon id from a list row (API “coupon type”). */
function couponIdFromRow(row) {
  if (!row || typeof row !== 'object') return '';
  return String(row.id ?? row.typeId ?? '').trim();
}

const state = {
  /** Running "Export all": its coupon and codes fetched so far. */
  /** @type {{ typeId: string, count: number } | null} */
  codesExport: null,
  /** @type {'all'|'us'|'ca'|'mx'} */
  marketFilter: 'all',
  coupons: [],
  selectedCouponId: '',
  couponDetail: null,
  /** True when `couponDetail` came from the list row because GET …/types/{id} failed. */
  detailFromListFallback: false,
  codes: [],
  /** Cursor from the last list response; used for “Next page” requests. */
  codesNextCursor: '',
  /** Overview grid sort (default: title A–Z). */
  overviewSortKey: /** @type {(typeof COUPON_OVERVIEW_SORT_KEYS)[number]} */ ('title'),
  overviewSortDir: /** @type {'asc'|'desc'} */ ('asc'),
  /** Text filter on name / id (orders-style search). */
  overviewSearch: '',
  /** Exact coupon group filter; empty = all. */
  groupFilter: '',
  /** Coupon ids checked in the overview (kept across filters; not in the URL). */
  selectedIds: /** @type {Set<string>} */ (new Set()),
};

const QS_COUPON_SEARCH = 'q';
const QS_COUPON_SORT = 'sort';
const QS_COUPON_DIR = 'dir';
const QS_COUPON_ID = 'id';
const QS_COUPON_GROUP = 'group';

let couponsListUrlSyncMuted = false;
let couponsListUrlTimer = 0;
/** Coupon id to reflect in the `id` query param while its detail modal is open. */
let couponDetailUrlId = '';
let couponsModalApplySeq = 0;

/**
 * @param {string} [search]
 * @returns {{ q: string, sort: string, dir: ''|'asc'|'desc', id: string, group: string }}
 */
function readCouponsListUrlState(search = window.location.search) {
  const params = new URLSearchParams(search);
  const q = String(params.get(QS_COUPON_SEARCH) || '');
  const sortRaw = String(params.get(QS_COUPON_SORT) || '').trim();
  const dirRaw = String(params.get(QS_COUPON_DIR) || '').trim().toLowerCase();
  const sort = isCouponOverviewSortKey(sortRaw) ? sortRaw : '';
  const dir = dirRaw === 'asc' || dirRaw === 'desc' ? dirRaw : '';
  const id = String(params.get(QS_COUPON_ID) || '').trim();
  const group = String(params.get(QS_COUPON_GROUP) || '').trim();
  return {
    q, sort, dir, id, group,
  };
}

function applyCouponsListUrlToState() {
  const {
    q, sort, dir, group,
  } = readCouponsListUrlState();
  state.overviewSearch = q;
  state.groupFilter = group;
  if (sort) {
    state.overviewSortKey = /** @type {typeof state.overviewSortKey} */ (sort);
    state.overviewSortDir = dir || (sort === 'modified' ? 'desc' : 'asc');
  } else {
    state.overviewSortKey = COUPON_OVERVIEW_SORT_DEFAULT_KEY;
    state.overviewSortDir = COUPON_OVERVIEW_SORT_DEFAULT_DIR;
  }
}

/**
 * @param {{ push?: boolean }} [opts]
 */
function syncCouponsListUrl(opts = {}) {
  if (couponsListUrlSyncMuted || typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  const q = state.overviewSearch.trim();
  if (q) url.searchParams.set(QS_COUPON_SEARCH, q);
  else url.searchParams.delete(QS_COUPON_SEARCH);
  if (state.groupFilter) url.searchParams.set(QS_COUPON_GROUP, state.groupFilter);
  else url.searchParams.delete(QS_COUPON_GROUP);
  const isDefault = state.overviewSortKey === COUPON_OVERVIEW_SORT_DEFAULT_KEY
    && state.overviewSortDir === COUPON_OVERVIEW_SORT_DEFAULT_DIR;
  if (isDefault) {
    url.searchParams.delete(QS_COUPON_SORT);
    url.searchParams.delete(QS_COUPON_DIR);
  } else {
    url.searchParams.set(QS_COUPON_SORT, state.overviewSortKey);
    url.searchParams.set(QS_COUPON_DIR, state.overviewSortDir);
  }
  if (couponDetailUrlId) url.searchParams.set(QS_COUPON_ID, couponDetailUrlId);
  else url.searchParams.delete(QS_COUPON_ID);
  const same = url.pathname === window.location.pathname && url.search === window.location.search;
  if (same) return;
  if (opts.push) window.history.pushState({ coupons: true }, '', url);
  else window.history.replaceState({ coupons: true }, '', url);
}

function scheduleCouponsListUrlPush() {
  if (couponsListUrlSyncMuted) return;
  window.clearTimeout(couponsListUrlTimer);
  couponsListUrlTimer = window.setTimeout(() => {
    syncCouponsListUrl({ push: true });
  }, 300);
}

function flushCouponsListUrlPush() {
  window.clearTimeout(couponsListUrlTimer);
  syncCouponsListUrl({ push: true });
}

/**
 * Opens (or closes) the coupon detail modal to match the `id` query param —
 * used on initial load and on browser back/forward so a coupon link is
 * shareable as a deep link.
 */
async function applyCouponDetailFromUrl() {
  couponsModalApplySeq += 1;
  const seq = couponsModalApplySeq;
  const { id } = readCouponsListUrlState();
  if (!id) {
    closeCouponDetailDialog();
    return;
  }
  if (document.querySelector('dialog.coupons-detail-dialog') && state.selectedCouponId === id) return;
  state.selectedCouponId = id;
  try {
    await refreshSelection();
  } catch (err) {
    console.warn('[commerce-admin/coupons] open coupon from URL failed', {
      couponId: id,
      message: err?.message || String(err),
    });
    return;
  }
  if (seq !== couponsModalApplySeq) return;
  render();
  await openCouponDetailModal({ fromUrl: true });
  if (seq !== couponsModalApplySeq) closeCouponDetailDialog();
}

/** @param {'error'|'info'} tone */
function setError(msg, tone = 'error') {
  const el = document.getElementById('coupons-error');
  if (!el) return;
  el.classList.toggle('coupons-error-info', Boolean(msg) && tone === 'info');
  if (msg) {
    el.hidden = false;
    el.textContent = msg;
  } else {
    el.hidden = true;
    el.textContent = '';
  }
}

function yn(v) {
  if (v === true || v === 'true' || v === 1) return 'Yes';
  if (v === false || v === 'false' || v === 0) return 'No';
  return '—';
}

/** Last-modified instant from a coupon type row (`updatedAt`, else `createdAt`). */
function couponUpdatedAtRaw(row) {
  if (!row || typeof row !== 'object') return '';
  const v = row.updatedAt ?? row.updated_at ?? row.createdAt ?? row.created_at;
  if (v == null || String(v).trim() === '') return '';
  return String(v).trim();
}

/** @returns {number} epoch ms, or 0 if missing/invalid */
function couponUpdatedAtMs(row) {
  const raw = couponUpdatedAtRaw(row);
  if (!raw) return 0;
  const t = new Date(raw).getTime();
  return Number.isFinite(t) ? t : 0;
}

/**
 * Human relative time, e.g. "10 minutes ago".
 * @param {string} iso
 */
function formatRelativeTimeAgo(iso) {
  const s = String(iso || '').trim();
  if (!s) return '';
  const t = new Date(s).getTime();
  if (!Number.isFinite(t)) return '';
  const sec = Math.round((Date.now() - t) / 1000);
  const abs = Math.abs(sec);
  if (abs < 45) return 'just now';
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'always' });
  if (abs < 3600) return rtf.format(-Math.round(sec / 60), 'minute');
  if (abs < 86400) return rtf.format(-Math.round(sec / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(-Math.round(sec / 86400), 'day');
  if (abs < 86400 * 365) return rtf.format(-Math.round(sec / (86400 * 30)), 'month');
  return rtf.format(-Math.round(sec / (86400 * 365)), 'year');
}

/** Single-line discount summary for overview grid (list row). */
function overviewDiscountText(row) {
  if (!row || typeof row !== 'object') return '—';
  const discountedProducts = row.discountedProducts ?? row.discounted_products;
  if (Array.isArray(discountedProducts) && discountedProducts.length) {
    return couponOverviewProductListDiscountHtml(discountedProducts, couponIdFromRow(row));
  }
  if (row.discountType === 'fixed' && row.discountValue != null) {
    return escapeHtml(`$${row.discountValue}`);
  }
  if (row.discountType === 'percentage' && row.discountValue != null) {
    return escapeHtml(`${row.discountValue}%`);
  }
  if (row.discountType) return escapeHtml(`${row.discountType}: ${row.discountValue ?? '—'}`);
  return '—';
}

function overviewMinOrder(row) {
  if (!row || typeof row !== 'object') return '—';
  if (row.minimumOrderAmount == null || row.minimumOrderAmount === '') return '—';
  return `$${Number(row.minimumOrderAmount).toFixed(2)}`;
}

function overviewCap(row) {
  if (!row || typeof row !== 'object') return '—';
  if (row.maximumDiscountAmount == null || row.maximumDiscountAmount === '') return '—';
  return `$${Number(row.maximumDiscountAmount).toFixed(2)}`;
}

/** @param {object} row coupon list row */
function couponOverviewSortValue(row, key) {
  const id = couponIdFromRow(row);
  const pathSeg = parseCouponTypePath(id);
  switch (key) {
    case 'title': return String(row.name ?? '').toLowerCase();
    case 'id': return id.toLowerCase();
    case 'discount': {
      const n = Number(row.discountValue);
      return Number.isFinite(n) ? n : 0;
    }
    case 'min': {
      const n = Number(row.minimumOrderAmount);
      return Number.isFinite(n) ? n : 0;
    }
    case 'cap': {
      const n = Number(row.maximumDiscountAmount);
      return Number.isFinite(n) ? n : 0;
    }
    case 'freeship': return shippingBenefitModeSortRank(couponShippingModeFromRow(row));
    case 'stack': return row.stackable !== false ? 1 : 0;
    case 'year': return pathSeg && pathSeg.year ? Number(pathSeg.year) || 0 : 0;
    case 'market': return normalizeCouponCountries(row).join(',');
    case 'modified': return couponUpdatedAtMs(row);
    default: return '';
  }
}

/**
 * @param {object[]} rows
 * @param {string} key
 * @param {'asc'|'desc'} dir
 */
function sortCouponOverviewRows(rows, key, dir) {
  const numeric = new Set(['discount', 'min', 'cap', 'freeship', 'stack', 'year', 'modified']);
  const m = dir === 'desc' ? -1 : 1;
  return rows.slice().sort((a, b) => {
    const va = couponOverviewSortValue(a, key);
    const vb = couponOverviewSortValue(b, key);
    let cmp = 0;
    if (numeric.has(key)) {
      cmp = (Number(va) || 0) - (Number(vb) || 0);
    } else {
      cmp = String(va).localeCompare(String(vb), undefined, { sensitivity: 'base', numeric: true });
    }
    if (cmp !== 0) return m * cmp;
    return String(a.name ?? '').localeCompare(String(b.name ?? ''), undefined, { sensitivity: 'base' });
  });
}

/**
 * @param {string} key
 * @param {string} label
 * @param {string} [extraClass]
 */
function couponSortableTh(key, label, extraClass = '') {
  const active = state.overviewSortKey === key;
  let aria = 'none';
  let ind = '';
  if (active) {
    aria = state.overviewSortDir === 'asc' ? 'ascending' : 'descending';
    ind = state.overviewSortDir === 'asc' ? ' ▲' : ' ▼';
  }
  const classAttr = extraClass.trim() ? ` class="${escapeHtml(extraClass.trim())}"` : '';
  return `<th scope="col"${classAttr} aria-sort="${aria}"><button type="button" class="pim-th-sort-btn" data-cp-sort="${escapeHtml(key)}">${escapeHtml(label)}${escapeHtml(ind)}</button></th>`;
}

function couponImportStatusBadge(kind) {
  if (kind === 'new') {
    return '<span class="coupons-import-badge coupons-import-badge-new">New</span>';
  }
  if (kind === 'update') {
    return '<span class="coupons-import-badge coupons-import-badge-update">Update</span>';
  }
  if (kind === 'same') {
    return '<span class="coupons-import-badge coupons-import-badge-same">Unchanged</span>';
  }
  return '';
}

function couponOverviewRowHtml(row, {
  interactive = true,
  selectable = false,
  query = '',
  importKind = '',
  changedKeys = null,
} = {}) {
  const id = couponIdFromRow(row);
  const name = row.name || '—';
  const pathSeg = parseCouponTypePath(id);
  const year = pathSeg ? pathSeg.year : '—';
  const disc = overviewDiscountText(row);
  const min = overviewMinOrder(row);
  const cap = overviewCap(row);
  const ship = shippingBenefitModeLabel(
    couponShippingModeFromRow(row),
    { noneLabel: COUPON_SHIPPING_NONE_LABEL },
  );
  const stack = yn(row.stackable !== false);
  const countries = normalizeCouponCountries(row);
  const mHtml = countries.length
    ? countries.map((k) => commerceMarketEmojiHtml(k)).join('')
    : commerceMarketEmojiHtml(couponMarketPrefixFromId(id));
  const updatedRaw = couponUpdatedAtRaw(row);
  const rel = formatRelativeTimeAgo(updatedRaw);
  const absEt = updatedRaw ? formatInstantInEastern(updatedRaw) : '';
  const modifiedHtml = rel
    ? `<time class="coupons-grid-modified" datetime="${escapeHtml(updatedRaw)}" title="${escapeHtml(absEt)}">${escapeHtml(rel)}</time>`
    : '—';
  const tdAttr = (key, extra = '') => {
    const parts = [
      extra,
      changedKeys && changedKeys.has(key) ? 'coupons-import-cell-changed' : '',
    ].filter(Boolean);
    return parts.length ? ` class="${parts.join(' ')}"` : '';
  };
  const selected = selectable && state.selectedIds.has(id);
  const kindClass = `${importKind ? ` coupons-import-row-${escapeHtml(importKind)}` : ''}${selected ? ' coupons-row-selected' : ''}`;
  const openAttrs = interactive
    ? ` class="coupons-grid-row coupons-row-open${kindClass}" data-cp-coupon-id="${escapeHtml(id)}" tabindex="0" role="button" aria-label="${escapeHtml(`Open coupon ${String(name)}`)}"`
    : ` class="coupons-grid-row${kindClass}"`;
  const statusCell = importKind
    ? `<td class="coupons-grid-col-status">${couponImportStatusBadge(importKind)}</td>`
    : '';
  const selectCell = selectable
    ? `<td class="coupons-code-select-cell coupons-grid-col-select"><label class="coupons-select-hit"><input type="checkbox" data-cp-select value="${escapeHtml(id)}" aria-label="${escapeHtml(`Select coupon ${String(name)}`)}"${selected ? ' checked' : ''} /></label></td>`
    : '';
  return `<tr${openAttrs}>
      ${selectCell}
      ${statusCell}
      <td${tdAttr('title', 'coupons-grid-lead coupons-grid-name')}>${highlightMatch(String(name), query)}</td>
      <td${tdAttr('id', 'coupons-grid-col-id')}><code class="coupons-grid-id">${highlightMatch(id || '—', query)}</code></td>
      <td${tdAttr('groups', 'coupons-grid-col-groups')}>${couponGroupBadgesHtml(couponGroupsOf(row), '—')}</td>
      <td${tdAttr('discount')}>${disc}</td>
      <td${tdAttr('min')}>${escapeHtml(min)}</td>
      <td${tdAttr('cap')}>${escapeHtml(cap)}</td>
      <td${tdAttr('freeship')}>${escapeHtml(ship)}</td>
      <td${tdAttr('stack')}>${escapeHtml(stack)}</td>
      <td${tdAttr('year', 'coupons-grid-col-year')}>${commerceGroupBadgeHtml(year)}</td>
      <td${tdAttr('market', 'coupons-grid-col-market')}>${mHtml}</td>
      <td class="coupons-grid-col-modified">${modifiedHtml}</td>
    </tr>`;
}

function couponOverviewHeadHtml({ sortable = true, importPreview = false } = {}) {
  const status = importPreview
    ? '<th scope="col" class="coupons-grid-col-status">Status</th>'
    : '';
  if (sortable) {
    return `<tr>
              <th scope="col" class="coupons-code-select-cell coupons-grid-col-select"><input type="checkbox" data-cp-select-all aria-label="Select all shown coupons" /></th>
              ${status}
              ${couponSortableTh('title', 'Name')}
              ${couponSortableTh('id', 'Id', 'coupons-grid-col-id')}
              <th scope="col" class="coupons-grid-col-groups">Groups</th>
              ${couponSortableTh('discount', 'Discount')}
              ${couponSortableTh('min', 'Min order')}
              ${couponSortableTh('cap', 'Cap')}
              ${couponSortableTh('freeship', 'Shipping')}
              ${couponSortableTh('stack', 'Stack')}
              ${couponSortableTh('year', 'Year', 'coupons-grid-col-year')}
              ${couponSortableTh('market', 'Market', 'coupons-grid-col-market')}
              ${couponSortableTh('modified', 'Modified', 'coupons-grid-col-modified')}
            </tr>`;
  }
  return `<tr>
              ${status}
              <th scope="col">Name</th>
              <th scope="col" class="coupons-grid-col-id">Id</th>
              <th scope="col" class="coupons-grid-col-groups">Groups</th>
              <th scope="col">Discount</th>
              <th scope="col">Min order</th>
              <th scope="col">Cap</th>
              <th scope="col">Shipping</th>
              <th scope="col">Stack</th>
              <th scope="col" class="coupons-grid-col-year">Year</th>
              <th scope="col" class="coupons-grid-col-market">Market</th>
              <th scope="col" class="coupons-grid-col-modified">Modified</th>
            </tr>`;
}

function renderCouponsOverviewBody(filtered) {
  const emptyCell = (msg) => `<tr><td colspan="12" class="coupons-empty-cell">${msg}</td></tr>`;
  if (!state.coupons.length) {
    return emptyCell('No coupons yet (empty list or missing <code>coupons:read</code>).');
  }
  if (!filtered.length) {
    if (state.overviewSearch.trim()) {
      return emptyCell('No coupons match your search. Try a different name, id or group, or clear the search.');
    }
    if (state.groupFilter) {
      return emptyCell('No coupons in this group for this market. Try <strong>All groups</strong> or another market.');
    }
    return emptyCell('No coupons for this market. Try <strong>All</strong> or another country tab.');
  }
  const query = state.overviewSearch;
  return filtered.map((row) => couponOverviewRowHtml(row, { query, selectable: true })).join('');
}

async function fetchCouponList() {
  const resp = await couponsApiFetch('coupons/types', { method: 'GET' });
  const data = await resp.json();
  state.coupons = asArray(data, ['types', 'items', 'data', 'results', 'coupons']);
  const ids = new Set(state.coupons.map((row) => couponIdFromRow(row)));
  state.selectedIds.forEach((id) => {
    if (!ids.has(id)) state.selectedIds.delete(id);
  });
}

async function fetchCouponDetail(id) {
  if (!id) {
    state.couponDetail = null;
    state.detailFromListFallback = false;
    return;
  }
  try {
    const resp = await couponsApiFetch(`coupons/types/${encodeURIComponent(id)}`, { method: 'GET' });
    state.couponDetail = await resp.json();
    state.detailFromListFallback = false;
  } catch (err) {
    const row = state.coupons.find((c) => couponIdFromRow(c) === id);
    if (row && typeof row === 'object') {
      state.couponDetail = { ...row };
      state.detailFromListFallback = true;
      console.warn('[commerce-admin/coupons] detail GET failed; using list row snapshot', {
        id,
        message: err?.message || String(err),
      });
      return;
    }
    state.couponDetail = null;
    state.detailFromListFallback = false;
    throw err;
  }
}

async function fetchCodesForCoupon({ append } = {}) {
  if (!state.selectedCouponId) {
    state.codes = [];
    state.codesNextCursor = '';
    return;
  }
  const cursorParam = append ? state.codesNextCursor : '';
  if (append && !cursorParam) return;
  const qs = new URLSearchParams();
  qs.set('type', state.selectedCouponId);
  qs.set('limit', '1000');
  qs.set('_codes', String(Date.now()));
  if (cursorParam) qs.set('cursor', cursorParam);
  const path = `coupons?${qs.toString()}`;
  const resp = await couponsApiFetch(path, { method: 'GET', cache: 'no-store' });
  const data = await resp.json();
  const batch = asArray(data, ['codes', 'items', 'data', 'results', 'values', 'generated']);
  const next = data && typeof data === 'object' && data.cursor ? String(data.cursor) : '';
  if (append) {
    state.codes = [...state.codes, ...batch];
  } else {
    state.codes = batch;
  }
  state.codesNextCursor = next;
  if (!append && state.codes.length && !pickCouponCodeString(state.codes[0])) {
    console.warn('[commerce-admin/coupons] first code row has no recognized code field; sample:', state.codes[0]);
  }
}

/**
 * Every code name of a coupon, paging through the codes list.
 * @param {string} typeId
 * @param {(count: number) => void} [onProgress]
 * @returns {Promise<string[]>}
 */
async function fetchAllCouponCodes(typeId, onProgress) {
  const codes = [];
  const seen = new Set();
  let cursor = '';
  do {
    const qs = new URLSearchParams({ type: typeId, limit: '1000', _codes: String(Date.now()) });
    if (cursor) qs.set('cursor', cursor);
    // eslint-disable-next-line no-await-in-loop -- each page needs the previous cursor
    const resp = await couponsApiFetch(`coupons?${qs}`, { method: 'GET', cache: 'no-store' });
    // eslint-disable-next-line no-await-in-loop
    const data = await resp.json();
    asArray(data, ['codes', 'items', 'data', 'results', 'values', 'generated'])
      .map(pickCouponCodeString)
      .filter(Boolean)
      .forEach((c) => codes.push(c));
    const next = data && typeof data === 'object' && data.cursor ? String(data.cursor) : '';
    if (next && seen.has(next)) throw new Error('The codes list repeated a page; export stopped.');
    seen.add(next);
    cursor = next;
    onProgress?.(codes.length);
  } while (cursor);
  return codes;
}

function exportCodesButtonState() {
  const run = state.codesExport;
  if (run) {
    return {
      disabled: true,
      label: run.count ? `Exporting… ${run.count.toLocaleString('en-US')}` : 'Exporting…',
    };
  }
  return { disabled: !state.codes.length, label: 'Export all' };
}

function exportCodesButtonHtml() {
  const { disabled, label } = exportCodesButtonState();
  return `<button type="button" class="coupons-btn" data-cp-export-codes${disabled ? ' disabled' : ''}>${escapeHtml(label)}</button>`;
}

/** The panel may re-render during an export; update whichever button is shown. */
function syncExportCodesButtons() {
  const { disabled, label } = exportCodesButtonState();
  document.querySelectorAll('[data-cp-export-codes]').forEach((btn) => {
    if (!(btn instanceof HTMLButtonElement)) return;
    btn.disabled = disabled;
    btn.textContent = label;
  });
}

async function exportAllCouponCodes() {
  const typeId = state.selectedCouponId;
  if (!typeId || state.codesExport) return;
  state.codesExport = { typeId, count: 0 };
  syncExportCodesButtons();
  try {
    const codes = await fetchAllCouponCodes(typeId, (n) => {
      state.codesExport = { typeId, count: n };
      syncExportCodesButtons();
    });
    if (!codes.length) {
      showToast('This coupon has no codes to export.', 'error');
      return;
    }
    const filename = downloadCouponCodesCsv(typeId, codes);
    showToast(`Exported ${codes.length.toLocaleString('en-US')} codes to ${filename}`, 'success');
  } catch (err) {
    console.warn('[commerce-admin/coupons] export codes failed', { couponId: typeId, message: err?.message });
    showToast(err?.message || 'Export failed', 'error');
  } finally {
    state.codesExport = null;
    syncExportCodesButtons();
  }
}

async function refreshSelection() {
  if (state.selectedCouponId) {
    try {
      await fetchCouponDetail(state.selectedCouponId);
      state.codes = [];
      state.codesNextCursor = '';
      if (state.detailFromListFallback) {
        setError('Showing data from the coupon list only: GET …/coupons/types/{id} failed for this id (often when the id contains “/” or other awkward characters). Edit and delete use that URL path and are disabled here until the id is fixed on the server.', 'info');
      } else {
        setError('');
      }
    } catch (e) {
      state.codes = [];
      state.codesNextCursor = '';
      state.detailFromListFallback = false;
      setError(e.message || 'Could not load this coupon.');
      throw e;
    }
  } else {
    state.couponDetail = null;
    state.codes = [];
    state.codesNextCursor = '';
    state.detailFromListFallback = false;
    setError('');
  }
}

async function refreshCouponList() {
  await fetchCouponList();
  const visible = couponsVisibleForMarket();
  if (state.selectedCouponId) {
    const still = state.coupons.some((c) => couponIdFromRow(c) === state.selectedCouponId);
    if (!still) state.selectedCouponId = couponIdFromRow(state.coupons[0]) || '';
    const stillVisible = visible.some((c) => couponIdFromRow(c) === state.selectedCouponId);
    if (!stillVisible) state.selectedCouponId = couponIdFromRow(visible[0]) || '';
  } else if (visible.length) {
    state.selectedCouponId = couponIdFromRow(visible[0]);
  } else {
    state.selectedCouponId = '';
  }
  await refreshSelection();
}

/** Copy for the leave guard when a coupon dialog was edited and not saved. */
const UNSAVED_COUPON_DIALOG_LEAVE = [
  'You have unsaved changes. If you leave now, your edits will be lost.',
  '',
  'Leave without saving?',
].join('\n');

/**
 * Stable snapshot of values in `root` for dirty checks (tree order).
 * @param {Element | null} root
 */
function serializeCouponsDialogFormSnapshot(root) {
  if (!root) return '';
  const parts = [];
  const els = root.querySelectorAll('input, textarea, select');
  els.forEach((el, i) => {
    if (el instanceof HTMLInputElement) {
      if (el.disabled) return;
      const t = el.type;
      if (t === 'button' || t === 'submit' || t === 'reset' || t === 'image' || t === 'hidden') {
        return;
      }
      const key = el.id || `${el.name || 'field'}:${i}:${t}:${el.value}`;
      if (t === 'checkbox' || t === 'radio') {
        parts.push(`${key}\t${t}\t${el.checked ? '1' : '0'}`);
      } else {
        parts.push(`${key}\t${t}\t${el.value}`);
      }
    } else if (el instanceof HTMLTextAreaElement) {
      if (el.disabled) return;
      const key = el.id || `textarea:${i}`;
      parts.push(`${key}\tta\t${el.value}`);
    } else if (el instanceof HTMLSelectElement) {
      if (el.disabled) return;
      const key = el.id || `select:${i}`;
      parts.push(`${key}\tsel\t${el.value}`);
    }
  });
  return parts.join('\n');
}

async function openDialog(title, innerHtml, onSubmit, afterMount, dialogClass, submitLabel = 'Save') {
  const dialog = document.createElement('dialog');
  dialog.className = `coupons-dialog${dialogClass ? ` ${dialogClass}` : ''}`;
  dialog.innerHTML = `
    <div class="coupons-dialog-inner">
      <header class="coupons-dialog-editor-header">
        <h2 class="coupons-dialog-title">${escapeHtml(title)}</h2>
      </header>
      <div class="coupons-dialog-scroll" tabindex="-1">
        ${innerHtml}
      </div>
      <footer class="coupons-dialog-actions coupons-dialog-editor-footer">
        <button type="button" class="coupons-btn" data-cp-cancel>Cancel</button>
        <button type="button" class="coupons-btn coupons-btn-primary" data-cp-submit>${escapeHtml(submitLabel)}</button>
      </footer>
    </div>`;
  document.body.appendChild(dialog);
  const scrollRoot = dialog.querySelector('.coupons-dialog-scroll');
  let baseline = '';
  const recaptureBaseline = () => {
    baseline = serializeCouponsDialogFormSnapshot(scrollRoot);
  };
  const formIsDirty = () => Boolean(scrollRoot)
    && serializeCouponsDialogFormSnapshot(scrollRoot) !== baseline;
  const confirmLeaveIfDirty = () => {
    if (!formIsDirty()) return true;
    /* eslint-disable-next-line no-alert -- leave guard; matches other confirm flows in this page */
    return window.confirm(UNSAVED_COUPON_DIALOG_LEAVE);
  };
  const dismissDialog = () => {
    dialog.close();
    dialog.remove();
  };
  const tryDismiss = () => {
    if (!confirmLeaveIfDirty()) return;
    dismissDialog();
  };
  const onBeforeUnload = (e) => {
    if (!formIsDirty()) return;
    e.preventDefault();
    e.returnValue = '';
  };
  window.addEventListener('beforeunload', onBeforeUnload);
  const onDialogClose = () => {
    window.removeEventListener('beforeunload', onBeforeUnload);
    unlockCouponsBodyScroll();
    document.querySelector('datalist#cp-form-categories-datalist')?.remove();
    couponProductSelectionFields.forEach((f) => f.destroy());
    couponProductSelectionFields = [];
    couponStackableSelectionFields.forEach((f) => f.destroy());
    couponStackableSelectionFields = [];
    couponGroupsFields.forEach((f) => f.destroy());
    couponGroupsFields = [];
  };
  dialog.addEventListener('close', onDialogClose, { once: true });
  if (typeof afterMount === 'function') {
    await Promise.resolve(afterMount(dialog));
  }
  recaptureBaseline();
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(recaptureBaseline);
  });
  dialog.querySelector('[data-cp-cancel]')?.addEventListener('click', () => {
    tryDismiss();
  });
  dialog.querySelector('[data-cp-submit]')?.addEventListener('click', async () => {
    try {
      const result = await onSubmit(dialog);
      if (result && typeof result === 'object' && result.keepOpen === true) return;
      dialog.close();
      dialog.remove();
    } catch (err) {
      console.warn('[commerce-admin/coupons] dialog submit failed', {
        title,
        message: err?.message || String(err),
      });
      showToast(err.message || 'Request failed', 'error');
    }
  });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) {
      tryDismiss();
    }
  });
  wireDialogEscapeDismiss(dialog, () => {
    tryDismiss();
  });
  lockCouponsBodyScroll();
  dialog.showModal();
}

function couponFormOptionRow(id, label, detail) {
  return `<div class="cp-form-option">
    <label class="cp-form-checkbox" for="${escapeHtml(id)}">
      <input type="checkbox" id="${escapeHtml(id)}" />
      <span class="cp-form-checkbox-label">${escapeHtml(label)}</span>
    </label>
    <p class="coupons-field-hint cp-form-option-detail">${detail}</p>
  </div>`;
}

/** @param {string} title @param {string} rowsHtml @param {string} [attrs] */
function couponFormOptionsSubgroupHtml(title, rowsHtml, attrs = '') {
  return `<div class="cp-form-options-subgroup"${attrs ? ` ${attrs}` : ''}>
    <h4 class="cp-form-options-subtitle">${escapeHtml(title)}</h4>
    <div class="cp-form-options-list">${rowsHtml}</div>
  </div>`;
}

function couponFormOptionsSectionHtml() {
  const subgroups = [];

  subgroups.push(couponFormOptionsSubgroupHtml(
    'Discount calculation',
    couponFormOptionRow(
      'cp-form-apply-to-sale',
      'Calculate discount from sale price',
      'Which price the discount amount is based on. Checked by default for new coupons, this stacks the discount on the current sale price. Unchecked uses regular price and the cheaper of sale vs coupon wins per line.',
    ),
    'data-cp-discount-only',
  ));

  subgroups.push(couponFormOptionsSubgroupHtml(
    'On-sale products',
    couponFormOptionRow(
      'cp-form-exclude-discounted',
      'Block coupon on products that are on sale',
      'Whether this coupon can be used at all on items that already have a catalog sale price. Separate from the discount calculation base above.',
    ),
    'data-cp-discount-only',
  ));

  subgroups.push(couponFormOptionsSubgroupHtml(
    'Checkout & stacking',
    [
      couponFormOptionRow(
        'cp-form-stackable',
        'Allow stacking with Cart Rules',
        'On by default. When off, applying this coupon turns off all Cart Rules, including site-wide free shipping. Catalog promotions are not affected.',
      ),
      couponFormOptionRow(
        'cp-form-auto',
        'Auto-apply hint',
        'Marks the coupon for automatic application when supported (for example via an affiliate URL parameter).',
      ),
      couponFormOptionRow(
        'cp-form-manual',
        'Allow manual code entry',
        'When enabled, customers can enter a coupon code at checkout. Turn off for auto-apply-only programs.',
      ),
    ].join(''),
  ));

  return `<section class="coupons-field-full cp-form-options-group">
    <h3 class="cp-form-section-title">Behavior &amp; eligibility</h3>
    <div class="cp-form-options-content">
      ${subgroups.join('')}
      <div class="cp-form-subgroup">
        <h4 class="cp-form-options-subtitle">Caps</h4>
        <div class="cp-caps-box">
          <div class="cp-caps-grid">
            <div class="coupons-field">
              <label for="cp-form-def-limit">Total cap per code (default)</label>
              <input type="number" id="cp-form-def-limit" min="0" step="1" placeholder="empty = unlimited" />
            </div>
            <div class="coupons-field">
              <label for="cp-form-def-per-code">Cap per customer (default)</label>
              <input type="number" id="cp-form-def-per-code" min="0" step="1" placeholder="empty = unlimited" />
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>`;
}

function couponStackableOptionsFieldHtml() {
  return `<div class="coupons-field coupons-field-full cp-stackable-coupon-field">
    <label>Stackable coupons</label>
    <p class="coupons-field-hint">Select coupon types this coupon can combine with. Saved as <code>includeStackableCouponTypes</code>.</p>
    <div data-cp-stackable-coupons-mount></div>
    <input type="text" id="cp-form-stackable-coupons" autocomplete="off" />
  </div>`;
}

function couponFormHtml({ idReadonly }) {
  return `
    ${idReadonly ? '' : newCouponSetupFieldsHtml()}
    <div data-cp-form-step${idReadonly ? '' : ' hidden'}>
    ${idReadonly ? '' : '<p class="coupons-page-lead" style="margin-bottom:12px">Describe how this coupon behaves. Amounts are in storefront currency unless noted otherwise.</p>'}
    <div class="coupons-form-grid">
      ${couponEditIdentityHeaderHtml()}
      ${editCouponCountryFieldsHtml()}
      <div class="coupons-field coupons-field-full cp-groups-field">
        <label>Groups</label>
        <p class="coupons-field-hint">Groups let promotions allow or block many coupons at once. Pick an existing group or add a new one.</p>
        <div data-cp-groups-mount></div>
        <input type="text" id="cp-form-groups" autocomplete="off" />
      </div>
      <section class="coupons-field-full cp-form-section">
        <h3 class="cp-form-section-title">Discount specification</h3>
        <div class="cp-discount-specification">
          <div class="cp-discount-spec-grid">
            <div class="coupons-field" data-cp-discount-only>
              <label for="cp-form-discount-type">Discount style</label>
              <select id="cp-form-discount-type">
                <option value="percentage">Percentage off order</option>
                <option value="fixed">Fixed dollars off order</option>
              </select>
            </div>
            <div class="coupons-field" data-cp-discount-only>
              <label for="cp-form-discount-value">Discount value</label>
              <input type="number" id="cp-form-discount-value" min="0" step="any" placeholder="25 = 25% or $25" />
            </div>
            <div class="coupons-field">
              <label for="cp-form-min">Minimum order subtotal ($)</label>
              <input type="number" id="cp-form-min" min="0" step="any" placeholder="0 = none" />
            </div>
            <div class="coupons-field">
              <label for="cp-form-max-cap">Max discount cap ($)</label>
              <input type="number" id="cp-form-max-cap" min="0" step="any" placeholder="empty = no cap" />
            </div>
            <div class="coupons-field coupons-field-full">
              <label for="cp-form-shipping">Shipping benefit</label>
              <select id="cp-form-shipping">
                ${shippingBenefitSelectOptionsHtml('none', escapeHtml, { noneLabel: COUPON_SHIPPING_NONE_LABEL })}
              </select>
              <p class="coupons-field-hint">Free shipping this coupon adds: standard only, or standard and priority. <strong>No change</strong> adds none; site-wide free shipping still applies when stacking with Cart Rules is on (below).</p>
            </div>
          </div>
        </div>
      </section>
      <section class="coupons-field-full cp-form-section">
        <h3 class="cp-form-section-title">Compatibility (inclusion / exclusion)</h3>
        <div class="cp-compatibility-box">
          <div class="coupons-field coupons-field-full" data-cp-discount-only>
            <label>Included products</label>
            <p class="coupons-field-hint">Products and categories the coupon applies to. Leave empty for no include filter. Uses the product index for the primary selected country (see Countries above).</p>
            <div data-cp-psf-mount="included"></div>
            <input type="text" id="cp-form-included" autocomplete="off" />
            <input type="text" id="cp-form-included-products" autocomplete="off" />
          </div>
          <div class="coupons-field coupons-field-full" data-cp-discount-only>
            <label>Excluded products</label>
            <p class="coupons-field-hint">Products and categories that disqualify the coupon. Cannot be set together with included product paths.</p>
            <div data-cp-psf-mount="excluded"></div>
            <input type="text" id="cp-form-excluded" autocomplete="off" />
            <input type="text" id="cp-form-excluded-products" autocomplete="off" />
          </div>
          ${couponStackableOptionsFieldHtml()}
        </div>
      </section>
      ${couponProductListSectionHtml()}
      ${couponFormOptionsSectionHtml()}
      <div class="coupons-field coupons-field-full">
        <label for="cp-form-notes">Notes (internal)</label>
        <textarea id="cp-form-notes" rows="2" placeholder="Shown only in admin"></textarea>
      </div>
    </div>
    ${idReadonly ? '' : '<button type="button" class="coupons-btn cp-new-coupon-back" data-cp-back-setup>Back to coupon setup</button>'}
    </div>`;
}

/**
 * Show the fields for one coupon mode and hide the other's.
 * @param {HTMLElement} dlg
 * @param {'discount'|'productlist'} mode
 */
function setCouponFormMode(dlg, mode) {
  const next = mode === 'productlist' ? 'productlist' : 'discount';
  dlg.dataset.cpCouponMode = next;
  const typeLabel = dlg.querySelector('[data-cp-identity-type]');
  if (typeLabel) typeLabel.textContent = next === 'productlist' ? 'Product list' : 'Discount';
  dlg.querySelectorAll('[data-cp-discount-only]').forEach((el) => {
    if (el instanceof HTMLElement) el.hidden = next !== 'discount';
  });
  dlg.querySelectorAll('[data-cp-plc-only]').forEach((el) => {
    if (el instanceof HTMLElement) el.hidden = next !== 'productlist';
  });
  refreshCouponEditIdentityHeader(dlg);
}

function refreshCouponEditIdentityHeader(dlg) {
  const badges = dlg.querySelector('[data-cp-identity-badges]');
  if (!badges) return;
  const idLine = dlg.querySelector('[data-cp-identity-id]');
  const id = String(dlg.querySelector('#cp-form-id')?.value || '');
  if (idLine) idLine.textContent = id;
  const countries = readCouponCountryCheckboxValues(dlg, 'input.cp-edit-country-cb');
  const year = parseCouponTypePath(id)?.year || '';
  const mode = dlg.dataset.cpCouponMode === 'productlist' ? 'productlist' : 'discount';
  badges.innerHTML = [
    `<span class="coupons-tag ${mode === 'productlist' ? 'cp-coupon-type-productlist' : 'cp-coupon-type-discount'}">${mode === 'productlist' ? 'Product list' : 'Discount'}</span>`,
    ...countries.map(marketTagHtml),
    year ? commerceGroupBadgeHtml(year) : '',
  ].join('');
}

function setCouponIdentitySummary(dlg, id) {
  const idField = dlg.querySelector('#cp-form-id');
  if (idField) idField.value = id || '';
  refreshCouponEditIdentityHeader(dlg);
}

/** Reset the discount-only fields before changing a new coupon's selected type. */
function clearCouponDiscountModeFields(dlg) {
  const type = dlg.querySelector('#cp-form-discount-type');
  if (type instanceof HTMLSelectElement) type.value = 'percentage';
  ['#cp-form-discount-value', '#cp-form-included', '#cp-form-included-products',
    '#cp-form-excluded', '#cp-form-excluded-products'].forEach((sel) => {
    const el = dlg.querySelector(sel);
    if (el instanceof HTMLInputElement) el.value = '';
  });
  ['#cp-form-exclude-discounted', '#cp-form-apply-to-sale'].forEach((sel) => {
    const el = dlg.querySelector(sel);
    if (el instanceof HTMLInputElement) el.checked = false;
  });
  couponProductSelectionFields.forEach((f) => { f.refresh().catch(() => {}); });
}

/** Reset the discounted-products grid before changing a new coupon's selected type. */
function clearCouponProductListFields(dlg) {
  fillCouponProductList(dlg, []);
}

function readNewCouponSetup(dlg) {
  const selected = readCouponCountryCheckboxValues(dlg, 'input.cp-new-country-cb');
  if (!selected.length) throw new Error('Select at least one country.');
  const year = dlg.querySelector('#cp-new-year')?.value?.trim() || '';
  const slugRaw = dlg.querySelector('#cp-new-slug')?.value?.trim() || '';
  if (!year || !slugRaw) throw new Error('Year and coupon slug are required');
  const slug = slugifyCouponLabelSegment(slugRaw);
  if (!slug) throw new Error('Coupon slug must include at least one letter or number');
  const type = dlg.querySelector('.cp-new-type-state')?.value;
  if (type !== 'discount' && type !== 'productlist') {
    throw new Error('Select a coupon type.');
  }
  const countries = COUPON_API_COUNTRIES.filter((country) => selected.includes(country));
  return {
    id: buildCouponIdFromParts(countries, year, slug),
    year,
    type,
  };
}

function mountCouponDetailsFields(dlg) {
  wireCouponProductSelectionFields(dlg);
  wireCouponStackableSelectionField(dlg);
  wireCouponGroupsField(dlg);
  wireCouponProductListRows(dlg);
}

function readOptionalInt(raw) {
  const t = String(raw ?? '').trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function readCouponBodyFromForm(dlg, { requireId }) {
  let id = dlg.querySelector('#cp-form-id')?.value?.trim() ?? '';
  const name = dlg.querySelector('#cp-form-name')?.value?.trim();
  if (requireId && dlg.querySelector('input.cp-new-country-cb')) {
    id = readNewCouponSetup(dlg).id;
  }
  if (requireId && !id) throw new Error('Coupon ID is required');
  if (requireId) assertCouponIdMarketPath(id);
  if (!name) throw new Error('Name is required');

  // The active tab decides which discount shape is persisted. The other tab's
  // fields are intentionally omitted from the body — a product-list coupon and
  // the flat discount/scoping fields are mutually exclusive and the API rejects
  // them together, so switching tabs and saving drops the now-irrelevant fields.
  const mode = dlg.dataset.cpCouponMode === 'productlist' ? 'productlist' : 'discount';

  const minRaw = dlg.querySelector('#cp-form-min')?.value;
  const minimumOrderAmount = minRaw != null && String(minRaw).trim() !== '' ? Number(minRaw) : 0;
  const maxCap = readOptionalInt(dlg.querySelector('#cp-form-max-cap')?.value);
  const shippingMode = normalizeShippingBenefitMode(dlg.querySelector('#cp-form-shipping')?.value);
  const shipFields = shippingBenefitFieldsFromMode(shippingMode);
  const stackable = !!dlg.querySelector('#cp-form-stackable')?.checked;
  const includeStackableCouponTypes = parseStackableCouponTypeInput(
    dlg.querySelector('#cp-form-stackable-coupons')?.value || '',
  ).filter((couponId) => couponId !== id);
  const autoApply = !!dlg.querySelector('#cp-form-auto')?.checked;
  const allowManualEntry = !!dlg.querySelector('#cp-form-manual')?.checked;
  const defaultUsageLimit = readOptionalInt(dlg.querySelector('#cp-form-def-limit')?.value);
  const defaultUsesPerCode = readOptionalInt(dlg.querySelector('#cp-form-def-per-code')?.value);
  const notes = dlg.querySelector('#cp-form-notes')?.value?.trim() || '';

  const body = {
    id: id || state.selectedCouponId,
    name,
    groups: readCouponGroupsFromForm(dlg),
    minimumOrderAmount: Number.isFinite(minimumOrderAmount) ? minimumOrderAmount : 0,
    maximumDiscountAmount: maxCap,
    ...shipFields,
    stackable,
    includeStackableCouponTypes,
    autoApply,
    allowManualEntry,
    defaultUsageLimit,
    defaultUsesPerCode,
    notes,
  };

  if (mode === 'productlist') {
    body.discountedProducts = readCouponDiscountedProductsFromDom(dlg);
  } else {
    const discountType = dlg.querySelector('#cp-form-discount-type')?.value || 'percentage';
    const discountValRaw = dlg.querySelector('#cp-form-discount-value')?.value;
    const discountValue = Number(discountValRaw);
    if (!Number.isFinite(discountValue) || discountValue < 0) throw new Error('Discount value must be a valid number');
    const includedRaw = dlg.querySelector('#cp-form-included')?.value || '';
    const includedCategories = includedRaw.split(',').map((s) => s.trim()).filter(Boolean);
    const excludedRaw = dlg.querySelector('#cp-form-excluded')?.value || '';
    const excludedCategories = excludedRaw.split(',').map((s) => s.trim()).filter(Boolean);
    const includedProducts = parseProductConditionsInput(
      dlg.querySelector('#cp-form-included-products')?.value || '',
    );
    const excludedProducts = parseProductConditionsInput(
      dlg.querySelector('#cp-form-excluded-products')?.value || '',
    );
    if (includedProducts.length && excludedProducts.length) {
      throw new Error('Included and excluded product paths cannot both be set on the same coupon.');
    }
    body.discountType = discountType;
    body.discountValue = discountValue;
    body.includedCategories = includedCategories;
    body.excludedCategories = excludedCategories;
    body.includedProducts = includedProducts;
    body.excludedProducts = excludedProducts;
    body.excludeDiscountedProducts = !!dlg.querySelector('#cp-form-exclude-discounted')?.checked;
    body.applyToSalePrice = !!dlg.querySelector('#cp-form-apply-to-sale')?.checked;
  }
  const seg = parseCouponTypePath(String(body.id || ''));
  const countries = readCouponCountriesFromForm(dlg);
  const hasCountryFields = dlg.querySelector('input.cp-new-country-cb')
    || dlg.querySelector('input.cp-edit-country-cb');
  if (hasCountryFields) {
    if (!countries.length) throw new Error('Select at least one country.');
    if (countries.length === 1) {
      const [only] = countries;
      body.country = only;
    } else {
      body.countries = countries;
    }
  } else if (seg && /^(us|ca|mx)$/.test(seg.country)) {
    body.country = seg.country;
  }
  return body;
}

/** API may return each code as a string or an object with varying keys. */
function normalizeCouponCodeEntry(raw) {
  if (raw == null) return {};
  if (typeof raw === 'string') return { code: raw.trim() };
  if (typeof raw === 'object') return raw;
  return {};
}

function pickCouponCodeString(c) {
  const o = normalizeCouponCodeEntry(c);
  const candidates = [
    o.code,
    o.couponCode,
    o.coupon_code,
    o.value,
    o.token,
    o.label,
    o.name,
    o.couponId,
    o.coupon_id,
    o.id,
  ];
  const hit = candidates.find((v) => v != null && String(v).trim() !== '');
  return hit != null ? String(hit).trim() : '';
}

function pickCouponUsageParts(c) {
  const o = normalizeCouponCodeEntry(c);
  const used = o.usageCount ?? o.usedCount ?? o.uses ?? o.timesUsed ?? o.redemptions ?? o.useCount;
  const limit = o.usageLimit ?? o.maxUses ?? o.limit ?? o.maxRedemptions ?? o.totalUses;
  return { used, limit };
}

function pickCouponExpires(c) {
  const o = normalizeCouponCodeEntry(c);
  const v = o.expiresAt ?? o.expirationDate ?? o.expires ?? o.expiration ?? o.expiry;
  return v != null && String(v).trim() !== '' ? String(v).trim() : '';
}

function pickCouponUsesPerCustomer(c) {
  const o = normalizeCouponCodeEntry(c);
  const v = o.usesPerCustomer ?? o.uses_per_customer ?? o.perCustomerLimit;
  return v != null && String(v).trim() !== '' ? v : null;
}

/** Per-code discount override as created by the batch dialog, if present. */
function pickCouponDiscountOverride(c) {
  const o = normalizeCouponCodeEntry(c);
  const ov = o.discountOverride ?? o.discount_override;
  if (ov && typeof ov === 'object' && ov.discountValue != null) {
    return {
      discountType: ov.discountType === 'fixed' ? 'fixed' : 'percentage',
      discountValue: Number(ov.discountValue),
    };
  }
  return null;
}

/**
 * Edit dialog: pre-check country toggles from API `countries` (or fallbacks).
 * @param {HTMLDialogElement} dlg
 * @param {object} d coupon type
 */
function applyCouponCountryCheckboxesFromDetail(dlg, d) {
  const editCbs = dlg.querySelectorAll('input.cp-edit-country-cb');
  if (!editCbs.length) return;
  const keys = normalizeCouponCountries(d);
  const resolved = keys.length ? keys : ['us'];
  editCbs.forEach((cb) => {
    if (cb instanceof HTMLInputElement) cb.checked = resolved.includes(cb.value);
  });
}

function fillCouponForm(dlg, d) {
  if (!d) return;
  const idEl = dlg.querySelector('#cp-form-id');
  if (idEl) idEl.value = d.id ?? '';
  dlg.querySelector('#cp-form-name').value = d.name ?? '';
  const groups = couponGroupsOf(d);
  dlg.querySelector('#cp-form-groups').value = groups.length ? JSON.stringify(groups) : '';
  dlg.querySelector('#cp-form-discount-type').value = d.discountType === 'fixed' ? 'fixed' : 'percentage';
  dlg.querySelector('#cp-form-discount-value').value = d.discountValue != null ? String(d.discountValue) : '';
  dlg.querySelector('#cp-form-min').value = d.minimumOrderAmount != null ? String(d.minimumOrderAmount) : '';
  dlg.querySelector('#cp-form-max-cap').value = d.maximumDiscountAmount != null ? String(d.maximumDiscountAmount) : '';
  const incList = d.includedCategories ?? d.included_categories;
  const inc = dlg.querySelector('#cp-form-included');
  if (inc) inc.value = Array.isArray(incList) ? incList.join(', ') : '';
  const exList = d.excludedCategories ?? d.excluded_categories;
  const ex = dlg.querySelector('#cp-form-excluded');
  if (ex) ex.value = Array.isArray(exList) ? exList.join(', ') : '';
  const incProdEl = dlg.querySelector('#cp-form-included-products');
  if (incProdEl) {
    incProdEl.value = formatProductConditionsForForm(d.includedProducts ?? d.included_products);
  }
  const exProdEl = dlg.querySelector('#cp-form-excluded-products');
  if (exProdEl) {
    exProdEl.value = formatProductConditionsForForm(d.excludedProducts ?? d.excluded_products);
  }
  const shipEl = dlg.querySelector('#cp-form-shipping');
  if (shipEl instanceof HTMLSelectElement) {
    shipEl.value = couponShippingModeFromRow(d);
  }
  dlg.querySelector('#cp-form-stackable').checked = d.stackable !== false;
  const stackableCouponsEl = dlg.querySelector('#cp-form-stackable-coupons');
  if (stackableCouponsEl instanceof HTMLInputElement) {
    stackableCouponsEl.value = formatStackableCouponTypeIds(couponStackableCouponTypeIds(d));
  }
  dlg.querySelector('#cp-form-exclude-discounted').checked = !!(
    d.excludeDiscountedProducts ?? d.exclude_discounted_products
  );
  dlg.querySelector('#cp-form-auto').checked = !!d.autoApply;
  dlg.querySelector('#cp-form-manual').checked = d.allowManualEntry !== false;
  dlg.querySelector('#cp-form-def-limit').value = d.defaultUsageLimit != null ? String(d.defaultUsageLimit) : '';
  dlg.querySelector('#cp-form-def-per-code').value = d.defaultUsesPerCode != null ? String(d.defaultUsesPerCode) : '';
  dlg.querySelector('#cp-form-notes').value = d.notes ?? '';
  const applySaleEl = dlg.querySelector('#cp-form-apply-to-sale');
  if (applySaleEl instanceof HTMLInputElement) {
    applySaleEl.checked = couponApplyToSalePrice(d);
  }
  applyCouponCountryCheckboxesFromDetail(dlg, d);

  // A non-empty discountedProducts array marks a product-list coupon.
  const discountedProducts = d.discountedProducts ?? d.discounted_products;
  if (Array.isArray(discountedProducts) && discountedProducts.length) {
    dlg.dataset.cpCouponMode = 'productlist';
    fillCouponProductList(dlg, discountedProducts);
  } else {
    dlg.dataset.cpCouponMode = 'discount';
  }
}

function renderCodesSection() {
  if (!state.selectedCouponId) {
    return '<p class="coupons-empty">Select a coupon to show its codes.</p>';
  }
  const rows = state.codes.length
    ? state.codes.map((raw, i) => {
      const codeStr = pickCouponCodeString(raw);
      const code = escapeHtml(codeStr || '—');
      const { used } = pickCouponUsageParts(raw);
      const usedCount = Number(used);
      const isUsed = Number.isFinite(usedCount) && usedCount > 0;
      const cbDisabled = codeStr ? '' : ' disabled';
      const codeCell = codeStr
        ? `<button type="button" class="coupons-code-edit-link" data-cp-edit-code="${i}" aria-label="Edit code ${code}"><code>${code}</code></button>`
        : `<code>${code}</code>`;
      return `<tr${codeStr ? ` class="coupons-code-row" data-cp-code-row="${i}"` : ''}>
        <td class="coupons-code-select-cell"><input type="checkbox" class="cp-code-cb" value="${escapeHtml(codeStr)}" data-cp-code-used="${isUsed ? '1' : '0'}" aria-label="Select code ${code}"${cbDisabled} /></td>
        <td>${codeCell}</td>
      </tr>`;
    }).join('')
    : '<tr><td colspan="2" class="coupons-empty" style="padding:16px">No codes for this coupon yet.</td></tr>';

  return `
    <h3 class="coupons-section-title">Codes for this coupon</h3>
    <p class="coupons-field-hint" style="margin:0 0 8px">Click a code to edit its properties (active, expiry, limits, discount override).</p>
    <div class="coupons-detail-actions">
      <button type="button" class="coupons-btn" data-cp-refresh-codes>Refresh</button>
      <button type="button" class="coupons-btn" data-cp-add-codes>Add new codes...</button>
      <button type="button" class="coupons-btn" data-cp-batch>Generate batch</button>
      <button type="button" class="coupons-btn coupons-btn-danger" data-cp-delete-codes disabled>Delete selected</button>
      ${state.codesNextCursor ? '<button type="button" class="coupons-btn" data-cp-next-codes>Next page</button>' : ''}
      ${exportCodesButtonHtml()}
    </div>
    <div class="coupons-table-wrap">
      <table class="coupons-data-table">
        <thead><tr>
          <th class="coupons-code-select-cell"><input type="checkbox" class="cp-code-cb-all" aria-label="Select all loaded codes"${state.codes.length ? '' : ' disabled'} /></th>
          <th>Code</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

/** Max simultaneous DELETE requests — the API has no bulk delete, so we fan out. */
const COUPON_CODE_DELETE_CONCURRENCY = 5;

/**
 * Sync the codes-list selection affordances to the current checkbox state:
 * the "Delete selected" button label/enabled state and the select-all
 * checked/indeterminate state.
 * @param {ParentNode} mount
 */
function syncCouponCodeSelectionUi(mount) {
  const boxes = Array.from(mount.querySelectorAll('.cp-code-cb'));
  const selectable = boxes.filter((b) => b instanceof HTMLInputElement && !b.disabled);
  const checked = selectable.filter((b) => b.checked);
  const btn = mount.querySelector('[data-cp-delete-codes]');
  if (btn instanceof HTMLButtonElement) {
    btn.disabled = checked.length === 0;
    btn.textContent = checked.length ? `Delete selected (${checked.length})` : 'Delete selected';
  }
  const all = mount.querySelector('.cp-code-cb-all');
  if (all instanceof HTMLInputElement) {
    all.checked = selectable.length > 0 && checked.length === selectable.length;
    all.indeterminate = checked.length > 0 && checked.length < selectable.length;
  }
}

/**
 * Delete the given codes with bounded concurrency, reporting progress. Each code
 * is an independent DELETE; failures are collected rather than aborting the rest.
 * @param {string[]} codes
 * @param {(done: number) => void} [onProgress]
 * @returns {Promise<{ ok: string[]; failed: string[] }>}
 */
async function deleteCouponCodes(codes, onProgress) {
  const ok = [];
  const failed = [];
  let index = 0;
  let done = 0;
  const worker = async () => {
    while (index < codes.length) {
      const code = codes[index];
      index += 1;
      try {
        // eslint-disable-next-line no-await-in-loop -- bounded worker-pool fan-out
        await couponsApiFetch(`coupons/${encodeURIComponent(code)}`, { method: 'DELETE' });
        ok.push(code);
      } catch (err) {
        console.warn('[commerce-admin/coupons] delete code failed', { code, message: err?.message });
        failed.push(code);
      } finally {
        done += 1;
        onProgress?.(done);
      }
    }
  };
  const poolSize = Math.min(COUPON_CODE_DELETE_CONCURRENCY, codes.length);
  await Promise.all(Array.from({ length: poolSize }, () => worker()));
  return { ok, failed };
}

async function handleDeleteSelectedCodes(mount) {
  const boxes = Array.from(mount.querySelectorAll('.cp-code-cb:checked'));
  const codes = boxes.map((b) => (b instanceof HTMLInputElement ? b.value : '')).filter(Boolean);
  if (!codes.length) return;
  const usedCount = boxes.filter((b) => b.getAttribute('data-cp-code-used') === '1').length;
  const label = codes.length === 1 ? `code "${codes[0]}"` : `${codes.length} codes`;
  const usedNote = usedCount
    ? `\n\n${usedCount} of the selected ${usedCount === 1 ? 'code has' : 'codes have'} already been redeemed — deleting also removes ${usedCount === 1 ? 'its' : 'their'} usage history.`
    : '';
  /* eslint-disable-next-line no-alert -- destructive bulk action needs explicit confirmation */
  if (!window.confirm(`Delete ${label}? This cannot be undone.${usedNote}`)) return;

  const btn = mount.querySelector('[data-cp-delete-codes]');
  if (btn instanceof HTMLButtonElement) {
    btn.disabled = true;
    btn.textContent = `Deleting… (0/${codes.length})`;
  }
  const { ok, failed } = await deleteCouponCodes(codes, (n) => {
    if (btn instanceof HTMLButtonElement) btn.textContent = `Deleting… (${n}/${codes.length})`;
  });
  if (failed.length) {
    showToast(`Deleted ${ok.length} of ${codes.length} — ${failed.length} failed. Retry the still-selected codes.`, 'error');
  } else {
    showToast(`Deleted ${ok.length} ${ok.length === 1 ? 'code' : 'codes'}`, 'success');
  }

  try {
    await fetchCodesForCoupon();
  } catch (err) {
    console.warn('[commerce-admin/coupons] reload after delete failed', { message: err?.message });
  }
  afterCodesRefresh();

  // Re-check any codes that failed to delete (in the freshly rendered list) so
  // the user can retry without hunting for them.
  if (failed.length) {
    const dlg = document.querySelector('dialog.coupons-detail-dialog') ?? mount;
    const failedSet = new Set(failed);
    dlg.querySelectorAll('.cp-code-cb').forEach((cb) => {
      if (cb instanceof HTMLInputElement && failedSet.has(cb.value)) cb.checked = true;
    });
    syncCouponCodeSelectionUi(dlg);
  }
}

function bindCodesEvents(mount) {
  mount.querySelector('[data-cp-refresh-codes]')?.addEventListener('click', async () => {
    try {
      await fetchCodesForCoupon();
      setError('');
      afterCodesRefresh();
    } catch (err) {
      console.warn('[commerce-admin/coupons] refresh codes failed', {
        couponId: state.selectedCouponId,
        message: err?.message,
      });
      setError(err.message || 'Could not load codes for this coupon.');
      showToast(err.message || 'Failed to load codes', 'error');
    }
  });
  mount.querySelector('[data-cp-next-codes]')?.addEventListener('click', async () => {
    if (!state.codesNextCursor) return;
    try {
      await fetchCodesForCoupon({ append: true });
      afterCodesRefresh();
    } catch (err) {
      console.warn('[commerce-admin/coupons] codes next page failed', {
        couponId: state.selectedCouponId,
        message: err?.message,
      });
      showToast(err.message || 'Failed', 'error');
    }
  });
  mount.querySelector('[data-cp-export-codes]')?.addEventListener('click', () => {
    exportAllCouponCodes();
  });
  mount.querySelector('[data-cp-add-codes]')?.addEventListener('click', () => openAddCodesDialog());
  mount.querySelector('[data-cp-batch]')?.addEventListener('click', () => openBatchDialog());

  mount.querySelectorAll('tr[data-cp-code-row]').forEach((tr) => {
    tr.addEventListener('click', async (e) => {
      // The select checkbox cell toggles selection; only other cells open the editor.
      if (e.target instanceof Element && e.target.closest('.coupons-code-select-cell')) return;
      const idx = Number(tr.getAttribute('data-cp-code-row'));
      const raw = Number.isInteger(idx) ? state.codes[idx] : null;
      if (raw == null || tr.getAttribute('aria-busy') === 'true') return;
      tr.setAttribute('aria-busy', 'true');
      try {
        await openEditCodeDialog(raw);
      } catch (err) {
        console.warn('[commerce-admin/coupons] load code detail failed', {
          code: pickCouponCodeString(raw),
          message: err?.message,
        });
        showToast(err?.message || 'Could not load coupon code settings.', 'error');
      } finally {
        tr.removeAttribute('aria-busy');
      }
    });
  });

  const selectAll = mount.querySelector('.cp-code-cb-all');
  selectAll?.addEventListener('change', () => {
    const on = selectAll instanceof HTMLInputElement && selectAll.checked;
    mount.querySelectorAll('.cp-code-cb').forEach((cb) => {
      if (cb instanceof HTMLInputElement && !cb.disabled) cb.checked = on;
    });
    syncCouponCodeSelectionUi(mount);
  });
  mount.querySelectorAll('.cp-code-cb').forEach((cb) => {
    cb.addEventListener('change', () => syncCouponCodeSelectionUi(mount));
  });
  mount.querySelector('[data-cp-delete-codes]')?.addEventListener('click', () => {
    handleDeleteSelectedCodes(mount).catch((err) => {
      console.warn('[commerce-admin/coupons] bulk delete failed', { message: err?.message });
      showToast(err?.message || 'Delete failed', 'error');
    });
  });
  syncCouponCodeSelectionUi(mount);
}

function render() {
  const mount = document.getElementById('coupons-mount');
  if (!mount) return;

  const filtered = couponsVisibleForOverview();
  const sorted = sortCouponOverviewRows(filtered, state.overviewSortKey, state.overviewSortDir);
  const overviewBody = renderCouponsOverviewBody(sorted);
  const searchVal = escapeHtml(state.overviewSearch);
  const shown = sorted.length;
  const total = state.coupons.length;
  const countText = shown === total
    ? `${total} coupon${total === 1 ? '' : 's'}`
    : `${shown} of ${total} coupons`;

  mount.innerHTML = `
    <div class="coupons-toolbar pim-toolbar">
      <input type="search" id="coupons-search" class="pim-search coupons-search-wide" placeholder="Search by name, id or group…" aria-label="Search coupons" value="${searchVal}" />
      <div class="coupons-toolbar-left">
        <div class="coupons-market-tabs" role="tablist" aria-label="Market">${renderMarketTabs()}</div>
        ${renderGroupFilterSelect()}
      </div>
      <div class="coupons-toolbar-right">
        <span class="pim-count" id="coupons-count">${escapeHtml(countText)}</span>
        <button type="button" class="coupons-btn" data-cp-export-import>Export / import…</button>
        <button type="button" class="coupons-btn coupons-btn-primary" data-cp-new>New coupon…</button>
      </div>
    </div>
    <p class="coupons-market-hint">Ids use country-code(s)-year-slug, for example <code>us-2026-name</code> or <code>us-ca-2026-name</code>. Click a row for a <strong>modal</strong> with full rules and codes (like opening an order).</p>
    <section class="coupons-overview coupons-overview-solo" aria-label="Coupon programs overview">
      <div class="coupons-panel-head">
        <h2 class="coupons-panel-title">Coupon programs</h2>
        <div class="coupons-selection-bar">
          <span class="coupons-selection-count" data-cp-selection-count role="status"></span>
          <button type="button" class="coupons-link-button" data-cp-selection-clear hidden>Clear</button>
          <button type="button" class="coupons-btn" data-cp-edit-all disabled>Edit all…</button>
        </div>
      </div>
      <p class="coupons-panel-hint">Quick columns; open the modal for edit, delete, and code tools.</p>
      <div class="coupons-table-wrap coupons-overview-table-wrap pim-list-wrapper">
        <table class="coupons-grid-table">
          <thead>
            ${couponOverviewHeadHtml({ sortable: true })}
          </thead>
          <tbody>${overviewBody}</tbody>
        </table>
      </div>
    </section>`;

  const search = mount.querySelector('#coupons-search');
  if (search instanceof HTMLInputElement) {
    search.addEventListener('input', () => {
      state.overviewSearch = search.value;
      const start = search.selectionStart;
      const end = search.selectionEnd;
      render();
      scheduleCouponsListUrlPush();
      const next = document.getElementById('coupons-search');
      if (next instanceof HTMLInputElement) {
        next.focus();
        if (typeof start === 'number' && typeof end === 'number') {
          next.setSelectionRange(start, end);
        }
      }
    });
  }

  const groupSelect = mount.querySelector('#coupons-group-filter');
  if (groupSelect instanceof HTMLSelectElement) {
    groupSelect.addEventListener('change', () => {
      state.groupFilter = groupSelect.value;
      render();
      flushCouponsListUrlPush();
    });
  }

  mount.querySelectorAll('[data-cp-market]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const key = btn.getAttribute('data-cp-market');
      if (!key || key === state.marketFilter) return;
      state.marketFilter = /** @type {typeof state.marketFilter} */ (key);
      try {
        sessionStorage.setItem(COUPON_MARKET_STORAGE_KEY, state.marketFilter);
        await alignSelectionToMarketFilter();
        render();
      } catch (err) {
        console.warn('[commerce-admin/coupons] market filter change failed', { message: err?.message });
        showToast(err.message || 'Failed to switch market', 'error');
      }
    });
  });

  mount.querySelector('[data-cp-export-import]')?.addEventListener('click', () => {
    openCouponExportImportDialog();
  });
  mount.querySelector('[data-cp-new]')?.addEventListener('click', () => openNewCouponDialog());

  const visibleIds = sorted.map((row) => couponIdFromRow(row)).filter(Boolean);
  mount.querySelector('[data-cp-select-all]')?.addEventListener('change', (e) => {
    const on = e.target instanceof HTMLInputElement && e.target.checked;
    visibleIds.forEach((id) => {
      if (on) state.selectedIds.add(id);
      else state.selectedIds.delete(id);
    });
    syncCouponSelectionUi(mount, visibleIds);
  });
  mount.querySelectorAll('input[data-cp-select]').forEach((cb) => {
    cb.addEventListener('change', () => {
      if (!(cb instanceof HTMLInputElement)) return;
      if (cb.checked) state.selectedIds.add(cb.value);
      else state.selectedIds.delete(cb.value);
      syncCouponSelectionUi(mount, visibleIds);
    });
  });
  mount.querySelector('[data-cp-selection-clear]')?.addEventListener('click', () => {
    state.selectedIds.clear();
    syncCouponSelectionUi(mount, visibleIds);
  });
  mount.querySelector('[data-cp-edit-all]')?.addEventListener('click', () => openBulkGroupsDialog());
  syncCouponSelectionUi(mount, visibleIds);

  mount.querySelector('table.coupons-grid-table')?.addEventListener('click', (e) => {
    const btn = /** @type {HTMLElement | null} */ (e.target)?.closest('[data-cp-sort]');
    if (!btn || !(btn instanceof HTMLButtonElement)) return;
    e.preventDefault();
    e.stopPropagation();
    const key = btn.getAttribute('data-cp-sort');
    if (!key || !isCouponOverviewSortKey(key)) return;
    if (state.overviewSortKey === key) {
      state.overviewSortDir = state.overviewSortDir === 'asc' ? 'desc' : 'asc';
    } else {
      state.overviewSortKey = /** @type {typeof state.overviewSortKey} */ (key);
      state.overviewSortDir = key === 'modified' ? 'desc' : 'asc';
    }
    render();
    flushCouponsListUrlPush();
  });

  mount.querySelectorAll('tr.coupons-grid-row[data-cp-coupon-id]').forEach((rowEl) => {
    const openRow = async () => {
      const id = rowEl.getAttribute('data-cp-coupon-id') || '';
      if (!id) return;
      state.selectedCouponId = id;
      try {
        await refreshSelection();
        render();
        await openCouponDetailModal();
      } catch (err) {
        console.warn('[commerce-admin/coupons] open coupon failed', {
          couponId: id,
          message: err?.message || String(err),
        });
        state.couponDetail = null;
        state.detailFromListFallback = false;
        state.codes = [];
        state.codesNextCursor = '';
        setError(err.message || 'Could not load this coupon.');
        showToast(err.message || 'Failed to load coupon', 'error');
        render();
      }
    };
    rowEl.addEventListener('click', (e) => {
      const cell = e.target instanceof Element ? e.target.closest('.coupons-grid-col-select') : null;
      if (cell) {
        if (!(e.target instanceof Element && e.target.closest('label'))) {
          cell.querySelector('input')?.click();
        }
        return;
      }
      openRow();
    });
    rowEl.addEventListener('keydown', (e) => {
      if (e.target !== rowEl) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openRow();
      }
    });
  });

  hydrateCouponOverviewProductListThumbs(mount, (couponId) => {
    const row = sorted.find((r) => couponIdFromRow(r) === couponId);
    return row ? couponCountryKeyForThumbLookup(row) : 'us';
  }).catch(() => {});
}

/**
 * Header checkbox, row checkboxes and the title-row selection bar from `state.selectedIds`.
 * @param {ParentNode} mount
 * @param {string[]} visibleIds
 */
function syncCouponSelectionUi(mount, visibleIds) {
  const sel = state.selectedIds;
  const all = mount.querySelector('[data-cp-select-all]');
  if (all instanceof HTMLInputElement) {
    const s = couponSelectAllState(visibleIds, sel);
    all.checked = s === 'checked';
    all.indeterminate = s === 'indeterminate';
    all.disabled = !visibleIds.length;
  }
  mount.querySelectorAll('input[data-cp-select]').forEach((cb) => {
    if (!(cb instanceof HTMLInputElement)) return;
    cb.checked = sel.has(cb.value);
    cb.closest('tr')?.classList.toggle('coupons-row-selected', cb.checked);
  });
  const n = sel.size;
  const visible = new Set(visibleIds);
  const hidden = [...sel].filter((id) => !visible.has(id)).length;
  const countEl = mount.querySelector('[data-cp-selection-count]');
  if (countEl) {
    countEl.textContent = n ? `${n} selected${hidden ? ` (${hidden} not shown)` : ''}` : '';
  }
  const clear = mount.querySelector('[data-cp-selection-clear]');
  if (clear instanceof HTMLElement) clear.hidden = !n;
  const editAll = mount.querySelector('[data-cp-edit-all]');
  if (editAll instanceof HTMLButtonElement) editAll.disabled = !n;
}

const COUPON_BULK_GROUPS_CONCURRENCY = COUPON_CODE_DELETE_CONCURRENCY;

/**
 * Fresh GET, recompute from the stored groups, PUT only `{ groups }` when the set changes.
 * @param {string} id
 * @param {import('./coupon-bulk-groups.js').CouponBulkGroupEdit} edit
 * @returns {Promise<'updated' | 'unchanged'>}
 */
async function applyBulkGroupEditToCoupon(id, edit) {
  const path = `coupons/types/${encodeURIComponent(id)}`;
  const resp = await couponsApiFetch(path, { method: 'GET', cache: 'no-store' });
  const before = couponGroupsOf(await resp.json());
  const after = applyCouponBulkGroupEdit(before, edit);
  if (sameCouponGroupSet(before, after)) return 'unchanged';
  await couponsApiFetch(path, { method: 'PUT', body: JSON.stringify({ groups: after }) });
  return 'updated';
}

function couponBulkGroupsBadges(groups) {
  return couponGroupBadgesHtml(groups, '<span class="coupons-muted">No groups</span>');
}

function openBulkGroupsDialog() {
  const byId = new Map(state.coupons.map((row) => [couponIdFromRow(row), row]));
  const rows = sortCouponOverviewRows(
    [...state.selectedIds].map((id) => byId.get(id)).filter(Boolean),
    state.overviewSortKey,
    state.overviewSortDir,
  );
  if (!rows.length) return;
  const total = rows.length;
  const items = rows.map((row) => ({ id: couponIdFromRow(row), row }));
  const nameById = new Map(items.map(({ id, row }) => [id, String(row.name || id)]));
  const shared = sharedCouponGroupSet(rows);
  const counts = couponGroupCounts(rows);
  const noGroups = rows.filter((row) => !couponGroupsOf(row).length).length;
  const envLabel = getApiEnvironment() === 'prod' ? 'Production' : 'Staging';
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const optionsHtml = (list) => list.map((g) => `<option value="${escapeHtml(g)}"></option>`).join('');

  const summaryItems = counts.map(({ group, count }) => `<li>${commerceGroupBadgeHtml(group)}<span>: ${count} of ${total}</span></li>`);
  if (noGroups) summaryItems.push(`<li class="coupons-muted">No groups: ${noGroups} of ${total}</li>`);

  const dialog = document.createElement('dialog');
  dialog.className = 'coupons-dialog coupons-dialog-wide coupons-bulk-groups-dialog';
  dialog.innerHTML = `
    <div class="coupons-dialog-inner">
      <div class="coupons-dialog-scroll" tabindex="-1">
        <h2 class="coupons-dialog-title">Edit groups for ${escapeHtml(plural(total, 'coupon'))}</h2>
        <p class="coupons-field-hint" data-cp-bg-env>Saves to <strong>${escapeHtml(envLabel)}</strong>.</p>
        <details class="cp-bg-selected">
          <summary>Selected coupons (${total})</summary>
          <ul class="cp-bg-selected-list">${items.map(({ id, row }) => `<li>
            <span class="cp-bg-name">${escapeHtml(String(row.name || '—'))}</span>
            <code>${escapeHtml(id)}</code>
            ${couponBulkGroupsBadges(couponGroupsOf(row))}
          </li>`).join('')}</ul>
        </details>
        <div class="cp-bg-summary">
          <h3 class="cp-bg-heading">Current groups</h3>
          <ul class="cp-bg-summary-list" data-cp-bg-summary>${summaryItems.join('')}</ul>
        </div>
        <fieldset class="cp-bg-form" data-cp-bg-form>
          <div class="coupons-field cp-bg-section" data-cp-bg-edit>
            <h3 class="cp-bg-heading">Edit</h3>
            ${shared
    ? `<p class="coupons-field-hint">All selected coupons have the same groups. Changes here replace the groups on every selected coupon.</p>
            <div data-cp-bg-edit-mount></div>
            <input type="text" id="cp-bg-edit-value" autocomplete="off" value="${escapeHtml(shared.length ? JSON.stringify(shared) : '')}" />`
    : '<p class="coupons-field-hint" data-cp-bg-edit-disabled>The selected coupons have different groups. Use Add or Remove.</p>'}
          </div>
          <div class="coupons-field cp-bg-section">
            <label for="cp-bg-add">Add</label>
            <input type="text" id="cp-bg-add" list="cp-bg-known" autocomplete="off" placeholder="group, another group" />
            <p class="coupons-field-hint">Separate groups with commas or paste one per line. Added to each coupon that lacks them.</p>
          </div>
          <div class="coupons-field cp-bg-section">
            <label for="cp-bg-remove">Remove</label>
            <input type="text" id="cp-bg-remove" list="cp-bg-current" autocomplete="off" placeholder="group, another group" />
            <p class="coupons-field-hint">Removed from each coupon that has them.</p>
          </div>
          <datalist id="cp-bg-known">${optionsHtml(collectCouponGroups(state.coupons))}</datalist>
          <datalist id="cp-bg-current">${optionsHtml(collectCouponGroups(rows))}</datalist>
        </fieldset>
        <div class="cp-bg-preview" data-cp-bg-preview></div>
        <div class="coupons-export-status" data-cp-bg-status role="status" hidden></div>
      </div>
      <div class="coupons-dialog-actions">
        <button type="button" class="coupons-btn" data-cp-cancel>Cancel</button>
        <button type="button" class="coupons-btn" data-cp-bg-retry hidden>Retry failed</button>
        <button type="button" class="coupons-btn coupons-btn-primary" data-cp-bg-apply disabled>Update coupons</button>
      </div>
    </div>`;
  document.body.appendChild(dialog);

  const form = /** @type {HTMLFieldSetElement} */ (dialog.querySelector('[data-cp-bg-form]'));
  const addInput = /** @type {HTMLInputElement} */ (dialog.querySelector('#cp-bg-add'));
  const removeInput = /** @type {HTMLInputElement} */ (dialog.querySelector('#cp-bg-remove'));
  const previewEl = /** @type {HTMLElement} */ (dialog.querySelector('[data-cp-bg-preview]'));
  const statusEl = /** @type {HTMLElement} */ (dialog.querySelector('[data-cp-bg-status]'));
  const btnCancel = /** @type {HTMLButtonElement} */ (dialog.querySelector('[data-cp-cancel]'));
  const btnRetry = /** @type {HTMLButtonElement} */ (dialog.querySelector('[data-cp-bg-retry]'));
  const btnApply = /** @type {HTMLButtonElement} */ (dialog.querySelector('[data-cp-bg-apply]'));
  const editField = shared
    ? mountCouponGroupsField(
      dialog.querySelector('[data-cp-bg-edit-mount]'),
      dialog.querySelector('#cp-bg-edit-value'),
      { suggestions: collectCouponGroups(state.coupons) },
    )
    : null;

  let busy = false;
  let applied = false;
  /** @type {import('./coupon-bulk-groups.js').CouponBulkGroupEdit | null} */
  let currentEdit = null;
  /** @type {string[]} */
  let pendingIds = [];
  /** @type {string[]} */
  let failedIds = [];

  const setStatus = (html, tone = 'ok') => {
    statusEl.hidden = !html;
    statusEl.innerHTML = html;
    statusEl.classList.toggle('coupons-export-status-error', Boolean(html) && tone === 'error');
    statusEl.classList.toggle('coupons-export-status-ok', Boolean(html) && tone !== 'error');
  };

  const updatePreview = () => {
    if (applied) return;
    const picked = editField ? editField.getValue() : null;
    const replace = picked && shared && !sameCouponGroupSet(picked, shared) ? picked : null;
    const { edit, error } = normalizeCouponBulkGroupEdit({
      replace,
      add: parseCouponGroupList(addInput.value),
      remove: parseCouponGroupList(removeInput.value),
    });
    const plan = planCouponBulkGroupEdit(items, edit);
    currentEdit = error ? null : edit;
    pendingIds = error ? [] : plan.changes.map((c) => c.id);
    setStatus(error ? escapeHtml(error) : '', 'error');
    const k = pendingIds.length;
    btnApply.disabled = !k;
    btnApply.textContent = `Update ${plural(k, 'coupon')}`;
    if (error || (!plan.changes.length && !replace && !edit.add.length && !edit.remove.length)) {
      previewEl.innerHTML = '';
      return;
    }
    const skipped = plan.unchanged.length;
    const rowsHtml = plan.changes.map(({ id, before, after }) => `<tr data-cp-bg-change="${escapeHtml(id)}">
        <td><span class="cp-bg-name">${escapeHtml(nameById.get(id) || id)}</span> <code>${escapeHtml(id)}</code></td>
        <td>${couponBulkGroupsBadges(before)}</td>
        <td>${couponBulkGroupsBadges(after)}</td>
      </tr>`).join('');
    previewEl.innerHTML = `
      <h3 class="cp-bg-heading">Preview</h3>
      <p class="coupons-field-hint" data-cp-bg-preview-lead>${escapeHtml(`${plural(k, 'coupon')} will change.${skipped ? ` ${skipped} unchanged (skipped).` : ''}`)}</p>
      ${k ? `<div class="coupons-table-wrap"><table class="coupons-grid-table cp-bg-preview-table">
        <thead><tr><th scope="col">Coupon</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table></div>` : ''}`;
  };

  const run = async (ids) => {
    if (!currentEdit || !ids.length) return;
    busy = true;
    applied = true;
    form.disabled = true;
    previewEl.innerHTML = '';
    btnApply.disabled = true;
    btnRetry.hidden = true;
    btnCancel.disabled = true;
    const edit = currentEdit;
    setStatus(escapeHtml(`Updating 0 of ${ids.length}…`));
    const results = await mapWithConcurrency(
      ids,
      COUPON_BULK_GROUPS_CONCURRENCY,
      (id) => applyBulkGroupEditToCoupon(id, edit),
      (done, n) => setStatus(escapeHtml(`Updating ${done} of ${n}…`)),
    );
    const updated = results.filter((r) => r.ok && r.value === 'updated').length;
    const unchanged = results.filter((r) => r.ok && r.value === 'unchanged').length;
    const failed = results.filter((r) => !r.ok).map((r) => ({
      id: r.item,
      message: (r.error instanceof Error && r.error.message) || String(r.error),
    }));
    failedIds = failed.map((f) => f.id);
    const summary = `Updated ${updated} · unchanged ${unchanged} · failed ${failed.length}`;
    const failedHtml = failed.length
      ? `<ul class="cp-bg-failed" data-cp-bg-failed>${failed.map((f) => `<li data-cp-bg-failed-id="${escapeHtml(f.id)}"><code>${escapeHtml(f.id)}</code>: ${escapeHtml(f.message)}</li>`).join('')}</ul>`
      : '';
    setStatus(`<p data-cp-bg-result>${escapeHtml(summary)}</p>${failedHtml}`, failed.length ? 'error' : 'ok');
    try {
      await refreshCouponList();
      render();
    } catch (err) {
      console.warn('[commerce-admin/coupons] reload after bulk groups failed', { message: err?.message });
    }
    busy = false;
    btnCancel.disabled = false;
    btnCancel.textContent = 'Close';
    btnApply.hidden = true;
    btnRetry.hidden = !failedIds.length;
    showToast(summary, failed.length ? 'error' : 'success');
  };

  const dismiss = () => {
    if (busy) return;
    dialog.close();
    dialog.remove();
  };
  dialog.addEventListener('close', () => {
    editField?.destroy();
    unlockCouponsBodyScroll();
  }, { once: true });
  dialog.addEventListener('input', updatePreview);
  [addInput, removeInput].forEach((input) => {
    input.addEventListener('paste', (e) => {
      const text = e.clipboardData?.getData('text') || '';
      if (!/[\r\n]/.test(text)) return;
      e.preventDefault();
      const list = parseCouponGroupList(text).join(', ');
      input.setRangeText(list, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length, 'end');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });
  btnCancel.addEventListener('click', dismiss);
  btnApply.addEventListener('click', () => {
    run(pendingIds).catch((err) => showToast(err?.message || 'Update failed', 'error'));
  });
  btnRetry.addEventListener('click', () => {
    run(failedIds).catch((err) => showToast(err?.message || 'Update failed', 'error'));
  });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dismiss();
  });
  wireDialogEscapeDismiss(dialog, dismiss);
  updatePreview();
  lockCouponsBodyScroll();
  dialog.showModal();
}

const COUPON_EXPORT_OMIT_KEYS = [
  'codes',
  'couponCodes',
  'coupon_codes',
  'generated',
  'generatedCodes',
  'generated_codes',
  'codeList',
  'code_list',
  'createdAt',
  'updatedAt',
  'created_at',
  'updated_at',
];

function sanitizeCouponTypeForExport(row) {
  if (!row || typeof row !== 'object') return null;
  let copy;
  try {
    copy = JSON.parse(JSON.stringify(row));
  } catch {
    return null;
  }
  if (!copy || typeof copy !== 'object' || Array.isArray(copy)) return null;
  COUPON_EXPORT_OMIT_KEYS.forEach((k) => {
    delete copy[k];
  });
  return copy;
}

function couponsJsonForExport(rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .map((row) => sanitizeCouponTypeForExport(row))
    .filter(Boolean);
  return `${JSON.stringify(list, null, 2)}\n`;
}

function downloadCouponFile(text, filename, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return filename;
}

/** Download code names as `coupon-codes-{typeId}-{date}-{env}.csv`. */
function downloadCouponCodesCsv(typeId, codes) {
  const stamp = new Date().toISOString().slice(0, 10);
  const filename = commerceExportFilename(`coupon-codes-${typeId}-${stamp}.csv`);
  return downloadCouponFile(couponCodesCsv(codes), filename, 'text/csv;charset=utf-8');
}

function downloadCouponExportJson(text) {
  const raw = String(text || '');
  if (!raw.trim()) throw new Error('Nothing to download — the JSON array is empty.');
  const stamp = new Date().toISOString().slice(0, 10);
  const market = state.marketFilter === 'all' ? 'all' : state.marketFilter;
  const filename = commerceExportFilename(`coupons-${market}-${stamp}.json`);
  return downloadCouponFile(raw, filename, 'application/json');
}

function couponImportLabel(index, id) {
  const n = index + 1;
  return id ? `Coupon ${n} (${id})` : `Coupon ${n}`;
}

function validateImportedDiscountedProducts(raw, label) {
  if (!Array.isArray(raw) || !raw.length) {
    throw new Error(`${label}: discountedProducts must be a non-empty array.`);
  }
  raw.forEach((entry, i) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`${label}: discounted product ${i + 1} must be an object.`);
    }
    const path = String(entry.path || '').trim();
    if (!path) throw new Error(`${label}: discounted product ${i + 1} needs a path.`);
    if (entry.price == null || String(entry.price).trim() === '') {
      throw new Error(`${label}: discounted product ${i + 1} needs a price.`);
    }
    if (!(parseFloat(String(entry.price)) >= 0)) {
      throw new Error(`${label}: discounted product ${i + 1} price must be a number ≥ 0.`);
    }
  });
}

function validateCouponTypeForImport(raw, index) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${couponImportLabel(index)} must be a JSON object.`);
  }
  const id = String(raw.id ?? raw.typeId ?? '').trim();
  const label = couponImportLabel(index, id);
  try {
    assertCouponIdMarketPath(id);
  } catch (err) {
    throw new Error(`${label}: ${err.message}`);
  }
  const name = String(raw.name ?? '').trim();
  if (!name) throw new Error(`${label}: display name is required.`);

  const discounted = raw.discountedProducts ?? raw.discounted_products;
  const isProductList = Array.isArray(discounted) && discounted.length > 0;
  if (isProductList) {
    validateImportedDiscountedProducts(discounted, label);
  } else {
    const discountType = raw.discountType ?? raw.discount_type;
    if (discountType !== 'percentage' && discountType !== 'fixed') {
      throw new Error(`${label}: discountType must be "percentage" or "fixed", or provide discountedProducts.`);
    }
    const discountValue = Number(raw.discountValue ?? raw.discount_value);
    if (!Number.isFinite(discountValue) || discountValue < 0) {
      throw new Error(`${label}: discountValue must be a number ≥ 0.`);
    }
    const incP = raw.includedProducts ?? raw.included_products;
    const excP = raw.excludedProducts ?? raw.excluded_products;
    if (Array.isArray(incP) && incP.length && Array.isArray(excP) && excP.length) {
      throw new Error(`${label}: included and excluded product paths cannot both be set.`);
    }
  }

  const countries = normalizeCouponCountries(raw);
  if (raw.country != null && String(raw.country).trim() !== '' && !countries.length
    && !COUPON_API_COUNTRIES.includes(String(raw.country).trim().toLowerCase())) {
    throw new Error(`${label}: country must be us, ca, or mx.`);
  }
  if (Array.isArray(raw.countries) && raw.countries.length && !countries.length) {
    throw new Error(`${label}: countries must be a list of us, ca, and/or mx.`);
  }

  if (raw.groups !== undefined) {
    if (!Array.isArray(raw.groups)) {
      throw new Error(`${label}: groups must be an array of group names.`);
    }
    raw.groups.forEach((g, i) => {
      if (typeof g !== 'string' || !g.trim()) {
        throw new Error(`${label}: group ${i + 1} must be a non-empty string.`);
      }
    });
  }

  const body = sanitizeCouponTypeForExport(raw);
  if (!body) throw new Error(`${label}: could not normalize this coupon.`);
  body.id = id;
  body.name = name;
  if (raw.groups !== undefined) body.groups = normalizeCouponGroups(raw.groups);
  return body;
}

/**
 * Overview columns that differ between an imported coupon and the one already on this env.
 * @param {object} incoming
 * @param {object} existing
 * @returns {Set<string>}
 */
function couponImportOverviewChangedKeys(incoming, existing) {
  const keys = new Set();
  if (!existing) return keys;
  if (String(incoming?.name ?? '') !== String(existing?.name ?? '')) keys.add('title');
  if (couponIdFromRow(incoming) !== couponIdFromRow(existing)) keys.add('id');
  if (!jsonEqual(couponGroupsOf(incoming), couponGroupsOf(existing))) keys.add('groups');
  const incDisc = {
    discountType: incoming.discountType ?? incoming.discount_type,
    discountValue: incoming.discountValue ?? incoming.discount_value,
    discountedProducts: incoming.discountedProducts ?? incoming.discounted_products,
  };
  const exDisc = {
    discountType: existing.discountType ?? existing.discount_type,
    discountValue: existing.discountValue ?? existing.discount_value,
    discountedProducts: existing.discountedProducts ?? existing.discounted_products,
  };
  if (!jsonEqual(incDisc, exDisc)) keys.add('discount');
  if (overviewMinOrder(incoming) !== overviewMinOrder(existing)) keys.add('min');
  if (overviewCap(incoming) !== overviewCap(existing)) keys.add('cap');
  if (couponShippingModeFromRow(incoming) !== couponShippingModeFromRow(existing)) {
    keys.add('freeship');
  }
  if ((incoming.stackable !== false) !== (existing.stackable !== false)) keys.add('stack');
  const incYear = parseCouponTypePath(couponIdFromRow(incoming))?.year || '';
  const exYear = parseCouponTypePath(couponIdFromRow(existing))?.year || '';
  if (incYear !== exYear) keys.add('year');
  if (normalizeCouponCountries(incoming).join(',') !== normalizeCouponCountries(existing).join(',')) {
    keys.add('market');
  }
  return keys;
}

function couponImportComparePair(incoming, existing) {
  const next = sanitizeCouponTypeForExport(incoming);
  const prevFull = sanitizeCouponTypeForExport(existing);
  if (!next) return { equal: false, prev: prevFull, next };
  if (!prevFull) return { equal: false, prev: {}, next };
  /** @type {Record<string, unknown>} */
  const prev = {};
  Object.keys(next).forEach((k) => {
    prev[k] = prevFull[k];
  });
  return { equal: jsonEqual(prev, next), prev, next };
}

function couponImportBodiesEqual(incoming, existing) {
  return couponImportComparePair(incoming, existing).equal;
}

/**
 * @param {string} text
 * @returns {{ bodies: object[], toAdd: object[], toUpdate: object[], skipped: object[] }}
 */
function parseCouponImportJson(text) {
  let data;
  try {
    data = JSON.parse(String(text || ''));
  } catch {
    throw new Error('JSON is not valid. Fix the textarea and try again.');
  }
  if (!Array.isArray(data)) {
    throw new Error('Import must be a JSON array of coupon objects.');
  }
  const bodies = data.map((row, i) => validateCouponTypeForImport(row, i));
  const seen = new Set();
  bodies.forEach((body, i) => {
    const id = couponIdFromRow(body);
    if (seen.has(id)) {
      throw new Error(`${couponImportLabel(i, id)}: duplicate id in this JSON array.`);
    }
    seen.add(id);
  });
  const existingById = new Map(
    state.coupons.map((row) => [couponIdFromRow(row), row]).filter(([id]) => id),
  );
  const toAdd = [];
  const toUpdate = [];
  const skipped = [];
  bodies.forEach((body) => {
    const existing = existingById.get(couponIdFromRow(body));
    if (!existing) {
      toAdd.push(body);
      return;
    }
    if (couponImportBodiesEqual(body, existing)) skipped.push(body);
    else toUpdate.push(body);
  });
  return {
    bodies, toAdd, toUpdate, skipped,
  };
}

function couponImportPreviewLead(toAdd, toUpdate, skipped) {
  if (!toAdd.length && !toUpdate.length) {
    return skipped.length
      ? 'Nothing to import. Every coupon in this JSON already matches this environment.'
      : 'Nothing to import.';
  }
  const bits = [];
  if (toAdd.length) {
    bits.push(`${toAdd.length} will be created`);
  }
  if (toUpdate.length) {
    bits.push(`${toUpdate.length} will be updated`);
  }
  if (skipped.length) {
    bits.push(`${skipped.length} unchanged and skipped`);
  }
  return `${bits.join('. ')}.`;
}

function couponImportPreviewTableHtml(parsed) {
  const existingById = new Map(
    state.coupons.map((row) => [couponIdFromRow(row), row]).filter(([id]) => id),
  );
  const toAddSet = new Set(parsed.toAdd);
  const toUpdateSet = new Set(parsed.toUpdate);
  const skippedSet = new Set(parsed.skipped);
  const rows = parsed.bodies.map((row) => {
    const existing = existingById.get(couponIdFromRow(row));
    let importKind = 'new';
    if (toUpdateSet.has(row)) importKind = 'update';
    else if (skippedSet.has(row) || (existing && !toAddSet.has(row))) importKind = 'same';
    const changedKeys = importKind === 'update' && existing
      ? couponImportOverviewChangedKeys(row, existing)
      : null;
    let html = couponOverviewRowHtml(row, { interactive: false, importKind, changedKeys });
    if (importKind === 'update' && existing) {
      const { prev, next } = couponImportComparePair(row, existing);
      const lines = jsonDiffLines(prev, next).filter((l) => l.type !== 'same');
      const n = lines.length;
      const summary = n === 1 ? 'Show 1 changed line' : `Show ${n} changed lines`;
      html += `<tr class="coupons-import-diff-row"><td colspan="12">
        <details class="coupons-import-diff">
          <summary>${escapeHtml(summary)}</summary>
          ${renderJsonDiffHtml(lines)}
        </details>
      </td></tr>`;
    }
    return html;
  });
  return rows.join('');
}

/**
 * @param {{ body: object, existed: boolean }[]} items
 */
async function applyImportedCouponTypes(items, onProgress) {
  const ok = [];
  const failed = [];
  /* Sequential so a single failing id does not abort the rest. */
  /* eslint-disable no-await-in-loop -- one POST/PUT per coupon type; progress is per row */
  for (let i = 0; i < items.length; i += 1) {
    const { body, existed } = items[i];
    const id = couponIdFromRow(body);
    try {
      if (existed) {
        await couponsApiFetch(`coupons/types/${encodeURIComponent(id)}`, {
          method: 'PUT',
          body: JSON.stringify(body),
        });
        ok.push({ id, action: 'update' });
      } else {
        await couponsApiFetch('coupons/types', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        ok.push({ id, action: 'create' });
      }
    } catch (err) {
      failed.push({ id, message: err?.message || String(err) });
    }
    onProgress?.(i + 1, items.length);
  }
  /* eslint-enable no-await-in-loop */
  return { ok, failed };
}

function couponMarketFilterLabel() {
  if (state.marketFilter === 'all') return 'all markets';
  const hit = COUPON_MARKETS.find((m) => m.key === state.marketFilter);
  return hit ? hit.label : state.marketFilter.toUpperCase();
}

function couponExportMarketHint() {
  const bits = [couponMarketFilterLabel()];
  const q = state.overviewSearch.trim();
  if (q) bits.push(`matching "${q}"`);
  return bits.join(', ');
}

const SALES_EXCLUSION_STATES = [
  { value: 'exclude', label: 'Excludes products on sale' },
  { value: 'include', label: 'Includes products on sale' },
];

function salesExclusionLabel(value) {
  return SALES_EXCLUSION_STATES.find((s) => s.value === value)?.label || '—';
}

/** Product-list coupons have no sales-exclusion setting (the form omits it). */
function couponIsProductList(row) {
  const list = row?.discountedProducts ?? row?.discounted_products;
  return Array.isArray(list) && list.length > 0;
}

function couponSalesExclusionValue(row) {
  return couponExcludesOnSaleProducts(row || {}) ? 'exclude' : 'include';
}

/** One filter per line; blank lines ignored. */
function parseSalesExclusionFilters(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/** No filters lists every coupon in the current market. */
function couponsMatchingTitleFilters(filters) {
  return couponsVisibleForMarket()
    .filter((row) => {
      if (!filters.length) return true;
      const name = String(row?.name ?? '').toLowerCase();
      return filters.some((f) => name.includes(f));
    })
    .sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), undefined, {
      sensitivity: 'base', numeric: true,
    }));
}

function salesExclusionOptionsHtml(selected) {
  return SALES_EXCLUSION_STATES.map((s) => (
    `<option value="${s.value}"${s.value === selected ? ' selected' : ''}>${escapeHtml(s.label)}</option>`
  )).join('');
}

/**
 * @param {object} row
 * @param {{ checked: boolean, target: string }} sel
 */
function salesExclusionRowHtml(row, sel) {
  const id = couponIdFromRow(row);
  const name = String(row.name || id || '—');
  const countries = normalizeCouponCountries(row);
  const mHtml = countries.length
    ? countries.map((k) => commerceMarketEmojiHtml(k)).join('')
    : commerceMarketEmojiHtml(couponMarketPrefixFromId(id));
  if (couponIsProductList(row)) {
    return `<tr class="coupons-bulk-row coupons-bulk-row-na" data-cp-bulk-row="${escapeHtml(id)}">
      <td class="coupons-bulk-select-col"><input type="checkbox" disabled aria-label="${escapeHtml(`${name} is a product-list coupon`)}" /></td>
      <td><span class="coupons-bulk-name">${escapeHtml(name)}</span><code class="coupons-bulk-id">${escapeHtml(id)}</code></td>
      <td class="coupons-grid-col-market">${mHtml}</td>
      <td colspan="2" class="coupons-muted">Not applicable (product-list coupon)</td>
    </tr>`;
  }
  const current = couponSalesExclusionValue(row);
  const target = sel?.target || current;
  const changed = target !== current;
  return `<tr class="coupons-bulk-row${changed ? ' coupons-bulk-row-changed' : ''}" data-cp-bulk-row="${escapeHtml(id)}">
    <td class="coupons-bulk-select-col"><input type="checkbox" data-cp-bulk-select${sel?.checked ? ' checked' : ''} aria-label="${escapeHtml(`Select ${name}`)}" /></td>
    <td><span class="coupons-bulk-name">${escapeHtml(name)}</span><code class="coupons-bulk-id">${escapeHtml(id)}</code></td>
    <td class="coupons-grid-col-market">${mHtml}</td>
    <td><span class="coupons-bulk-state coupons-bulk-state-${current}">${escapeHtml(salesExclusionLabel(current))}</span></td>
    <td class="coupons-bulk-target-cell">
      <span class="coupons-bulk-arrow" aria-hidden="true">→</span>
      <select class="coupons-bulk-target coupons-bulk-state-${target}" data-cp-bulk-target aria-label="${escapeHtml(`New sales exclusion for ${name}`)}">${salesExclusionOptionsHtml(target)}</select>
    </td>
  </tr>`;
}

/**
 * Full coupon bodies for the selected rows whose target differs from the current setting.
 * @param {Map<string, { checked: boolean, target: string }>} selections
 */
function salesExclusionChangeBodies(selections) {
  const byId = new Map(state.coupons.map((row) => [couponIdFromRow(row), row]));
  const bodies = [];
  selections.forEach((sel, id) => {
    const row = byId.get(id);
    if (!sel.checked || !row || couponIsProductList(row)) return;
    if (sel.target === couponSalesExclusionValue(row)) return;
    const body = sanitizeCouponTypeForExport(row);
    if (!body) return;
    delete body.exclude_discounted_products;
    body.excludeDiscountedProducts = sel.target === 'exclude';
    bodies.push(body);
  });
  return bodies;
}

function openCouponExportImportDialog() {
  const shown = sortCouponOverviewRows(
    couponsVisibleForOverview(),
    state.overviewSortKey,
    state.overviewSortDir,
  );
  const initialJson = couponsJsonForExport(shown);
  const dialog = document.createElement('dialog');
  dialog.className = 'coupons-dialog coupons-dialog-export';
  dialog.innerHTML = `
    <div class="coupons-dialog-inner">
      <div class="coupons-dialog-scroll" tabindex="-1">
        <div class="pim-io-choice" data-cp-export-pane="choice">
          <h2 class="coupons-dialog-title pim-io-title">Export / import coupons</h2>
          <div class="pim-io-choice-options">
            <button type="button" class="pim-io-choice-option" data-cp-export-mode="json">
              <strong>Full coupon export / import</strong>
              <span>Export or import complete coupon programs as JSON (codes omitted).</span>
            </button>
            <button type="button" class="pim-io-choice-option" data-cp-export-mode="bulk">
              <strong>Sales exclusion bulk change</strong>
              <span>Find coupons by name and change whether they exclude products that are on sale.</span>
            </button>
          </div>
        </div>
        <div data-cp-export-pane="json" hidden>
          <h2 class="coupons-dialog-title">Full coupon export / import</h2>
          <p class="coupons-field-hint">JSON array of the <strong>${escapeHtml(String(shown.length))}</strong>
            coupon program${shown.length === 1 ? '' : 's'} currently shown (${escapeHtml(couponExportMarketHint())}).
            Codes are omitted. Download this file; Preview import validates the array and lists
            programs that will be created or updated. Unchanged ids are skipped.</p>
          <label class="pim-sr-only" for="cp-export-json">Coupon types JSON</label>
          <textarea id="cp-export-json" class="coupons-json-input" spellcheck="false" rows="16">${escapeHtml(initialJson)}</textarea>
          <div class="coupons-export-status" data-cp-export-status hidden></div>
        </div>
        <div data-cp-export-pane="bulk" hidden>
          <h2 class="coupons-dialog-title">Sales exclusion bulk change</h2>
          <p class="coupons-field-hint">Enter one name filter per line. Coupons in
            ${escapeHtml(couponMarketFilterLabel())}
            whose name contains any filter (case-insensitive) are listed below. Leave empty to list all coupons.</p>
          <label class="coupons-bulk-filters-label" for="cp-bulk-filters">Name filters</label>
          <textarea id="cp-bulk-filters" class="coupons-bulk-filters" spellcheck="false" rows="4" placeholder="black friday&#10;spring sale">${escapeHtml(state.overviewSearch.trim())}</textarea>
          <p class="coupons-field-hint coupons-bulk-count" data-cp-bulk-count role="status"></p>
          <div class="coupons-bulk-table-wrap">
            <table class="coupons-bulk-table" aria-label="Coupons matching name filters">
              <thead><tr>
                <th class="coupons-bulk-select-col"><input type="checkbox" data-cp-bulk-select-all aria-label="Select all matching coupons" /></th>
                <th scope="col">Coupon</th>
                <th scope="col" class="coupons-grid-col-market">Market</th>
                <th scope="col">Current sales exclusion</th>
                <th scope="col" class="coupons-bulk-target-heading">
                  <select data-cp-bulk-all aria-label="Set new sales exclusion for all matching coupons">
                    <option value="">Set all to…</option>
                    ${salesExclusionOptionsHtml('')}
                  </select>
                </th>
              </tr></thead>
              <tbody data-cp-bulk-rows></tbody>
            </table>
          </div>
          <div class="coupons-export-status" data-cp-bulk-status hidden></div>
        </div>
        <div data-cp-export-pane="preview" hidden>
          <h2 class="coupons-dialog-title">Import preview</h2>
          <p class="coupons-field-hint" data-cp-export-preview-lead></p>
          <div class="coupons-table-wrap coupons-overview-table-wrap pim-list-wrapper" data-cp-export-preview-table></div>
        </div>
      </div>
      <div class="coupons-dialog-actions">
        <button type="button" class="coupons-btn" data-cp-cancel>Cancel</button>
        <button type="button" class="coupons-btn" data-cp-export-back hidden>Back</button>
        <button type="button" class="coupons-btn" data-cp-export-preview hidden>Preview import</button>
        <button type="button" class="coupons-btn coupons-btn-primary" data-cp-export-save hidden>Download</button>
        <button type="button" class="coupons-btn coupons-btn-primary" data-cp-export-import hidden>Import</button>
      </div>
    </div>`;
  document.body.appendChild(dialog);

  const panes = {
    choice: dialog.querySelector('[data-cp-export-pane="choice"]'),
    json: dialog.querySelector('[data-cp-export-pane="json"]'),
    bulk: dialog.querySelector('[data-cp-export-pane="bulk"]'),
    preview: dialog.querySelector('[data-cp-export-pane="preview"]'),
  };
  const statusEls = {
    json: dialog.querySelector('[data-cp-export-status]'),
    bulk: dialog.querySelector('[data-cp-bulk-status]'),
  };
  const textarea = /** @type {HTMLTextAreaElement | null} */ (dialog.querySelector('#cp-export-json'));
  const filtersInput = /** @type {HTMLTextAreaElement | null} */ (dialog.querySelector('#cp-bulk-filters'));
  const bulkRows = dialog.querySelector('[data-cp-bulk-rows]');
  const bulkCount = dialog.querySelector('[data-cp-bulk-count]');
  const bulkSelectAll = /** @type {HTMLInputElement | null} */ (dialog.querySelector('[data-cp-bulk-select-all]'));
  const bulkAll = /** @type {HTMLSelectElement | null} */ (dialog.querySelector('[data-cp-bulk-all]'));
  const leadEl = dialog.querySelector('[data-cp-export-preview-lead]');
  const tableHost = dialog.querySelector('[data-cp-export-preview-table]');
  const btnCancel = dialog.querySelector('[data-cp-cancel]');
  const btnBack = dialog.querySelector('[data-cp-export-back]');
  const btnPreview = dialog.querySelector('[data-cp-export-preview]');
  const btnSave = dialog.querySelector('[data-cp-export-save]');
  const btnImport = dialog.querySelector('[data-cp-export-import]');

  /** @type {{ body: object, existed: boolean }[]} */
  let pendingImport = [];
  /** @type {'json' | 'bulk'} pane that feeds the preview */
  let source = 'json';
  /** @type {object[]} */
  let bulkMatches = [];
  /** Survives filter edits so selections are not lost while refining. */
  /** @type {Map<string, { checked: boolean, target: string }>} */
  const bulkSelections = new Map();

  const setStatus = (msg, tone = 'error', pane = source) => {
    const statusEl = statusEls[pane];
    if (!(statusEl instanceof HTMLElement)) return;
    if (!msg) {
      statusEl.hidden = true;
      statusEl.textContent = '';
      statusEl.classList.remove('coupons-export-status-error', 'coupons-export-status-ok');
      return;
    }
    statusEl.hidden = false;
    statusEl.textContent = msg;
    statusEl.classList.toggle('coupons-export-status-error', tone === 'error');
    statusEl.classList.toggle('coupons-export-status-ok', tone !== 'error');
  };

  const toggle = (el, show) => {
    if (show) el?.removeAttribute('hidden');
    else el?.setAttribute('hidden', '');
  };

  const showPane = (name) => {
    Object.entries(panes).forEach(([key, el]) => {
      if (el instanceof HTMLElement) el.hidden = key !== name;
    });
    toggle(btnBack, name !== 'choice');
    toggle(btnPreview, name === 'json' || name === 'bulk');
    toggle(btnSave, name === 'json');
    if (name !== 'preview') {
      toggle(btnImport, false);
      pendingImport = [];
    }
  };

  const updateBulkState = () => {
    const boxes = [...(bulkRows?.querySelectorAll('[data-cp-bulk-select]') || [])];
    const n = boxes.filter((b) => b.checked).length;
    if (bulkSelectAll) {
      bulkSelectAll.checked = boxes.length > 0 && n === boxes.length;
      bulkSelectAll.indeterminate = n > 0 && n < boxes.length;
      bulkSelectAll.disabled = !boxes.length;
    }
    if (bulkAll) bulkAll.disabled = !boxes.length;
    const changes = salesExclusionChangeBodies(bulkSelections).length;
    if (source === 'bulk' && btnPreview instanceof HTMLButtonElement) {
      btnPreview.disabled = !changes;
    }
    if (bulkCount) {
      const filtered = parseSalesExclusionFilters(filtersInput?.value).length > 0;
      const m = bulkMatches.length;
      const bits = [filtered
        ? `${m} coupon${m === 1 ? '' : 's'} match`
        : `Showing all ${m} coupon${m === 1 ? '' : 's'}`];
      if (changes) bits.push(`${changes} selected change${changes === 1 ? '' : 's'}`);
      bulkCount.textContent = `${bits.join(' · ')}.`;
    }
  };

  const renderBulkRows = () => {
    bulkMatches = couponsMatchingTitleFilters(parseSalesExclusionFilters(filtersInput?.value));
    if (bulkRows) {
      bulkRows.innerHTML = bulkMatches.length
        ? bulkMatches.map((row) => salesExclusionRowHtml(
          row,
          bulkSelections.get(couponIdFromRow(row)),
        )).join('')
        : '<tr><td colspan="5" class="coupons-empty-cell">No matching coupons.</td></tr>';
    }
    if (bulkAll) bulkAll.value = '';
    updateBulkState();
  };

  /** @param {HTMLTableRowElement} tr */
  const syncBulkRow = (tr, { autoCheck = false } = {}) => {
    const id = tr.dataset.cpBulkRow || '';
    const row = bulkMatches.find((r) => couponIdFromRow(r) === id);
    const select = /** @type {HTMLSelectElement | null} */ (tr.querySelector('[data-cp-bulk-target]'));
    const box = /** @type {HTMLInputElement | null} */ (tr.querySelector('[data-cp-bulk-select]'));
    if (!row || !select || !box) return;
    const current = couponSalesExclusionValue(row);
    const changed = select.value !== current;
    if (autoCheck) box.checked = changed;
    select.className = `coupons-bulk-target coupons-bulk-state-${select.value}`;
    tr.classList.toggle('coupons-bulk-row-changed', changed);
    bulkSelections.set(id, { checked: box.checked, target: select.value });
  };

  const showPreviewPane = (parsed) => {
    const {
      bodies, toAdd, toUpdate, skipped,
    } = parsed;
    const toAddSet = new Set(toAdd);
    const toUpdateSet = new Set(toUpdate);
    pendingImport = bodies
      .filter((body) => toAddSet.has(body) || toUpdateSet.has(body))
      .map((body) => ({ body, existed: toUpdateSet.has(body) }));
    showPane('preview');
    if (pendingImport.length) btnImport?.removeAttribute('hidden');
    else btnImport?.setAttribute('hidden', '');
    if (btnImport instanceof HTMLButtonElement) {
      btnImport.disabled = !pendingImport.length;
      const n = pendingImport.length;
      const bits = [];
      if (toAdd.length) bits.push(`${toAdd.length} new`);
      if (toUpdate.length) bits.push(`${toUpdate.length} update${toUpdate.length === 1 ? '' : 's'}`);
      const detail = bits.length ? ` (${bits.join(', ')})` : '';
      btnImport.textContent = n === 1 ? `Import 1 coupon${detail}` : `Import ${n} coupons${detail}`;
    }
    if (leadEl) leadEl.textContent = couponImportPreviewLead(toAdd, toUpdate, skipped);
    if (tableHost) {
      const body = bodies.length
        ? couponImportPreviewTableHtml(parsed)
        : '<tr><td colspan="12" class="coupons-empty-cell">No coupon programs in this JSON.</td></tr>';
      tableHost.innerHTML = `<table class="coupons-grid-table" aria-label="Imported coupon programs">
          <thead>${couponOverviewHeadHtml({ sortable: false, importPreview: true })}</thead>
          <tbody>${body}</tbody>
        </table>`;
      hydrateCouponOverviewProductListThumbs(tableHost, (couponId) => {
        const row = bodies.find((r) => couponIdFromRow(r) === couponId);
        return row ? couponCountryKeyForThumbLookup(row) : 'us';
      }).catch(() => {});
    }
  };

  const dismiss = () => {
    dialog.close();
    dialog.remove();
  };

  dialog.addEventListener('close', () => {
    unlockCouponsBodyScroll();
  }, { once: true });

  btnCancel?.addEventListener('click', dismiss);
  btnBack?.addEventListener('click', () => {
    const onPreview = panes.preview instanceof HTMLElement && !panes.preview.hidden;
    showPane(onPreview ? source : 'choice');
    if (onPreview && source === 'bulk') updateBulkState();
    if (btnPreview instanceof HTMLButtonElement && source === 'json') btnPreview.disabled = false;
    setStatus('');
  });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dismiss();
  });
  wireDialogEscapeDismiss(dialog, dismiss);

  dialog.querySelectorAll('[data-cp-export-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      source = btn.getAttribute('data-cp-export-mode') === 'bulk' ? 'bulk' : 'json';
      showPane(source);
      if (btnPreview instanceof HTMLButtonElement) btnPreview.disabled = false;
      if (source === 'bulk') {
        renderBulkRows();
        filtersInput?.focus();
      }
    });
  });

  filtersInput?.addEventListener('input', () => {
    setStatus('', 'error', 'bulk');
    renderBulkRows();
  });
  bulkRows?.addEventListener('change', (e) => {
    const { target } = e;
    const tr = target instanceof Element ? target.closest('tr[data-cp-bulk-row]') : null;
    if (!(tr instanceof HTMLTableRowElement)) return;
    const isSelect = target instanceof HTMLSelectElement;
    syncBulkRow(tr, { autoCheck: isSelect });
    if (isSelect && bulkAll) bulkAll.value = '';
    updateBulkState();
  });
  bulkAll?.addEventListener('change', () => {
    if (!bulkAll.value) return;
    bulkRows?.querySelectorAll('tr[data-cp-bulk-row]').forEach((tr) => {
      const select = tr.querySelector('[data-cp-bulk-target]');
      if (!(select instanceof HTMLSelectElement)) return;
      select.value = bulkAll.value;
      syncBulkRow(/** @type {HTMLTableRowElement} */ (tr), { autoCheck: true });
    });
    updateBulkState();
  });
  bulkSelectAll?.addEventListener('change', () => {
    bulkRows?.querySelectorAll('tr[data-cp-bulk-row]').forEach((tr) => {
      const box = tr.querySelector('[data-cp-bulk-select]');
      if (!(box instanceof HTMLInputElement)) return;
      box.checked = bulkSelectAll.checked;
      syncBulkRow(/** @type {HTMLTableRowElement} */ (tr));
    });
    updateBulkState();
  });

  btnSave?.addEventListener('click', () => {
    try {
      const filename = downloadCouponExportJson(textarea?.value ?? '');
      showToast(`Downloaded ${filename}`, 'success');
    } catch (err) {
      setStatus(err?.message || 'Could not download JSON');
      showToast(err?.message || 'Could not download JSON', 'error');
    }
  });

  btnPreview?.addEventListener('click', () => {
    if (source === 'bulk') {
      const bodies = salesExclusionChangeBodies(bulkSelections);
      if (!bodies.length) {
        setStatus('Select at least one coupon with a new sales exclusion setting.');
        return;
      }
      setStatus('');
      showPreviewPane({
        bodies, toAdd: [], toUpdate: bodies, skipped: [],
      });
      return;
    }
    try {
      const parsed = parseCouponImportJson(textarea?.value ?? '');
      setStatus('');
      showPreviewPane(parsed);
    } catch (err) {
      setStatus(err?.message || 'Import is not valid');
      showToast(err?.message || 'Import is not valid', 'error');
    }
  });

  btnImport?.addEventListener('click', async () => {
    if (!pendingImport.length) return;
    if (btnImport instanceof HTMLButtonElement) {
      btnImport.disabled = true;
      btnImport.textContent = 'Importing…';
    }
    try {
      const { ok, failed } = await applyImportedCouponTypes(pendingImport, (n, total) => {
        if (btnImport instanceof HTMLButtonElement) {
          btnImport.textContent = `Importing… (${n}/${total})`;
        }
      });
      const total = pendingImport.length;
      await refreshCouponList();
      render();
      if (failed.length) {
        showToast(`Imported ${ok.length} of ${total} — ${failed.length} failed.`, 'error');
        showPane(source);
        if (source === 'bulk') renderBulkRows();
        setStatus(failed.map((f) => `${f.id}: ${f.message}`).join('\n'));
      } else {
        const nNew = ok.filter((x) => x.action === 'create').length;
        const nUp = ok.filter((x) => x.action === 'update').length;
        const bits = [];
        if (nNew) bits.push(nNew === 1 ? 'created 1' : `created ${nNew}`);
        if (nUp) bits.push(nUp === 1 ? 'updated 1' : `updated ${nUp}`);
        showToast(bits.join(', ') || 'Imported', 'success');
        dismiss();
      }
    } catch (err) {
      showToast(err?.message || 'Import failed', 'error');
      if (btnImport instanceof HTMLButtonElement) {
        btnImport.disabled = false;
        btnImport.textContent = pendingImport.length === 1
          ? 'Import 1 coupon'
          : `Import ${pendingImport.length} coupons`;
      }
    }
  });

  showPane('choice');
  lockCouponsBodyScroll();
  dialog.showModal();
}

function openNewCouponDialog() {
  openDialog(
    'New coupon',
    couponFormHtml({ idReadonly: false }),
    async (dlg) => {
      if (dlg.dataset.cpSetupComplete !== 'true') {
        const setup = readNewCouponSetup(dlg);
        const previousType = dlg.dataset.cpCouponMode;
        if (dlg.dataset.cpDetailsVisited === 'true' && previousType !== setup.type) {
          if (previousType === 'productlist') clearCouponProductListFields(dlg);
          else clearCouponDiscountModeFields(dlg);
        }
        const setupName = dlg.querySelector('#cp-new-name')?.value?.trim() || '';
        const nameField = dlg.querySelector('#cp-form-name');
        if (nameField) nameField.value = setupName;
        dlg.querySelectorAll('input.cp-edit-country-cb').forEach((checkbox) => {
          if (checkbox instanceof HTMLInputElement) {
            const setupCheckbox = dlg.querySelector(`input.cp-new-country-cb[value="${checkbox.value}"]`);
            checkbox.checked = setupCheckbox instanceof HTMLInputElement && setupCheckbox.checked;
          }
        });
        setCouponFormMode(dlg, setup.type);
        setCouponIdentitySummary(dlg, setup.id);
        dlg.querySelector('[data-cp-setup-step]').hidden = true;
        dlg.querySelector('[data-cp-form-step]').hidden = false;
        dlg.dataset.cpSetupComplete = 'true';
        dlg.dataset.cpDetailsVisited = 'true';
        const submit = dlg.querySelector('[data-cp-submit]');
        if (submit) submit.textContent = 'Create coupon';
        return { keepOpen: true };
      }

      const body = readCouponBodyFromForm(dlg, { requireId: true });
      await couponsApiFetch('coupons/types', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      showToast('Coupon created', 'success');
      const m = couponMarketPrefixFromId(body.id);
      if (m) {
        state.marketFilter = m;
        try {
          sessionStorage.setItem(COUPON_MARKET_STORAGE_KEY, state.marketFilter);
        } catch {
          /* ignore */
        }
      }
      state.selectedCouponId = body.id;
      await refreshCouponList();
      render();
      await openCouponDetailModal();
      return null;
    },
    async (dlg) => {
      dlg.querySelector('#cp-form-apply-to-sale').checked = true;
      dlg.querySelector('#cp-form-stackable').checked = true;
      dlg.querySelector('#cp-form-manual').checked = true;
      setCouponFormMode(dlg, 'discount');
      mountCouponDetailsFields(dlg);
      dlg.dataset.cpFormMounted = 'true';
      const yearEl = dlg.querySelector('#cp-new-year');
      const slugEl = dlg.querySelector('#cp-new-slug');
      const nameEl = dlg.querySelector('#cp-new-name');
      const previewEl = dlg.querySelector('#cp-new-id-preview');
      const continueBtn = dlg.querySelector('[data-cp-submit]');
      const typeButtons = [...dlg.querySelectorAll('[data-cp-new-type]')];
      const typeState = dlg.querySelector('.cp-new-type-state');
      nameEl?.addEventListener('input', () => {
        if (slugEl) slugEl.value = slugifyCouponLabelSegment(nameEl.value.replace(/\s+/g, '-'));
        syncPreview();
      });
      slugEl?.addEventListener('input', () => {
        const normalized = slugifyCouponLabelSegment(slugEl.value);
        if (slugEl.value !== normalized) slugEl.value = normalized;
        syncPreview();
      });
      const syncPreview = () => {
        const selected = readCouponCountryCheckboxValues(dlg, 'input.cp-new-country-cb');
        const countries = COUPON_API_COUNTRIES.filter((country) => selected.includes(country));
        const countryPart = countries.length ? countries.join('-') : 'us';
        const year = yearEl?.value || String(new Date().getFullYear());
        const slug = slugifyCouponLabelSegment(slugEl?.value || '');
        if (previewEl) {
          previewEl.textContent = `${countryPart}-${year}-${slug || '…'}`;
        }
        if (continueBtn instanceof HTMLButtonElement) {
          continueBtn.disabled = !selected.length || !year || !slug || !typeState?.value;
        }
      };
      dlg.querySelectorAll('input.cp-new-country-cb').forEach((cb) => {
        if (cb instanceof HTMLInputElement) {
          cb.checked = ['us', 'ca', 'mx'].includes(state.marketFilter) && cb.value === state.marketFilter;
        }
      });
      if (!readCouponCountryCheckboxValues(dlg, 'input.cp-new-country-cb').length) {
        const us = dlg.querySelector('input.cp-new-country-cb[value="us"]');
        if (us instanceof HTMLInputElement) us.checked = true;
      }
      wireCouponCountryCheckboxGuards(dlg);
      [yearEl, slugEl].forEach((el) => {
        el?.addEventListener('input', syncPreview);
        el?.addEventListener('change', syncPreview);
      });
      dlg.querySelectorAll('input.cp-new-country-cb').forEach((cb) => {
        cb.addEventListener('change', syncPreview);
      });
      typeButtons.forEach((button) => {
        button.addEventListener('click', () => {
          typeButtons.forEach((option) => {
            option.setAttribute('aria-pressed', String(option === button));
          });
          if (typeState instanceof HTMLInputElement) {
            typeState.value = button.getAttribute('data-cp-new-type') || '';
          }
          syncPreview();
        });
      });
      dlg.querySelector('[data-cp-back-setup]')?.addEventListener('click', () => {
        const setupName = dlg.querySelector('#cp-new-name');
        const nameField = dlg.querySelector('#cp-form-name');
        if (setupName && nameField) setupName.value = nameField.value;
        dlg.querySelectorAll('input.cp-new-country-cb').forEach((checkbox) => {
          if (checkbox instanceof HTMLInputElement) {
            const editCheckbox = dlg.querySelector(`input.cp-edit-country-cb[value="${checkbox.value}"]`);
            checkbox.checked = editCheckbox instanceof HTMLInputElement && editCheckbox.checked;
          }
        });
        dlg.querySelector('[data-cp-setup-step]').hidden = false;
        dlg.querySelector('[data-cp-form-step]').hidden = true;
        dlg.dataset.cpSetupComplete = 'false';
        const submit = dlg.querySelector('[data-cp-submit]');
        if (submit) submit.textContent = 'Continue';
        syncPreview();
      });
      dlg.querySelectorAll('input.cp-edit-country-cb').forEach((checkbox) => {
        checkbox.addEventListener('change', () => {
          dlg.querySelectorAll('input.cp-edit-country-cb').forEach((editCheckbox) => {
            if (!(editCheckbox instanceof HTMLInputElement)) return;
            const selector = `input.cp-new-country-cb[value="${editCheckbox.value}"]`;
            const setupCheckbox = dlg.querySelector(selector);
            if (setupCheckbox instanceof HTMLInputElement) {
              setupCheckbox.checked = editCheckbox.checked;
            }
          });
          const setup = readNewCouponSetup(dlg);
          setCouponIdentitySummary(dlg, setup.id);
        });
      });
      if (continueBtn) continueBtn.textContent = 'Continue';
      syncPreview();
    },
    'coupons-dialog-wide coupons-dialog-editor',
  );
}

function openEditCouponDialog() {
  if (!state.couponDetail) return;
  if (state.detailFromListFallback) {
    showToast('Edit is unavailable: rules are from the list only because GET …/coupons/types/{id} failed for this id.', 'error');
    return;
  }
  const snap = { ...state.couponDetail };
  openDialog(
    'Edit coupon',
    couponFormHtml({ idReadonly: true }),
    async (dlg) => {
      const body = readCouponBodyFromForm(dlg, { requireId: false });
      await couponsApiFetch(
        `coupons/types/${encodeURIComponent(state.selectedCouponId)}`,
        { method: 'PUT', body: JSON.stringify(body) },
      );
      showToast('Coupon updated', 'success');
      await refreshSelection();
      afterCodesRefresh();
    },
    async (dlg) => {
      fillCouponForm(dlg, snap);
      setCouponIdentitySummary(dlg, String(snap.id || ''));
      setCouponFormMode(dlg, dlg.dataset.cpCouponMode);
      wireCouponCountryCheckboxGuards(dlg);
      dlg.querySelectorAll('input.cp-edit-country-cb').forEach((checkbox) => {
        checkbox.addEventListener('change', () => refreshCouponEditIdentityHeader(dlg));
      });
      mountCouponDetailsFields(dlg);
    },
    'coupons-dialog-wide coupons-dialog-editor',
  );
}

/**
 * @param {{ code?: string, expiresLocal?: string, usageLimit?: number,
 *   usesPerCustomer?: number }} [row]
 */
function couponAddCodesRowHtml(row = {}) {
  const code = escapeHtml(String(row.code ?? ''));
  const exp = escapeHtml(String(row.expiresLocal ?? ''));
  const lim = row.usageLimit != null && `${row.usageLimit}` !== ''
    ? escapeHtml(String(row.usageLimit))
    : '';
  const per = row.usesPerCustomer != null && `${row.usesPerCustomer}` !== ''
    ? escapeHtml(String(row.usesPerCustomer))
    : '';
  const rmBtn = '<button type="button" class="cp-add-codes-remove" data-cp-add-code-remove '
    + 'aria-label="Remove row">×</button>';
  return `<tr data-cp-add-code-line>
    <td class="cp-add-codes-col-del">${rmBtn}</td>
    <td class="cp-add-codes-num-col"><span class="cp-add-codes-num"></span></td>
    <td><input type="text" class="cp-add-codes-input cp-add-codes-input-code" data-cp-add-code-val `
    + `autocomplete="off" placeholder="Coupon code" value="${code}" /></td>
    <td><input type="datetime-local" class="cp-add-codes-input" data-cp-add-code-exp value="${exp}" /></td>
    <td><input type="number" class="cp-add-codes-input" data-cp-add-code-limit min="0" step="1" `
    + `placeholder="∞" value="${lim}" /></td>
    <td><input type="number" class="cp-add-codes-input" data-cp-add-code-per min="0" step="1" `
    + `placeholder="∞" value="${per}" /></td>
  </tr>`;
}

/** @param {HTMLDialogElement} dlg */
function refreshAddCodesLineIndices(dlg) {
  const lines = dlg.querySelectorAll('tr[data-cp-add-code-line]');
  lines.forEach((tr, i) => {
    const num = tr.querySelector('.cp-add-codes-num');
    if (num) num.textContent = String(i + 1);
    const rm = tr.querySelector('[data-cp-add-code-remove]');
    if (rm instanceof HTMLButtonElement) {
      rm.disabled = lines.length <= 1;
    }
  });
}

/**
 * Grid rows as import rows; `line` is the grid row number.
 * @param {HTMLDialogElement} dlg
 */
function readCouponCodeRowsFromAddGrid(dlg) {
  const lines = [...dlg.querySelectorAll('tr[data-cp-add-code-line]')];
  return lines.map((tr, i) => {
    const code = tr.querySelector('[data-cp-add-code-val]')?.value?.trim().toUpperCase() ?? '';
    const row = { line: i + 1, code };
    const expLocal = tr.querySelector('[data-cp-add-code-exp]')?.value ?? '';
    if (expLocal) {
      const iso = easternDatetimeLocalToIso(expLocal);
      if (iso) row.expiresAt = iso;
    }
    const lim = readOptionalInt(tr.querySelector('[data-cp-add-code-limit]')?.value ?? '');
    if (lim != null) row.usageLimit = lim;
    const upc = readOptionalInt(tr.querySelector('[data-cp-add-code-per]')?.value ?? '');
    if (upc != null) row.usesPerCustomer = upc;
    return row;
  }).filter((r) => r.code);
}

const ADD_CODES_SUBMIT_LABEL = 'Create codes';
const ADD_CODES_PREVIEW_SAMPLE = 10;
const ADD_CODES_PROBLEMS_SHOWN = 20;
const ADD_CODES_CONCURRENCY = 2;

const fmtCount = (n) => Number(n).toLocaleString('en-US');

function getAddCodesDialogControls(dlg) {
  return {
    submit: dlg.querySelector('[data-cp-submit]'),
    cancel: dlg.querySelector('[data-cp-cancel]'),
    status: dlg.querySelector('[data-cp-add-codes-status]'),
  };
}

/** @returns {ReturnType<typeof parseCouponCodeImport> | null} */
function addCodesImportState(dlg) {
  const text = dlg.querySelector('#cp-add-codes-tsv-paste')?.value ?? '';
  return text.trim() ? parseCouponCodeImport(text) : null;
}

function syncAddCodesSubmit(dlg, parsed) {
  const { submit } = getAddCodesDialogControls(dlg);
  if (!(submit instanceof HTMLButtonElement)) return;
  if (!parsed) {
    submit.disabled = false;
    submit.textContent = ADD_CODES_SUBMIT_LABEL;
    return;
  }
  const n = parsed.rows.length;
  submit.disabled = parsed.blocking.length > 0;
  submit.textContent = n ? `Import ${fmtCount(n)} code${n === 1 ? '' : 's'}` : 'Import codes';
}

function couponImportColumnHtml(col) {
  const reads = {
    code: 'Code',
    ignored: 'Ignored',
    empty: 'Ignored (empty)',
    unrecognized: 'Not recognized',
  };
  const readAs = col.field ? COUPON_IMPORT_FIELD_LABELS[col.field] : (reads[col.kind] || 'Ignored');
  const kinds = { date: 'dates', integer: 'whole numbers' };
  const values = col.values ? `${fmtCount(col.values)} ${kinds[col.kind] || 'values'}` : '—';
  const cls = col.kind === 'unrecognized' ? ' class="cp-import-bad"' : '';
  return `<tr${cls}><td>${escapeHtml(col.label)}</td><td>${escapeHtml(readAs)}</td><td>${escapeHtml(values)}</td></tr>`;
}

function couponImportSettingsHtml(parsed) {
  const settings = couponImportSettings(parsed.rows);
  const mapped = new Set(parsed.columns.map((c) => c.field).filter(Boolean));
  const items = ['expiresAt', 'usageLimit', 'usesPerCustomer'].map((f) => {
    const s = settings[f];
    const value = s.shared
      ? `${formatCouponImportValue(f, s.value)}${mapped.has(f) ? ' (all codes)' : ''}`
      : `varies (${fmtCount(s.distinct)} values)`;
    return `<li><span>${escapeHtml(COUPON_IMPORT_FIELD_LABELS[f])}:</span> <strong>${escapeHtml(value)}</strong></li>`;
  });
  return `<ul class="cp-import-settings">${items.join('')}</ul>`;
}

function renderAddCodesImportPreview(dlg, parsed) {
  const box = dlg.querySelector('[data-cp-import-preview]');
  if (!box) return;
  if (!parsed) {
    box.innerHTML = '';
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const { rows, problems, blocking } = parsed;
  const batches = Math.ceil(rows.length / COUPON_IMPORT_BATCH_SIZE);
  const headParts = [
    `<strong>${fmtCount(rows.length)}</strong> code${rows.length === 1 ? '' : 's'} to import into <strong>${escapeHtml(state.selectedCouponId)}</strong>`,
    problems.length ? `<strong>${fmtCount(problems.length)}</strong> row${problems.length === 1 ? '' : 's'} skipped` : '',
    batches > 1 ? `${fmtCount(batches)} requests` : '',
    parsed.header ? 'header row found' : 'no header row',
  ].filter(Boolean);
  const blockingHtml = blocking.length
    ? `<div class="cp-import-blocking" role="alert"><strong>Fix before importing:</strong><ul>${blocking.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul></div>`
    : '';
  const problemLines = problems.slice(0, ADD_CODES_PROBLEMS_SHOWN)
    .map((p) => `Line ${p.line}${p.code ? ` ${p.code}` : ''}: ${p.message}`);
  if (problems.length > ADD_CODES_PROBLEMS_SHOWN) {
    problemLines.push(`… and ${fmtCount(problems.length - ADD_CODES_PROBLEMS_SHOWN)} more (listed after the import)`);
  }
  const problemsHtml = problems.length
    ? `<p class="cp-import-subhead">Skipped rows</p><pre class="cp-import-pre">${escapeHtml(problemLines.join('\n'))}</pre>`
    : '';
  const sample = rows.slice(0, ADD_CODES_PREVIEW_SAMPLE).map((r) => `<tr>
      <td>${r.line}</td><td><code>${escapeHtml(r.code)}</code></td>
      <td>${escapeHtml(formatCouponImportValue('expiresAt', r.expiresAt))}</td>
      <td>${escapeHtml(formatCouponImportValue('usageLimit', r.usageLimit))}</td>
      <td>${escapeHtml(formatCouponImportValue('usesPerCustomer', r.usesPerCustomer))}</td>
    </tr>`).join('');
  const sampleHtml = rows.length
    ? `<p class="cp-import-subhead">First ${fmtCount(Math.min(rows.length, ADD_CODES_PREVIEW_SAMPLE))} of ${fmtCount(rows.length)}</p>
      <table class="coupons-data-table cp-import-table" aria-label="Sample codes">
        <thead><tr><th scope="col">Line</th><th scope="col">Code</th><th scope="col">Expires (ET)</th><th scope="col">Total use limit</th><th scope="col">Uses / customer</th></tr></thead>
        <tbody>${sample}</tbody>
      </table>`
    : '';
  const typed = readCouponCodeRowsFromAddGrid(dlg).length;
  const typedHtml = typed
    ? `<p class="cp-import-note">${fmtCount(typed)} code${typed === 1 ? '' : 's'} typed in the grid ${typed === 1 ? 'is' : 'are'} not sent while this box has text. Clear it to use the grid.</p>`
    : '';
  box.innerHTML = `
    <p class="cp-import-summary">${headParts.join(' · ')}</p>
    ${typedHtml}
    ${blockingHtml}
    <table class="coupons-data-table cp-import-table" aria-label="Columns">
      <thead><tr><th scope="col">Column</th><th scope="col">Read as</th><th scope="col">Values</th></tr></thead>
      <tbody>${parsed.columns.map(couponImportColumnHtml).join('')}</tbody>
    </table>
    ${rows.length ? couponImportSettingsHtml(parsed) : ''}
    ${problemsHtml}
    ${sampleHtml}`;
}

function refreshAddCodesImport(dlg) {
  const parsed = addCodesImportState(dlg);
  const grid = dlg.querySelector('[data-cp-add-codes-grid-section]');
  if (grid instanceof HTMLElement) grid.hidden = Boolean(parsed);
  renderAddCodesImportPreview(dlg, parsed);
  syncAddCodesSubmit(dlg, parsed);
  const { status } = getAddCodesDialogControls(dlg);
  if (parsed && status && !status.hidden) resetAddCodesStatus(dlg);
}

/** @param {HTMLDialogElement} dlg */
function wireAddCodesDialog(dlg) {
  const tbody = dlg.querySelector('#cp-add-codes-tbody');
  const ta = /** @type {HTMLTextAreaElement | null} */ (dlg.querySelector('#cp-add-codes-tsv-paste'));
  const details = dlg.querySelector('.cp-add-codes-tsv-import');
  dlg.querySelector('[data-cp-add-code-row-add]')?.addEventListener('click', () => {
    if (!tbody) return;
    tbody.insertAdjacentHTML('beforeend', couponAddCodesRowHtml({}));
    refreshAddCodesLineIndices(dlg);
  });
  tbody?.addEventListener('click', (e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    if (!t.closest('[data-cp-add-code-remove]')) return;
    const line = t.closest('tr[data-cp-add-code-line]');
    const all = tbody?.querySelectorAll('tr[data-cp-add-code-line]') ?? [];
    if (!line || all.length <= 1) return;
    line.remove();
    refreshAddCodesLineIndices(dlg);
  });
  // A multi-line paste into the grid goes to the spreadsheet import instead.
  tbody?.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (!ta || !/[\r\n]./.test(text.trim())) return;
    e.preventDefault();
    ta.value = text;
    if (details instanceof HTMLDetailsElement) details.open = true;
    refreshAddCodesImport(dlg);
  });
  let timer;
  ta?.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => refreshAddCodesImport(dlg), 200);
  });
  const file = /** @type {HTMLInputElement | null} */ (dlg.querySelector('[data-cp-add-codes-file]'));
  file?.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f || !ta) return;
    ta.value = decodeCouponImportFile(await f.arrayBuffer());
    file.value = '';
    refreshAddCodesImport(dlg);
  });
  dlg.querySelector('[data-cp-add-codes-tsv-clear]')?.addEventListener('click', () => {
    if (ta) ta.value = '';
    refreshAddCodesImport(dlg);
  });
  dlg.addEventListener('click', async (e) => {
    const btn = /** @type {HTMLElement} */ (e.target).closest('[data-cp-add-codes-copy]');
    if (!btn) return;
    const text = dlg.querySelector('[data-cp-add-codes-failures]')?.textContent ?? '';
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied failed rows', 'success');
    } catch {
      showToast('Copy failed; select the rows and copy them instead', 'error');
    }
  });
  refreshAddCodesLineIndices(dlg);
}

function clearAddCodesRowErrors(dlg) {
  dlg.querySelectorAll('tr[data-cp-add-code-line]').forEach((tr) => {
    tr.removeAttribute('data-cp-add-code-failed');
    tr.removeAttribute('title');
  });
}

function markAddCodesRowErrors(dlg, fails) {
  const byCode = new Map(fails.map((f) => [f.code, f.message]));
  dlg.querySelectorAll('tr[data-cp-add-code-line]').forEach((tr) => {
    const code = tr.querySelector('[data-cp-add-code-val]')?.value?.trim().toUpperCase() ?? '';
    const msg = byCode.get(code);
    if (msg) {
      tr.setAttribute('data-cp-add-code-failed', '1');
      tr.setAttribute('title', msg);
    }
  });
}

function setAddCodesProgress(dlg, { current, total }) {
  const { submit, cancel, status } = getAddCodesDialogControls(dlg);
  if (submit instanceof HTMLButtonElement) {
    submit.disabled = true;
    submit.textContent = `Creating… (${fmtCount(current)}/${fmtCount(total)})`;
  }
  if (cancel instanceof HTMLButtonElement) cancel.disabled = true;
  if (status) {
    status.hidden = false;
    status.className = 'cp-add-codes-status cp-add-codes-status-progress';
    status.textContent = `Creating codes… ${fmtCount(current)} of ${fmtCount(total)} sent.`;
  }
}

function couponImportSummaryText({ created, existed, failed }) {
  return [
    `${fmtCount(created)} created`,
    existed ? `${fmtCount(existed)} existed (skipped)` : '',
    `${fmtCount(failed.length)} failed`,
  ].filter(Boolean).join(' · ');
}

function showAddCodesResult(dlg, summary) {
  const { submit, cancel, status } = getAddCodesDialogControls(dlg);
  if (cancel instanceof HTMLButtonElement) {
    cancel.disabled = false;
    cancel.textContent = 'Close';
  }
  if (submit instanceof HTMLButtonElement) {
    submit.disabled = false;
    submit.textContent = ADD_CODES_SUBMIT_LABEL;
  }
  if (!status) return;
  status.hidden = false;
  status.className = 'cp-add-codes-status cp-add-codes-status-error';
  status.innerHTML = `
    <div class="cp-add-codes-status-head">
      <p class="cp-add-codes-status-headline">${escapeHtml(couponImportSummaryText(summary))}</p>
      <button type="button" class="coupons-btn" data-cp-add-codes-copy>Copy failed rows</button>
    </div>
    <pre class="cp-import-pre" data-cp-add-codes-failures>${escapeHtml(couponImportFailuresTsv(summary.failed))}</pre>`;
}

function resetAddCodesStatus(dlg) {
  const { cancel, status } = getAddCodesDialogControls(dlg);
  if (cancel instanceof HTMLButtonElement) {
    cancel.disabled = false;
    cancel.textContent = 'Cancel';
  }
  if (status) {
    status.hidden = true;
    status.innerHTML = '';
    status.className = 'cp-add-codes-status';
  }
  clearAddCodesRowErrors(dlg);
}

function mountAddCodesDialogStatus(dlg) {
  const actions = dlg.querySelector('.coupons-dialog-actions');
  if (!actions || actions.querySelector('[data-cp-add-codes-status]')) return;
  actions.classList.add('cp-add-codes-actions');
  const status = document.createElement('div');
  status.className = 'cp-add-codes-status';
  status.setAttribute('data-cp-add-codes-status', '');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.hidden = true;
  actions.insertBefore(status, actions.firstChild);
}

const COUPON_IMPORT_UNSUPPORTED = 'The API did not return per-code results. It may not support importing codes yet; nothing else was sent.';
const COUPON_IMPORT_BAD_RESPONSE = 'The API returned an unexpected response for this batch.';

/**
 * Send rows in batches: the first alone (an API without import support would create a
 * random code instead), then the rest with bounded concurrency.
 * @param {string} typeId
 * @param {Array<{ line: number, code: string }>} rows
 * @param {(done: number) => void} onProgress codes sent so far
 */
async function sendCouponCodeImport(typeId, rows, onProgress) {
  const batches = planCouponCodeImport(typeId, rows);
  const outcomes = batches.map((b) => ({ rows: b.rows }));
  if (!batches.length) return outcomes;
  let sent = 0;
  const send = async (i) => {
    const badResponse = i === 0 ? COUPON_IMPORT_UNSUPPORTED : COUPON_IMPORT_BAD_RESPONSE;
    const resp = await couponsApiFetch('coupons/batch', {
      method: 'POST',
      body: JSON.stringify(batches[i].body),
    });
    const data = await resp.json().catch(() => null);
    if (!Array.isArray(data?.results) || data.results.length !== batches[i].rows.length) {
      throw new Error(badResponse);
    }
    outcomes[i].results = data.results;
    sent += batches[i].rows.length;
    onProgress(sent);
  };
  try {
    await send(0);
  } catch (err) {
    const error = err?.message || String(err);
    outcomes.forEach((o) => { o.error = error; });
    return outcomes;
  }
  const rest = batches.slice(1).map((_, i) => i + 1);
  const results = await mapWithConcurrency(rest, ADD_CODES_CONCURRENCY, send);
  results.forEach(({ item, ok, error }) => {
    if (!ok) outcomes[item].error = error?.message || String(error);
  });
  return outcomes;
}

function openAddCodesDialog() {
  if (!state.selectedCouponId) return;
  const idEsc = escapeHtml(state.selectedCouponId);
  const intro = `<p class="coupons-page-lead" style="margin-bottom:10px">Create codes for <strong>${idEsc}</strong>: `
    + 'type them in the grid, or paste or choose a spreadsheet under '
    + '<strong>Import from spreadsheet</strong>. Existing codes are skipped, never changed.</p>';
  const tsvHint = '<p class="coupons-field-hint" style="margin-top:8px">One code per line, or columns '
    + 'separated by tabs or commas: <strong>Code</strong> first, then any of <strong>Expires</strong> '
    + '(US Eastern; a date alone means the end of that day), <strong>Total use limit</strong> and '
    + '<strong>Uses per customer</strong>. Without a header row, dates are read as the expiry and '
    + 'numbers as the total use limit, then uses per customer. Empty cells mean no expiry or unlimited.</p>';
  const inner = `${intro}
    <div class="cp-add-codes-lines-wrap" data-cp-add-codes-grid-section>
      <div class="cp-add-codes-lines-header">
        <h3 class="cp-add-codes-lines-title">Codes to create</h3>
        <button type="button" class="coupons-btn" data-cp-add-code-row-add>Add row</button>
      </div>
      <div class="cp-add-codes-lines-scroll">
        <table class="coupons-data-table cp-add-codes-grid" aria-label="Codes to create">
          <thead>
            <tr>
              <th scope="col" class="cp-add-codes-col-del"><span class="pim-sr-only">Remove</span></th>
              <th scope="col" class="cp-add-codes-num-col">#</th>
              <th scope="col">Code</th>
              <th scope="col">Expires (ET)</th>
              <th scope="col">Usage limit</th>
              <th scope="col">Uses / customer</th>
            </tr>
          </thead>
          <tbody id="cp-add-codes-tbody">${couponAddCodesRowHtml({})}</tbody>
        </table>
      </div>
    </div>
    <details class="cp-add-codes-tsv-import">
      <summary>Import from spreadsheet</summary>
      ${tsvHint}
      <textarea id="cp-add-codes-tsv-paste" class="cp-add-codes-tsv-textarea" rows="7" spellcheck="false" placeholder="SAVE20&#10;SAVE21&#10;or: SAVE22&#9;12/31/2026&#9;1"></textarea>
      <div class="cp-add-codes-tsv-actions">
        <label class="coupons-btn cp-add-codes-file">Choose file…<input type="file" accept=".tsv,.csv,.txt,text/plain,text/csv,text/tab-separated-values" data-cp-add-codes-file hidden /></label>
        <button type="button" class="coupons-btn" data-cp-add-codes-tsv-clear>Clear</button>
      </div>
      <div class="cp-import-preview" data-cp-import-preview hidden></div>
    </details>`;
  openDialog(
    'Add new codes...',
    inner,
    async (dlg) => {
      const typeId = state.selectedCouponId;
      const parsed = addCodesImportState(dlg);
      if (parsed?.blocking.length) throw new Error(parsed.blocking[0]);
      const gridRows = parsed ? [] : readCouponCodeRowsFromAddGrid(dlg);
      const gridProblems = gridRows
        .map((r) => ({
          line: r.line,
          code: r.code,
          message: couponImportZeroLimit(r),
          values: Object.fromEntries(['expiresAt', 'usageLimit', 'usesPerCustomer']
            .filter((f) => r[f] !== undefined).map((f) => [f, String(r[f])])),
        }))
        .filter((p) => p.message);
      const rows = parsed
        ? parsed.rows
        : gridRows.filter((r) => !couponImportZeroLimit(r));
      const problems = parsed ? parsed.problems : gridProblems;
      if (!rows.length && !problems.length) throw new Error('Add at least one code.');
      resetAddCodesStatus(dlg);
      setAddCodesProgress(dlg, { current: 0, total: rows.length });
      const outcomes = await sendCouponCodeImport(typeId, rows, (sent) => {
        setAddCodesProgress(dlg, { current: sent, total: rows.length });
      });
      const summary = summarizeCouponCodeImport(typeId, outcomes, problems);
      if (summary.created || summary.existed) {
        try {
          await fetchCodesForCoupon();
          afterCodesRefresh();
        } catch (err) {
          console.warn('[commerce-admin/coupons] codes refresh failed', err?.message || err);
        }
      }
      if (!summary.failed.length) {
        showToast(couponImportSummaryText(summary), 'success');
        return undefined;
      }
      console.warn('[commerce-admin/coupons] create codes partial failure', summary.failed.slice(0, 20));
      if (parsed) {
        const ta = dlg.querySelector('#cp-add-codes-tsv-paste');
        if (ta) ta.value = '';
        renderAddCodesImportPreview(dlg, null);
        syncAddCodesSubmit(dlg, null);
        const grid = dlg.querySelector('[data-cp-add-codes-grid-section]');
        if (grid instanceof HTMLElement) grid.hidden = false;
      } else {
        markAddCodesRowErrors(dlg, summary.failed);
      }
      showAddCodesResult(dlg, summary);
      showToast(couponImportSummaryText(summary), 'error');
      return { keepOpen: true };
    },
    async (dlg) => {
      wireAddCodesDialog(dlg);
      mountAddCodesDialogStatus(dlg);
    },
    'coupons-dialog-wide',
    ADD_CODES_SUBMIT_LABEL,
  );
}

/**
 * Edit dialog for a single coupon code: active flag, expiry, usage limits, and
 * optional per-code discount override. Loads with GET and saves with PUT …/coupons/{code}.
 * @param {string|object} raw code entry as returned by the codes list API
 */
async function openEditCodeDialog(raw) {
  const codeStr = pickCouponCodeString(raw);
  if (!codeStr) return;
  const selectedTypeId = state.selectedCouponId;
  const query = new URLSearchParams({ _code: String(Date.now()) });
  const response = await couponsApiFetch(`coupons/${encodeURIComponent(codeStr)}?${query}`, {
    method: 'GET',
    cache: 'no-store',
  });
  const entry = await response.json();
  if (!entry || typeof entry !== 'object' || entry.code !== codeStr) {
    throw new Error('The server returned invalid coupon code settings. The editor could not be opened.');
  }
  const typeId = String(entry.typeId ?? entry.type_id ?? entry.type ?? selectedTypeId ?? '');
  const active = entry.active !== false && entry.active !== 'false';
  const { used, limit } = pickCouponUsageParts(entry);
  const usedNum = Number(used);
  const usedLabel = Number.isFinite(usedNum) ? String(usedNum) : '0';
  const expIso = pickCouponExpires(entry);
  const expLocal = expIso ? isoToEasternDatetimeLocal(expIso) : '';
  const perCust = pickCouponUsesPerCustomer(entry);
  const override = pickCouponDiscountOverride(entry);
  const inner = `
    <p class="coupons-page-lead" style="margin-bottom:10px">Update <strong><code>${escapeHtml(codeStr)}</code></strong> for <strong>${escapeHtml(typeId)}</strong> (<code>PUT …/coupons/{code}</code>). Redeemed so far: <strong>${escapeHtml(usedLabel)}</strong>.</p>
    <div class="coupons-form-grid">
      <div class="coupons-field coupons-field-full">
        <label for="cp-ec-active">Status</label>
        <select id="cp-ec-active">
          <option value="true"${active ? ' selected' : ''}>Active</option>
          <option value="false"${active ? '' : ' selected'}>Inactive</option>
        </select>
      </div>
      <div class="coupons-field">
        <label for="cp-ec-exp">Expires (ET)</label>
        <input type="datetime-local" id="cp-ec-exp" value="${escapeHtml(expLocal)}" />
      </div>
      <div class="coupons-field">
        <label for="cp-ec-limit">Total use limit</label>
        <input type="number" id="cp-ec-limit" min="0" step="1" placeholder="empty = unlimited" value="${limit != null ? escapeHtml(String(limit)) : ''}" />
      </div>
      <div class="coupons-field">
        <label for="cp-ec-per-cust">Uses per customer</label>
        <input type="number" id="cp-ec-per-cust" min="0" step="1" placeholder="empty = unlimited" value="${perCust != null ? escapeHtml(String(perCust)) : ''}" />
      </div>
      <div class="coupons-field coupons-field-full">
        <p class="coupons-field-hint" style="margin:0">Empty expiry/limit fields mean never expires / unlimited.</p>
      </div>
      <div class="coupons-field coupons-field-full">
        <label class="coupons-checkbox-row"><input type="checkbox" id="cp-ec-override"${override ? ' checked' : ''} /> Different discount than the coupon default (override)</label>
      </div>
      <div class="coupons-field" id="cp-ec-ov-type-wrap" style="display:none">
        <label for="cp-ec-ov-type">Override style</label>
        <select id="cp-ec-ov-type"><option value="percentage">Percentage</option><option value="fixed">Fixed $</option></select>
      </div>
      <div class="coupons-field" id="cp-ec-ov-val-wrap" style="display:none">
        <label for="cp-ec-ov-val">Override value</label>
        <input type="number" id="cp-ec-ov-val" min="0" step="any" value="${override != null && Number.isFinite(override.discountValue) ? escapeHtml(String(override.discountValue)) : ''}" />
      </div>
    </div>`;
  await openDialog(
    `Edit code ${codeStr}`,
    inner,
    async (dlg) => {
      const body = {
        code: codeStr,
        typeId,
        active: dlg.querySelector('#cp-ec-active').value === 'true',
      };
      const expLocalVal = dlg.querySelector('#cp-ec-exp')?.value;
      if (expLocalVal) {
        const iso = easternDatetimeLocalToIso(expLocalVal);
        if (iso) body.expiresAt = iso;
      }
      const lim = readOptionalInt(dlg.querySelector('#cp-ec-limit')?.value);
      if (lim != null) body.usageLimit = lim;
      const upc = readOptionalInt(dlg.querySelector('#cp-ec-per-cust')?.value);
      if (upc != null) body.usesPerCustomer = upc;
      if (dlg.querySelector('#cp-ec-override')?.checked) {
        const dt = dlg.querySelector('#cp-ec-ov-type')?.value || 'percentage';
        const dv = Number(dlg.querySelector('#cp-ec-ov-val')?.value);
        if (!Number.isFinite(dv)) throw new Error('Override value required when override is checked');
        body.discountOverride = { discountType: dt, discountValue: dv };
      }
      const resp = await couponsApiFetch(`coupons/${encodeURIComponent(codeStr)}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      });
      const saved = await resp.json();
      if (!saved || typeof saved !== 'object' || saved.code !== codeStr) {
        throw new Error('The server returned an invalid updated code. Refresh the codes list to confirm the saved values.');
      }
      if (state.selectedCouponId === typeId) {
        state.codes = state.codes.map((code) => (pickCouponCodeString(code) === codeStr
          ? { ...normalizeCouponCodeEntry(code), ...saved }
          : code));
        afterCodesRefresh();
      }
      showToast('Code updated', 'success');
    },
    (dlg) => {
      const cb = dlg.querySelector('#cp-ec-override');
      const tw = dlg.querySelector('#cp-ec-ov-type-wrap');
      const vw = dlg.querySelector('#cp-ec-ov-val-wrap');
      const typeSel = dlg.querySelector('#cp-ec-ov-type');
      if (typeSel instanceof HTMLSelectElement && override) typeSel.value = override.discountType;
      const sync = () => {
        const on = !!cb?.checked;
        if (tw) tw.style.display = on ? '' : 'none';
        if (vw) vw.style.display = on ? '' : 'none';
      };
      cb?.addEventListener('change', sync);
      sync();
    },
  );
}

const GENERATED_CODES_SHOWN = 1000;
const GENERATE_SUBMIT_LABEL = 'Generate codes';

/**
 * Lists generated codes so they can be copied or saved.
 * @param {string} typeId
 * @param {string[]} codes
 * @param {string} [warning] shown when some batches failed
 */
function openGeneratedCodesDialog(typeId, codes, warning = '') {
  const n = fmtCount(codes.length);
  const plural = codes.length === 1 ? '' : 's';
  const truncated = codes.length > GENERATED_CODES_SHOWN;
  const shown = truncated ? codes.slice(0, GENERATED_CODES_SHOWN) : codes;
  const inner = `
    <p class="coupons-page-lead">Created <strong>${n}</strong> code${plural} for <strong>${escapeHtml(typeId)}</strong>. Copy them or download them as a CSV file.</p>
    ${warning ? `<p class="cp-add-codes-status cp-add-codes-status-error" data-cp-generated-warning>${escapeHtml(warning)}</p>` : ''}
    <div class="cp-generated-codes-actions">
      <button type="button" class="coupons-btn" data-cp-generated-copy>Copy codes</button>
      <button type="button" class="coupons-btn" data-cp-generated-download>Download CSV</button>
    </div>
    ${truncated ? `<p class="coupons-field-hint" data-cp-generated-truncated>Showing the first ${fmtCount(GENERATED_CODES_SHOWN)} of ${n} codes. Copy and Download CSV include all ${n}.</p>` : ''}
    <pre class="cp-import-pre cp-generated-codes" data-cp-generated-codes>${escapeHtml(shown.join('\n'))}</pre>`;
  openDialog(
    `Generated ${n} code${plural}`,
    inner,
    async () => undefined,
    (dlg) => {
      const cancel = dlg.querySelector('[data-cp-cancel]');
      if (cancel instanceof HTMLElement) cancel.hidden = true;
      dlg.querySelector('[data-cp-generated-copy]')?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(codes.join('\n'));
          showToast(`Copied ${n} code${plural}`, 'success');
        } catch {
          showToast('Copy failed; download the CSV instead', 'error');
        }
      });
      dlg.querySelector('[data-cp-generated-download]')?.addEventListener('click', () => {
        const filename = downloadCouponCodesCsv(typeId, codes);
        showToast(`Saved ${filename}`, 'success');
      });
    },
    'coupons-dialog-wide',
    'Done',
  );
}

/** @returns {string} why the count can't be generated, or '' */
function batchCountError(raw) {
  const count = Number(raw);
  if (String(raw ?? '').trim() === '' || !Number.isInteger(count) || count < 1 || count > COUPON_GENERATE_MAX) {
    return `Count must be a whole number between 1 and ${fmtCount(COUPON_GENERATE_MAX)}`;
  }
  return '';
}

/**
 * Generate codes in API-sized batches: the first alone (so a bad request fails once),
 * then the rest with bounded concurrency, stopping after the first failure.
 * @param {object} body batch request without `count`
 * @param {number} count
 * @param {(done: number) => void} onProgress codes generated so far
 * @returns {Promise<{ codes: string[], error: string }>}
 */
async function generateCouponCodes(body, count, onProgress) {
  const counts = planCouponCodeGeneration(count);
  const perBatch = counts.map(() => []);
  let done = 0;
  let error = '';
  const send = async (i) => {
    if (error) return;
    const resp = await couponsApiFetch('coupons/batch', {
      method: 'POST',
      body: JSON.stringify({ ...body, count: counts[i] }),
    });
    const data = await resp.json().catch(() => null);
    const codes = Array.isArray(data?.codes) ? data.codes.map(String) : [];
    perBatch[i] = codes;
    done += codes.length;
    onProgress(done);
    if (codes.length < counts[i]) {
      throw new Error(`The API returned ${fmtCount(codes.length)} of ${fmtCount(counts[i])} codes for a batch.`);
    }
  };
  const run = (items) => mapWithConcurrency(items, ADD_CODES_CONCURRENCY, async (i) => {
    try {
      await send(i);
    } catch (err) {
      error ||= err?.message || String(err);
    }
  });
  await run([0]);
  if (!error) await run(counts.slice(1).map((_, i) => i + 1));
  return { codes: perBatch.flat(), error };
}

function syncBatchSubmit(dlg) {
  const submit = dlg.querySelector('[data-cp-submit]');
  const hint = dlg.querySelector('[data-cp-b-count-error]');
  const msg = batchCountError(dlg.querySelector('#cp-b-count')?.value);
  if (submit instanceof HTMLButtonElement && !dlg.hasAttribute('data-cp-generating')) submit.disabled = Boolean(msg);
  if (hint instanceof HTMLElement) {
    hint.hidden = !msg;
    hint.textContent = msg;
  }
}

function setBatchGenerating(dlg, progress) {
  const submit = dlg.querySelector('[data-cp-submit]');
  const cancel = dlg.querySelector('[data-cp-cancel]');
  if (progress) dlg.setAttribute('data-cp-generating', '');
  else dlg.removeAttribute('data-cp-generating');
  if (cancel instanceof HTMLButtonElement) cancel.disabled = Boolean(progress);
  if (submit instanceof HTMLButtonElement) {
    submit.disabled = Boolean(progress);
    submit.textContent = progress
      ? `Generating… (${fmtCount(progress.done)}/${fmtCount(progress.total)})`
      : GENERATE_SUBMIT_LABEL;
  }
  if (!progress) syncBatchSubmit(dlg);
}

function openBatchDialog() {
  if (!state.selectedCouponId) return;
  openDialog(
    'Generate batch of codes',
    `<p class="coupons-page-lead" style="margin-bottom:10px">Creates many unique codes for <strong>${escapeHtml(state.selectedCouponId)}</strong> (<code>POST …/coupons/batch</code>).</p>
     <div class="coupons-form-grid">
       <div class="coupons-field">
         <label for="cp-b-count">How many codes</label>
         <input type="number" id="cp-b-count" min="1" max="${COUPON_GENERATE_MAX}" step="1" value="50" required />
         <p class="coupons-field-hint" data-cp-b-count-error hidden></p>
       </div>
       <div class="coupons-field">
         <label for="cp-b-prefix">Prefix</label>
         <input type="text" id="cp-b-prefix" placeholder="AFF" maxlength="32" required />
       </div>
       <div class="coupons-field">
         <label for="cp-b-exp">Expires (ET)</label>
         <input type="datetime-local" id="cp-b-exp" />
       </div>
       <div class="coupons-field">
         <label for="cp-b-limit">Total uses per code</label>
         <input type="number" id="cp-b-limit" min="0" step="1" placeholder="empty = unlimited" />
       </div>
       <div class="coupons-field">
         <label for="cp-b-per-cust">Uses per customer</label>
         <input type="number" id="cp-b-per-cust" min="0" step="1" placeholder="empty = unlimited" />
       </div>
       <div class="coupons-field coupons-field-full">
         <label class="coupons-checkbox-row"><input type="checkbox" id="cp-b-override" /> Different discount than the coupon default (override)</label>
       </div>
       <div class="coupons-field" id="cp-b-ov-type-wrap" style="display:none">
         <label for="cp-b-ov-type">Override style</label>
         <select id="cp-b-ov-type"><option value="percentage">Percentage</option><option value="fixed">Fixed $</option></select>
       </div>
       <div class="coupons-field" id="cp-b-ov-val-wrap" style="display:none">
         <label for="cp-b-ov-val">Override value</label>
         <input type="number" id="cp-b-ov-val" min="0" step="any" />
       </div>
     </div>`,
    async (dlg) => {
      const rawCount = dlg.querySelector('#cp-b-count')?.value;
      const prefix = dlg.querySelector('#cp-b-prefix')?.value?.trim();
      const countError = batchCountError(rawCount);
      if (countError) throw new Error(countError);
      if (!prefix) throw new Error('Prefix is required');
      const count = Number(rawCount);
      const body = {
        typeId: state.selectedCouponId,
        prefix,
      };
      const expLocal = dlg.querySelector('#cp-b-exp')?.value;
      if (expLocal) {
        const iso = easternDatetimeLocalToIso(expLocal);
        if (iso) body.expiresAt = iso;
      }
      const lim = readOptionalInt(dlg.querySelector('#cp-b-limit')?.value);
      if (lim != null) body.usageLimit = lim;
      const upc = readOptionalInt(dlg.querySelector('#cp-b-per-cust')?.value);
      if (upc != null) body.usesPerCustomer = upc;
      if (dlg.querySelector('#cp-b-override')?.checked) {
        const dt = dlg.querySelector('#cp-b-ov-type')?.value || 'percentage';
        const dv = Number(dlg.querySelector('#cp-b-ov-val')?.value);
        if (!Number.isFinite(dv)) throw new Error('Override value required when override is checked');
        body.discountOverride = { discountType: dt, discountValue: dv };
      }
      setBatchGenerating(dlg, { done: 0, total: count });
      let result;
      try {
        result = await generateCouponCodes(body, count, (done) => {
          setBatchGenerating(dlg, { done, total: count });
        });
      } finally {
        setBatchGenerating(dlg, null);
      }
      const { codes, error } = result;
      if (!codes.length) throw new Error(error || 'No codes were generated');
      try {
        await fetchCodesForCoupon();
        afterCodesRefresh();
      } catch (err) {
        console.warn('[commerce-admin/coupons] codes refresh failed', err?.message || err);
      }
      let warning = '';
      if (error) {
        console.warn('[commerce-admin/coupons] generate codes stopped early', error);
        warning = `Generated ${fmtCount(codes.length)} of ${fmtCount(count)} requested codes, then stopped: ${error}`;
        showToast(warning, 'error');
      }
      openGeneratedCodesDialog(body.typeId, codes, warning);
    },
    (dlg) => {
      const cb = dlg.querySelector('#cp-b-override');
      const tw = dlg.querySelector('#cp-b-ov-type-wrap');
      const vw = dlg.querySelector('#cp-b-ov-val-wrap');
      const sync = () => {
        const on = !!cb?.checked;
        if (tw) tw.style.display = on ? '' : 'none';
        if (vw) vw.style.display = on ? '' : 'none';
      };
      cb?.addEventListener('change', sync);
      sync();
      dlg.querySelector('#cp-b-count')?.addEventListener('input', () => syncBatchSubmit(dlg));
      syncBatchSubmit(dlg);
    },
    'coupons-dialog-wide',
    GENERATE_SUBMIT_LABEL,
  );
}

async function init() {
  const mount = document.getElementById('coupons-mount');
  if (!mount) return;
  console.log('[commerce-admin] coupons init start (before waitForCommerceAuthReady)');
  const authed = await waitForCommerceAuthReady(PB_ORG, PB_SITE);
  if (!authed) {
    setError('Sign-in did not finish before the wait timed out. Reload the page and complete sign-in.');
    mount.innerHTML = '<p class="coupons-empty">Reload the page after signing in.</p>';
    return;
  }
  const a = getAuthState(PB_ORG, PB_SITE);
  const roles = Array.isArray(a?.roles) ? a.roles.join(',') : String(a?.roles ?? '');
  const htmlOk = document.documentElement.classList.contains('commerce-admin-auth-ok');
  console.log(`[commerce-admin] coupons init after wait apiEnv=${getApiEnvironment()} hasToken=${Boolean(a?.token)} htmlAuthOk=${htmlOk} roles=${roles}`);
  try {
    try {
      const saved = sessionStorage.getItem(COUPON_MARKET_STORAGE_KEY);
      if (saved === 'all' || saved === 'us' || saved === 'ca' || saved === 'mx') {
        state.marketFilter = /** @type {typeof state.marketFilter} */ (saved);
      }
    } catch {
      /* sessionStorage unavailable */
    }
    applyCouponsListUrlToState();
    await refreshCouponList();
    render();
    await applyCouponDetailFromUrl();
    window.addEventListener('popstate', () => {
      couponsListUrlSyncMuted = true;
      window.clearTimeout(couponsListUrlTimer);
      applyCouponsListUrlToState();
      render();
      applyCouponDetailFromUrl().finally(() => {
        couponsListUrlSyncMuted = false;
      });
    });
  } catch (err) {
    console.warn('[commerce-admin/coupons] initial load failed', { message: err?.message || String(err) });
    setError(err.message || 'Failed to load coupons');
    mount.innerHTML = '<p class="coupons-empty">Fix the error above or confirm your token includes <code>coupons:read</code>, then reload.</p>';
  }
}

init();
