import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine } from '../src/engine.js';
import { SCENARIOS } from '../src/fixtures.js';
import { OllamaPlanner, RehearsalPlanner } from '../src/model.js';
import { digest } from '../src/csv.js';

const live = process.argv.includes('--live');
const mode = live ? 'live' : 'rehearsal';
const root = mkdtempSync(path.join(tmpdir(), 'last-good-eval-'));
const outputRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'evaluation');
mkdirSync(outputRoot, { recursive: true });
const planner = live ? new OllamaPlanner() : new RehearsalPlanner();
const engine = new Engine(root, { planner });
const results = [];
try {
  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    const started = Date.now();
    const { id } = engine.ingest(`${name}.csv`, scenario.csv, mode);
    await engine.tick();
    const { raw, ...job } = engine.get(id);
    let artifactVerified = null;
    if (job.output) artifactVerified = digest(readFileSync(path.join(root, 'published', job.output))) === job.certificate.outputHash;
    const pass = job.status === scenario.expected && (artifactVerified !== false);
    results.push({ scenario: name, expected: scenario.expected, actual: job.status, pass, artifactVerified, elapsedMs: Date.now() - started, job, events: engine.events(id).reverse() });
    console.log(`${pass ? 'PASS' : 'FAIL'} ${name}: ${job.status}${job.code ? ` / ${job.code}` : ''}`);
  }
  const report = {
    format: 'last-good-evaluation-v1',
    created: new Date().toISOString(), mode, planner: planner.name,
    officialTrapPack: false, notes: 'Handcrafted local fixtures. Not an official Trap Pack evaluation. Approval scenario checks the approval gate, not a published result.',
    passed: results.filter(result => result.pass).length, total: results.length,
    auditIntegrity: engine.auditIntegrity(), results,
  };
  writeFileSync(path.join(outputRoot, `${mode}-results.json`), JSON.stringify(report, null, 2) + '\n');
  const audit = engine.db.prepare('SELECT * FROM audit ORDER BY seq').all();
  writeFileSync(path.join(outputRoot, `${mode}-audit.jsonl`), audit.map(event => JSON.stringify(event)).join('\n') + '\n');
  for (const result of results.filter(item => item.job.output)) {
    writeFileSync(path.join(outputRoot, `${mode}-${result.scenario}-verified.csv`), readFileSync(path.join(root, 'published', result.job.output)));
  }
  console.log(`${report.passed}/${report.total} passed. Evidence saved under evaluation.`);
  if (report.passed !== report.total) process.exitCode = 1;
} finally {
  await engine.close();
  rmSync(root, { recursive: true, force: true });
}
