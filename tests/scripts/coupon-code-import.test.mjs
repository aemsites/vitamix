import assert from 'node:assert/strict';
import test from 'node:test';
import {
  couponCodesCsv,
  couponImportFailuresTsv,
  couponImportSettings,
  couponImportZeroLimit,
  decodeCouponImportFile,
  parseCouponCodeImport,
  parseCouponExpiryCell,
  parseCouponIntCell,
  planCouponCodeGeneration,
  planCouponCodeImport,
  summarizeCouponCodeImport,
} from '../../tools/commerce-admin/coupon-code-import.js';

const fields = (parsed) => parsed.columns.map((c) => c.field);

test('parseCouponExpiryCell reads ISO and US dates as Eastern time', () => {
  assert.equal(parseCouponExpiryCell('2026-12-31T12:00'), '2026-12-31T17:00:00Z');
  assert.equal(parseCouponExpiryCell('2026-07-04 08:30:15'), '2026-07-04T12:30:15Z');
  assert.equal(parseCouponExpiryCell('12/31/2026 11:59 PM'), '2027-01-01T04:59:00Z');
  assert.equal(parseCouponExpiryCell('7/4/26 12:05 am'), '2026-07-04T04:05:00Z');
  assert.equal(parseCouponExpiryCell('2026-12-31T12:00:00Z'), '2026-12-31T12:00:00Z');
  assert.equal(parseCouponExpiryCell('2026-12-31T12:00:00-05:00'), '2026-12-31T17:00:00Z');
});

test('parseCouponExpiryCell treats a date alone as the end of that day', () => {
  assert.equal(parseCouponExpiryCell('12/31/2026'), '2027-01-01T04:59:59Z');
  assert.equal(parseCouponExpiryCell('2026-07-04'), '2026-07-05T03:59:59Z');
});

test('parseCouponExpiryCell rejects non-dates and impossible dates', () => {
  ['', '5', '46387', 'soon', '2/30/2026', '13/1/2026', '2026-12-31Z', '12/31/2026 13:00 PM'].forEach((v) => {
    assert.equal(parseCouponExpiryCell(v), null, v);
  });
});

test('parseCouponIntCell reads whole numbers only', () => {
  assert.equal(parseCouponIntCell(' 5 '), 5);
  assert.equal(parseCouponIntCell('0'), 0);
  assert.equal(parseCouponIntCell('1,000'), 1000);
  assert.equal(parseCouponIntCell('1.5'), null);
  assert.equal(parseCouponIntCell('-1'), null);
  assert.equal(parseCouponIntCell(''), null);
});

test('one code per line, uppercased; blank lines and a BOM are ignored', () => {
  const parsed = parseCouponCodeImport('\uFEFFsave1\n\n  save2  \r\nSAVE3\n');
  assert.equal(parsed.header, false);
  assert.deepEqual(parsed.rows.map((r) => r.code), ['SAVE1', 'SAVE2', 'SAVE3']);
  assert.deepEqual(parsed.rows.map((r) => r.line), [1, 3, 4]);
  assert.deepEqual(parsed.blocking, []);
});

test('without a header, a number column alone is the total use limit', () => {
  const parsed = parseCouponCodeImport('A\t5\nB\t\nC\t1');
  assert.deepEqual(fields(parsed), ['code', 'usageLimit']);
  assert.deepEqual(parsed.rows, [
    { line: 1, code: 'A', usageLimit: 5 },
    { line: 2, code: 'B' },
    { line: 3, code: 'C', usageLimit: 1 },
  ]);
});

test('without a header, columns are classified by their values in any order', () => {
  const parsed = parseCouponCodeImport('A\t10\t12/31/2026\t1\nB\t20\t\t2');
  assert.deepEqual(fields(parsed), ['code', 'usageLimit', 'expiresAt', 'usesPerCustomer']);
  assert.deepEqual(parsed.rows[0], {
    line: 1, code: 'A', usageLimit: 10, expiresAt: '2027-01-01T04:59:59Z', usesPerCustomer: 1,
  });
  assert.deepEqual(parsed.rows[1], {
    line: 2, code: 'B', usageLimit: 20, usesPerCustomer: 2,
  });
});

test('comma-separated files work too, with quoted cells', () => {
  const parsed = parseCouponCodeImport('"A","2026-12-31",3\nB,,4');
  assert.deepEqual(fields(parsed), ['code', 'expiresAt', 'usageLimit']);
  assert.equal(parsed.rows[0].expiresAt, '2027-01-01T04:59:59Z');
  assert.equal(parsed.rows[1].usageLimit, 4);
});

test('quoted cells may contain the delimiter and escaped quotes', () => {
  const parsed = parseCouponCodeImport('A,"1,000",2\n"B" , "2,500" ,\n"C""D",1,1');
  assert.deepEqual(fields(parsed), ['code', 'usageLimit', 'usesPerCustomer']);
  assert.deepEqual(parsed.rows, [
    {
      line: 1, code: 'A', usageLimit: 1000, usesPerCustomer: 2,
    },
    { line: 2, code: 'B', usageLimit: 2500 },
  ]);
  assert.equal(parsed.problems[0].code, 'C"D');
  assert.deepEqual(parseCouponCodeImport('"X\tY"\t5').rows, []);
});

test('decodeCouponImportFile reads UTF-16 with a BOM and UTF-8', () => {
  const utf16le = (text) => {
    const bytes = [0xFF, 0xFE];
    [...text].forEach((ch) => bytes.push(ch.charCodeAt(0) & 0xFF, ch.charCodeAt(0) >> 8));
    return new Uint8Array(bytes).buffer;
  };
  const utf16be = (text) => {
    const bytes = [0xFE, 0xFF];
    [...text].forEach((ch) => bytes.push(ch.charCodeAt(0) >> 8, ch.charCodeAt(0) & 0xFF));
    return new Uint8Array(bytes).buffer;
  };
  assert.equal(decodeCouponImportFile(utf16le('Code\tLimit\r\nA\t1')), 'Code\tLimit\r\nA\t1');
  assert.equal(decodeCouponImportFile(utf16be('A\t1')), 'A\t1');
  assert.equal(decodeCouponImportFile(new TextEncoder().encode('\uFEFFA\t1').buffer), 'A\t1');
  assert.equal(decodeCouponImportFile(new TextEncoder().encode('Ä,1').buffer), 'Ä,1');
  assert.deepEqual(parseCouponCodeImport(decodeCouponImportFile(utf16le('A\t5'))).rows, [{ line: 1, code: 'A', usageLimit: 5 }]);
});

test('a limit of 0 skips the row', () => {
  const parsed = parseCouponCodeImport('A\t0\t1\nB\t2\t0\nC\t3\t1');
  assert.deepEqual(parsed.rows.map((r) => r.code), ['C']);
  assert.match(parsed.problems[0].message, /Total use limit of 0 would make the code unusable/);
  assert.match(parsed.problems[1].message, /Uses per customer of 0/);
  assert.deepEqual(parseCouponCodeImport('A\t0\nB\t0').blocking, ['No valid codes to import.']);
  assert.equal(couponImportZeroLimit({ usageLimit: 1 }), '');
});

test('"uses" headers are not read as a limit', () => {
  const parsed = parseCouponCodeImport('Code\tUses\tTotal uses\nA\t0\t0');
  assert.deepEqual(fields(parsed), ['code', null, null]);
  assert.deepEqual(parsed.rows, [{ line: 2, code: 'A' }]);
});

test('a column mixing dates and numbers blocks the import', () => {
  const parsed = parseCouponCodeImport('A\t5\nB\t12/31/2026\nC\tsoon');
  assert.equal(parsed.columns[1].kind, 'unrecognized');
  assert.equal(parsed.columns[1].field, null);
  assert.equal(parsed.blocking.length, 1);
  assert.match(parsed.blocking[0], /Column 2/);
});

test('a third number column or a second date column blocks the import without a header', () => {
  assert.equal(parseCouponCodeImport('A\t1\t2\t3').blocking.length, 1);
  assert.equal(parseCouponCodeImport('A\t1/1/2027\t2/1/2027').blocking.length, 1);
});

test('an empty column is ignored', () => {
  const parsed = parseCouponCodeImport('A\t\t5\nB\t\t6');
  assert.deepEqual(fields(parsed), ['code', null, 'usageLimit']);
  assert.equal(parsed.columns[1].kind, 'empty');
  assert.deepEqual(parsed.blocking, []);
});

test('a header row maps columns by name, ignores unknown ones and reports bad cells per row', () => {
  const parsed = parseCouponCodeImport([
    'Code\tUses per customer\tNotes\tExpires (ET)\tTotal use limit',
    'a\t1\thello\t2026-12-31T12:00\t5',
    'b\tx\t\t\t',
    'c\t\t\tnot a date\t',
  ].join('\n'));
  assert.equal(parsed.header, true);
  assert.deepEqual(fields(parsed), ['code', 'usesPerCustomer', null, 'expiresAt', 'usageLimit']);
  assert.equal(parsed.columns[2].kind, 'ignored');
  assert.deepEqual(parsed.blocking, []);
  assert.deepEqual(parsed.rows, [{
    line: 2, code: 'A', usesPerCustomer: 1, expiresAt: '2026-12-31T17:00:00Z', usageLimit: 5,
  }]);
  assert.deepEqual(parsed.problems.map((p) => [p.line, p.code]), [[3, 'B'], [4, 'C']]);
  assert.match(parsed.problems[0].message, /Uses per customer: not a whole number/);
  assert.match(parsed.problems[1].message, /Expires \(ET\): not a date/);
});

test('a first row that looks like data is not a header', () => {
  const parsed = parseCouponCodeImport('CODE\t5\nB\t6');
  assert.equal(parsed.header, false);
  assert.deepEqual(parsed.rows.map((r) => r.code), ['CODE', 'B']);
  assert.equal(parseCouponCodeImport('CODE0\nCODE1').header, false);
});

test('invalid and duplicate codes are skipped and reported', () => {
  const parsed = parseCouponCodeImport('A\nbad code\nB\na\nX'.replace('X', 'Y'.repeat(65)));
  assert.deepEqual(parsed.rows.map((r) => r.code), ['A', 'B']);
  assert.deepEqual(parsed.problems.map((p) => p.line), [2, 4, 5]);
  assert.match(parsed.problems[1].message, /duplicate of line 1/);
});

test('nothing valid blocks the import', () => {
  assert.deepEqual(parseCouponCodeImport('bad code').blocking, ['No valid codes to import.']);
  assert.deepEqual(parseCouponCodeImport('   \n').blocking, []);
});

test('couponImportSettings reports shared and varying settings', () => {
  const settings = couponImportSettings([
    {
      line: 1, code: 'A', usageLimit: 1, expiresAt: 'x',
    },
    { line: 2, code: 'B', usageLimit: 1 },
  ]);
  assert.deepEqual(settings.usageLimit, { shared: true, value: 1, distinct: 1 });
  assert.deepEqual(settings.expiresAt, { shared: false, distinct: 2 });
  assert.deepEqual(settings.usesPerCustomer, { shared: true, value: undefined, distinct: 1 });
});

test('planCouponCodeImport sends shared settings once per batch and the rest per item', () => {
  const rows = [
    {
      line: 1, code: 'A', usageLimit: 1, expiresAt: 'e1',
    },
    {
      line: 2, code: 'B', usageLimit: 1, expiresAt: 'e2',
    },
    { line: 3, code: 'C', usageLimit: 1 },
  ];
  const [batch] = planCouponCodeImport('t', rows);
  assert.deepEqual(batch.body, {
    typeId: 't',
    usageLimit: 1,
    items: [{ code: 'A', expiresAt: 'e1' }, { code: 'B', expiresAt: 'e2' }, { code: 'C' }],
  });
});

test('planCouponCodeImport splits into batches and hoists per batch', () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({ line: i + 1, code: `C${i}`, usageLimit: i < 3 ? 1 : 2 }));
  const batches = planCouponCodeImport('t', rows, 3);
  assert.equal(batches.length, 2);
  assert.equal(batches[0].body.usageLimit, 1);
  assert.deepEqual(batches[0].body.items, [{ code: 'C0' }, { code: 'C1' }, { code: 'C2' }]);
  assert.equal(batches[1].body.usageLimit, 2);
  assert.deepEqual(batches[1].rows.map((r) => r.line), [4, 5]);
});

test('summarizeCouponCodeImport counts created, existing and failed rows', () => {
  const rows = (codes, start) => codes.map((code, i) => ({ line: start + i, code }));
  const summary = summarizeCouponCodeImport('t', [
    {
      rows: rows(['A', 'B', 'C', 'D', 'E'], 2),
      results: [
        { code: 'A', status: 201 },
        { code: 'B', status: 409, typeId: 't' },
        { code: 'C', status: 409, typeId: 'other' },
        { code: 'D', status: 400, message: 'usageLimit: non-integer' },
        { code: 'E', status: 500, message: 'write failed' },
      ],
    },
    { rows: rows(['F', 'G'], 7), error: 'Network down' },
  ], [{ line: 1, code: 'BAD!', message: 'invalid code' }]);
  assert.equal(summary.created, 1);
  assert.equal(summary.existed, 1);
  assert.deepEqual(summary.failed.map((f) => [f.line, f.code, f.message]), [
    [1, 'BAD!', 'invalid code'],
    [4, 'C', 'already exists in coupon other'],
    [5, 'D', 'usageLimit: non-integer'],
    [6, 'E', 'write failed'],
    [7, 'F', 'Network down'],
    [8, 'G', 'Network down'],
  ]);
});

test('couponImportFailuresTsv has a header row, the settings and one row per failure', () => {
  assert.equal(
    couponImportFailuresTsv([
      { line: 3, code: 'A', message: 'bad\tthing\nhere' },
      {
        line: 4, code: 'B', message: 'x', values: { expiresAt: '2027-01-01T04:59:59Z', usesPerCustomer: '1' },
      },
    ]),
    'Code\tExpires\tUsage limit\tUses per customer\tError\tLine\nA\t\t\t\tbad thing here\t3\nB\t2027-01-01T04:59:59Z\t\t1\tx\t4',
  );
});

test('failed rows pasted back keep their settings', () => {
  const parsed = parseCouponCodeImport('C1\t12/31/2026\t5\t1\nC2\t7/4/2026 3:00 PM\t\t2');
  const [batch] = planCouponCodeImport('t', parsed.rows);
  const summary = summarizeCouponCodeImport('t', [{ rows: batch.rows, error: 'timeout' }]);
  const again = parseCouponCodeImport(couponImportFailuresTsv(summary.failed));
  assert.equal(again.header, true);
  assert.deepEqual(again.blocking, []);
  assert.deepEqual(
    again.rows.map(({ line, ...r }) => r),
    parsed.rows.map(({ line, ...r }) => r),
  );
});

test('skipped rows pasted back keep their cells so they can be fixed', () => {
  const parsed = parseCouponCodeImport('Code\tExpires\tLimit\nbad code\t12/31/2026\t5\nOK\tsoon\t5');
  const tsv = couponImportFailuresTsv(summarizeCouponCodeImport('t', [], parsed.problems).failed);
  assert.match(tsv, /\nBAD CODE\t12\/31\/2026\t5\t\tinvalid code[^\n]*\t2\n/);
  assert.match(tsv, /\nOK\tsoon\t5\t\tExpires: not a date\t3$/);
});

test('40,000 rows parse quickly', () => {
  const text = Array.from({ length: 40000 }, (_, i) => `CODE${i}\t12/31/2026\t1`).join('\n');
  const started = Date.now();
  const parsed = parseCouponCodeImport(text);
  assert.equal(parsed.rows.length, 40000);
  assert.ok(Date.now() - started < 2000);
  const batches = planCouponCodeImport('t', parsed.rows);
  assert.equal(batches.length, 40);
  assert.deepEqual(batches[0].body.items[0], { code: 'CODE0' });
});

test('couponCodesCsv writes a Code column that imports back', () => {
  assert.equal(couponCodesCsv(['A-1', 'B_2']), 'Code\nA-1\nB_2\n');
  assert.equal(couponCodesCsv(['X,Y', 'Q"R']), 'Code\n"X,Y"\n"Q""R"\n');
  assert.deepEqual(parseCouponCodeImport(couponCodesCsv(['A-1', 'B_2'])).rows.map((r) => r.code), ['A-1', 'B_2']);
});

test('planCouponCodeGeneration splits counts into API-sized batches', () => {
  assert.deepEqual(planCouponCodeGeneration(1), [1]);
  assert.deepEqual(planCouponCodeGeneration(500), [500]);
  assert.deepEqual(planCouponCodeGeneration(1200), [500, 500, 200]);
  assert.equal(planCouponCodeGeneration(50000).length, 100);
  assert.deepEqual(planCouponCodeGeneration(0), []);
  assert.deepEqual(planCouponCodeGeneration('x'), []);
  assert.deepEqual(planCouponCodeGeneration(7, 3), [3, 3, 1]);
});
