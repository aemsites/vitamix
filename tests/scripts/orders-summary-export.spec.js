import { readFile } from 'node:fs/promises';
import zlib from 'node:zlib';
import { test, expect } from '@playwright/test';
import {
  DEFAULT_ORDER_SUMMARY_FIELDS,
  easternDayRangeToUtcQuery,
  filterByStatuses,
  formatEasternCsvDateTime,
  orderSummaryCsv,
  orderSummaryStatusOptions,
  orderSummaryText,
  ordersByCountry,
  ordersCreatedBetween,
} from '../../tools/commerce-admin/orders-page.js';
import { crc32, zipFiles } from '../../tools/commerce-admin/commerce-zip.js';

const BOM = '\uFEFF';
const csvLines = (csv) => csv.replace(BOM, '').split('\r\n');

/**
 * Reads a stored (uncompressed) ZIP: `{ name: text }`. Checks each CRC independently of the
 * writer when Node provides `zlib.crc32`, and that the central directory lists every entry.
 */
function readZip(bytes) {
  const buffer = Buffer.from(bytes);
  const checksum = zlib.crc32 || crc32;
  const files = {};
  let at = 0;
  while (buffer.readUInt32LE(at) === 0x04034b50) {
    expect(buffer.readUInt16LE(at + 6)).toBe(0x0800);
    expect(buffer.readUInt16LE(at + 8)).toBe(0);
    const crc = buffer.readUInt32LE(at + 14);
    const size = buffer.readUInt32LE(at + 18);
    const nameLength = buffer.readUInt16LE(at + 26);
    const extraLength = buffer.readUInt16LE(at + 28);
    const name = buffer.toString('utf8', at + 30, at + 30 + nameLength);
    const start = at + 30 + nameLength + extraLength;
    const data = buffer.subarray(start, start + size);
    expect(checksum(data)).toBe(crc);
    files[name] = data.toString('utf8');
    at = start + size;
  }
  expect(buffer.readUInt32LE(at)).toBe(0x02014b50);
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(buffer.readUInt16LE(end + 10)).toBe(Object.keys(files).length);
  expect(buffer.readUInt32LE(end + 16)).toBe(at);
  return files;
}

test.describe('order summary helpers', () => {
  test('easternDayRangeToUtcQuery covers whole Eastern days, across DST changes', () => {
    // DST ends 2026-11-01 at 2am, so Nov 1 starts in EDT and Dec 1 in EST.
    expect(easternDayRangeToUtcQuery('2026-11-01', '2026-11-30')).toEqual({
      since: '2026-11-01T04:00:00.000Z',
      until: '2026-12-01T05:00:00.000Z',
    });
    expect(easternDayRangeToUtcQuery('2026-12-31', '2026-12-31')).toEqual({
      since: '2026-12-31T05:00:00.000Z',
      until: '2027-01-01T05:00:00.000Z',
    });
  });

  test('formatEasternCsvDateTime prints Eastern wall time, blank when missing', () => {
    expect(formatEasternCsvDateTime('2026-11-03T19:22:05.123Z')).toBe('2026-11-03 14:22:05');
    expect(formatEasternCsvDateTime('2026-11-01T04:00:00.000Z')).toBe('2026-11-01 00:00:00');
    expect(formatEasternCsvDateTime('')).toBe('');
    expect(formatEasternCsvDateTime(undefined)).toBe('');
    expect(formatEasternCsvDateTime('not a date')).toBe('');
  });

  test('ordersCreatedBetween keeps [since, until) by createdAt', () => {
    const orders = [
      { id: 'a', createdAt: '2026-11-01T03:59:59.999Z' },
      { id: 'b', createdAt: '2026-11-01T04:00:00.000Z' },
      { id: 'c', createdAt: '2026-12-01T04:59:59.999Z' },
      { id: 'd', createdAt: '2026-12-01T05:00:00.000Z' },
      { id: 'e' },
    ];
    const kept = ordersCreatedBetween(orders, '2026-11-01T04:00:00.000Z', '2026-12-01T05:00:00.000Z');
    expect(kept.map((o) => o.id)).toEqual(['b', 'c']);
  });

  test('orderSummaryCsv writes the default fields, oldest order first', () => {
    const csv = orderSummaryCsv([
      {
        id: '2026-11-05T15:00:00.000Z-omB2', createdAt: '2026-11-05T15:00:00.000Z', country: 'us', locale: 'en-US', state: 'completed', total: '1299.9',
      },
      {
        id: '2026-11-02T15:00:00.000Z-ocA1', friendlyId: 'ocA1', createdAt: '2026-11-02T15:00:00.000Z', country: 'ca', locale: 'fr-CA', total: 549.95,
      },
    ], DEFAULT_ORDER_SUMMARY_FIELDS);
    expect(csv.startsWith(BOM)).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(csvLines(csv)).toEqual([
      'Order ID,Order date (ET),Order total,Currency,Order status',
      'ocA1,2026-11-02 10:00:00,549.95,CAD,pending',
      'omB2,2026-11-05 10:00:00,1299.90,USD,completed',
      '',
    ]);
  });

  test('orderSummaryCsv keeps dialog column order, quotes cells and neutralizes formulas', () => {
    const csv = orderSummaryCsv([{
      id: 'om9',
      createdAt: '2026-11-05T15:00:00.000Z',
      updatedAt: '2026-11-06T15:00:00.000Z',
      country: 'ca',
      locale: 'en-CA',
      state: 'completed',
      total: '',
      subtotal: '-5.00',
      itemCount: 2,
      coupon: 'SAVE,10',
      paymentMethod: 'paypal "express"',
      email: '=HYPERLINK("x")@example.com',
      syncError: 'EBS timeout',
    }], ['updatedAt', 'email', 'sync', 'coupon', 'subtotal', 'total', 'market', 'itemCount', 'paymentMethod']);
    expect(csvLines(csv)).toEqual([
      'Order total,Market,Items subtotal,Item count,Coupon,Payment method,Email,Sync status,Last updated (ET)',
      ',CA · EN,-5.00,2,"SAVE,10","paypal ""express""","\'=HYPERLINK(""x"")@example.com",Error: EBS timeout,2026-11-06 10:00:00',
      '',
    ]);
  });

  test('orderSummaryCsv writes sync status text and blanks for unknown markets', () => {
    const csv = orderSummaryCsv([
      {
        id: 'om1', createdAt: '2026-11-01T15:00:00Z', country: 'us', syncedAt: '2026-11-01T16:00:00Z',
      },
      { id: 'om2', createdAt: '2026-11-02T15:00:00Z', state: 'payment_cancelled' },
      { id: 'om3', createdAt: '2026-11-03T15:00:00Z', state: 'completed' },
    ], ['id', 'currency', 'market', 'sync']);
    expect(csvLines(csv)).toEqual([
      'Order ID,Currency,Market,Sync status',
      'om1,USD,US,Synced',
      'om2,,,',
      'om3,,,Pending',
      '',
    ]);
  });

  test('orderSummaryText counts orders and sums totals per currency', () => {
    expect(orderSummaryText([
      { country: 'us', total: '0.10' },
      { country: 'us', total: '0.20' },
      { country: 'ca', locale: 'en-CA', total: '1000' },
      { country: 'us', total: '' },
      { total: '50.00' },
    ])).toBe('5 orders totaling 1,000.00 CAD and 0.30 USD');
    expect(orderSummaryText([{ country: 'us', total: '12345.5' }])).toBe('1 order totaling 12,345.50 USD');
    expect(orderSummaryText([{ country: 'us' }])).toBe('1 order');
  });

  test('status options list every status plus payment_completed, counted for the market', () => {
    const orders = [
      { country: 'us', state: 'payment_cancelled' },
      { country: 'ca', state: 'pending' },
      { country: 'ca' },
    ];
    expect(orderSummaryStatusOptions(orders, orders.filter((o) => o.country === 'us'))).toEqual([
      { status: 'payment_cancelled', count: 1 },
      { status: 'payment_completed', count: 0 },
      { status: 'pending', count: 0 },
    ]);
    expect(orderSummaryStatusOptions(orders, orders)).toEqual([
      { status: 'payment_cancelled', count: 1 },
      { status: 'payment_completed', count: 0 },
      { status: 'pending', count: 2 },
    ]);
    expect(filterByStatuses(orders, ['pending']).length).toBe(2);
    expect(filterByStatuses(orders, []).length).toBe(0);
  });

  test('ordersByCountry gives each country one file, Canada combined, empty countries kept', () => {
    const us = { country: 'US' };
    const caEn = { country: 'ca', locale: 'en-CA' };
    const caFr = { country: 'ca', locale: 'fr-CA' };
    const none = {};
    expect(ordersByCountry([us, caFr, caEn, none], ['us', 'ca'])).toEqual([
      { country: 'ca', label: 'CA', orders: [caFr, caEn] },
      { country: 'other', label: 'Other', orders: [none] },
      { country: 'us', label: 'US', orders: [us] },
    ]);
    expect(ordersByCountry([caEn], ['us', 'ca', 'us'])).toEqual([
      { country: 'ca', label: 'CA', orders: [caEn] },
      { country: 'us', label: 'US', orders: [] },
    ]);
  });

  test('zipFiles writes a readable stored archive with UTF-8 names', () => {
    const files = readZip(zipFiles([
      { name: 'orders-us.csv', text: `${BOM}Order ID\r\nomA\r\n` },
      { name: 'orders-ca-é.csv', text: 'CA · EN\r\n' },
      { name: 'empty.csv', text: '' },
    ], new Date(2026, 10, 30, 13, 45, 10)));
    expect(files).toEqual({
      'orders-us.csv': `${BOM}Order ID\r\nomA\r\n`,
      'orders-ca-é.csv': 'CA · EN\r\n',
      'empty.csv': '',
    });
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xCBF43926);
  });
});

const origin = 'http://commerce-admin.test';
const ordersUrl = `${origin}/tools/commerce-admin/orders.html?range=custom&from=2026-11-01&to=2026-11-30&market=us`;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

/** Unsigned JWT with a future expiry; the admin only decodes the payload. */
function fakeJwt() {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return `${enc({ alg: 'none' })}.${enc({ exp, iat: exp - 60, email: 'admin@example.com' })}.sig`;
}

const order = (friendlyId, createdAt, country, locale, total, state = 'payment_completed') => ({
  id: `${createdAt}-${friendlyId}`, createdAt, updatedAt: createdAt, country, locale, total, state,
});

const ORDERS = [
  // Oct 31, 11pm Eastern: returned by the API's UTC day scan, but placed before the range.
  order('omEARLY', '2026-11-01T03:00:00.000Z', 'us', 'en-US', '10.00'),
  order('omA', '2026-11-01T04:30:00.000Z', 'us', 'en-US', '100.00'),
  order('ocB', '2026-11-10T15:00:00.000Z', 'ca', 'en-US', '200.00'),
  order('omE', '2026-11-15T15:00:00.000Z', 'us', 'en-US', '25.25'),
  order('ocC', '2026-11-20T15:00:00.000Z', 'ca', 'fr-CA', '300.00', 'pending'),
  // Nov 30, 11:59pm Eastern.
  order('omD', '2026-12-01T04:59:00.000Z', 'us', 'en-US', '50.50', 'payment_cancelled'),
];

// A browser far from Eastern time: the export range must not depend on it.
test.use({ timezoneId: 'Asia/Kolkata', locale: 'en-US' });

/** Serves the real admin page from disk with a signed-in session and a stubbed Commerce API. */
async function setup(page, { failOrders = false } = {}) {
  const requests = [];
  const state = { failOrders };
  await page.addInitScript((token) => {
    localStorage.setItem('pbus-auth-aemsites-vitamix-stage', JSON.stringify({
      token, email: 'admin@example.com', roles: ['admin'],
    }));
  }, fakeJwt());
  await page.route('**/*', (route) => route.abort());
  await page.route(`${origin}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    const ext = pathname.slice(pathname.lastIndexOf('.'));
    try {
      await route.fulfill({ contentType: MIME[ext] || 'text/plain', body: await readFile(`.${pathname}`, 'utf8') });
    } catch {
      await route.fulfill({ status: 404, body: '' });
    }
  });
  await page.route('https://fcors.org/**', async (route) => {
    const target = new URL(new URL(route.request().url()).searchParams.get('url'));
    const path = target.pathname.replace('/aemsites/sites/vitamix/', '');
    if (path === 'orders') {
      requests.push({ since: target.searchParams.get('since'), until: target.searchParams.get('until') });
      // The page's own list request always succeeds; failures apply to the export's requests.
      if (state.failOrders && requests.length > 1) {
        await route.fulfill({ status: 503, contentType: 'text/plain', body: 'Service unavailable' });
      } else {
        await route.fulfill({ json: { orders: ORDERS } });
      }
    } else if (path.startsWith('auth/')) await route.fulfill({ json: {} });
    else await route.fulfill({ status: 404, json: {} });
  });
  await page.goto(ordersUrl);
  await expect(page.locator('.orders-data-table')).toBeVisible();
  return { requests, state };
}

const dialog = (page) => page.locator('dialog.orders-export-dialog');
const status = (page) => dialog(page).locator('[data-order-export-summary-status]');
const downloadButton = (page) => dialog(page).locator('[data-order-export-download]');
const fieldOption = (page, key) => dialog(page).locator(`[data-order-export-fields] input[value="${key}"]`);
const statusOption = (page, value) => dialog(page).locator(`[data-order-export-statuses] input[value="${value}"]`);
const checkedValues = (locator) => locator.evaluateAll((inputs) => inputs
  .filter((i) => i.checked).map((i) => i.value));
const statusLabels = (page) => dialog(page).locator('[data-order-export-statuses] label')
  .evaluateAll((labels) => labels.map((l) => l.textContent.replace(/\s+/g, ' ').trim()));
const statusLines = (page) => status(page).evaluate((el) => el.textContent.split('\n'));

async function openSummary(page) {
  await page.getByRole('button', { name: 'Export…' }).click();
  await dialog(page).getByRole('button', { name: /Order summary/ }).click();
  await expect(dialog(page).locator('#orders-export-title')).toHaveText('Order summary');
}

async function download(page) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    downloadButton(page).click(),
  ]);
  return { filename: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}

const RANGE = '2026-11-01-to-2026-11-30-stage';

test.describe('order summary export dialog', () => {
  test('starts from the page filters with payment_completed and downloads the US CSV', async ({ page }) => {
    const { requests } = await setup(page);
    await openSummary(page);
    await expect(dialog(page).locator('#orders-export-from')).toHaveValue('2026-11-01');
    await expect(dialog(page).locator('#orders-export-to')).toHaveValue('2026-11-30');
    await expect(dialog(page).locator('#orders-export-market')).toHaveValue('us');
    expect(await checkedValues(dialog(page).locator('[data-order-export-fields] input')))
      .toEqual(DEFAULT_ORDER_SUMMARY_FIELDS);

    await expect(status(page)).toHaveText('2 orders totaling 125.25 USD');
    expect(await statusLabels(page)).toEqual([
      'payment_cancelled (1)', 'payment_completed (2)', 'pending (0)',
    ]);
    expect(await checkedValues(dialog(page).locator('[data-order-export-statuses] input')))
      .toEqual(['payment_completed']);
    expect(requests.at(-1)).toEqual({ since: '2026-11-01T04:00:00.000Z', until: '2026-12-01T05:00:00.000Z' });

    await expect(downloadButton(page)).toHaveText('Download CSV');
    const { filename, bytes } = await download(page);
    expect(filename).toBe(`orders-us-${RANGE}.csv`);
    expect(csvLines(bytes.toString('utf8'))).toEqual([
      'Order ID,Order date (ET),Order total,Currency,Order status',
      'omA,2026-11-01 00:30:00,100.00,USD,payment_completed',
      'omE,2026-11-15 10:00:00,25.25,USD,payment_completed',
      '',
    ]);
  });

  test('filters by status and market without reloading', async ({ page }) => {
    const { requests } = await setup(page);
    await openSummary(page);
    await expect(status(page)).toHaveText('2 orders totaling 125.25 USD');
    const loads = requests.length;

    await statusOption(page, 'payment_cancelled').check();
    await expect(status(page)).toHaveText('3 orders totaling 175.75 USD');
    await statusOption(page, 'payment_cancelled').uncheck();
    await statusOption(page, 'payment_completed').uncheck();
    await expect(status(page)).toHaveText('Select at least one status');
    await expect(downloadButton(page)).toBeDisabled();
    await statusOption(page, 'pending').check();
    await expect(status(page)).toHaveText('No US orders with the selected statuses');
    await expect(downloadButton(page)).toBeDisabled();

    await dialog(page).locator('#orders-export-market').selectOption('ca');
    expect(await statusLabels(page)).toEqual([
      'payment_cancelled (0)', 'payment_completed (1)', 'pending (1)',
    ]);
    await expect(status(page)).toHaveText('1 order totaling 300.00 CAD');
    await statusOption(page, 'payment_completed').check();
    await expect(status(page)).toHaveText('2 orders totaling 500.00 CAD');
    await fieldOption(page, 'market').check();
    const { filename, bytes } = await download(page);
    expect(filename).toBe(`orders-ca-${RANGE}.csv`);
    expect(csvLines(bytes.toString('utf8'))).toEqual([
      'Order ID,Order date (ET),Order total,Currency,Order status,Market',
      'ocB,2026-11-10 10:00:00,200.00,CAD,payment_completed,CA · EN',
      'ocC,2026-11-20 10:00:00,300.00,CAD,pending,CA · FR',
      '',
    ]);
    expect(requests.length).toBe(loads);
  });

  test('All markets downloads a ZIP with one CSV per country', async ({ page }) => {
    await setup(page);
    await openSummary(page);
    await expect(status(page)).toHaveText('2 orders totaling 125.25 USD');
    await dialog(page).locator('#orders-export-market').selectOption('');
    await expect(downloadButton(page)).toHaveText('Download ZIP');
    expect(await statusLines(page)).toEqual([
      'CA: 1 order totaling 200.00 CAD',
      'US: 2 orders totaling 125.25 USD',
    ]);

    const zip = await download(page);
    expect(zip.filename).toBe(`orders-all-markets-${RANGE}.zip`);
    let files = readZip(zip.bytes);
    expect(Object.keys(files)).toEqual([`orders-ca-${RANGE}.csv`, `orders-us-${RANGE}.csv`]);
    expect(csvLines(files[`orders-ca-${RANGE}.csv`])).toEqual([
      'Order ID,Order date (ET),Order total,Currency,Order status',
      'ocB,2026-11-10 10:00:00,200.00,CAD,payment_completed',
      '',
    ]);
    expect(csvLines(files[`orders-us-${RANGE}.csv`])).toEqual([
      'Order ID,Order date (ET),Order total,Currency,Order status',
      'omA,2026-11-01 00:30:00,100.00,USD,payment_completed',
      'omE,2026-11-15 10:00:00,25.25,USD,payment_completed',
      '',
    ]);

    // A market without matching orders still gets its file, with only the header.
    await statusOption(page, 'payment_completed').uncheck();
    await statusOption(page, 'pending').check();
    expect(await statusLines(page)).toEqual([
      'CA: 1 order totaling 300.00 CAD',
      'US: 0 orders',
    ]);
    files = readZip((await download(page)).bytes);
    expect(csvLines(files[`orders-us-${RANGE}.csv`])).toEqual([
      'Order ID,Order date (ET),Order total,Currency,Order status',
      '',
    ]);
    await dialog(page).locator('#orders-export-market').selectOption('us');
    await expect(downloadButton(page)).toHaveText('Download CSV');
  });

  test('remembers fields but starts statuses at payment_completed', async ({ page }) => {
    await setup(page);
    await openSummary(page);
    await expect(status(page)).toHaveText('2 orders totaling 125.25 USD');
    await [...DEFAULT_ORDER_SUMMARY_FIELDS].reduce(
      (done, key) => done.then(() => fieldOption(page, key).uncheck()),
      Promise.resolve(),
    );
    await expect(status(page)).toHaveText('Select at least one field');
    await expect(downloadButton(page)).toBeDisabled();
    await fieldOption(page, 'email').check();
    await statusOption(page, 'payment_cancelled').check();

    await dialog(page).getByRole('button', { name: 'Close' }).click();
    await openSummary(page);
    await expect(status(page)).toHaveText('2 orders totaling 125.25 USD');
    expect(await checkedValues(dialog(page).locator('[data-order-export-fields] input')))
      .toEqual(['email']);
    expect(await checkedValues(dialog(page).locator('[data-order-export-statuses] input')))
      .toEqual(['payment_completed']);
  });

  test('reloads when the dates change and explains an empty market', async ({ page }) => {
    const { requests } = await setup(page);
    await openSummary(page);
    await expect(status(page)).toHaveText('2 orders totaling 125.25 USD');
    await dialog(page).locator('#orders-export-from').fill('2026-11-02');
    await expect(status(page)).toHaveText('1 order totaling 25.25 USD');
    expect(requests.at(-1)).toEqual({ since: '2026-11-02T05:00:00.000Z', until: '2026-12-01T05:00:00.000Z' });
    await dialog(page).locator('#orders-export-to').fill('2026-11-14');
    await expect(status(page)).toHaveText('No US orders in this range');
    expect(requests.at(-1)).toEqual({ since: '2026-11-02T05:00:00.000Z', until: '2026-11-15T05:00:00.000Z' });
    await expect(downloadButton(page)).toBeDisabled();

    await dialog(page).locator('#orders-export-to').fill('');
    await expect(status(page)).toHaveText('Choose a start and end date');
    await expect(downloadButton(page)).toBeDisabled();
  });

  test('shows a load failure beside the summary and retries', async ({ page }) => {
    const { state } = await setup(page, { failOrders: true });
    await openSummary(page);
    const error = dialog(page).locator('[data-order-export-summary-error]');
    await expect(error).toContainText('Could not load orders: Service unavailable.');
    await expect(status(page)).toBeHidden();
    await expect(downloadButton(page)).toBeDisabled();

    state.failOrders = false;
    await error.getByRole('button', { name: 'Try again' }).click();
    await expect(error).toBeHidden();
    await expect(status(page)).toHaveText('2 orders totaling 125.25 USD');
    await expect(downloadButton(page)).toBeEnabled();
  });

  test('keeps the bulk customer export reachable', async ({ page }) => {
    await setup(page);
    await page.getByRole('button', { name: 'Export…' }).click();
    await dialog(page).getByRole('button', { name: /Bulk customer export/ }).click();
    await expect(dialog(page).locator('#orders-export-title')).toHaveText('Bulk customer export');
    await expect(dialog(page).getByRole('button', { name: 'Fetch customers' })).toBeVisible();
    await expect(downloadButton(page)).toBeHidden();
    await dialog(page).getByRole('button', { name: 'Back' }).click();
    await expect(dialog(page).locator('#orders-export-title')).toHaveText('Export orders');
    await expect(dialog(page).getByRole('button', { name: 'Fetch customers' })).toBeHidden();
  });
});
