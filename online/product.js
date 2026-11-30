import { node, link, download, table } from './shell.js';
import { createHistoryStore, HISTORY_LIMIT, recheckRun, runLabel, digest } from '/history-store.js';
import { parseCSV } from '/contract.js';
import { SCENARIOS, runLabCase } from '/browser-lab.js';

const content = document.getElementById('product-content');
const errorBox = document.getElementById('page-error');
const store = createHistoryStore();
const showError = error => { errorBox.textContent = error.message; errorBox.hidden = false; };
const date = value => new Date(value).toLocaleString();
const actions = (...children) => { const element = node('div', undefined, 'product-actions'); element.append(...children); return element; };
function button(text, action, className = 'button') {
  const element = node('button', text, className);
  element.addEventListener('click', async () => {
    element.disabled = true;
    try { await action(); } catch (error) { showError(error); }
    finally { element.disabled = false; }
  });
  return element;
}
function heading(kicker, title, description) {
  const element = node('section', undefined, 'product-heading');
  element.append(node('div', kicker, 'eyebrow'), node('h1', title), node('p', description));
  return element;
}
function panel(title, text) {
  const element = node('section', undefined, 'panel product-panel');
  element.append(node('h2', title));
  if (text) element.append(node('p', text, 'product-copy'));
  return element;
}
function empty(title, description, href = '/repair', action = 'Start a repair') {
  const element = node('div', undefined, 'product-empty');
  element.append(node('span', 'LG', 'empty-monogram'), node('h3', title), node('p', description), link(action, href, 'button primary'));
  return element;
}
function stats(items) {
  const element = node('div', undefined, 'product-stats');
  for (const [label, value, detail] of items) {
    const card = node('div', undefined, 'panel product-stat');
    card.append(node('span', label), node('strong', value), node('small', detail));
    element.append(card);
  }
  return element;
}
function runRow(run) {
  const row = link('', `/history?run=${encodeURIComponent(run.id)}`, 'history-row');
  const title = node('div');
  title.append(node('strong', run.name), node('small', date(run.updated)));
  row.append(title, node('span', runLabel(run.phase), `badge ${run.phase === 'verified' ? 'good' : 'wait'}`), node('span', 'Open >', 'row-open'));
  return row;
}

async function dashboard() {
  const runs = await store.list();
  content.append(heading('CONTROL CENTER', 'Good work leaves evidence.', 'Your repair activity, safety checks, and proof of what actually happened.'));
  const hero = panel('A changed schema should not change the truth.', 'Map the column names. Verify every value. Keep a receipt. When a safe repair is impossible, stop.');
  hero.classList.add('product-hero');
  hero.append(actions(link('New repair +', '/repair', 'button primary'), link('Run the safety lab', '/lab')));
  const sculpture = node('div', undefined, 'product-sculpture');
  sculpture.setAttribute('aria-hidden', 'true');
  sculpture.append(node('span', 'LG'), node('small', 'VERIFY FIRST'));
  hero.append(sculpture);
  content.append(hero, stats([
    ['Saved runs', runs.length, 'This browser only'],
    ['Verified', runs.filter(run => run.phase === 'verified').length, 'Saved verification outcomes'],
    ['Stopped / cancelled', runs.filter(run => ['error', 'cancelled'].includes(run.phase)).length, 'No output authorized'],
    ['Needs attention', runs.filter(run => ['approval', 'planning', 'verifying'].includes(run.phase)).length, 'Never resumed automatically'],
  ]));
  const grid = node('div', undefined, 'product-columns');
  const recent = panel('Recent activity', 'Only runs you chose to save appear here. Lab tests and historical demos never inflate these numbers.');
  if (!runs.length) recent.append(empty('Your workspace starts clean.', 'Upload a CSV and enable “Save this run on this device” to build your own evidence trail.'));
  else recent.append(...runs.slice(0, 5).map(runRow), link('All run history >', '/history', 'text-link'));
  const boundary = panel('Two execution environments', 'The web workspace processes one file while open. It is not an overnight cloud agent.');
  boundary.append(node('h3', 'Online workspace'), node('p', 'Only headers reach AI. Provider access is checked when you run a repair; Vercel account verification may be required. No paid fallback.', 'product-copy'));
  boundary.append(node('h3', 'Unattended local agent'), node('p', 'The local engine watches a folder, persists jobs, blocks cross-batch duplicates, and publishes verified CSVs. Run it on your own machine.', 'product-copy'));
  boundary.append(actions(link('Watch the unattended run (18s)', '/unattended.webm'), link('Local setup guide', '/setup.txt'), link('Inspect real local evidence', '/evidence')));
  grid.append(recent, boundary);
  content.append(grid);
}

async function history() {
  content.append(heading('DEVICE HISTORY', 'Every result. A reason.', `Opt-in storage in this browser, up to ${HISTORY_LIMIT} runs. Files are not synced or backed up. Browser clearing or eviction can remove them; export important receipts.`));
  const toolbar = node('div', undefined, 'history-toolbar');
  const search = node('input');
  search.type = 'search'; search.placeholder = 'Search filename'; search.setAttribute('aria-label', 'Search saved filenames');
  const filter = node('select');
  filter.setAttribute('aria-label', 'Filter saved runs');
  for (const [value, text] of [['all', 'All outcomes'], ['verified', 'Verified'], ['error', 'Stopped'], ['cancelled', 'Cancelled'], ['approval', 'Needs review'], ['interrupted', 'Interrupted']]) {
    const option = node('option', text); option.value = value; filter.append(option);
  }
  toolbar.append(search, filter, link('New repair +', '/repair', 'button primary'));
  const list = node('div', undefined, 'panel history-list');
  const detail = panel('Run inspector', 'Choose a saved run to recheck its evidence. Saved state never authorizes automatic execution.');
  detail.id = 'saved-detail';
  const grid = node('div', undefined, 'history-grid');
  grid.append(list, detail);
  content.append(toolbar, grid);
  let runs = await store.list(), selection = 0;
  function renderList() {
    list.replaceChildren();
    const visible = runs.filter(run => String(run.name).toLowerCase().includes(search.value.toLowerCase()) &&
      (filter.value === 'all' || run.phase === filter.value || filter.value === 'interrupted' && ['planning', 'verifying'].includes(run.phase)));
    if (!visible.length) list.append(empty(runs.length ? 'No matching runs.' : 'Nothing saved yet.', 'Choose on-device saving in the Repair workspace. No sample history is preloaded.'));
    for (const run of visible) {
      const row = button('', () => inspect(run.id), 'history-row');
      const name = node('div');
      name.append(node('strong', run.name), node('small', date(run.updated)));
      row.append(name, node('span', runLabel(run.phase), `badge ${run.phase === 'verified' ? 'good' : 'wait'}`));
      list.append(row);
    }
  }
  async function inspect(id) {
    const version = ++selection;
    errorBox.hidden = true;
    detail.replaceChildren(node('p', 'Rechecking saved input and output...', 'product-copy'));
    const record = await store.get(id);
    if (version !== selection) return;
    if (!record) throw new Error('This run is no longer stored on this device.');
    window.history.replaceState(null, '', `/history?run=${encodeURIComponent(id)}`);
    detail.replaceChildren(node('h2', record.name), node('p', `${runLabel(record.phase)} / Saved ${date(record.updated)}`, 'product-copy'));
    const deletion = actions();
    const remove = button('Delete from this device', () => {
      deletion.replaceChildren(node('p', 'Delete this saved CSV, output, and receipt? This cannot be undone.', 'product-copy'),
        button('Confirm delete', async () => {
          await store.remove(id);
          selection++;
          runs = await store.list();
          renderList();
          detail.replaceChildren(node('h2', 'Run deleted'), node('p', 'This saved run was removed. Copies you downloaded separately are unchanged.', 'product-copy'));
          window.history.replaceState(null, '', '/history');
        }, 'button stop-button'),
        button('Keep run', () => deletion.replaceChildren(remove)));
    }, 'button stop-button');
    deletion.append(remove);
    detail.append(deletion);
    const checked = await recheckRun(record);
    if (version !== selection) return;
    detail.append(node('p', 'Input hash checked. These receipts are unsigned; hashes show consistency, not independent authenticity.', 'product-copy'));
    detail.append(node('code', record.inputHash, 'saved-hash'));
    if (record.error) detail.append(node('p', `${record.error.code}: ${record.error.message}`, 'inline-warning'));
    if (checked) {
      detail.append(node('h3', 'Re-verified output'));
      const preview = node('div', undefined, 'table-scroll');
      const parsed = parseCSV(checked.csv);
      table(preview, parsed.headers, parsed.rows);
      detail.append(preview, node('p', `${checked.certificate.outputRows} rows / ${checked.certificate.preservedCells} cells preserved / no cross-batch lookup`, 'product-copy'));
      detail.append(actions(
        button('Download verified CSV', () => download(checked.csv, 'text/csv;charset=utf-8', `last-good-${record.id}.csv`), 'button primary'),
        button('Download receipt', () => download(JSON.stringify({
          format: 'last-good-online-receipt-v1', source: record.source, id: record.id,
          inputFilename: record.name, ai: record.proposal, certificate: checked.certificate,
          events: record.events, rechecked: new Date().toISOString(),
          limits: 'Unsigned browser receipt. Single-file verification only; no cloud persistence.',
        }, null, 2), 'application/json', `last-good-${record.id}-receipt.json`)),
      ));
    } else detail.append(node('p', 'No verified output is stored. Reopening the input creates a new run and requires fresh consent and any necessary approval.', 'product-copy'));
    detail.append(link('Open input in Repair', `/repair?run=${encodeURIComponent(id)}`, 'text-link'));
    const timeline = node('details', undefined, 'trace-section');
    timeline.append(node('summary', 'Inspect saved timeline'));
    const events = node('ol');
    for (const event of record.events) events.append(node('li', `${event.time} / ${event.action} / ${event.detail}`));
    timeline.append(events);
    detail.append(timeline);
  }
  search.addEventListener('input', renderList);
  filter.addEventListener('change', renderList);
  renderList();
  const selected = new URLSearchParams(location.search).get('run');
  if (selected) await inspect(selected);
}

function lab() {
  content.append(heading('SAFETY LAB / NO AI', 'Can your repair survive this?', 'Execute the real browser validator against handcrafted hostile and broken CSVs. These are deterministic tests, not model runs or the official Trap Pack.'));
  const results = new Map();
  const summary = node('p', 'No checks run in this visit.', 'lab-summary');
  summary.setAttribute('role', 'status');
  const grid = node('div', undefined, 'product-lab-grid');
  const outputs = new Map();
  function execute(id) {
    const result = runLabCase(id);
    results.set(id, result);
    const output = outputs.get(id);
    output.textContent = `${result.pass ? 'PASS' : 'FAIL'} / ${result.actual}${result.code ? ` / ${result.code}` : ''}\n${result.detail}`;
    output.className = `lab-result ${result.pass ? 'lab-pass' : 'lab-fail'}`;
    summary.textContent = `${[...results.values()].filter(item => item.pass).length}/${results.size} executed cases matched their exact expected outcome. No AI requests made.`;
  }
  const exportButton = button('Download test report', () => download(JSON.stringify({
    format: 'last-good-browser-lab-v1', created: new Date().toISOString(),
    source: 'deterministic-browser-tests-no-ai', officialTrapPack: false, results: [...results.values()],
  }, null, 2), 'application/json', 'last-good-browser-lab.json'));
  exportButton.disabled = true;
  content.append(actions(button('Run all seven checks', () => {
    for (const id of Object.keys(SCENARIOS)) execute(id);
    exportButton.disabled = false;
  }, 'button primary'), exportButton), summary, grid);
  for (const [id, fixture] of Object.entries(SCENARIOS)) {
    const card = panel(fixture.label, fixture.description);
    card.append(node('span', `EXPECT: ${fixture.expected}`, 'eyebrow'));
    const output = node('p', 'Not run', 'lab-result');
    output.id = `case-${id}`;
    outputs.set(id, output);
    card.append(actions(button('Run check', () => { execute(id); exportButton.disabled = false; }),
      button('Download test input', () => download(fixture.csv, 'text/csv;charset=utf-8', `synthetic-${id}.csv`))), output);
    grid.append(card);
  }
}

async function evidence() {
  content.append(heading('RECORDED LOCAL EVIDENCE', 'Don’t take the demo’s word for it.', 'Inspect real historical Ollama runs. These results belong to the local autonomous engine, not your online workspace or a new AI execution.'));
  const response = await fetch('/recorded/state.json');
  if (!response.ok) throw new Error(`Recorded evidence could not be loaded (${response.status}).`);
  const report = await response.json();
  if (report.format !== 'last-good-showcase-v1' || !Array.isArray(report.state?.jobs) || !report.state.jobs.length) throw new Error('Recorded evidence has an unsupported format.');
  content.append(stats([
    ['Expected outcomes', `${report.passed}/${report.total}`, 'Historical handcrafted cases'],
    ['Audit events', report.state.audit.events, 'Recorded hash chain'],
    ['Model', 'Ollama', 'qwen2.5:1.5b / local inference'],
    ['Official Trap Pack', 'Not run', 'Do not claim official compliance'],
  ]));
  const proof = panel('A receipt you can inspect', `Recorded ${date(report.created)}. Hash chaining detects inconsistency relative to the supplied head; it is not a signature or tamper-proof storage.`);
  const status = node('p', 'Browser audit verification has not run in this visit.', 'lab-summary');
  const firstId = report.state.jobs[0].id;
  if (!/^[a-f0-9-]{36}$/.test(firstId)) throw new Error('Invalid recorded run identifier.');
  proof.append(actions(button('Verify recorded audit now', async () => {
    const response = await fetch(`/recorded/${firstId}-evidence.json`);
    if (!response.ok) throw new Error(`Audit download failed (${response.status}).`);
    const evidence = await response.json();
    let previous = '0'.repeat(64);
    for (const event of evidence.audit) {
      const hash = await digest(JSON.stringify([event.time, event.job_id, event.kind, event.detail, previous]));
      if (event.prev_hash !== previous || hash !== event.hash) throw new Error('Recorded audit hash mismatch.');
      previous = hash;
    }
    if (previous !== report.state.audit.head || previous !== evidence.integrity.head || evidence.audit.length !== report.state.audit.events) throw new Error('Recorded audit does not match the supplied head/count.');
    status.textContent = `Verified now: ${evidence.audit.length} events match the recorded head. This was a browser hash check, not a model run.`;
  }, 'button primary'), link('Open original 3D recorder', '/showcase')), status);
  content.append(proof);
  const list = panel('Scenario receipts');
  for (const scenario of report.state.scenarios) {
    const job = report.state.jobs.find(job => job.id === scenario.jobId);
    if (!job || !/^[a-f0-9-]{36}$/.test(job.id)) throw new Error('Recorded scenario has no matching run.');
    const row = node('div', undefined, 'evidence-row');
    const label = node('div');
    label.append(node('h3', scenario.label), node('p', scenario.description, 'product-copy'), node('span', job.status, 'badge wait'));
    const links = actions(link('Audit + certificate', `/recorded/${job.id}-evidence.json`));
    if (job.output) links.append(link('Recorded CSV', `/recorded/${job.id}.csv`));
    row.append(label, links);
    list.append(row);
  }
  content.append(list);
}

content.replaceChildren();
try {
  const render = { dashboard, history, lab, evidence }[document.body.dataset.page];
  if (!render) throw new Error('Unknown workspace page.');
  await render();
} catch (error) { showError(error); }
finally { content.setAttribute('aria-busy', 'false'); }
