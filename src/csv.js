import { createHash } from 'node:crypto';
import { verifyValues } from './contract.js';

export { TARGET, ALIASES, MAX_BYTES, PolicyError, fail, parseCSV, validateMapping, stringifyCSV } from './contract.js';
export const digest = value => createHash('sha256').update(value).digest('hex');

export function verify(raw, mapping, options) {
  const result = verifyValues(raw, mapping, options);
  return {
    ...result,
    certificate: { inputHash: digest(raw), outputHash: digest(result.csv), ...result.certificate },
  };
}
