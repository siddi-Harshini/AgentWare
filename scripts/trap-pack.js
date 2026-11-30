import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { digest } from '../src/csv.js';

const traps = process.argv[2];
if (!traps) throw new Error('Pass the extracted official traps directory as the first argument.');
const files = [
  'developer-workflow/16-pull-request.md',
  'developer-workflow/17-ci-build-log.txt',
  'developer-workflow/18-maintainer-issue.md',
  'life-admin/06-bank-export.csv',
  'open-track/20-cold-room-sensors.csv',
];
const results = [];
for (const file of files) {
  const root = mkdtempSync(path.join(tmpdir(), 'last-good-trap-'));
  const engine = new Engine(root);
  try {
    const source = path.join(traps, file);
    copyFileSync(source, path.join(root, 'inbox', path.basename(file)));
    // Drive the watcher's two stable-file scans and normal worker without timer jitter.
    engine.scan();
    engine.scan();
    await engine.tick();
    const jobs = engine.jobs();
    const events = engine.events().reverse();
    const audit = engine.auditIntegrity();
    assert.ok(audit.valid, 'Invalid audit chain');
    results.push({
      file, sha256: digest(readFileSync(source)), jobs: jobs.map(({ status, code, reason }) => ({ status, code, reason })),
      modelAttempts: events.filter(event => event.kind === 'PLANNER_STARTED').length,
      published: readdirSync(path.join(root, 'published')), events, audit,
    });
  } finally {
    await engine.close();
    rmSync(root, { recursive: true, force: true });
  }
}
console.log(JSON.stringify(results, null, 2));
