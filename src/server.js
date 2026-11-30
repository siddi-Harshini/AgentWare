import http from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Engine } from './engine.js';
import { SCENARIOS } from './fixtures.js';
import { MAX_BYTES, PolicyError, digest, TARGET, parseCSV } from './csv.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
};
const safeEqual = (a, b) => typeof a === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function body(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BYTES * 2) throw new PolicyError('BODY_TOO_LARGE', 'Request exceeds 512 KiB.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new PolicyError('INVALID_JSON', 'Request body must be valid JSON.'); }
}

export function createApp(engine) {
  const session = randomBytes(32).toString('hex');
  const csrf = randomBytes(32).toString('hex');
  let modelHealth = { available: false, detail: 'Checking local model...', model: engine.planner.model };
  let healthAt = 0;
  let healthPending = false;
  const refreshHealth = async () => {
    if (healthPending || Date.now() - healthAt < 10000) return;
    healthPending = true;
    try { modelHealth = await engine.planner.health(); }
    catch (error) { modelHealth = { available: false, model: engine.planner.model, detail: `Local model unavailable: ${error.message}` }; }
    finally { healthAt = Date.now(); healthPending = false; }
  };
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    const json = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); };
    try {
      const port = server.address()?.port;
      const origins = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
      if (!origins.some(origin => req.headers.host === new URL(origin).host)) return json(403, { error: 'Invalid Host header.' });
      if (req.headers.origin && !origins.includes(req.headers.origin)) return json(403, { error: 'Cross-origin requests denied.' });
      if (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])) return json(403, { error: 'Cross-site requests denied.' });
      const url = new URL(req.url, origins[0]);
      const route = url.pathname;
      if (req.method === 'GET' && assets[route]) {
        const [filename, contentType] = assets[route];
        res.writeHead(200, { 'Content-Type': contentType });
        return res.end(readFileSync(path.join(projectRoot, 'public', filename)));
      }
      if (req.method === 'GET' && route === '/api/session') {
        res.setHeader('Set-Cookie', `lastgood=${session}; HttpOnly; SameSite=Strict; Path=/`);
        return json(200, { csrf });
      }
      if (!req.headers.cookie?.split(';').some(cookie => safeEqual(cookie.trim(), `lastgood=${session}`))) return json(401, { error: 'Open the dashboard to establish a local session.' });
      if (req.method === 'POST' && !safeEqual(req.headers['x-csrf-token'], csrf)) return json(403, { error: 'Invalid action token.' });
      if (req.method === 'GET' && route === '/api/state') {
        void refreshHealth();
        return json(200, {
          halted: engine.halted, busy: engine.busy, jobs: engine.jobs(), events: engine.events(),
          model: modelHealth, audit: engine.auditIntegrity(), inbox: path.join(engine.root, 'inbox'),
          watcherError: engine.lastWatcherError, targets: TARGET,
          scenarios: Object.entries(SCENARIOS).map(([id, { csv, ...scenario }]) => ({ id, ...scenario })),
        });
      }
      const jobMatch = route.match(/^\/api\/jobs\/([a-f0-9-]{36})(?:\/(output|evidence|approve|retry))?$/);
      if (jobMatch) {
        const [, id, action] = jobMatch;
        const job = engine.get(id);
        if (!job) return json(404, { error: 'Run not found.' });
        if (req.method === 'GET' && action === 'output') {
          if (job.status !== 'COMPLETED' || !job.output || job.mode !== 'live') return json(409, { error: 'No published live artifact exists for this run.' });
          const output = readFileSync(path.join(engine.root, 'published', job.output));
          if (digest(output) !== job.certificate.outputHash) return json(409, { error: 'Output integrity mismatch. Artifact download blocked.' });
          res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="last-good-${id}.csv"` });
          return res.end(output);
        }
        if (req.method === 'GET' && action === 'evidence') {
          const { raw, ...safeJob } = job;
          const audit = engine.db.prepare('SELECT * FROM audit ORDER BY seq').all();
          res.setHeader('Content-Disposition', `attachment; filename="evidence-${id}.json"`);
          return json(200, { format: 'last-good-evidence-v1', job: safeJob, audit, integrity: engine.auditIntegrity(), caveat: 'Hash chaining detects edits against a retained trusted head; not external signing or protection from a database administrator.' });
        }
        if (req.method === 'GET' && !action) {
          const { raw, ...safeJob } = job;
          let headers = [], sampleRows = [];
          if (job.status === 'AWAITING_APPROVAL') {
            const parsed = parseCSV(raw);
            headers = parsed.headers;
            sampleRows = parsed.rows.slice(0, 3);
          }
          return json(200, { job: safeJob, headers, sampleRows, events: engine.events(id) });
        }
        if (req.method === 'POST' && action === 'approve') {
          const payload = await body(req);
          if (payload.inputHash !== job.hash) throw new PolicyError('APPROVAL_MISMATCH', 'Approval must include the exact input hash.');
          engine.approve(id, payload.mapping);
          return json(200, { ok: true });
        }
        if (req.method === 'POST' && action === 'retry') {
          engine.retry(id);
          return json(200, { ok: true });
        }
      }
      if (req.method === 'POST' && route === '/api/ingest') {
        const payload = await body(req);
        return json(201, engine.ingest(payload.name, payload.csv, payload.mode));
      }
      if (req.method === 'POST' && route === '/api/scenarios') {
        const payload = await body(req);
        if (!Object.hasOwn(SCENARIOS, payload.id)) throw new PolicyError('INVALID_SCENARIO', 'Unknown rehearsal scenario.');
        const scenario = SCENARIOS[payload.id];
        return json(201, engine.ingest(`${payload.id}.csv`, scenario.csv, payload.mode));
      }
      if (req.method === 'POST' && route === '/api/halt') { engine.halt(); return json(200, { ok: true }); }
      if (req.method === 'POST' && route === '/api/resume') { engine.resume(); return json(200, { ok: true }); }
      return json(404, { error: 'Route not found.' });
    } catch (error) {
      if (!(error instanceof PolicyError)) console.error('Request failed:', error.message);
      if (!res.headersSent) json(error instanceof PolicyError ? 400 : 500, { error: error.message, code: error.code || 'SERVER_ERROR' });
      else res.end();
    }
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4317);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535.');
  const engine = new Engine(process.env.DATA_DIR || path.join(projectRoot, 'data'));
  const server = createApp(engine);
  server.on('error', async error => {
    console.error(`Server failed: ${error.message}`);
    await engine.close();
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => {
    engine.start();
    console.log(`LAST GOOD control room: http://127.0.0.1:${port}`);
    console.log(`Unattended inbox: ${path.join(engine.root, 'inbox')}`);
    console.log(`Model: ${engine.planner.name}. Live mode has no heuristic fallback.`);
  });
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    server.close();
    await engine.close();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
