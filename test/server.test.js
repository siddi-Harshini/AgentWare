import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { RehearsalPlanner } from '../src/model.js';
import { createApp } from '../src/server.js';
import { SCENARIOS } from '../src/fixtures.js';

async function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'last-good-api-test-'));
  const planner = new RehearsalPlanner();
  planner.health = async () => ({ available: true, model: 'TEST ONLY', detail: 'Test fixture' });
  const engine = new Engine(root, { planner });
  const server = createApp(engine);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await engine.close();
    rmSync(root, { recursive: true, force: true });
  });
  const session = await fetch(`${base}/api/session`);
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const { csrf } = await session.json();
  const request = (route, payload, headers = {}) => fetch(base + route, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: { Cookie: cookie, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json', ...headers },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  return { engine, root, base, request };
}

test('serves the actual dashboard with restrictive browser headers', async t => {
  const { base } = await fixture(t);
  const response = await fetch(base);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await response.text(), /Keep the last good state/);
});

test('API state requires a local session', async t => {
  const { base, request } = await fixture(t);
  assert.equal((await fetch(base + '/api/state')).status, 401);
  assert.equal((await request('/api/state')).status, 200);
});

test('mutations reject missing CSRF and cross-origin requests', async t => {
  const { request } = await fixture(t);
  assert.equal((await request('/api/halt', {}, { 'X-CSRF-Token': '' })).status, 403);
  assert.equal((await request('/api/halt', {}, { Origin: 'https://untrusted.example' })).status, 403);
  assert.equal((await request('/api/halt', {})).status, 200);
});

test('API queues live work, exports evidence, and returns only verified output', async t => {
  const { request, engine, root } = await fixture(t);
  const response = await request('/api/ingest', { name: 'vendor.csv', csv: SCENARIOS.drift.csv, mode: 'live' });
  assert.equal(response.status, 201);
  const { id } = await response.json();
  assert.equal((await request(`/api/jobs/${id}/output`)).status, 409);
  await engine.tick();
  const output = await request(`/api/jobs/${id}/output`);
  assert.equal(output.status, 200);
  assert.match(await output.text(), /^invoice_id,customer,amount,currency,due_date/);
  const evidence = await (await request(`/api/jobs/${id}/evidence`)).json();
  assert.equal(evidence.integrity.valid, true);
  assert.equal(evidence.job.raw, undefined);
  assert.equal(evidence.job.certificate.inputRows, 3);
  writeFileSync(path.join(root, 'published', engine.get(id).output), 'tampered');
  assert.equal((await request(`/api/jobs/${id}/output`)).status, 409);
});

test('approval requires the exact input hash', async t => {
  const { request, engine } = await fixture(t);
  const { id } = engine.ingest('approval.csv', SCENARIOS.approval.csv);
  await engine.tick();
  const job = engine.get(id);
  const bad = await request(`/api/jobs/${id}/approve`, { inputHash: 'wrong', mapping: job.mapping });
  assert.equal(bad.status, 400);
  assert.equal((await request(`/api/jobs/${id}/approve`, { inputHash: job.hash, mapping: job.mapping })).status, 200);
});

test('rehearsal has no downloadable live artifact', async t => {
  const { request, engine } = await fixture(t);
  const { id } = engine.ingest('rehearsal.csv', SCENARIOS.drift.csv, 'rehearsal');
  await engine.tick();
  assert.equal((await request(`/api/jobs/${id}/output`)).status, 409);
});

test('unknown fixture keys and invalid modes return explicit errors', async t => {
  const { request } = await fixture(t);
  assert.equal((await request('/api/scenarios', { id: '__proto__', mode: 'live' })).status, 400);
  assert.equal((await request('/api/scenarios', { id: 'drift', mode: 'pretend' })).status, 400);
});
