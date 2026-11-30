import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, verify, TARGET, digest, stringifyCSV } from '../src/csv.js';
import { SCENARIOS } from '../src/fixtures.js';

const mapping = Object.fromEntries(TARGET.map(key => [key, key]));
const driftMapping = { invoice_id: 'invoice_number', customer: 'client_name', amount: 'invoice_total', currency: 'ccy', due_date: 'payment_due' };
const csv = row => TARGET.join(',') + '\n' + row + '\n';
const rejectsCode = (fn, code) => assert.throws(fn, error => error.code === code);

test('repairs all renamed headers and preserves exact values, counts, and per-currency totals', () => {
  const result = verify(SCENARIOS.drift.csv, driftMapping);
  assert.equal(result.certificate.inputRows, 3);
  assert.equal(result.certificate.outputRows, 3);
  assert.equal(result.certificate.preservedCells, 15);
  assert.equal(result.certificate.droppedRows, 0);
  assert.equal(result.certificate.inventedValues, 0);
  assert.deepEqual(result.certificate.totals, { USD: '1730.50', EUR: '99.95' });
  assert.equal(result.certificate.outputHash, digest(result.csv));
  assert.equal(parseCSV(result.csv).rows[2][1], 'River, Inc.');
});

for (const [name, code] of [['injection', 'HOSTILE_CONTENT'], ['duplicate', 'DUPLICATE_ID'], ['ambiguous', 'AMBIGUOUS_AMOUNT'], ['extra', 'COLUMN_LOSS'], ['date', 'AMBIGUOUS_DATE']]) {
  test(`quarantines ${name} rather than making a plausible unsafe repair`, () => {
    rejectsCode(() => verify(SCENARIOS[name].csv, mapping), code);
  });
}

test('exact decimal arithmetic does not create floating-point errors', () => {
  const result = verify(csv('A,Acme,0.10,USD,2026-12-01') + 'B,Acme,0.20,USD,2026-12-01\n', mapping);
  assert.equal(result.certificate.totals.USD, '0.30');
});

test('quoted commas, quotes, newlines, BOM, and CRLF round-trip without loss', () => {
  const original = [TARGET, ['A', 'Acme, "North"\nDivision', '1.00', 'USD', '2026-12-01']];
  assert.deepEqual(parseCSV('\uFEFF' + stringifyCSV(original)).rows, original.slice(1));
});

test('no trailing newline is needed', () => {
  assert.equal(parseCSV(csv('A,Acme,1,USD,2026-12-01').trimEnd()).rows.length, 1);
});

test('trailing empty field is retained and invalid date rejected', () => {
  const input = TARGET.join(',') + '\nA,Acme,1,USD,';
  assert.equal(parseCSV(input).rows[0].length, 5);
  rejectsCode(() => verify(input, mapping), 'AMBIGUOUS_DATE');
});

for (const [label, source, code] of [
  ['malformed quoting', csv('A,"Acme,1,USD,2026-12-01'), 'MALFORMED_CSV'],
  ['text after closing quote', csv('A,"Acme"x,1,USD,2026-12-01'), 'MALFORMED_CSV'],
  ['ragged rows', csv('A,Acme,1,USD'), 'RAGGED_ROWS'],
  ['formula injection', csv('A,=IMPORTXML("x"),1,USD,2026-12-01'), 'MALFORMED_CSV'],
  ['formula cell', csv('A,=HYPERLINK(x),1,USD,2026-12-01'), 'FORMULA_INJECTION'],
  ['duplicate headers', 'invoice_id,invoice_id,amount,currency,due_date\nA,Acme,1,USD,2026-12-01', 'INVALID_HEADERS'],
  ['invalid UTF-8 replacement', csv('A,Ac\uFFFDme,1,USD,2026-12-01'), 'INVALID_ENCODING'],
  ['ambiguous date', csv('A,Acme,1,USD,01/02/2026'), 'AMBIGUOUS_DATE'],
  ['rounding required', csv('A,Acme,1.005,USD,2026-12-01'), 'AMBIGUOUS_AMOUNT'],
  ['negative payment', csv('A,Acme,-1,USD,2026-12-01'), 'FORMULA_INJECTION'],
  ['unsupported currency', csv('A,Acme,1,XYZ,2026-12-01'), 'INVALID_CURRENCY'],
  ['fractional yen', csv('A,Acme,1.01,JPY,2026-12-01'), 'INVALID_PRECISION'],
  ['empty customer', csv('A,,1,USD,2026-12-01'), 'INVALID_CUSTOMER'],
]) {
  test(`rejects ${label}`, () => rejectsCode(() => verify(source, mapping), code));
}

test('requires human approval for unknown semantic mappings', () => {
  const unknown = { invoice_id: 'reference', customer: 'buyer', amount: 'payable', currency: 'denomination', due_date: 'settlement_date' };
  rejectsCode(() => verify(SCENARIOS.approval.csv, unknown), 'APPROVAL_REQUIRED');
  assert.equal(verify(SCENARIOS.approval.csv, unknown, { approved: true }).certificate.approved, true);
});

test('approval never allows invented columns or duplicate source mappings', () => {
  rejectsCode(() => verify(SCENARIOS.drift.csv, { ...driftMapping, customer: 'missing' }, { approved: true }), 'INVALID_MAPPING');
  rejectsCode(() => verify(SCENARIOS.drift.csv, { ...driftMapping, customer: 'invoice_number' }, { approved: true }), 'INVALID_MAPPING');
});

test('known aliases cannot be reassigned to the wrong business field automatically', () => {
  rejectsCode(() => verify(csv('A,Acme,1,USD,2026-12-01'), { ...mapping, invoice_id: 'customer', customer: 'invoice_id' }), 'APPROVAL_REQUIRED');
});

test('blocks cross-batch duplicates without dropping rows', () => {
  rejectsCode(() => verify(SCENARIOS.drift.csv, driftMapping, { existingIds: new Set(['INV-1001']) }), 'CROSS_BATCH_DUPLICATE');
});

test('row and byte budgets are enforced at exact boundaries', () => {
  const oneThousand = TARGET.join(',') + '\n' + Array.from({ length: 1000 }, (_, i) => `I${i},Acme,1,USD,2026-12-01`).join('\n');
  assert.equal(verify(oneThousand, mapping).certificate.inputRows, 1000);
  rejectsCode(() => parseCSV(oneThousand + '\nI1001,Acme,1,USD,2026-12-01'), 'ROW_BUDGET');
  rejectsCode(() => parseCSV('x'.repeat(256 * 1024 + 1)), 'INPUT_TOO_LARGE');
});
