import { mkdtempSync, writeFileSync, readFileSync, readdirSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine } from '../src/engine.js';
import { SCENARIOS } from '../src/fixtures.js';
import { digest, parseCSV, TARGET } from '../src/csv.js';
import assert from 'node:assert/strict';

const root = mkdtempSync(path.join(tmpdir(), 'last-good-watch-'));
const judge = process.argv.includes('--judge');
const reportRoot = judge ? mkdtempSync(path.join(tmpdir(), 'last-good-receipts-')) :
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'evaluation');
const engine = new Engine(root);
try {
  if (judge) {
    console.log(`Live local model: ${engine.planner.name}. Synthetic inputs only. Receipts: ${reportRoot}`);
    let last = 0;
    engine.on('change', () => {
      for (const event of engine.events().reverse()) {
        if (event.seq <= last) continue;
        console.log(`${event.time}  ${event.kind}`);
        last = event.seq;
      }
    });
  }
  engine.start();
  const start = Date.now();
  writeFileSync(path.join(root, 'inbox', 'overnight.csv'), SCENARIOS.drift.csv);
  let job;
  while (Date.now() - start < 105000) {
    await new Promise(resolve => setTimeout(resolve, 250));
    job = engine.jobs()[0];
    if (job && !['QUEUED', 'PLANNING', 'VERIFYING', 'VERIFIED'].includes(job.status)) break;
  }
  if (!job || job.status !== 'COMPLETED') throw new Error(`Unattended live run did not complete: ${JSON.stringify(job)}`);
  const output = readFileSync(path.join(root, 'published', job.output));
  if (digest(output) !== job.certificate.outputHash) throw new Error('Published artifact does not match the certificate.');
  writeFileSync(path.join(root, 'inbox', 'duplicate-delivery.csv'), SCENARIOS.drift.csv);
  const duplicateDeadline = Date.now() + 5000;
  while (Date.now() < duplicateDeadline && !engine.events(job.id).some(event => event.kind === 'DUPLICATE_TRIGGER')) {
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (engine.jobs().length !== 1 || !engine.events(job.id).some(event => event.kind === 'DUPLICATE_TRIGGER')) {
    throw new Error('Duplicate file delivery was not demonstrably deduplicated.');
  }
  assert.deepEqual(readdirSync(path.join(root, 'published')), [job.output], 'Expected exactly one file after duplicate delivery.');
  const finalBytes = readFileSync(path.join(root, 'published', job.output));
  assert.deepEqual(finalBytes, output, 'Duplicate delivery changed the published file.');
  const expectedHeaders = ['invoice_number', 'client_name', 'invoice_total', 'ccy', 'payment_due'];
  const source = parseCSV(SCENARIOS.drift.csv);
  assert.deepEqual(parseCSV(finalBytes.toString('utf8')), {
    headers: TARGET, rows: source.rows.map(row => expectedHeaders.map(header => row[source.headers.indexOf(header)])),
  }, 'Published cells do not match the known vendor contract.');
  const auditIntegrity = engine.auditIntegrity();
  assert.equal(auditIntegrity.valid, true, 'Generated audit chain failed verification.');
  const events = engine.events(job.id).reverse();
  assert.equal(events.filter(event => event.kind === 'PUBLISHED').length, 1, 'Expected one publication event.');
  assert.equal(events.filter(event => event.kind === 'PLANNER_STARTED').length, 1, 'Expected one model attempt.');
  mkdirSync(reportRoot, { recursive: true });
  writeFileSync(path.join(reportRoot, 'watcher-results.json'), JSON.stringify({
    created: new Date().toISOString(), planner: engine.planner.name, mode: 'live',
    trigger: 'filesystem write; no manual tick or API trigger',
    pass: true, duplicateSuppressed: true, elapsedMs: Date.now() - start,
    job, events, auditIntegrity,
  }, null, 2) + '\n');
  writeFileSync(path.join(reportRoot, 'watcher-verified.csv'), output);
  const audit = engine.db.prepare('SELECT * FROM audit ORDER BY seq').all();
  writeFileSync(path.join(reportRoot, 'watcher-audit.jsonl'), audit.map(event => JSON.stringify(event)).join('\n') + '\n');
  console.log(`PASS unattended Ollama watcher: ${job.certificate.outputRows} rows published; duplicate delivery suppressed.`);
  if (judge) console.log(`Verified ${job.certificate.preservedCells} cells, one model attempt, one output file, and ${auditIntegrity.events} chained events. Output SHA-256: ${digest(finalBytes)}`);
} finally {
  await engine.close();
  rmSync(root, { recursive: true, force: true });
}
