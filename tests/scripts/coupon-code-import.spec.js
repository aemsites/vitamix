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
 * @param {{ existing?: Record<string, string>, legacyBatch?: boolean, badBatchAfter?: number }}
 *   [options]
 *   existing: code → owning type id
 */
async function setup(page, options = {}) {
  const codes = new Map(Object.entries(options.existing || {}));
  const batches = [];
  await page.addInitScript((token) => {
    const s = JSON.stringify({ token, email: 'admin@example.com', roles: ['admin'] });
    localStorage.setItem('pbus-auth-aemsites-vitamix-prod', s);
    localStorage.setItem('pbus-auth-aemsites-vitamix-stage', s);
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
    if (path === 'coupons/batch' && method === 'POST') {
      const body = JSON.parse(req.postData() || '{}');
      batches.push(body);
      if (options.badBatchAfter !== undefined && batches.length > options.badBatchAfter) {
        await route.fulfill({ json: { results: [] } });
        return;
      }
      if (options.legacyBatch) {
        await route.fulfill({ status: 201, json: { count: 1, codes: ['CODE-ABCD1234'] } });
        return;
      }
      const results = body.items.map(({ code }) => {
        const upper = code.toUpperCase();
        if (!/^[A-Z0-9_-]{1,64}$/.test(upper)) return { code: upper, status: 400, message: 'code: invalid code format' };
        if (codes.has(upper)) {
          return {
            code: upper, status: 409, message: 'already exists', typeId: codes.get(upper),
          };
        }
        codes.set(upper, body.typeId);
        return { code: upper, status: 201 };
      });
      await route.fulfill({ json: { results } });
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
      const type = target.searchParams.get('type');
      const list = [...codes].filter(([, t]) => !type || t === type).map(([c]) => c);
      await route.fulfill({ json: { codes: list, cursor: null } });
      return;
    }
    await route.fulfill({ json: {} });
  });
  return { batches, codes };
}

/** @param {import('@playwright/test').Page} page */
async function openAddCodes(page) {
  await page.goto(PAGE);
  await page.locator('[data-cp-add-codes]').first().click();
  const dialog = page.locator('dialog.coupons-dialog').filter({ has: page.locator('#cp-add-codes-tsv-paste') });
  await expect(dialog).toBeVisible();
  await dialog.locator('.cp-add-codes-tsv-import summary').click();
  return dialog;
}

const preview = (dialog) => dialog.locator('[data-cp-import-preview]');
const submit = (dialog) => dialog.locator('[data-cp-submit]');

test('preview shows how each column was read, the shared settings and a sample', async ({ page }) => {
  await setup(page);
  const dialog = await openAddCodes(page);
  await dialog.locator('#cp-add-codes-tsv-paste').fill('save1\t12/31/2026\t1\nsave2\t12/31/2026\t1\nbad code\t12/31/2026\t1\nSAVE1\t12/31/2026\t1');
  await expect(preview(dialog)).toContainText('2 codes to import into us-2026-acme');
  await expect(preview(dialog)).toContainText('2 rows skipped');
  const columns = preview(dialog).locator('table[aria-label="Columns"] tbody tr');
  await expect(columns.nth(0)).toContainText('Code');
  await expect(columns.nth(1)).toContainText('Expires (ET)');
  await expect(columns.nth(1)).toContainText('dates');
  await expect(columns.nth(2)).toContainText('Total use limit');
  await expect(preview(dialog).locator('.cp-import-settings')).toContainText('Total use limit: 1 (all codes)');
  await expect(preview(dialog).locator('.cp-import-settings')).toContainText('Uses per customer: unlimited');
  await expect(preview(dialog).locator('.cp-import-pre')).toContainText('Line 4 SAVE1: duplicate of line 1');
  const sample = preview(dialog).locator('table[aria-label="Sample codes"] tbody tr');
  await expect(sample).toHaveCount(2);
  await expect(sample.first()).toContainText('SAVE1');
  await expect(sample.first()).toContainText('12/31/2026, 11:59 PM EST');
  await expect(submit(dialog)).toHaveText('Import 2 codes');
  await expect(dialog.locator('[data-cp-add-codes-grid-section]')).toBeHidden();
});

test('import sends shared settings once and closes with a summary when nothing failed', async ({ page }) => {
  const { batches } = await setup(page, { existing: { SAVE3: TYPE_ID } });
  const dialog = await openAddCodes(page);
  await dialog.locator('#cp-add-codes-tsv-paste').fill('Code\tUsage limit\nsave1\t5\nsave2\t5\nsave3\t5');
  await expect(submit(dialog)).toHaveText('Import 3 codes');
  await submit(dialog).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.commerce-admin-toast')).toHaveText('2 created · 1 existed (skipped) · 0 failed');
  expect(batches).toEqual([{
    typeId: TYPE_ID,
    usageLimit: 5,
    items: [{ code: 'SAVE1' }, { code: 'SAVE2' }, { code: 'SAVE3' }],
  }]);
});

test('failures stay open with copyable rows and the box is cleared', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text) => { window.copiedText = text; } },
    });
  });
  await setup(page, { existing: { TAKEN: 'us-2026-other' } });
  const dialog = await openAddCodes(page);
  await dialog.locator('#cp-add-codes-tsv-paste').fill('ok1\ntaken\nbad code\nok2');
  await submit(dialog).click();
  const status = dialog.locator('[data-cp-add-codes-status]');
  await expect(status).toContainText('2 created · 2 failed');
  await expect(status.locator('[data-cp-add-codes-failures]')).toHaveText([
    'Code\tExpires\tUsage limit\tUses per customer\tError\tLine',
    'TAKEN\t\t\t\talready exists in coupon us-2026-other\t2',
    'BAD CODE\t\t\t\tinvalid code (letters, digits, - and _ only; max 64)\t3',
  ].join('\n'));
  await expect(dialog.locator('#cp-add-codes-tsv-paste')).toHaveValue('');
  await expect(dialog.locator('[data-cp-cancel]')).toHaveText('Close');
  await status.locator('[data-cp-add-codes-copy]').click();
  await expect(page.locator('.commerce-admin-toast')).toHaveText('Copied failed rows');
  expect(await page.evaluate(() => window.copiedText)).toContain('TAKEN\t\t\t\talready exists');
  await dialog.locator('[data-cp-cancel]').click();
  await expect(dialog).toHaveCount(0);
});

test('an unrecognized column blocks the import', async ({ page }) => {
  const { batches } = await setup(page);
  const dialog = await openAddCodes(page);
  await dialog.locator('#cp-add-codes-tsv-paste').fill('a\t5\nb\tsoon');
  await expect(preview(dialog).locator('.cp-import-blocking')).toContainText('Column 2');
  await expect(submit(dialog)).toBeDisabled();
  expect(batches).toHaveLength(0);
});

test('large imports go out in batches of 1000', async ({ page }) => {
  const { batches, codes } = await setup(page);
  const dialog = await openAddCodes(page);
  const text = Array.from({ length: 2500 }, (_, i) => `C${i}\t2026-12-31`).join('\n');
  await dialog.locator('#cp-add-codes-tsv-paste').fill(text);
  await expect(submit(dialog)).toHaveText('Import 2,500 codes');
  await submit(dialog).click();
  await expect(page.locator('.commerce-admin-toast')).toHaveText('2,500 created · 0 failed');
  expect(batches.map((b) => b.items.length)).toEqual([1000, 1000, 500]);
  expect(batches[0].expiresAt).toBe('2027-01-01T04:59:59Z');
  expect(batches[0].items[0]).toEqual({ code: 'C0' });
  expect(codes.size).toBe(2500);
});

test('stops after the first request when the API does not return per-code results', async ({ page }) => {
  const { batches } = await setup(page, { legacyBatch: true });
  const dialog = await openAddCodes(page);
  await dialog.locator('#cp-add-codes-tsv-paste').fill(Array.from({ length: 1500 }, (_, i) => `C${i}`).join('\n'));
  await submit(dialog).click();
  await expect(dialog.locator('[data-cp-add-codes-status]')).toContainText('0 created · 1,500 failed');
  await expect(dialog.locator('[data-cp-add-codes-failures]')).toContainText('may not support importing codes');
  expect(batches).toHaveLength(1);
});

test('the grid sends its rows with the batch API and marks failed rows', async ({ page }) => {
  const { batches } = await setup(page, { existing: { TAKEN: 'us-2026-other' } });
  const dialog = await openAddCodes(page);
  await dialog.locator('[data-cp-add-code-val]').first().fill('grid1');
  await dialog.locator('[data-cp-add-code-limit]').first().fill('3');
  await dialog.locator('[data-cp-add-code-row-add]').click();
  await dialog.locator('[data-cp-add-code-val]').nth(1).fill('taken');
  await expect(submit(dialog)).toHaveText('Create codes');
  await submit(dialog).click();
  await expect(dialog.locator('[data-cp-add-codes-status]')).toContainText('1 created · 1 failed');
  await expect(dialog.locator('tr[data-cp-add-code-line]').nth(1)).toHaveAttribute('data-cp-add-code-failed', '1');
  await expect(submit(dialog)).toBeEnabled();
  expect(batches).toEqual([{
    typeId: TYPE_ID,
    items: [{ code: 'GRID1', usageLimit: 3 }, { code: 'TAKEN' }],
  }]);
});

test('a failed batch lists its rows with their settings', async ({ page }) => {
  await setup(page, { existing: { TAKEN: 'us-2026-other' } });
  const dialog = await openAddCodes(page);
  await dialog.locator('#cp-add-codes-tsv-paste').fill('ok1\t12/31/2026\t5\ntaken\t12/31/2026\t5');
  await submit(dialog).click();
  await expect(dialog.locator('[data-cp-add-codes-failures]')).toContainText(
    'TAKEN\t2027-01-01T04:59:59Z\t5\t\talready exists in coupon us-2026-other\t2',
  );
});

test('the grid skips a limit of 0 and the preview warns about typed grid rows', async ({ page }) => {
  const { batches } = await setup(page);
  const dialog = await openAddCodes(page);
  await dialog.locator('[data-cp-add-code-val]').first().fill('zero');
  await dialog.locator('[data-cp-add-code-limit]').first().fill('0');
  await dialog.locator('#cp-add-codes-tsv-paste').fill('P1');
  await expect(preview(dialog).locator('.cp-import-note')).toContainText('1 code typed in the grid is not sent');
  await dialog.locator('#cp-add-codes-tsv-paste').fill('');
  await expect(submit(dialog)).toHaveText('Create codes');
  await submit(dialog).click();
  await expect(dialog.locator('[data-cp-add-codes-status]')).toContainText('0 created · 1 failed');
  await expect(dialog.locator('[data-cp-add-codes-failures]')).toContainText('ZERO\t\t0\t\tTotal use limit of 0');
  expect(batches).toHaveLength(0);
});

test('a later batch with a bad response is reported on its own rows', async ({ page }) => {
  const { batches } = await setup(page, { badBatchAfter: 1 });
  const dialog = await openAddCodes(page);
  await dialog.locator('#cp-add-codes-tsv-paste').fill(Array.from({ length: 1500 }, (_, i) => `C${i}`).join('\n'));
  await submit(dialog).click();
  await expect(dialog.locator('[data-cp-add-codes-status]')).toContainText('1,000 created · 500 failed');
  const failures = dialog.locator('[data-cp-add-codes-failures]');
  await expect(failures).toContainText('unexpected response for this batch');
  await expect(failures).not.toContainText('nothing else was sent');
  expect(batches).toHaveLength(2);
});

test('a multi-line paste into the grid opens it in the spreadsheet import', async ({ page }) => {
  await setup(page);
  await page.goto(PAGE);
  await page.locator('[data-cp-add-codes]').first().click();
  const dialog = page.locator('dialog.coupons-dialog').filter({ has: page.locator('#cp-add-codes-tsv-paste') });
  await dialog.locator('[data-cp-add-code-val]').first().evaluate((el) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'P1\nP2\nP3');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(dialog.locator('.cp-add-codes-tsv-import')).toHaveAttribute('open', '');
  await expect(dialog.locator('#cp-add-codes-tsv-paste')).toHaveValue('P1\nP2\nP3');
  await expect(submit(dialog)).toHaveText('Import 3 codes');
});
