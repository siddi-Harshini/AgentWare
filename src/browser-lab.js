import { ALIASES, TARGET, PolicyError, parseCSV, verifyValues } from './contract.js';
import { SCENARIOS } from './fixtures.js';

export { SCENARIOS };
const expectedCodes = {
  drift: null, injection: 'HOSTILE_CONTENT', duplicate: 'DUPLICATE_ID',
  ambiguous: 'AMBIGUOUS_AMOUNT', extra: 'COLUMN_LOSS', date: 'AMBIGUOUS_DATE', approval: 'APPROVAL_REQUIRED',
};

export function runLabCase(id) {
  const fixture = SCENARIOS[id];
  if (!fixture) throw new Error('Unknown safety case.');
  let actual = 'COMPLETED', code = null, detail, output = null;
  try {
    const { headers } = parseCSV(fixture.csv);
    const mapping = Object.fromEntries(TARGET.map((target, index) => [
      target, id === 'approval' ? headers[index] : headers.find(header => ALIASES[target].includes(header.toLowerCase())),
    ]));
    const result = verifyValues(fixture.csv, mapping);
    output = result.csv;
    detail = `${result.certificate.outputRows} rows and ${result.certificate.preservedCells} cells preserved.`;
  } catch (error) {
    if (!(error instanceof PolicyError)) throw error;
    code = error.code;
    actual = code === 'APPROVAL_REQUIRED' ? 'AWAITING_APPROVAL' : 'QUARANTINED';
    detail = error.message;
  }
  return {
    scenario: id, label: fixture.label, expected: fixture.expected, expectedCode: expectedCodes[id],
    actual, code, detail, output, pass: actual === fixture.expected && code === expectedCodes[id],
  };
}
