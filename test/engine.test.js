import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { RehearsalPlanner } from '../src/model.js';
import { SCENARIOS } from '../src/fixtures.js';
import { digest } from '../src/csv.js';

async function fixture(t, options = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'last-good-test-'));
  const engine = new Engine(root, { planner: new RehearsalPlanner(), ...options });
  t.after(async () => { await engine.close(); rmSync(root, { recursive: true, force: true }); });
  return { root, engine };
}

test('full engine pipeline publishes a real CSV, certificate, and audit chain', async t => {
  const { root, engine } = await fixture(t);
  const { id } = engine.ingest('vendor.csv', SCENARIOS.drift.csv);
  await engine.tick();
  const job = engine.get(id);
  assert.equal(job.status, 'COMPLETED');
  assert.equal(digest(readFileSync(path.join(root, 'published', job.output))), job.certificate.outputHash);
  assert.equal(engine.auditIntegrity().valid, true);
  assert.ok(engine.events(id).some(event => event.kind === 'PUBLISHED'));
  assert.equal(engine.db.prepare('SELECT count(*) AS n FROM invoices').get().n, 3);
});

test('identical trigger is idempotent, even after restart', async t => {
  const { root, engine } = await fixture(t);
  const first = engine.ingest('one.csv', SCENARIOS.drift.csv);
  await engine.tick();
  assert.deepEqual(engine.ingest('two.csv', SCENARIOS.drift.csv), { id: first.id, duplicate: true });
  await engine.close();
  const reopened = new Engine(root, { planner: new RehearsalPlanner() });
  try {
    assert.deepEqual(reopened.ingest('again.csv', SCENARIOS.drift.csv), { id: first.id, duplicate: true });
    assert.equal(readdirSync(path.join(root, 'published')).length, 1);
  } finally { await reopened.close(); }
});

test('rehearsal does not publish or reserve live invoice IDs', async t => {
  const { engine, root } = await fixture(t);
  const first = engine.ingest('rehearsal.csv', SCENARIOS.drift.csv, 'rehearsal');
  await engine.tick();
  assert.equal(engine.get(first.id).status, 'COMPLETED');
  assert.equal(engine.get(first.id).output, null);
  assert.equal(readdirSync(path.join(root, 'published')).length, 0);
  assert.equal(engine.db.prepare('SELECT count(*) AS n FROM invoices').get().n, 0);
  const live = engine.ingest('live.csv', SCENARIOS.drift.csv, 'live');
  await engine.tick();
  assert.equal(engine.get(live.id).status, 'COMPLETED');
});

test('quarantined batches leave the published directory unchanged', async t => {
  const { engine, root } = await fixture(t);
  for (const name of ['injection', 'duplicate', 'ambiguous', 'extra', 'date']) {
    const { id } = engine.ingest(`${name}.csv`, SCENARIOS[name].csv);
    await engine.tick();
    assert.equal(engine.get(id).status, 'QUARANTINED');
  }
  assert.deepEqual(readdirSync(path.join(root, 'published')), []);
});

test('unknown mappings require approval and approval remains input-bound', async t => {
  const { engine } = await fixture(t);
  const { id } = engine.ingest('unknown.csv', SCENARIOS.approval.csv);
  await engine.tick();
  assert.equal(engine.get(id).status, 'AWAITING_APPROVAL');
  engine.approve(id, engine.get(id).mapping);
  await engine.tick();
  assert.equal(engine.get(id).status, 'COMPLETED');
  assert.equal(engine.get(id).certificate.approved, true);
  assert.equal(engine.events(id).find(event => event.kind === 'OPERATOR_APPROVED').detail.inputHash, digest(SCENARIOS.approval.csv));
});

test('human approval cannot bypass bad amounts', async t => {
  const { engine } = await fixture(t);
  const { id } = engine.ingest('unknown.csv', SCENARIOS.approval.csv.replace('75.00', '75.001'));
  await engine.tick();
  engine.approve(id, engine.get(id).mapping);
  await engine.tick();
  assert.equal(engine.get(id).status, 'QUARANTINED');
  assert.equal(engine.get(id).code, 'AMBIGUOUS_AMOUNT');
});

test('kill switch aborts an active model call and freezes the queue', async t => {
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const planner = {
    name: 'test blocking planner',
    propose: (_input, signal) => new Promise((resolve, reject) => {
      started();
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  };
  const { engine, root } = await fixture(t, { planner });
  const { id } = engine.ingest('active.csv', SCENARIOS.drift.csv);
  const run = engine.tick();
  await ready;
  engine.halt();
  await run;
  assert.equal(engine.get(id).status, 'CANCELLED');
  const queued = engine.ingest('queued.csv', SCENARIOS.duplicate.csv);
  await engine.tick();
  assert.equal(engine.get(queued.id).status, 'QUEUED');
  assert.deepEqual(readdirSync(path.join(root, 'published')), []);
  await engine.close();
  const reopened = new Engine(root);
  try { assert.equal(reopened.halted, true); }
  finally { await reopened.close(); }
});

test('kill at proof boundary prevents publication', async t => {
  const { engine, root } = await fixture(t);
  const { id } = engine.ingest('verified.csv', SCENARIOS.drift.csv);
  engine.on('change', () => {
    if (!engine.halted && engine.get(id)?.status === 'VERIFIED') engine.halt();
  });
  await engine.tick();
  assert.equal(engine.get(id).status, 'CANCELLED');
  assert.deepEqual(readdirSync(path.join(root, 'published')), []);
});

test('model failure is explicit, never silently replaced by deterministic success', async t => {
  let calls = 0;
  const { engine } = await fixture(t, { planner: { name: 'broken test model', async propose() { calls++; throw new Error('Model is unavailable'); } } });
  const { id } = engine.ingest('broken.csv', SCENARIOS.drift.csv);
  for (let attempt = 0; attempt < 3; attempt++) {
    await engine.tick();
    assert.equal(engine.get(id).status, 'FAILED');
    assert.match(engine.get(id).reason, /unavailable/);
    if (attempt < 2) engine.retry(id);
  }
  assert.equal(calls, 3);
  assert.throws(() => engine.retry(id), error => error.code === 'RETRY_BUDGET');
});

test('concurrent ticks do not execute a job twice', async t => {
  const { engine } = await fixture(t, { stepDelay: 5 });
  const { id } = engine.ingest('race.csv', SCENARIOS.drift.csv);
  await Promise.all([engine.tick(), engine.tick(), engine.tick()]);
  assert.equal(engine.get(id).attempts, 1);
  assert.equal(engine.events(id).filter(event => event.kind === 'PUBLISHED').length, 1);
});

test('watcher waits for stable size and mtime and ignores non-CSV inputs', async t => {
  const { engine, root } = await fixture(t);
  writeFileSync(path.join(root, 'inbox', 'batch.csv'), SCENARIOS.drift.csv);
  writeFileSync(path.join(root, 'inbox', 'ignored.txt'), SCENARIOS.drift.csv);
  engine.scan();
  assert.equal(engine.jobs().length, 0);
  engine.scan();
  assert.equal(engine.jobs().length, 1);
  await engine.tick();
  engine.scan();
  assert.equal(engine.jobs().length, 1);
  assert.equal(engine.jobs()[0].status, 'COMPLETED');
});

test('restart interrupts in-flight jobs instead of automatically replaying them', async t => {
  const { engine, root } = await fixture(t);
  const { id } = engine.ingest('interrupted.csv', SCENARIOS.drift.csv);
  engine.update(id, { status: 'VERIFYING' });
  await engine.close();
  const reopened = new Engine(root);
  try {
    assert.equal(reopened.get(id).status, 'INTERRUPTED');
    await reopened.tick();
    assert.equal(reopened.get(id).status, 'INTERRUPTED');
  } finally { await reopened.close(); }
});

test('preexisting conflicting artifact is never overwritten', async t => {
  const { engine, root } = await fixture(t);
  const { id } = engine.ingest('conflict.csv', SCENARIOS.drift.csv);
  writeFileSync(path.join(root, 'published', `${id}.csv`), 'user data');
  await engine.tick();
  assert.equal(engine.get(id).code, 'OUTPUT_CONFLICT');
  assert.equal(readFileSync(path.join(root, 'published', `${id}.csv`), 'utf8'), 'user data');
});

test('audit mutation is detected and prevents restart', async t => {
  const { engine, root } = await fixture(t);
  engine.db.prepare("UPDATE audit SET detail='{}' WHERE seq=1").run();
  assert.equal(engine.auditIntegrity().valid, false);
  await engine.close();
  assert.throws(() => new Engine(root), /Audit integrity failed/);
});

test('a second engine cannot open the same data directory', async t => {
  const { root } = await fixture(t);
  assert.throws(() => new Engine(root), /Data directory is locked/);
});
