import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

const origin = 'http://commerce-admin.test';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const PROD_HOST = 'api.adobecommerce.live';
const TYPE_ID = 'us-2026-acme';
const PAGE = `${origin}/tools/commerce-admin/coupons.html?stage=false&id=${TYPE_ID}`;

function fakeJwt() {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return `${enc({ alg: 'none' })}.${enc({ exp, iat: exp - 60, email: 'admin@example.com' })}.sig`;
}

const COUPON = {
  id: TYPE_ID,
  name: 'Acme Inc',
  country: 'us',
  discountType: 'percentage',
  discountValue: 10,
  minimumOrderAmount: 0,
  stackable: true,
  allowManualEntry: true,
};

/**
 * @param {import('@playwright/test').Page} page
 * @param {{ codes?: string[], pageSize?: number, repeatCursor?: boolean, pageDelayMs?: number,
 *   failBatch?: number }} [options] stored codes of the type; repeatCursor always returns the
 *   first page's cursor; failBatch is the 1-based batch request that fails
 */
async function setup(page, options = {}) {
  const codes = [...(options.codes || [])];
  const pageSize = options.pageSize || 1000;
  const calls = [];
  let batchRequests = 0;
  await page.addInitScript((token) => {
    const s = JSON.stringify({ token, email: 'admin@example.com', roles: ['admin'] });
    localStorage.setItem('pbus-auth-aemsites-vitamix-prod', s);
    localStorage.setItem('pbus-auth-aemsites-vitamix-stage', s);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text) => { window.copiedText = text; } },
    });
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
    const req = route.request();
    const target = new URL(new URL(req.url()).searchParams.get('url'));
    const method = req.method();
    if (target.pathname.endsWith('.json')) {
      await route.fulfill({ json: { data: [] } });
      return;
    }
    if (target.host !== PROD_HOST) {
      await route.fulfill({ status: 404, json: {} });
      return;
    }
    const path = decodeURIComponent(target.pathname.replace('/aemsites/sites/vitamix/', ''));
    calls.push({ method, path, query: Object.fromEntries(target.searchParams) });
    if (path === 'coupons/batch' && method === 'POST') {
      const body = JSON.parse(req.postData() || '{}');
      calls[calls.length - 1].body = body;
      batchRequests += 1;
      if (batchRequests === options.failBatch) {
        await route.fulfill({ status: 500, json: { message: 'boom' } });
        return;
      }
      const start = codes.length;
      const created = Array.from({ length: Math.min(body.count, 500) }, (_, i) => `${body.prefix.toUpperCase()}-GEN${String(start + i).padStart(5, '0')}`);
      codes.push(...created);
      await route.fulfill({ status: 201, json: { count: created.length, codes: created } });
      return;
    }
    if (path === 'coupons/types') {
      await route.fulfill({ json: { types: [COUPON] } });
      return;
    }
    if (path === `coupons/types/${TYPE_ID}`) {
      await route.fulfill({ json: COUPON });
      return;
    }
    if (path === 'coupons') {
      if (options.pageDelayMs && target.searchParams.get('cursor')) {
        await new Promise((r) => { setTimeout(r, options.pageDelayMs); });
      }
      const start = options.repeatCursor ? 0 : Number(target.searchParams.get('cursor') || 0);
      const end = Math.min(start + pageSize, codes.length);
      const cursor = end < codes.length ? String(end) : null;
      await route.fulfill({ json: { codes: codes.slice(start, end), cursor } });
      return;
    }
    await route.fulfill({ json: {} });
  });
  return { calls, codes };
}

const subDialog = (page, title) => page.locator('dialog.coupons-dialog').filter({
  has: page.locator('.coupons-dialog-title', { hasText: title }),
});

test('sub-dialog titles are inset like the dialog content', async ({ page }) => {
  await setup(page);
  await page.goto(PAGE);
  await page.locator('[data-cp-batch]').first().click();
  const dialog = subDialog(page, 'Generate batch of codes');
  const box = await dialog.boundingBox();
  const title = await dialog.locator('.coupons-dialog-title').boundingBox();
  const lead = await dialog.locator('.coupons-page-lead').boundingBox();
  expect(title.x - box.x).toBeGreaterThanOrEqual(16);
  expect(title.y - box.y).toBeGreaterThanOrEqual(14);
  expect(Math.abs(title.x - lead.x)).toBeLessThan(2);
});

test('generate batch lists the new codes to copy or download', async ({ page }) => {
  await setup(page);
  await page.goto(PAGE);
  await page.locator('[data-cp-batch]').first().click();
  const form = subDialog(page, 'Generate batch of codes');
  await form.locator('#cp-b-count').fill('3');
  await form.locator('#cp-b-prefix').fill('aff');
  await form.locator('[data-cp-submit]').click();
  await expect(form).toHaveCount(0);

  const result = subDialog(page, 'Generated 3 codes');
  await expect(result.locator('[data-cp-generated-codes]')).toHaveText('AFF-GEN00000\nAFF-GEN00001\nAFF-GEN00002');
  await expect(result.locator('[data-cp-cancel]')).toBeHidden();

  await result.locator('[data-cp-generated-copy]').click();
  await expect(page.locator('.commerce-admin-toast')).toHaveText('Copied 3 codes');
  expect(await page.evaluate(() => window.copiedText)).toBe('AFF-GEN00000\nAFF-GEN00001\nAFF-GEN00002');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    result.locator('[data-cp-generated-download]').click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^coupon-codes-us-2026-acme-\d{4}-\d{2}-\d{2}-prod\.csv$/);
  expect(await readFile(await download.path(), 'utf8')).toBe('Code\nAFF-GEN00000\nAFF-GEN00001\nAFF-GEN00002\n');

  await result.locator('[data-cp-submit]').click();
  await expect(result).toHaveCount(0);
  await expect(page.locator('tr[data-cp-code-row]')).toHaveCount(3);
});

test('a single generated code reads in the singular', async ({ page }) => {
  await setup(page);
  await page.goto(PAGE);
  await page.locator('[data-cp-batch]').first().click();
  const form = subDialog(page, 'Generate batch of codes');
  await form.locator('#cp-b-count').fill('1');
  await form.locator('#cp-b-prefix').fill('one');
  await form.locator('[data-cp-submit]').click();
  const result = subDialog(page, 'Generated 1 code');
  await expect(result.locator('.coupons-page-lead')).toContainText('Created 1 code for');
  await result.locator('[data-cp-generated-copy]').click();
  await expect(page.locator('.commerce-admin-toast')).toHaveText('Copied 1 code');
});

test('generate batch splits large counts into requests of 500 and lists every code', async ({ page }) => {
  const { calls } = await setup(page);
  await page.goto(PAGE);
  await page.locator('[data-cp-batch]').first().click();
  const form = subDialog(page, 'Generate batch of codes');
  await form.locator('#cp-b-count').fill('1200');
  await form.locator('#cp-b-prefix').fill('big');
  await form.locator('#cp-b-limit').fill('1');
  await form.locator('[data-cp-submit]').click();

  const result = subDialog(page, 'Generated 1,200 codes');
  await expect(result.locator('.coupons-page-lead')).toContainText('Created 1,200 codes for');
  const batches = calls.filter((c) => c.path === 'coupons/batch');
  expect(batches.map((c) => c.body.count)).toEqual([500, 500, 200]);
  expect(batches.every((c) => c.body.prefix === 'big' && c.body.usageLimit === 1 && c.body.typeId === TYPE_ID)).toBe(true);
  const all = Array.from({ length: 1200 }, (_, i) => `BIG-GEN${String(i).padStart(5, '0')}`);

  await expect(result.locator('[data-cp-generated-truncated]')).toHaveText('Showing the first 1,000 of 1,200 codes. Copy and Download CSV include all 1,200.');
  const shown = (await result.locator('[data-cp-generated-codes]').textContent()).split('\n');
  expect(shown).toHaveLength(1000);

  await result.locator('[data-cp-generated-copy]').click();
  await expect(page.locator('.commerce-admin-toast')).toHaveText('Copied 1,200 codes');
  expect((await page.evaluate(() => window.copiedText)).split('\n').sort()).toEqual(all);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    result.locator('[data-cp-generated-download]').click(),
  ]);
  const csv = (await readFile(await download.path(), 'utf8')).trim().split('\n');
  expect(csv[0]).toBe('Code');
  expect(csv.slice(1).sort()).toEqual(all);
});

test('generate is disabled above 10,000 codes', async ({ page }) => {
  const { calls } = await setup(page);
  await page.goto(PAGE);
  await page.locator('[data-cp-batch]').first().click();
  const form = subDialog(page, 'Generate batch of codes');
  const submit = form.locator('[data-cp-submit]');
  await form.locator('#cp-b-prefix').fill('aff');
  await expect(submit).toBeEnabled();
  await form.locator('#cp-b-count').fill('10001');
  await expect(submit).toBeDisabled();
  await expect(form.locator('[data-cp-b-count-error]')).toHaveText('Count must be a whole number between 1 and 10,000');
  await form.locator('#cp-b-count').fill('0');
  await expect(submit).toBeDisabled();
  await form.locator('#cp-b-count').fill('10000');
  await expect(submit).toBeEnabled();
  await expect(form.locator('[data-cp-b-count-error]')).toBeHidden();
  expect(calls.filter((c) => c.path === 'coupons/batch')).toHaveLength(0);
});

test('a failed batch stops generating and still lists the codes created', async ({ page }) => {
  const { calls } = await setup(page, { failBatch: 3 });
  await page.goto(PAGE);
  await page.locator('[data-cp-batch]').first().click();
  const form = subDialog(page, 'Generate batch of codes');
  await form.locator('#cp-b-count').fill('5000');
  await form.locator('#cp-b-prefix').fill('part');
  await form.locator('[data-cp-submit]').click();

  const result = subDialog(page, /^Generated [0-9,]+ codes$/);
  await expect(result.locator('[data-cp-generated-warning]')).toContainText('of 5,000 requested codes, then stopped');
  const batches = calls.filter((c) => c.path === 'coupons/batch');
  expect(batches.length).toBeLessThan(10);
  const created = (batches.length - 1) * 500;
  await expect(result.locator('.coupons-page-lead')).toContainText(`Created ${created.toLocaleString('en-US')} codes`);
  await result.locator('[data-cp-generated-copy]').click();
  expect((await page.evaluate(() => window.copiedText)).split('\n')).toHaveLength(created);
});

test('a failed first batch keeps the form open', async ({ page }) => {
  const { calls } = await setup(page, { failBatch: 1 });
  await page.goto(PAGE);
  await page.locator('[data-cp-batch]').first().click();
  const form = subDialog(page, 'Generate batch of codes');
  await form.locator('#cp-b-count').fill('2000');
  await form.locator('#cp-b-prefix').fill('x');
  await form.locator('[data-cp-submit]').click();
  await expect(page.locator('.commerce-admin-toast')).toContainText('boom');
  await expect(form).toHaveCount(1);
  await expect(form.locator('[data-cp-submit]')).toHaveText('Generate codes');
  await expect(form.locator('[data-cp-submit]')).toBeEnabled();
  expect(calls.filter((c) => c.path === 'coupons/batch')).toHaveLength(1);
});

test('export all pages through every code and saves a CSV', async ({ page }) => {
  const codes = Array.from({ length: 2500 }, (_, i) => `EXP${i}`);
  const { calls } = await setup(page, { codes });
  await page.goto(PAGE);
  await expect(page.locator('[data-cp-next-codes]')).toBeVisible();
  const exportBtn = page.locator('[data-cp-export-codes]').first();
  await expect(exportBtn).toBeEnabled();
  const before = calls.filter((c) => c.path === 'coupons').length;
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    exportBtn.click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^coupon-codes-us-2026-acme-\d{4}-\d{2}-\d{2}-prod\.csv$/);
  expect(await readFile(await download.path(), 'utf8')).toBe(`Code\n${codes.join('\n')}\n`);
  const pages = calls.filter((c) => c.path === 'coupons').slice(before);
  expect(pages.map((c) => c.query.cursor || '')).toEqual(['', '1000', '2000']);
  expect(pages.every((c) => c.query.type === TYPE_ID && c.query.limit === '1000')).toBe(true);
  await expect(page.locator('.commerce-admin-toast')).toContainText('Exported 2,500 codes');
  await expect(exportBtn).toHaveText('Export all');
  await expect(exportBtn).toBeEnabled();
});

test('export all is disabled without codes', async ({ page }) => {
  await setup(page);
  await page.goto(PAGE);
  await expect(page.locator('[data-cp-export-codes]').first()).toBeDisabled();
});

test('export all stays busy across a panel refresh and runs once', async ({ page }) => {
  const codes = Array.from({ length: 2500 }, (_, i) => `EXP${i}`);
  const { calls } = await setup(page, { codes, pageDelayMs: 400 });
  await page.goto(PAGE);
  const exportBtn = () => page.locator('[data-cp-export-codes]').first();
  await expect(exportBtn()).toBeEnabled();
  const before = calls.length;
  const downloadPromise = page.waitForEvent('download');
  await exportBtn().click();
  await expect(exportBtn()).toHaveText(/^Exporting…/);
  await page.locator('[data-cp-refresh-codes]').first().click();
  await expect.poll(() => calls.slice(before).filter((c) => c.path === 'coupons' && !c.query.cursor).length).toBe(2);
  await expect(exportBtn()).toBeDisabled();
  await expect(exportBtn()).toHaveText(/^Exporting… [0-9,]+$/);
  const download = await downloadPromise;
  expect(await readFile(await download.path(), 'utf8')).toBe(`Code\n${codes.join('\n')}\n`);
  await expect(exportBtn()).toHaveText('Export all');
  await expect(exportBtn()).toBeEnabled();
  const exportPages = calls.slice(before).filter((c) => c.path === 'coupons' && c.query.cursor);
  expect(exportPages.map((c) => c.query.cursor)).toEqual(['1000', '2000']);
});

test('export all stops when the list repeats a cursor', async ({ page }) => {
  const { calls } = await setup(page, { codes: Array.from({ length: 1500 }, (_, i) => `R${i}`), repeatCursor: true });
  await page.goto(PAGE);
  let downloads = 0;
  page.on('download', () => { downloads += 1; });
  const before = calls.length;
  await page.locator('[data-cp-export-codes]').first().click();
  await expect(page.locator('.commerce-admin-toast')).toHaveText('The codes list repeated a page; export stopped.');
  await expect(page.locator('[data-cp-export-codes]').first()).toHaveText('Export all');
  const pages = calls.slice(before).filter((c) => c.path === 'coupons' && c.query.cursor);
  expect(pages.map((c) => c.query.cursor)).toEqual(['1000']);
  expect(downloads).toBe(0);
});
