import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createMappingHandler, ONLINE_MODEL } from '../src/online-service.js';
import { buildOnline } from '../scripts/build-online.js';
import { digest, snapshotRun, recheckRun, runLabel } from '../src/browser-history.js';
import { runLabCase, SCENARIOS } from '../src/browser-lab.js';
import { verifyValues } from '../src/contract.js';

const headers = ['invoice_number', 'client_name', 'invoice_total', 'ccy', 'payment_due'];
const mapping = { invoice_id: headers[0], customer: headers[1], amount: headers[2], currency: headers[3], due_date: headers[4] };
const origin = 'https://last-good-agentware.vercel.app';
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const freeCatalog = () => json({ data: [{ id: ONLINE_MODEL, pricing: { input: '0', output: '0' } }] });
const proposal = (value = mapping) => json({ id: 'test-provider-response', choices: [{ message: { content: JSON.stringify({ mapping: value, reason: 'Mapped source names to invoice fields.' }) } }], usage: { prompt_tokens: 100, completion_tokens: 50 } });

async function fixture(t, options = {}) {
  const requests = [];
  const fetcher = async (url, settings = {}) => {
    requests.push({ url, ...settings });
    return url.endsWith('/models') ? freeCatalog() : proposal();
  };
  const handler = createMappingHandler({ fetcher, getToken: () => 'test-token-not-a-real-credential', ...options });
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const send = (payload = { headers, consent: true }, requestHeaders = {}) => fetch(url, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...requestHeaders }, body: JSON.stringify(payload),
  });
  return { send, requests };
}

test('online endpoint sends exactly column identifiers to the model, not CSV records', async t => {
  const { send, requests } = await fixture(t);
  const response = await send();
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.mapping, mapping);
  assert.equal(result.approvalRequired, false);
  assert.equal(result.model, ONLINE_MODEL);
  assert.equal(requests.length, 2);
  const modelRequest = JSON.parse(requests[1].body);
  assert.equal(modelRequest.model, ONLINE_MODEL);
  assert.deepEqual(JSON.parse(modelRequest.messages[1].content), { untrustedHeaders: headers });
  assert.equal(modelRequest.tools, undefined);
  assert.equal(modelRequest.models, undefined);
});

test('consent is mandatory and rows or extra fields are rejected before any model request', async t => {
  const { send, requests } = await fixture(t);
  for (const payload of [
    { headers, consent: false },
    { headers, consent: true, rows: [['PRIVATE-CUSTOMER', 'SECRET-AMOUNT']] },
    { headers, consent: true, filename: 'private-client.csv' },
    { headers: [...headers.slice(0, 4), 'secret_token'], consent: true },
    { headers: [...headers.slice(0, 4), 'x'.repeat(65)], consent: true },
  ]) assert.equal((await send(payload)).status, 400);
  assert.equal(requests.length, 0);
});

test('rejects cross-origin calls and oversized requests before inference', async t => {
  const { send, requests } = await fixture(t);
  assert.equal((await send(undefined, { Origin: 'https://other.example' })).status, 403);
  assert.equal((await send({ headers, consent: true, extra: 'x'.repeat(5000) })).status, 400);
  assert.equal(requests.length, 0);
});

test('fails closed if free pricing changes or the catalog cannot confirm it', async t => {
  let inference = 0;
  const { send } = await fixture(t, {
    fetcher: async url => {
      if (!url.endsWith('/models')) inference++;
      return json({ data: [{ id: ONLINE_MODEL, pricing: { input: '0.01', output: '0' } }] });
    },
  });
  const response = await send();
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'FREE_MODEL_UNAVAILABLE');
  assert.equal(inference, 0);
});

test('model failure is visible with no automatic retry or deterministic fallback', async t => {
  let calls = 0;
  const { send } = await fixture(t, {
    fetcher: async url => { if (url.endsWith('/models')) return freeCatalog(); calls++; return json({ error: 'upstream failure' }, 429); },
  });
  const response = await send();
  assert.equal(response.status, 429);
  assert.equal((await response.json()).mapping, undefined);
  assert.equal(calls, 1);
});

test('invented or duplicate mapping columns are rejected', async t => {
  const { send } = await fixture(t, {
    fetcher: async url => url.endsWith('/models') ? freeCatalog() : proposal({ ...mapping, customer: 'invented' }),
  });
  const response = await send();
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, 'INVALID_MAPPING');
});

test('account verification requirement is surfaced distinctly, without provider secrets or retry', async t => {
  const { send } = await fixture(t, {
    fetcher: async url => url.endsWith('/models') ? freeCatalog() : json({ error: { type: 'customer_verification_required', message: 'Provider-specific details not forwarded' } }, 403),
  });
  const response = await send();
  assert.equal(response.status, 503);
  const result = await response.json();
  assert.equal(result.code, 'GATEWAY_ACCOUNT_SETUP');
  assert.match(result.error, /site owner/);
  assert.equal(result.mapping, undefined);
});

test('unfamiliar semantics return a proposal requiring human approval', async t => {
  const unfamiliar = ['reference', 'buyer', 'payable', 'denomination', 'settlement_date'];
  const inferred = Object.fromEntries(Object.keys(mapping).map((target, index) => [target, unfamiliar[index]]));
  const { send } = await fixture(t, { fetcher: async url => url.endsWith('/models') ? freeCatalog() : proposal(inferred) });
  const result = await (await send({ headers: unfamiliar, consent: true })).json();
  assert.equal(result.approvalRequired, true);
  assert.deepEqual(result.mapping, inferred);
});

test('missing platform authentication never causes an unauthenticated model call', async t => {
  const { send, requests } = await fixture(t, { getToken: () => undefined });
  assert.equal((await send()).status, 503);
  assert.equal(requests.length, 0);
});

test('warm-instance throttle blocks excess model calls', async t => {
  const { send, requests } = await fixture(t, { now: () => 1000 });
  for (let i = 0; i < 5; i++) assert.equal((await send()).status, 200);
  const response = await send();
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '60');
  assert.equal(requests.length, 10);
});

test('online deployment has one bounded API and no runtime database or local model', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'last-good-online-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const built = buildOnline(root);
  assert.ok(built.files.includes('api/map.js'));
  assert.ok(built.files.includes('public/contract.js'));
  assert.ok(existsSync(path.join(root, 'public', 'showcase.html')));
  for (const page of ['index', 'repair', 'history', 'lab', 'evidence']) {
    assert.ok(existsSync(path.join(root, 'public', `${page}.html`)));
  }
  assert.match(readFileSync(path.join(root, 'public', 'index.html'), 'utf8'), /data-page="dashboard"/);
  assert.ok(built.files.includes('public/history-store.js'));
  assert.ok(built.files.includes('public/browser-lab.js'));
  for (const forbidden of ['data', '.env', 'src/engine.js', 'src/model.js', 'src/server.js']) {
    assert.equal(existsSync(path.join(root, ...forbidden.split('/'))), false);
  }
  const config = JSON.parse(readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  assert.equal(config.outputDirectory, 'public');
  assert.equal(config.functions['api/map.js'].maxDuration, 30);
});

async function savedFixture() {
  const raw = SCENARIOS.drift.csv;
  const result = verifyValues(raw, mapping);
  const hash = await digest(raw);
  result.certificate = { ...result.certificate, inputHash: hash, outputHash: await digest(result.csv) };
  return {
    id: '11111111-1111-4111-8111-111111111111', name: 'synthetic.csv', raw, hash,
    created: new Date().toISOString(), phase: 'verified', proposal: { mapping }, result,
    events: [{ time: new Date().toISOString(), action: 'VERIFIED', detail: 'Synthetic test.' }],
  };
}

test('saved results are immutable snapshots and downloads recheck actual CSV values and hashes', async () => {
  const job = await savedFixture();
  const record = snapshotRun(job);
  job.events[0].detail = 'Changed after save';
  assert.equal(record.events[0].detail, 'Synthetic test.');
  record.result.certificate.outputRows = 999;
  const checked = await recheckRun(record);
  assert.equal(checked.certificate.outputRows, 3);
  assert.equal(checked.certificate.checks.includes('no_cross_batch_duplicates'), false);
  assert.equal(checked.csv, job.result.csv);
  record.result.csv += 'invented';
  await assert.rejects(recheckRun(record), /does not match/);
});

test('saved input tampering is refused and unfinished work never becomes a downloadable result', async () => {
  const record = snapshotRun(await savedFixture());
  record.raw = record.raw.replace('1250.00', '9999.00');
  await assert.rejects(recheckRun(record), /input hash mismatch/);
  const pending = snapshotRun(await savedFixture());
  pending.phase = 'planning';
  assert.equal(await recheckRun(pending), null);
  assert.match(runLabel(pending.phase), /Interrupted/);
  pending.version = 100;
  await assert.rejects(recheckRun(pending), /unsupported format/);
});

test('interactive safety lab executes exact expected guardrail outcomes without generating unsafe outputs', () => {
  const results = Object.keys(SCENARIOS).map(runLabCase);
  assert.equal(results.length, 7);
  assert.ok(results.every(result => result.pass));
  assert.ok(results.filter(result => result.scenario !== 'drift').every(result => result.output === null));
  assert.equal(results.find(result => result.scenario === 'approval').code, 'APPROVAL_REQUIRED');
  assert.throws(() => runLabCase('missing'), /Unknown safety case/);
});
