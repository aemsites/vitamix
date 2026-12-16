/**
 * Coupon code import: parse a spreadsheet paste, plan batch requests and summarize results.
 */
import { easternCivilToUtc, formatInstantInEastern } from './commerce-eastern-time.js';

export const COUPON_IMPORT_BATCH_SIZE = 1000;
export const COUPON_CODE_RE = /^[A-Z0-9_-]{1,64}$/;

/** @typedef {'code' | 'expiresAt' | 'usageLimit' | 'usesPerCustomer'} CouponImportField */

/**
 * @typedef {{
 *   index: number,
 *   label: string,
 *   field: CouponImportField | null,
 *   kind: 'code' | 'date' | 'integer' | 'empty' | 'ignored' | 'unrecognized',
 *   values: number,
 *   example?: string,
 * }} CouponImportColumn
 */

/**
 * @typedef {{
 *   line: number,
 *   code: string,
 *   expiresAt?: string,
 *   usageLimit?: number,
 *   usesPerCustomer?: number,
 * }} CouponImportRow
 */

/** @typedef {{ line: number, code: string, message: string }} CouponImportProblem */

export const COUPON_IMPORT_FIELD_LABELS = {
  code: 'Code',
  expiresAt: 'Expires (ET)',
  usageLimit: 'Total use limit',
  usesPerCustomer: 'Uses per customer',
};

const HEADER_NAMES = {
  code: ['code', 'codes', 'coupon', 'couponcode', 'couponcodes'],
  expiresAt: ['expires', 'expiry', 'expiration', 'expiresat', 'expirydate', 'expirationdate', 'expiresdate', 'enddate', 'validuntil', 'expireset'],
  usageLimit: ['usagelimit', 'uselimit', 'totaluselimit', 'totalusagelimit', 'totallimit', 'limit', 'uses', 'totaluses', 'maxuses'],
  usesPerCustomer: ['usespercustomer', 'percustomer', 'usespercustomerlimit', 'customerlimit', 'limitpercustomer', 'usescustomer'],
};

const headerKey = (cell) => String(cell || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** @returns {CouponImportField | null} */
function headerField(cell) {
  const key = headerKey(cell);
  if (!key) return null;
  const hit = Object.entries(HEADER_NAMES).find(([, names]) => names.includes(key));
  return hit ? /** @type {CouponImportField} */ (hit[0]) : null;
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function etIso(year, month, day, hour, minute, second) {
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  const d = easternCivilToUtc(year, month, day, hour, minute, second);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().replace(/\.\d+Z$/, 'Z');
}

const expiryCache = new Map();

/**
 * A spreadsheet date cell → UTC ISO. Times without an offset are US Eastern;
 * a date without a time is the end of that day.
 * @param {unknown} raw
 * @returns {string | null} null when the cell is not a date
 */
export function parseCouponExpiryCell(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (!expiryCache.has(s)) {
    if (expiryCache.size > 5000) expiryCache.clear();
    expiryCache.set(s, parseExpiry(s));
  }
  return expiryCache.get(s);
}

function parseExpiry(s) {
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i);
  if (m) {
    const [, y, mo, d, h, mi, sec, zone] = m;
    if (zone) {
      if (h === undefined) return null;
      const t = Date.parse(s.replace(' ', 'T'));
      return Number.isNaN(t) ? null : new Date(t).toISOString().replace(/\.\d+Z$/, 'Z');
    }
    if (h === undefined) return etIso(+y, +mo, +d, 23, 59, 59);
    return etIso(+y, +mo, +d, +h, +mi, sec === undefined ? 0 : +sec);
  }
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?$/);
  if (m) {
    const [, mo, d, yRaw, hRaw, mi, sec, ampm] = m;
    const y = yRaw.length === 2 ? 2000 + Number(yRaw) : Number(yRaw);
    if (hRaw === undefined) return etIso(y, +mo, +d, 23, 59, 59);
    let h = Number(hRaw);
    if (ampm) {
      if (h < 1 || h > 12) return null;
      const pm = ampm.toLowerCase() === 'pm';
      if (h === 12) h = pm ? 12 : 0;
      else if (pm) h += 12;
    }
    return etIso(y, +mo, +d, h, +mi, sec === undefined ? 0 : +sec);
  }
  return null;
}

/**
 * @param {unknown} raw
 * @returns {number | null} null when the cell is not a whole number
 */
export function parseCouponIntCell(raw) {
  const s = String(raw ?? '').trim().replace(/,/g, '');
  return /^\d+$/.test(s) ? Number(s) : null;
}

function splitRows(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const delimiter = lines.some((l) => l.includes('\t')) ? '\t' : ',';
  const unquote = (c) => {
    const t = c.trim();
    return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1).replace(/""/g, '"').trim() : t;
  };
  return lines
    .map((l, i) => ({ line: i + 1, cells: l.split(delimiter).map(unquote) }))
    .filter((r) => r.cells.some((c) => c !== ''));
}

function classify(values) {
  const filled = values.filter((v) => v !== '');
  if (!filled.length) return { kind: 'empty', values: 0 };
  const notDate = filled.find((v) => parseCouponExpiryCell(v) === null);
  if (notDate === undefined) return { kind: 'date', values: filled.length };
  const notInt = filled.find((v) => parseCouponIntCell(v) === null);
  if (notInt === undefined) return { kind: 'integer', values: filled.length };
  const example = parseCouponIntCell(notDate) === null ? notDate : notInt;
  return { kind: 'unrecognized', values: filled.length, example };
}

/**
 * Parse pasted spreadsheet text (tab- or comma-separated). The first column is the code.
 * With a header row, columns are matched by name; otherwise by their values: dates are
 * the expiry, the first number column the total use limit, the second uses per customer.
 * @param {string} text
 * @returns {{
 *   header: boolean,
 *   columns: CouponImportColumn[],
 *   rows: CouponImportRow[],
 *   problems: CouponImportProblem[],
 *   blocking: string[],
 *   lines: number,
 * }}
 */
export function parseCouponCodeImport(text) {
  const table = splitRows(text);
  const empty = {
    header: false, columns: [], rows: [], problems: [], blocking: [], lines: 0,
  };
  if (!table.length) return empty;
  const [first, ...rest] = table[0].cells;
  const isValue = (c) => parseCouponExpiryCell(c) !== null || parseCouponIntCell(c) !== null;
  const header = headerField(first) === 'code' && !rest.some((c) => c && isValue(c));
  const dataRows = header ? table.slice(1) : table;
  const width = Math.max(...table.map((r) => r.cells.length));
  const colValues = (i) => dataRows.map((r) => r.cells[i] ?? '');

  /** @type {CouponImportColumn[]} */
  const columns = [];
  const used = new Set(['code']);
  const blocking = [];
  for (let i = 0; i < width; i += 1) {
    const label = header ? (table[0].cells[i] || `Column ${i + 1}`) : `Column ${i + 1}`;
    const stats = classify(colValues(i));
    /** @type {CouponImportField | null} */
    let field = null;
    let { kind } = stats;
    if (i === 0) {
      field = 'code';
      kind = 'code';
    } else if (header) {
      const named = headerField(table[0].cells[i]);
      if (named && named !== 'code' && !used.has(named)) field = named;
      if (!field) kind = 'ignored';
      else kind = field === 'expiresAt' ? 'date' : 'integer';
    } else if (stats.kind === 'date' && !used.has('expiresAt')) {
      field = 'expiresAt';
    } else if (stats.kind === 'integer') {
      field = ['usageLimit', 'usesPerCustomer'].find((f) => !used.has(f)) || null;
    }
    if (field) used.add(field);
    /** @type {CouponImportColumn} */
    const column = {
      index: i, label, field, kind, values: stats.values,
    };
    if (!header && !field && kind !== 'empty') {
      column.kind = 'unrecognized';
      if (stats.kind === 'unrecognized') {
        column.example = stats.example;
        blocking.push(`${label}: not all dates or all whole numbers (e.g. "${stats.example}")`);
      } else {
        blocking.push(`${label}: one ${stats.kind === 'date' ? 'date' : 'number'} column too many; add a header row (Code, Expires, Usage limit, Uses per customer)`);
      }
    }
    columns.push(column);
  }

  /** @type {CouponImportRow[]} */
  const rows = [];
  /** @type {CouponImportProblem[]} */
  const problems = [];
  const seen = new Map();
  dataRows.forEach(({ line, cells }) => {
    const code = String(cells[0] ?? '').trim().toUpperCase();
    const problem = (message) => problems.push({ line, code, message });
    if (!code) {
      problem('missing code');
      return;
    }
    if (!COUPON_CODE_RE.test(code)) {
      problem('invalid code (letters, digits, - and _ only; max 64)');
      return;
    }
    /** @type {CouponImportRow} */
    const row = { line, code };
    const errors = [];
    columns.forEach((col) => {
      const cell = String(cells[col.index] ?? '').trim();
      if (!cell || !col.field || col.field === 'code') return;
      if (col.field === 'expiresAt') {
        const iso = parseCouponExpiryCell(cell);
        if (iso === null) errors.push(`${col.label}: not a date`);
        else row.expiresAt = iso;
      } else {
        const n = parseCouponIntCell(cell);
        if (n === null) errors.push(`${col.label}: not a whole number`);
        else row[col.field] = n;
      }
    });
    if (errors.length) {
      problem(errors.join('; '));
      return;
    }
    if (seen.has(code)) {
      problem(`duplicate of line ${seen.get(code)}`);
      return;
    }
    seen.set(code, line);
    rows.push(row);
  });
  if (!rows.length && !blocking.length) blocking.push('No valid codes to import.');
  return {
    header, columns, rows, problems, blocking, lines: dataRows.length,
  };
}

const SETTING_FIELDS = /** @type {const} */ (['expiresAt', 'usageLimit', 'usesPerCustomer']);

/**
 * How each setting varies across rows: one shared value (undefined = none) or several.
 * @param {CouponImportRow[]} rows
 * @returns {Record<string, { shared: boolean, value?: string | number, distinct: number }>}
 */
export function couponImportSettings(rows) {
  return Object.fromEntries(SETTING_FIELDS.map((f) => {
    const values = new Set(rows.map((r) => r[f]));
    const [first] = values;
    return [f, values.size <= 1
      ? { shared: true, value: first, distinct: values.size }
      : { shared: false, distinct: values.size }];
  }));
}

/**
 * Split rows into batch request bodies. Settings shared by every row of a batch are sent
 * once as defaults; the rest go on each item.
 * @param {string} typeId
 * @param {CouponImportRow[]} rows
 * @param {number} [size]
 * @returns {Array<{ rows: CouponImportRow[], body: object }>}
 */
export function planCouponCodeImport(typeId, rows, size = COUPON_IMPORT_BATCH_SIZE) {
  const batches = [];
  for (let i = 0; i < rows.length; i += size) {
    const chunk = rows.slice(i, i + size);
    const settings = couponImportSettings(chunk);
    const defaults = {};
    const perItem = [];
    SETTING_FIELDS.forEach((f) => {
      if (!settings[f].shared) perItem.push(f);
      else if (settings[f].value !== undefined) defaults[f] = settings[f].value;
    });
    const items = chunk.map((r) => {
      const item = { code: r.code };
      perItem.forEach((f) => {
        if (r[f] !== undefined) item[f] = r[f];
      });
      return item;
    });
    batches.push({ rows: chunk, body: { typeId, ...defaults, items } });
  }
  return batches;
}

/**
 * Combine per-batch outcomes into counts and a list of failed rows.
 * @param {string} typeId
 * @param {Array<{ rows: CouponImportRow[], results?: object[], error?: string }>} batches
 * @param {CouponImportProblem[]} [problems] rows rejected before sending
 */
export function summarizeCouponCodeImport(typeId, batches, problems = []) {
  let created = 0;
  let existed = 0;
  /** @type {CouponImportProblem[]} */
  const failed = [...problems];
  batches.forEach(({ rows, results, error }) => {
    rows.forEach((row, i) => {
      const r = results?.[i];
      if (!r) {
        failed.push({ line: row.line, code: row.code, message: error || 'no result' });
      } else if (r.status === 201) {
        created += 1;
      } else if (r.status === 409 && r.typeId === typeId) {
        existed += 1;
      } else if (r.status === 409) {
        failed.push({ line: row.line, code: row.code, message: r.typeId ? `already exists in coupon ${r.typeId}` : 'already exists' });
      } else {
        failed.push({ line: row.line, code: row.code, message: r.message || `error ${r.status}` });
      }
    });
  });
  failed.sort((a, b) => a.line - b.line);
  return { created, existed, failed };
}

/**
 * Failed rows as TSV with a header row, to paste back into a spreadsheet.
 * @param {CouponImportProblem[]} failed
 */
export function couponImportFailuresTsv(failed) {
  const clean = (v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ');
  return ['Code\tError\tLine', ...failed.map((f) => `${clean(f.code)}\t${clean(f.message)}\t${f.line}`)].join('\n');
}

/** @param {CouponImportField} field */
export function formatCouponImportValue(field, value) {
  if (value === undefined || value === null) {
    return field === 'expiresAt' ? 'never' : 'unlimited';
  }
  return field === 'expiresAt' ? formatInstantInEastern(String(value)) : String(value);
}
