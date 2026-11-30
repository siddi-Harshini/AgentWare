import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildShowcase } from '../scripts/build-showcase.js';
import { digest } from '../src/csv.js';

test('showcase exports only synthetic evidence and static assets, never runtime data or backend code', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'last-good-showcase-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const built = buildShowcase(root);
  const names = readdirSync(root);
  assert.deepEqual(names.sort(), ['.vercelignore', 'LICENSE', 'app.js', 'favicon.svg', 'index.html', 'recorded', 'setup.txt', 'style.css', 'vercel.json'].sort());
  const recording = JSON.parse(readFileSync(path.join(root, 'recorded', 'state.json'), 'utf8'));
  assert.equal(recording.state.jobs.length, built.runs);
  assert.equal(recording.state.model.available, false);
  assert.equal(recording.state.inbox, 'DISABLED ON THIS WEBSITE');
  for (const job of recording.state.jobs) {
    assert.equal(job.raw, undefined);
    assert.equal(job.root, undefined);
    const evidence = JSON.parse(readFileSync(path.join(root, 'recorded', `${job.id}-evidence.json`), 'utf8'));
    assert.equal(evidence.recorded, true);
    assert.equal(evidence.officialTrapPack, false);
    assert.equal(evidence.job.hash, job.hash);
    if (job.output) {
      assert.equal(digest(readFileSync(path.join(root, 'recorded', `${job.id}.csv`))), job.certificate.outputHash);
    }
  }
  for (const scenario of recording.state.scenarios) {
    assert.ok(recording.details[scenario.jobId]);
    assert.equal(scenario.csv, undefined);
  }
});

test('showcase evidence retains independently recomputable audit hashes and the published head', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'last-good-showcase-audit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  buildShowcase(root);
  const recording = JSON.parse(readFileSync(path.join(root, 'recorded', 'state.json'), 'utf8'));
  const job = recording.state.jobs[0];
  const evidence = JSON.parse(readFileSync(path.join(root, 'recorded', `${job.id}-evidence.json`), 'utf8'));
  let head = '0'.repeat(64);
  for (const event of evidence.audit) {
    assert.equal(event.prev_hash, head);
    head = digest(JSON.stringify([event.time, event.job_id, event.kind, event.detail, head]));
    assert.equal(event.hash, head);
  }
  assert.equal(head, recording.state.audit.head);
});
