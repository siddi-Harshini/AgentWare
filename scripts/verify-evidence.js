import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from '../src/csv.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'evaluation');
for (const mode of ['rehearsal', 'live', 'watcher']) {
  const report = JSON.parse(readFileSync(path.join(root, `${mode}-results.json`), 'utf8'));
  const events = readFileSync(path.join(root, `${mode}-audit.jsonl`), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  let previous = '0'.repeat(64);
  for (const event of events) {
    const hash = digest(JSON.stringify([event.time, event.job_id, event.kind, event.detail, previous]));
    if (event.prev_hash !== previous || event.hash !== hash) throw new Error(`${mode}: corrupt audit event ${event.seq}.`);
    previous = event.hash;
  }
  if (previous !== report.auditIntegrity.head || events.length !== report.auditIntegrity.events) throw new Error(`${mode}: audit does not match report head/count.`);
  for (const result of report.results || [{ job: report.job }]) {
    if (result.job.output) {
      const filename = mode === 'watcher' ? 'watcher-verified.csv' : `${mode}-${result.scenario}-verified.csv`;
      const actual = digest(readFileSync(path.join(root, filename)));
      if (actual !== result.job.certificate.outputHash) throw new Error(`${mode}/${result.scenario}: output hash mismatch.`);
    }
  }
  console.log(`VERIFIED ${mode}: ${events.length} chained events, report head, and published artifact hashes.`);
}
console.log('This checks consistency against the saved report, not external signing or authenticity.');
