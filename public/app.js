const $ = id => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const showcase = document.body.dataset.mode === 'showcase';
let csrf = '', state, selected, detailFingerprint = '', toastTimer, recording;
const time = value => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const statusClass = status => status === 'COMPLETED' ? 'good' : ['QUARANTINED', 'AWAITING_APPROVAL', 'FAILED'].includes(status) ? 'bad' : ['CANCELLED', 'INTERRUPTED'].includes(status) ? 'off' : 'wait';
const badge = (status, mode) => el('span', `badge ${statusClass(status)}`, status === 'COMPLETED' && mode === 'rehearsal' ? 'REHEARSAL PASSED' : status.replaceAll('_', ' '));

function setupScene() {
  const scene = $('core-visual');
  const camera = $('scene-camera');
  const toggle = $('motion-toggle');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const pointer = matchMedia('(hover: hover) and (pointer: fine)');
  let manuallyPaused = false, visible = true, frame = 0;
  const resetCamera = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    camera.style.removeProperty('--look-x');
    camera.style.removeProperty('--look-y');
  };
  const updateMotion = () => {
    const paused = manuallyPaused || reduced.matches;
    document.body.dataset.motion = paused ? 'paused' : 'running';
    scene.classList.toggle('scene-suspended', !visible || document.hidden);
    toggle.setAttribute('aria-pressed', String(paused));
    toggle.textContent = reduced.matches ? 'Reduced motion' : paused ? 'Resume motion' : 'Pause motion';
    toggle.disabled = reduced.matches;
    if (paused || !visible || document.hidden || !pointer.matches) resetCamera();
  };
  toggle.addEventListener('click', () => { manuallyPaused = !manuallyPaused; updateMotion(); });
  reduced.addEventListener('change', updateMotion);
  pointer.addEventListener('change', updateMotion);
  document.addEventListener('visibilitychange', updateMotion);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    updateMotion();
  }).observe(scene);
  scene.addEventListener('pointermove', event => {
    if (manuallyPaused || reduced.matches || !pointer.matches || !visible || document.hidden) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const rect = scene.getBoundingClientRect();
      camera.style.setProperty('--look-x', `${((event.clientX - rect.left) / rect.width - .5) * 12}deg`);
      camera.style.setProperty('--look-y', `${-((event.clientY - rect.top) / rect.height - .5) * 8}deg`);
      frame = 0;
    });
  });
  scene.addEventListener('pointerleave', resetCamera);
  updateMotion();
}

function renderCore(connectionState) {
  document.body.dataset.engineState = connectionState;
  $('core-state').textContent = {
    disconnected: 'CONNECTION UNKNOWN',
    halted: 'EXECUTION STOPPED',
    busy: 'PROCESSING A BATCH',
    watching: 'WATCHING THE INBOX',
    recorded: 'RECORDED RUN / NO LIVE ENGINE',
  }[connectionState];
}

setupScene();

function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5000);
}

async function api(route, payload) {
  if (showcase) {
    if (payload !== undefined) throw new Error('This showcase is read-only. Run Last Good locally to execute or approve work.');
    if (!recording) throw new Error('Recorded evaluation data has not loaded.');
    if (route === '/api/state') return recording.state;
    const match = route.match(/^\/api\/jobs\/([a-f0-9-]{36})$/);
    if (match && recording.details[match[1]]) return recording.details[match[1]];
    throw new Error('This operation is not available in the recorded showcase.');
  }
  const response = await fetch(route, payload === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}

function action(button, handler) {
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await handler(); await refresh(); }
    catch (error) { toast(error.message); }
    finally { button.disabled = false; }
  });
  return button;
}

async function launch(id) {
  const mode = $('mode').value;
  const result = await api('/api/scenarios', { id, mode });
  selected = result.id;
  detailFingerprint = '';
  toast(result.duplicate ? 'Identical input already exists. Duplicate side effect prevented.' : mode === 'live' ? 'Live run queued. Ollama proposes; verification decides.' : 'Rehearsal queued. No AI call or published output.');
}

function renderRuns() {
  const list = $('run-list');
  list.replaceChildren();
  if (!state.jobs.length) {
    const empty = el('div', 'empty-list');
    empty.append(el('span', 'empty-icon', '↳'), el('h3', '', 'Your overnight shift starts here.'), el('p', '', 'Import a CSV, drop one in the watched inbox, or launch a scenario below.'));
    const button = el('button', 'button primary', 'Run schema-drift scenario →');
    empty.append(action(button, () => launch('drift')));
    list.append(empty);
    return;
  }
  for (const job of state.jobs) {
    const button = el('button', `run-item ${job.id === selected ? 'selected' : ''}`);
    button.setAttribute('aria-pressed', String(job.id === selected));
    const head = el('div', 'run-item-head');
    head.append(el('strong', '', job.name), badge(job.status, job.mode));
    const meta = el('div', 'run-meta');
    meta.append(el('span', '', `${showcase ? 'RECORDED / ' : ''}${job.mode === 'live' ? 'OLLAMA' : 'NO AI / REHEARSAL'} · ${job.id.slice(0, 8)}`), el('time', '', time(job.created)));
    button.append(head, el('p', '', job.code || (job.certificate ? `${job.certificate.inputRows} rows · ${job.certificate.droppedRows} dropped · ${job.certificate.inventedValues} invented` : 'Waiting for a verified outcome')), meta);
    action(button, async () => { selected = job.id; detailFingerprint = ''; });
    list.append(button);
  }
}

async function renderDetail() {
  const job = state.jobs.find(item => item.id === selected);
  if (!job) return;
  const fingerprint = JSON.stringify([job, state.halted]);
  if (fingerprint === detailFingerprint) return;
  const requestedId = job.id;
  const data = await api(`/api/jobs/${job.id}`);
  if (selected !== requestedId) return;
  detailFingerprint = fingerprint;
  const detail = $('detail');
  detail.replaceChildren();
  const title = el('div', 'detail-title');
  title.append(el('h3', '', job.name), badge(job.status, job.mode));
  detail.append(title, el('div', 'hash', `INPUT SHA-256 / ${job.hash}`));
  if (job.reason) detail.append(el('p', 'detail-reason', job.reason));
  if (showcase) detail.append(el('p', 'approval-notice', `Recorded on ${new Date(job.created).toLocaleDateString()}. This is historical evidence from a synthetic local test, not a live cloud execution.`));
  if (job.mode === 'rehearsal') detail.append(el('p', 'approval-notice', 'REHEARSAL: deterministic aliases, not an AI run. Results stay in memory; nothing is published.'));
  const selections = {};
  if (job.mapping) {
    detail.append(el('div', 'detail-label', 'PROPOSED MAPPING / SOURCE → CONTRACT'));
    const mapping = el('div', 'mapping');
    for (const target of state.targets) {
      const row = el('div', 'mapping-row');
      if (job.status === 'AWAITING_APPROVAL' && !showcase) {
        detail.append(el('div', 'detail-label', 'SOURCE SAMPLE / FIRST THREE ROWS'));
        data.sampleRows.forEach(row => detail.append(el('div', 'hash', data.headers.map((header, i) => `${header}: ${row[i]}`).join(' | '))));
        const select = el('select');
        select.setAttribute('aria-label', `Source column for ${target}`);
        for (const header of data.headers) {
          const option = el('option', '', header);
          option.value = header;
          select.append(option);
        }
        select.value = job.mapping[target];
        selections[target] = select;
        row.append(select);
      } else row.append(el('span', '', job.mapping[target]));
      row.append(el('span', '', '→'), el('span', '', target));
      mapping.append(row);
    }
    detail.append(mapping);
  }
  if (job.status === 'AWAITING_APPROVAL' && !showcase) {
    detail.append(el('p', 'approval-notice', 'Confirm the business meaning of these columns. Approval authorizes this mapping only for this input hash; all data checks still apply.'));
    const button = el('button', 'button primary', 'Approve this mapping only');
    button.disabled = state.halted;
    detail.append(action(button, async () => {
      if (!window.confirm('Approve the displayed column meanings for this exact input? Live runs publish automatically only if every invariant passes.')) return;
      await api(`/api/jobs/${job.id}/approve`, { inputHash: job.hash, mapping: Object.fromEntries(Object.entries(selections).map(([key, select]) => [key, select.value])) });
      toast('Input-bound approval recorded. Verification will run next.');
    }));
  }
  if (job.certificate) {
    const proof = job.certificate;
    detail.append(el('div', 'detail-label', 'VERIFICATION CERTIFICATE'));
    const grid = el('div', 'proof-grid');
    for (const [value, label] of [[proof.inputRows, 'Rows preserved'], [proof.droppedRows, 'Rows dropped'], [proof.inventedValues, 'Values invented']]) {
      const stat = el('div', 'proof-stat');
      stat.append(el('strong', '', value), el('small', '', label));
      grid.append(stat);
    }
    detail.append(grid, el('div', 'detail-label', 'EXACT TOTALS / NO FLOATING-POINT ROUNDING'));
    detail.append(el('div', 'hash', Object.entries(proof.totals).map(([currency, amount]) => `${currency} ${amount}`).join('  |  ')));
    detail.append(el('div', 'detail-label', `${proof.checks.length} DETERMINISTIC CHECKS PASSED`));
    const checks = el('div', 'checks');
    proof.checks.forEach(check => checks.append(el('span', 'check', `✓ ${check.replaceAll('_', ' ')}`)));
    detail.append(checks);
  }
  const actions = el('div', 'detail-actions');
  const evidence = el('a', 'button', '↓ Download evidence');
  evidence.href = showcase ? `/recorded/${job.id}-evidence.json` : `/api/jobs/${job.id}/evidence`;
  if (showcase) evidence.download = `last-good-${job.id}-evidence.json`;
  actions.append(evidence);
  if (job.output && job.status === 'COMPLETED') {
    const output = el('a', 'button primary', '↓ Verified CSV');
    output.href = showcase ? `/recorded/${job.id}.csv` : `/api/jobs/${job.id}/output`;
    if (showcase) output.download = `last-good-${job.id}.csv`;
    actions.append(output);
  }
  if (['FAILED', 'CANCELLED', 'INTERRUPTED'].includes(job.status) && !showcase) {
    const retry = el('button', 'button', `Retry (${job.attempts}/3 attempts used)`);
    retry.disabled = state.halted || job.attempts >= 3;
    actions.append(action(retry, async () => { await api(`/api/jobs/${job.id}/retry`, {}); toast('Explicit retry queued.'); }));
  }
  detail.append(actions, el('div', 'detail-label', 'EXECUTION TRACE'));
  for (const event of [...data.events].reverse()) {
    const entry = el('div', 'timeline-entry');
    const content = el('div');
    content.append(el('b', '', event.kind), el('p', '', event.detail.message || event.detail.reason || event.detail.code || (event.kind === 'PROOF_PASSED' ? 'All invariants satisfied; certificate persisted.' : JSON.stringify(event.detail))));
    entry.append(el('time', '', time(event.time)), content);
    detail.append(entry);
  }
}

function renderScenarios() {
  if ($('scenarios').children.length) return;
  state.scenarios.forEach((scenario, i) => {
    const button = el('button', 'scenario');
    const top = el('div', 'scenario-top');
    top.append(el('span', '', `CASE ${String(i + 1).padStart(2, '0')}`), el('span', '', '↗'));
    button.append(top, el('h3', '', scenario.label), el('p', '', scenario.description), el('span', 'expect', `EXPECTED / ${scenario.expected.replaceAll('_', ' ')}`));
    if (showcase) {
      button.append(el('span', 'expect', 'VIEW RECORDED RESULT'));
      $('scenarios').append(action(button, async () => {
        selected = scenario.jobId;
        detailFingerprint = '';
        $('runs').scrollIntoView({ behavior: 'auto' });
      }));
    } else {
      $('scenarios').append(action(button, () => launch(scenario.id)));
    }
  });
}

let refreshing = false;
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    state = await api('/api/state');
    renderCore(showcase ? 'recorded' : state.halted ? 'halted' : state.busy ? 'busy' : 'watching');
    $('connection').textContent = showcase ? 'RECORDED SHOWCASE' : '● CONNECTED / LOCAL';
    $('error-banner').hidden = !state.watcherError;
    if (state.watcherError) $('error-banner').textContent = `Watcher error: ${state.watcherError}`;
    $('halt-banner').hidden = !state.halted;
    $('engine-label').textContent = showcase ? 'HISTORICAL EVALUATION / READ-ONLY' : state.halted ? 'STOPPED BY OPERATOR' : state.busy ? 'RECOVERY IN PROGRESS' : 'WATCHING FOR CHANGE';
    $('stop').disabled = showcase || state.halted;
    $('metric-total').textContent = state.jobs.length;
    $('run-count').textContent = state.jobs.length;
    $('jobs-count').textContent = state.jobs.length;
    $('metric-published').textContent = state.jobs.filter(job => job.status === 'COMPLETED' && job.mode === 'live').length;
    $('metric-blocked').textContent = state.jobs.filter(job => job.status === 'QUARANTINED').length;
    $('metric-audit').textContent = state.audit.valid ? 'Intact' : 'BROKEN';
    $('audit-count').textContent = `${state.audit.events} hash-chained events`;
    $('audit-head').textContent = `HEAD / ${state.audit.head?.slice(0, 16) || 'INVALID'}`;
    $('inbox-path').textContent = state.inbox;
    $('model-status').textContent = showcase ? `Recorded model: ${state.model.model}. No model is hosted on this website.` : `${state.model.available ? '●' : '○'} ${state.model.model || 'Ollama'} / ${state.model.detail}`;
    $('model-status').classList.toggle('unavailable', !state.model.available);
    if (!selected && state.jobs.length) selected = state.jobs[0].id;
    renderRuns();
    renderScenarios();
    await renderDetail();
    $('events').replaceChildren(...state.events.slice(0, 30).map(event => {
      const row = el('div', 'event');
      row.append(el('time', '', time(event.time)), el('strong', '', event.kind), el('span', '', event.detail.message || event.detail.reason || event.detail.code || `${event.job_id?.slice(0, 8) || 'engine'} · ${event.hash.slice(0, 16)}`));
      return row;
    }));
  } catch (error) {
    renderCore('disconnected');
    $('connection').textContent = '○ DISCONNECTED';
    $('error-banner').hidden = false;
    $('error-banner').textContent = showcase ? `Recorded evidence could not be displayed: ${error.message}` : `Connection failed: ${error.message}. The dashboard cannot confirm engine state. Reload if the server restarted.`;
  } finally { refreshing = false; }
}

action($('stop'), async () => { await api('/api/halt', {}); toast('Emergency stop persisted. Queued work is frozen.'); });
action($('resume'), async () => { await api('/api/resume', {}); toast('Engine resumed. Cancelled jobs still require an explicit retry.'); });
$('upload').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 256 * 1024) throw new Error('CSV exceeds 256 KiB.');
    const result = await api('/api/ingest', { name: file.name, csv: await file.text(), mode: $('mode').value });
    selected = result.id;
    detailFingerprint = '';
    toast(result.duplicate ? 'Duplicate input: existing run selected.' : 'CSV queued for autonomous processing.');
    await refresh();
  } catch (error) { toast(error.message); }
  finally { event.target.value = ''; }
});
$('mode').addEventListener('change', () => toast($('mode').value === 'live' ? 'Live mode: local AI and real publication after verification.' : 'Rehearsal: deterministic test planner, no AI and no published files.'));
try {
  if (showcase) {
    const response = await fetch('/recorded/state.json');
    if (!response.ok) throw new Error(`Recorded evidence returned HTTP ${response.status}.`);
    recording = await response.json();
    if (recording.format !== 'last-good-showcase-v1' || !recording.state?.jobs?.length || !recording.details) {
      throw new Error('Recorded evidence is missing or has an unsupported format.');
    }
    $('recorded-date').textContent = new Date(recording.created).toLocaleString();
    $('recorded-score').textContent = `${recording.passed}/${recording.total} expected outcomes observed`;
  } else {
    ({ csrf } = await api('/api/session'));
  }
  await refresh();
  if (!showcase) setInterval(refresh, 1200);
} catch (error) {
  renderCore('disconnected');
  $('error-banner').hidden = false;
  $('error-banner').textContent = showcase ? `Cannot load recorded showcase: ${error.message}` : `Cannot establish local session: ${error.message}`;
}
