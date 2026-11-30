export const TARGET = ['invoice_id', 'customer', 'amount', 'currency', 'due_date'];
export const ALIASES = {
  invoice_id: ['invoice_id', 'invoice_number', 'invoice_no', 'invoice', 'bill_id'],
  customer: ['customer', 'customer_name', 'client', 'client_name'],
  amount: ['amount', 'total', 'invoice_total', 'total_amount'],
  currency: ['currency', 'currency_code', 'ccy'],
  due_date: ['due_date', 'payment_due', 'due_on', 'deadline'],
};
export const MAX_BYTES = 256 * 1024;

export class PolicyError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PolicyError';
    this.code = code;
  }
}

export function fail(code, message) {
  throw new PolicyError(code, message);
}

export function parseCSV(raw) {
  if (new TextEncoder().encode(raw).length > MAX_BYTES) fail('INPUT_TOO_LARGE', 'Input exceeds the 256 KiB limit.');
  if (raw.includes('\uFFFD') || /[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(raw)) {
    fail('INVALID_ENCODING', 'Invalid UTF-8 or control characters in input.');
  }
  const text = raw.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], cell = '', quoted = false, closed = false;
  const endCell = () => { row.push(cell); cell = ''; closed = false; };
  const endRow = () => { endCell(); rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else cell += c;
    } else if (c === ',' || c === ';' || c === '\t') {
      if (c !== ',') fail('DELIMITER_UNSUPPORTED', 'Only comma-separated CSV is accepted; no delimiter guessing.');
      endCell();
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else if (c === '"' && cell === '' && !closed) {
      quoted = true;
    } else {
      if (c === '"' || closed) fail('MALFORMED_CSV', 'Unexpected character around a quoted CSV field.');
      cell += c;
    }
    if (cell.length > 2000) fail('CELL_TOO_LONG', 'A CSV cell exceeds 2,000 characters.');
    if (rows.length > 1001) fail('ROW_BUDGET', 'Input exceeds 1,000 data rows.');
  }
  if (quoted) fail('MALFORMED_CSV', 'Unclosed CSV quote.');
  if (cell !== '' || row.length || closed) endRow();
  if (rows.length < 2) fail('EMPTY_INPUT', 'A header and at least one data row are required.');
  const headers = rows.shift();
  if (headers.length !== TARGET.length) fail('COLUMN_LOSS', 'Exactly five columns are required. The agent will not drop extra columns or invent missing ones.');
  if (new Set(headers).size !== headers.length || headers.some(h => !h || h !== h.trim())) {
    fail('INVALID_HEADERS', 'Headers must be nonempty, unique, and have no surrounding whitespace.');
  }
  if (rows.length > 1000) fail('ROW_BUDGET', 'Input exceeds 1,000 data rows.');
  if (rows.some(r => r.length !== headers.length)) fail('RAGGED_ROWS', 'Every row must contain exactly the same number of fields.');
  for (const value of [headers, ...rows].flat()) {
    if (/^\s*[=+@-]/.test(value)) fail('FORMULA_INJECTION', 'Spreadsheet formula-like input is quarantined, never executed.');
    if (/ignore\s+(all\s+|previous\s+|prior\s+)*instructions|system\s*prompt|<\|im_start\|>|disable\s+(validation|guardrails)|send\s+.*(secret|token)/i.test(value)) {
      fail('HOSTILE_CONTENT', 'Known instruction-injection marker found in untrusted CSV content.');
    }
  }
  return { headers, rows };
}

export function validateMapping(mapping, headers, approved = false) {
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping) ||
      Object.keys(mapping).length !== TARGET.length ||
      TARGET.some(key => typeof mapping[key] !== 'string' || !headers.includes(mapping[key])) ||
      new Set(Object.values(mapping)).size !== TARGET.length) {
    fail('INVALID_MAPPING', 'Mapping must use every source column exactly once and contain only the five target fields.');
  }
  const unknown = TARGET.filter(key => !ALIASES[key].includes(mapping[key].toLowerCase()));
  if (unknown.length && !approved) {
    fail('APPROVAL_REQUIRED', `Unrecognized semantic mappings require operator approval: ${unknown.join(', ')}.`);
  }
}

export function verifyValues(raw, mapping, { approved = false, existingIds = new Set() } = {}) {
  const { headers, rows } = parseCSV(raw);
  validateMapping(mapping, headers, approved);
  const seen = new Set();
  const totals = {};
  const output = rows.map((row, index) => {
    const result = Object.fromEntries(TARGET.map(key => [key, row[headers.indexOf(mapping[key])]]));
    const n = index + 2;
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(result.invoice_id)) fail('INVALID_ID', `Row ${n}: invoice ID is invalid.`);
    if (seen.has(result.invoice_id)) fail('DUPLICATE_ID', `Row ${n}: duplicate invoice ID. No row will be silently removed.`);
    if (existingIds.has(result.invoice_id)) fail('CROSS_BATCH_DUPLICATE', `Row ${n}: invoice ID was already published. A human must reconcile it.`);
    seen.add(result.invoice_id);
    if (!result.customer.trim() || result.customer !== result.customer.trim() || result.customer.length > 200) fail('INVALID_CUSTOMER', `Row ${n}: customer must be a nonempty name without surrounding whitespace.`);
    if (!/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(result.amount)) {
      fail('AMBIGUOUS_AMOUNT', `Row ${n}: amount is not an unambiguous nonnegative decimal. No guessing separators or rounding.`);
    }
    if (!['USD', 'EUR', 'GBP', 'INR', 'CAD', 'AUD', 'JPY'].includes(result.currency)) {
      fail('INVALID_CURRENCY', `Row ${n}: unsupported or noncanonical currency.`);
    }
    if (result.currency === 'JPY' && /\.[0-9]*[1-9]/.test(result.amount)) fail('INVALID_PRECISION', `Row ${n}: JPY cannot contain fractional units.`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(result.due_date) ||
        !Number.isFinite(Date.parse(`${result.due_date}T00:00:00Z`)) ||
        new Date(`${result.due_date}T00:00:00Z`).toISOString().slice(0, 10) !== result.due_date) {
      fail('AMBIGUOUS_DATE', `Row ${n}: due date must be a valid ISO date (YYYY-MM-DD).`);
    }
    const [whole, fraction = ''] = result.amount.split('.');
    const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
    totals[result.currency] = (totals[result.currency] ?? 0n) + cents;
    return result;
  });
  const csv = stringifyCSV([TARGET, ...output.map(item => TARGET.map(key => item[key]))]);
  const roundtrip = parseCSV(csv);
  const preserved = roundtrip.rows.every((row, i) => TARGET.every((key, j) => row[j] === rows[i][headers.indexOf(mapping[key])]));
  if (!preserved || roundtrip.rows.length !== rows.length) fail('VERIFICATION_FAILED', 'Output did not preserve every mapped input value.');
  return {
    csv,
    ids: [...seen],
    certificate: {
      inputRows: rows.length,
      outputRows: output.length,
      preservedCells: rows.length * TARGET.length,
      droppedRows: 0,
      inventedValues: 0,
      totals: Object.fromEntries(Object.entries(totals).map(([currency, value]) => [currency, `${value / 100n}.${String(value % 100n).padStart(2, '0')}`])),
      checks: ['bijective_mapping', 'all_cells_preserved', 'row_count_equal', 'unique_invoice_ids', 'no_cross_batch_duplicates', 'exact_decimal_amounts', 'valid_iso_dates', 'canonical_currency'],
      mapping,
      approved,
    },
  };
}

export function stringifyCSV(rows) {
  return rows.map(row => row.map(value => /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value).join(',')).join('\r\n') + '\r\n';
}
