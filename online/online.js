import { TARGET, MAX_BYTES, parseCSV, validateMapping, verifyValues } from '/contract.js';
import { node, table, download } from './shell.js';
import { createHistoryStore, digest, snapshotRun, recheckRun } from '/history-store.js';

const $ = id => document.getElementById(id);
const historyStore = createHistoryStore();
let active = null, generation = 0, controller = null;

async function saveHistory(job) {
  if (!job.keepHistory || job.phase === 'ready') return;
  try {
    await historyStore.put(snapshotRun(job));
    if (active === job) {
      $('history-save-status').className = '';
      $('history-save-status').textContent = 'Saved on this device. Reopen it from Run history; nothing is synced to the cloud.';
    }
  } catch (error) {
    if (active === job) {
      $('history-save-status').className = 'storage-error';
      $('history-save-status').textContent = `Latest state NOT saved: ${error.message} An earlier snapshot may remain. Downloads still work for a verified result.`;
    } else console.error('Device history write failed:', error.message);
  }
}

const motion = matchMedia('(prefers-reduced-motion: reduce)');
let paused = false, visible = true;
function configureMotion() {
  const reduced = motion.matches || paused;
  document.body.dataset.motion = reduced ? 'paused' : 'running';
  $('motion-toggle').textContent = motion.matches ? 'Reduced motion' : paused ? 'Resume motion' : 'Pause motion';
  $('motion-toggle').setAttribute('aria-pressed', String(reduced));
  $('motion-toggle').disabled = motion.matches;
  document.querySelector('.online-core').classList.toggle('scene-suspended', !visible || document.hidden);
}
$('motion-toggle').addEventListener('click', () => { paused = !paused; configureMotion(); });
motion.addEventListener('change', configureMotion);
document.addEventListener('visibilitychange', configureMotion);
new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; configureMotion(); }).observe(document.querySelector('.online-core'));
configureMotion();

function stage(phase, text) {
  if (active) active.phase = phase;
  $('phase-badge').textContent = text;
  $('phase-badge').className = `badge ${phase === 'verified' ? 'good' : phase === 'error' || phase === 'approval' ? 'bad' : 'wait'}`;
  document.body.dataset.engineState = phase === 'planning' ? 'busy' : phase === 'cancelled' ? 'halted' : 'watching';
  const steps = { ready: 0, planning: 1, approval: 1, verifying: 2, verified: 3 };
  const current = steps[phase] ?? 0;
  document.querySelectorAll('[data-step]').forEach((element, index) => {
    element.classList.toggle('current', index === current);
    element.classList.toggle('done', index < current);
  });
  $('process').disabled = !active || !$('consent').checked || ['planning', 'approval', 'verifying', 'verified'].includes(phase);
  $('cancel').hidden = !['planning', 'verifying'].includes(phase);
  if (active) void saveHistory(active);
}

function log(job, action, detail) {
  job.events.push({ time: new Date().toISOString(), action, detail });
  if (active === job) {
    $('trace-section').hidden = false;
    $('timeline').append(node('li', `${new Date().toLocaleTimeString()} / ${action} / ${detail}`));
  }
}

function clear() {
  generation++;
  controller?.abort();
  controller = null;
  active = null;
  for (const id of ['input-section', 'mapping-section', 'approval-section', 'result-section', 'failure', 'trace-section', 'clear-file', 'cancel']) $(id).hidden = true;
  $('timeline').replaceChildren();
  $('consent').checked = false;
  $('approve-meaning').checked = false;
  $('approve').disabled = true;
  $('save-history').checked = false;
  $('save-history').disabled = false;
  $('history-save-status').textContent = '';
  $('history-save-status').className = '';
  $('file-name').textContent = 'Drop your invoice CSV here';
  $('file-meta').textContent = 'Up to 256 KiB · 1,000 rows · exactly 5 columns';
  $('progress-text').textContent = '';
  $('file-input').value = '';
  stage('ready', 'READY FOR A FILE');
}

function fail(error, job = active) {
  if (job && job !== active) return;
  if (job) {
    job.result = null;
    job.error = { code: error.code || 'REQUEST_FAILED', message: error.message };
    log(job, 'STOPPED_WITHOUT_OUTPUT', error.code || error.message);
  }
  $('result-section').hidden = true;
  $('failure').hidden = false;
  $('failure-title').textContent = 'No repair was published.';
  $('failure-message').textContent = error.message;
  $('failure-code').textContent = error.code || 'REQUEST_FAILED';
  $('progress-text').textContent = 'Your original file is unchanged.';
  stage('error', 'STOPPED / NO OUTPUT');
}

async function selectFile(file) {
  clear();
  const version = generation;
  try {
    if (!file || !file.name.toLowerCase().endsWith('.csv')) throw new Error('Choose a .csv file. Other file types are not supported.');
    if (file.size > MAX_BYTES) throw new Error('This file exceeds 256 KiB. Choose a smaller invoice export.');
    const raw = await file.text();
    if (version !== generation) return;
    const parsed = parseCSV(raw);
    if (parsed.headers.some(header => !/^[A-Za-z][A-Za-z0-9 _.-]{0,63}$/.test(header))) {
      throw new Error('Online AI accepts column names of 1-64 characters using letters, digits, spaces, underscores, dots, or hyphens. The local app supports a wider input format.');
    }
    const hash = await digest(raw);
    if (version !== generation) return;
    active = { id: crypto.randomUUID(), created: new Date().toISOString(), name: file.name, raw, parsed, hash, events: [], result: null, proposal: null, phase: 'ready', attempt: 0, keepHistory: false };
    $('file-name').textContent = file.name;
    $('file-meta').textContent = `${parsed.rows.length} rows · ${parsed.headers.length} columns · ${(file.size / 1024).toFixed(1)} KiB`;
    $('clear-file').hidden = false;
    $('input-section').hidden = false;
    $('input-row-count').textContent = `${parsed.rows.length} rows in this file`;
    table($('input-preview'), parsed.headers, parsed.rows);
    $('sent-headers').textContent = JSON.stringify({ headers: parsed.headers, consent: true });
    log(active, 'FILE_VALIDATED_LOCALLY', `${parsed.rows.length} rows; no contents uploaded.`);
    stage('ready', 'AWAITING YOUR CONSENT');
  } catch (error) { if (version === generation) fail(error); }
}

function renderMapping(job, editable) {
  $('mapping-section').hidden = false;
  $('mapping-reason').textContent = job.proposal.reason;
  $('model-name').textContent = `Real inference · ${job.proposal.model}`;
  $('online-mapping').replaceChildren();
  for (const target of TARGET) {
    const item = node('div', undefined, 'online-map-item');
    item.append(node('span', 'SOURCE COLUMN'));
    if (editable) {
      const select = node('select');
      select.dataset.target = target;
      select.setAttribute('aria-label', `Source column for ${target}`);
      for (const header of job.parsed.headers) { const option = node('option', header); option.value = header; select.append(option); }
      select.value = job.proposal.mapping[target];
      select.addEventListener('change', () => { $('approve-meaning').checked = false; $('approve').disabled = true; });
      item.append(select);
    } else item.append(node('b', job.proposal.mapping[target]));
    item.append(node('span', 'MAPS TO'), node('b', target));
    $('online-mapping').append(item);
  }
}

async function verify(job, mapping, approved) {
  if (active !== job) return;
  const attempt = job.attempt;
  stage('verifying', 'VERIFYING EVERY VALUE');
  log(job, 'VERIFICATION_STARTED', 'Check all rows in the browser; no CSV rows sent to a server.');
  try {
    const result = verifyValues(job.raw, mapping, { approved });
    const outputHash = await digest(result.csv);
    if (active !== job || job.cancelled || job.attempt !== attempt) return;
    const certificate = {
      inputHash: job.hash, outputHash, ...result.certificate,
      checks: result.certificate.checks.filter(check => check !== 'no_cross_batch_duplicates'),
      uniquenessScope: 'This uploaded file only; no cross-batch or accounting-system lookup.',
    };
    job.result = { ...result, certificate };
    job.proposal.mapping = mapping;
    $('failure').hidden = true;
    $('approval-section').hidden = true;
    renderMapping(job, false);
    $('result-section').hidden = false;
    $('proof-metrics').replaceChildren();
    for (const [value, label] of [[certificate.outputRows, 'Rows preserved'], [certificate.preservedCells, 'Cells preserved'], [certificate.droppedRows, 'Rows dropped'], [certificate.inventedValues, 'Values invented']]) {
      const card = node('div'); card.append(node('strong', value), node('span', label)); $('proof-metrics').append(card);
    }
    const output = parseCSV(result.csv);
    table($('output-preview'), output.headers, output.rows);
    $('proof-checks').replaceChildren(...certificate.checks.map(check => node('span', `✓ ${check.replaceAll('_', ' ')}`, 'check')));
    $('totals').textContent = `Exact totals: ${Object.entries(certificate.totals).map(([currency, amount]) => `${currency} ${amount}`).join(' · ')}`;
    log(job, 'VERIFIED', `${certificate.outputRows} rows and ${certificate.preservedCells} cell values preserved. Output SHA-256: ${outputHash}`);
    stage('verified', 'VERIFIED / READY TO DOWNLOAD');
    $('progress-text').textContent = 'Your verified CSV is ready below.';
    $('result-section').scrollIntoView({ behavior: 'auto', block: 'start' });
  } catch (error) { if (active === job && !job.cancelled && job.attempt === attempt) fail(error, job); }
}

async function processFile() {
  const job = active;
  if (!job || !$('consent').checked || ['planning', 'approval', 'verifying', 'verified'].includes(job.phase)) return;
  const attempt = ++job.attempt;
  job.keepHistory = $('save-history').checked;
  $('save-history').disabled = true;
  job.error = null;
  job.cancelled = false;
  job.proposal = null;
  job.result = null;
  $('failure').hidden = true;
  $('mapping-section').hidden = true;
  $('result-section').hidden = true;
  $('approval-section').hidden = true;
  $('approve-meaning').checked = false;
  $('approve').disabled = true;
  controller = new AbortController();
  const requestController = controller;
  stage('planning', 'AI IS MAPPING HEADERS');
  $('progress-text').textContent = 'Sending only the five column names. Waiting for real AI inference...';
  log(job, 'HEADER_CONSENT_GRANTED', 'Only column names authorized for Vercel AI Gateway / Reflection Beam Free.');
  log(job, 'AI_REQUEST_STARTED', 'One request; no paid fallback and no automatic retry.');
  try {
    const response = await fetch('/api/map', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ headers: job.parsed.headers, consent: true }),
      signal: AbortSignal.any([requestController.signal, AbortSignal.timeout(30000)]),
    });
    let data;
    try { data = await response.json(); }
    catch { throw new Error('The server did not return a valid response. No simulated repair will be shown.'); }
    if (!response.ok) { const error = new Error(data.error || `Request failed (${response.status}).`); error.code = data.code; throw error; }
    if (active !== job || job.cancelled || job.attempt !== attempt || requestController.signal.aborted) return;
    validateMapping(data.mapping, job.parsed.headers, true);
    job.proposal = data;
    log(job, 'AI_PROPOSED_MAPPING', `Model: ${data.model}; request: ${data.requestId}. Proposal does not authorize publication.`);
    let needsApproval = false;
    try { validateMapping(data.mapping, job.parsed.headers); }
    catch (error) { if (error.code !== 'APPROVAL_REQUIRED') throw error; needsApproval = true; }
    renderMapping(job, needsApproval);
    if (needsApproval) {
      $('approval-section').hidden = false;
      stage('approval', 'YOUR APPROVAL IS REQUIRED');
      $('progress-text').textContent = 'Review unfamiliar column meanings below. Nothing has been downloaded.';
      log(job, 'APPROVAL_REQUIRED', 'Unknown semantic mappings require confirmation for this exact input hash.');
      $('mapping-section').scrollIntoView({ behavior: 'auto', block: 'start' });
    } else await verify(job, data.mapping, false);
  } catch (error) {
    if (active === job && !job.cancelled && job.attempt === attempt) fail(error.name === 'TimeoutError' ? new Error('The request exceeded 30 seconds. Try again explicitly; there is no automatic retry.') : error, job);
  } finally {
    if (controller === requestController) controller = null;
    if (active === job && job.attempt === attempt) $('cancel').hidden = true;
  }
}

$('choose-file').addEventListener('click', () => $('file-input').click());
$('file-input').addEventListener('change', event => { const file = event.target.files[0]; if (file) void selectFile(file); });
$('clear-file').addEventListener('click', clear);
$('consent').addEventListener('change', () => { if (active) stage(active.phase, $('phase-badge').textContent); });
$('process').addEventListener('click', processFile);
$('cancel').addEventListener('click', () => {
  if (!active) return;
  active.cancelled = true;
  active.attempt++;
  active.result = null;
  controller?.abort();
  $('result-section').hidden = true;
  log(active, 'CANCELLED', 'Browser request cancelled. Late responses will not be applied; the provider may still finish work already started.');
  stage('cancelled', 'CANCELLED / NO OUTPUT');
  $('progress-text').textContent = 'Cancelled. No repair was applied. You can explicitly try again.';
});
$('approve-meaning').addEventListener('change', () => { $('approve').disabled = !$('approve-meaning').checked; });
$('approve').addEventListener('click', async () => {
  if (!active || active.phase !== 'approval' || !$('approve-meaning').checked) return;
  const job = active;
  const mapping = Object.fromEntries([...$('online-mapping').querySelectorAll('select')].map(select => [select.dataset.target, select.value]));
  log(job, 'OPERATOR_APPROVED', `Confirmed mapping for input SHA-256 ${job.hash}. All invariant checks still required.`);
  $('approve').disabled = true;
  await verify(job, mapping, true);
});
$('download-csv').addEventListener('click', () => {
  if (!active?.result || active.phase !== 'verified') return;
  log(active, 'DOWNLOAD_REQUESTED', 'Verified CSV generated locally as a browser download.');
  void saveHistory(active);
  download(active.result.csv, 'text/csv;charset=utf-8', `last-good-${active.id}.csv`);
});
$('download-receipt').addEventListener('click', () => {
  if (!active?.result || active.phase !== 'verified') return;
  download(JSON.stringify({
    format: 'last-good-online-receipt-v1', id: active.id, created: new Date().toISOString(),
    source: 'real-online-header-inference', inputFilename: active.name,
    ai: active.proposal, certificate: active.result.certificate, events: active.events,
    limits: 'Generated in the browser, not independently signed. Single-file verification only. No cloud persistence or background processing.',
  }, null, 2), 'application/json', `last-good-${active.id}-receipt.json`);
});
for (const button of document.querySelectorAll('[data-sample]')) {
  button.addEventListener('click', async () => {
    clear();

    const version = generation;
    button.disabled = true;
    try {
      const response = await fetch(`/samples/${button.dataset.sample}.csv`);
      if (!response.ok) throw new Error('Sample could not be loaded. Try uploading your own CSV.');
      const text = await response.text();
      if (version === generation) await selectFile(new File([text], `${button.dataset.sample}.csv`, { type: 'text/csv' }));
    } catch (error) { if (version === generation) fail(error); }
    finally { button.disabled = false; }
  });
}
const dropzone = $('dropzone');
for (const eventName of ['dragenter', 'dragover']) dropzone.addEventListener(eventName, event => { event.preventDefault(); dropzone.classList.add('dragging'); });
for (const eventName of ['dragleave', 'drop']) dropzone.addEventListener(eventName, event => { event.preventDefault(); dropzone.classList.remove('dragging'); });
dropzone.addEventListener('drop', event => {
  if (event.dataTransfer.files.length !== 1) { clear(); fail(new Error('Choose exactly one CSV file at a time.')); return; }
  void selectFile(event.dataTransfer.files[0]);
});
clear();

window.addEventListener('beforeunload', event => {
  if (active && ['planning', 'verifying'].includes(active.phase)) {
    event.preventDefault();
    event.returnValue = '';
  }
});

const savedId = new URLSearchParams(location.search).get('run');
if (savedId) {
  const version = generation;
  try {
    const record = await historyStore.get(savedId);
    if (!record) throw new Error('The selected run is no longer saved on this device.');
    await recheckRun(record);
    if (version === generation) await selectFile(new File([record.raw], record.name, { type: 'text/csv' }));
  } catch (error) { if (version === generation) fail(error); }
}
