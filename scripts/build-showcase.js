import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, TARGET } from '../src/csv.js';
import { SCENARIOS } from '../src/fixtures.js';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = name => readFileSync(path.join(project, name), 'utf8');
const jobFields = ['id', 'name', 'hash', 'mode', 'status', 'created', 'updated', 'mapping', 'certificate', 'reason', 'code', 'approval', 'attempts', 'output'];

export function buildShowcase(destination = path.join(project, 'showcase')) {
  const report = JSON.parse(load(path.join('evaluation', 'live-results.json')));
  const audit = load(path.join('evaluation', 'live-audit.jsonl')).trim().split('\n').map(line => JSON.parse(line));
  if (report.mode !== 'live' || report.officialTrapPack !== false) throw new Error('Showcase requires the explicitly non-official live evaluation.');
  let previous = '0'.repeat(64);
  for (const event of audit) {
    const hash = digest(JSON.stringify([event.time, event.job_id, event.kind, event.detail, previous]));
    if (hash !== event.hash || event.prev_hash !== previous) throw new Error('Recorded audit verification failed; refusing to publish.');
    previous = hash;
  }
  if (previous !== report.auditIntegrity.head || audit.length !== report.auditIntegrity.events || !report.auditIntegrity.valid) {
    throw new Error('Recorded audit does not match the evaluation report.');
  }
  if (report.results.length !== Object.keys(SCENARIOS).length ||
      new Set(report.results.map(result => result.scenario)).size !== Object.keys(SCENARIOS).length) {
    throw new Error('Recorded scenarios must match the complete handcrafted fixture set.');
  }
  const files = new Map();
  const jobs = [], details = {}, scenarios = [];
  let passed = 0;
  for (const result of report.results) {
    const fixture = SCENARIOS[result.scenario];
    if (!fixture || result.job.hash !== digest(fixture.csv) || result.job.mode !== 'live' ||
        !/^[a-f0-9-]{36}$/.test(result.job.id) || result.expected !== fixture.expected || result.actual !== result.job.status) {
      throw new Error('A recorded run does not match the approved synthetic fixtures.');
    }
    const job = Object.fromEntries(jobFields.map(field => [field, result.job[field]]));
    const events = audit.filter(event => event.job_id === job.id).map(event => ({ ...event, detail: JSON.parse(event.detail) }));
    if (!events.length) throw new Error(`Missing audit events for ${result.scenario}.`);
    if (job.output) {
      const csv = load(path.join('evaluation', `live-${result.scenario}-verified.csv`));
      if (job.status !== 'COMPLETED' || digest(csv) !== job.certificate?.outputHash || job.certificate.inputHash !== job.hash) {
        throw new Error(`Artifact verification failed for ${result.scenario}.`);
      }
      files.set(`recorded/${job.id}.csv`, csv);
    }
    if (job.status === fixture.expected) passed++;
    jobs.push(job);
    details[job.id] = { job, events: [...events].reverse(), headers: [], sampleRows: [] };
    const { csv, ...scenario } = fixture;
    scenarios.push({ id: result.scenario, ...scenario, jobId: job.id });
    files.set(`recorded/${job.id}-evidence.json`, JSON.stringify({
      format: 'last-good-evidence-v1',
      recorded: true,
      officialTrapPack: false,
      job,
      audit,
      integrity: report.auditIntegrity,
      caveat: 'Historical synthetic evaluation, not a live deployment. Hash chaining checks consistency, not independent signing or source-data truth.',
    }, null, 2));
  }
  const state = {
    halted: false, busy: false, jobs,
    events: [...audit].reverse().map(event => ({ ...event, detail: JSON.parse(event.detail) })),
    model: { available: false, model: report.planner, detail: 'Recorded local inference only' },
    audit: report.auditIntegrity,
    inbox: 'DISABLED ON THIS WEBSITE',
    watcherError: null, targets: TARGET, scenarios,
  };
  files.set('recorded/state.json', JSON.stringify({
    format: 'last-good-showcase-v1', created: report.created, passed, total: jobs.length, state, details,
  }));
  let html = load(path.join('public', 'index.html'));
  const replacements = [
    ['<body data-engine-state="disconnected">', '<body data-mode="showcase" data-engine-state="recorded">'],
    ['<title>Last Good / Autonomous recovery</title>', '<title>Last Good / Recorded agent showcase</title>'],
    ['<section class="page-heading">', `<section class="showcase-notice" aria-label="Recorded showcase notice">
      <div><span class="pill neutral">RECORDED SHOWCASE / NO LIVE AGENT</span>
      <h2>Real local runs. Public evidence.</h2>
      <p>This site presents saved results from synthetic tests. It cannot accept uploads, execute work, approve mappings, or control a running agent.</p>
      <p><strong id="recorded-score">Loading recorded outcomes...</strong> · Recorded <time id="recorded-date">loading...</time>. These are not official Trap Pack results.</p></div>
      <a class="button" href="/setup.txt" download>Download local setup guide</a>
    </section><section class="page-heading">`],
    ['LOCAL WORKSPACE', 'PUBLIC SHOWCASE'],
    ['DATA STAYS ON THIS MACHINE', 'SYNTHETIC EVIDENCE ONLY'],
    ['Connecting</span>', 'RECORDED SHOWCASE</span>'],
    ['WATCHING FOR CHANGE', 'RECORDED EVALUATION'],
    ['AWAITING CONNECTION', 'RECORDED RUN / NO LIVE ENGINE'],
    ['<span>LOCAL ENGINE</span>', '<span>SHOWCASE</span>'],
    ['Permission envelope', 'Local agent permissions'],
    ['Total runs <span>', 'Recorded runs <span>'],
    ['Persisted execution history', 'Historical synthetic evaluation'],
    ['Verified &amp; published', 'Published in recorded run'],
    ['Real files. Validated on disk.', 'Download the saved CSV artifact.'],
    ['Safely quarantined', 'Quarantined in recorded runs'],
    ['Every decision has a reason. Every result has a receipt.', 'Inspect historical decisions, mappings, and verified artifacts.'],
    ['WATCHED INBOX', 'NO CLOUD EXECUTION'],
    ['Drop a CSV here to trigger an unattended live run', 'Run the agent locally to use the watched inbox'],
    ['Handcrafted adversarial fixtures, not the official Trap Pack. Uses the execution mode selected above.', 'Handcrafted tests, not the official Trap Pack. Select a case to inspect its recorded result; nothing executes here.'],
    ['A persistent, hash-chained record of what actually happened.', 'Saved hash-chained events from the recorded local evaluation.'],
  ];
  for (const [from, to] of replacements) {
    if (!html.includes(from)) throw new Error(`Showcase template is missing required text: ${from}`);
    html = html.replace(from, to);
  }
  files.set('index.html', html);
  for (const name of ['app.js', 'style.css', 'favicon.svg']) files.set(name, load(path.join('public', name)));
  files.set('setup.txt', load('README.md'));
  files.set('LICENSE', load('LICENSE'));
  files.set('vercel.json', JSON.stringify({
    $schema: 'https://openapi.vercel.sh/vercel.json',
    framework: null,
    buildCommand: null,
    outputDirectory: '.',
    headers: [{
      source: '/(.*)',
      headers: [
        { key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'" },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Frame-Options', value: 'DENY' },
      ],
    }],
  }, null, 2));
  files.set('.vercelignore', ['*', '!index.html', '!app.js', '!style.css', '!favicon.svg', '!setup.txt', '!LICENSE', '!vercel.json', '!recorded', '!recorded/**'].join('\n') + '\n');
  mkdirSync(destination, { recursive: true });
  for (const [relative, content] of files) {
    const target = path.join(destination, ...relative.split('/'));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return { files: [...files.keys()], runs: jobs.length, passed };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = buildShowcase();
  console.log(`Built read-only showcase: ${result.runs} recorded runs, ${result.passed} expected outcomes, ${result.files.length} allowlisted files.`);
}
