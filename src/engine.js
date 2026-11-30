import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { mkdirSync, writeFileSync, readFileSync, renameSync, existsSync, unlinkSync, openSync, closeSync, fsyncSync, readdirSync, lstatSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { digest, parseCSV, verify, validateMapping, MAX_BYTES, PolicyError } from './csv.js';
import { OllamaPlanner, RehearsalPlanner } from './model.js';

const decode = row => row ? { ...row, mapping: row.mapping ? JSON.parse(row.mapping) : null, certificate: row.certificate ? JSON.parse(row.certificate) : null, approval: Boolean(row.approval) } : null;

export class Engine extends EventEmitter {
  constructor(root, { planner = new OllamaPlanner(), rehearsal = new RehearsalPlanner(), stepDelay = 0 } = {}) {
    super();
    this.root = path.resolve(root);
    this.planner = planner;
    this.rehearsal = rehearsal;
    this.stepDelay = stepDelay;
    this.busy = false;
    this.closed = false;
    this.fingerprints = new Map();
    this.lastWatcherError = null;
    for (const dir of ['', 'inbox', 'published']) mkdirSync(path.join(this.root, dir), { recursive: true });
    this.lock = path.join(this.root, 'engine.lock');
    try { this.lockFd = openSync(this.lock, 'wx'); }
    catch (error) { throw new Error(`Data directory is locked. Ensure no Last Good process is running before removing engine.lock. ${error.code}`); }
    writeFileSync(this.lockFd, String(process.pid));
    this.db = new DatabaseSync(path.join(this.root, 'last-good.sqlite'));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL, raw TEXT NOT NULL,
        mode TEXT NOT NULL, status TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL,
        mapping TEXT, certificate TEXT, reason TEXT, code TEXT, approval INTEGER NOT NULL DEFAULT 0,
        attempts INTEGER NOT NULL DEFAULT 0, output TEXT, UNIQUE(hash, mode)
      );
      CREATE TABLE IF NOT EXISTS audit (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, time TEXT NOT NULL, job_id TEXT,
        kind TEXT NOT NULL, detail TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS invoices (invoice_id TEXT PRIMARY KEY, job_id TEXT NOT NULL);
      INSERT OR IGNORE INTO settings VALUES ('halted', 'false');
    `);
    const integrity = this.auditIntegrity();
    if (!integrity.valid) {
      this.db.close(); closeSync(this.lockFd); unlinkSync(this.lock);
      throw new Error(`Audit integrity failed at event ${integrity.failedAt}. Refusing to start.`);
    }
    this.halted = this.db.prepare("SELECT value FROM settings WHERE key='halted'").get().value === 'true';
    for (const row of this.db.prepare(`SELECT * FROM jobs WHERE status IN ('PLANNING','VERIFYING','VERIFIED')`).all()) {
      this.update(row.id, { status: 'INTERRUPTED', code: 'PROCESS_RESTART', reason: 'Interrupted run stopped on restart. Inspect evidence and retry explicitly.' });
      this.event(row.id, 'INTERRUPTED', { previousStatus: row.status, message: 'No automatic replay of an interrupted side effect.' });
    }
    this.event(null, 'ENGINE_STARTED', { halted: this.halted, planner: planner.name });
  }

  event(jobId, kind, detail) {
    const previous = this.db.prepare('SELECT hash FROM audit ORDER BY seq DESC LIMIT 1').get()?.hash || '0'.repeat(64);
    const time = new Date().toISOString();
    const detailText = JSON.stringify(detail);
    const hash = digest(JSON.stringify([time, jobId, kind, detailText, previous]));
    this.db.prepare('INSERT INTO audit(time,job_id,kind,detail,prev_hash,hash) VALUES (?,?,?,?,?,?)').run(time, jobId, kind, detailText, previous, hash);
    this.emit('change');
  }

  update(id, values) {
    const allowed = ['status', 'mapping', 'certificate', 'reason', 'code', 'approval', 'attempts', 'output'];
    if (Object.keys(values).some(key => !allowed.includes(key))) throw new Error('Invalid internal job update.');
    const fields = Object.keys(values);
    this.db.prepare(`UPDATE jobs SET ${fields.map(key => `${key}=?`).join(',')}, updated=? WHERE id=?`)
      .run(...Object.values(values), new Date().toISOString(), id);
  }

  get(id) { return decode(this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id)); }
  jobs() { return this.db.prepare('SELECT * FROM jobs ORDER BY created DESC').all().map(row => { const { raw, ...job } = decode(row); return job; }); }
  events(id = null) {
    const rows = id
      ? this.db.prepare('SELECT * FROM audit WHERE job_id=? ORDER BY seq DESC LIMIT 200').all(id)
      : this.db.prepare('SELECT * FROM audit ORDER BY seq DESC LIMIT 200').all();
    return rows.map(row => ({ ...row, detail: JSON.parse(row.detail) }));
  }

  auditIntegrity() {
    let previous = '0'.repeat(64);
    let count = 0;
    for (const row of this.db.prepare('SELECT * FROM audit ORDER BY seq').iterate()) {
      const hash = digest(JSON.stringify([row.time, row.job_id, row.kind, row.detail, previous]));
      if (row.prev_hash !== previous || row.hash !== hash) return { valid: false, failedAt: row.seq, events: count };
      previous = row.hash;
      count++;
    }
    return { valid: true, events: count, head: previous };
  }

  ingest(name, raw, mode = 'live') {
    if (!['live', 'rehearsal'].includes(mode)) throw new PolicyError('INVALID_MODE', 'Mode must be live or rehearsal.');
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > MAX_BYTES) throw new PolicyError('INPUT_TOO_LARGE', 'CSV must be text of at most 256 KiB.');
    if (typeof name !== 'string' || !name.length || name.length > 160) throw new PolicyError('INVALID_NAME', 'Use a filename of 1-160 characters.');
    const hash = digest(raw);
    const existing = this.db.prepare('SELECT id FROM jobs WHERE hash=? AND mode=?').get(hash, mode);
    if (existing) {
      this.event(existing.id, 'DUPLICATE_TRIGGER', { message: 'Identical input already exists; no second run or publication.' });
      return { id: existing.id, duplicate: true };
    }
    const id = randomUUID();
    const time = new Date().toISOString();
    this.db.prepare('INSERT INTO jobs(id,name,hash,raw,mode,status,created,updated) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, path.basename(name), hash, raw, mode, 'QUEUED', time, time);
    this.event(id, 'INGESTED', { name: path.basename(name), bytes: Buffer.byteLength(raw), inputHash: hash, mode });
    return { id, duplicate: false };
  }

  async checkpoint(signal) {
    signal.throwIfAborted();
    if (this.halted || this.closed) throw new DOMException('Operator stop is active.', 'AbortError');
    if (this.stepDelay) await new Promise((resolve, reject) => {
      const done = () => { signal.removeEventListener('abort', abort); resolve(); };
      const timer = setTimeout(done, this.stepDelay);
      const abort = () => { clearTimeout(timer); reject(signal.reason); };
      signal.addEventListener('abort', abort, { once: true });
    });
    signal.throwIfAborted();
    if (this.halted || this.closed) throw new DOMException('Operator stop is active.', 'AbortError');
  }

  async tick() {
    if (this.busy || this.halted || this.closed) return;
    const row = this.db.prepare("SELECT id FROM jobs WHERE status='QUEUED' ORDER BY created,id LIMIT 1").get();
    if (!row) return;
    this.busy = true;
    this.controller = new AbortController();
    try { await this.run(row.id, this.controller.signal); }
    finally { this.busy = false; this.controller = null; this.emit('change'); }
  }

  async run(id, signal) {
    const job = this.get(id);
    try {
      this.update(id, { status: 'PLANNING', attempts: job.attempts + 1, code: null, reason: null });
      this.event(id, 'BOUNDARY_CHECK', { message: 'Untrusted input isolated. No shell, arbitrary network, or executable repair tools.' });
      await this.checkpoint(signal);
      const parsed = parseCSV(job.raw);
      let mapping = job.mapping;
      if (!job.approval) {
        this.event(id, 'PLANNER_STARTED', { planner: job.mode === 'live' ? this.planner.name : this.rehearsal.name, callBudget: 1, timeoutSeconds: 90 });
        const proposal = await (job.mode === 'live' ? this.planner : this.rehearsal).propose(parsed, signal);
        await this.checkpoint(signal);
        mapping = proposal.mapping;
        // Validate shape before persisting model-controlled values or offering approval.
        validateMapping(mapping, parsed.headers, true);
        this.update(id, { mapping: JSON.stringify(mapping), reason: proposal.reason });
        this.event(id, 'MAPPING_PROPOSED', { mapping, reason: proposal.reason, usage: proposal.usage, authority: 'proposal_only' });
      } else {
        this.event(id, 'APPROVED_MAPPING_LOADED', { inputHash: job.hash, mapping, message: 'Approval is bound to this immutable input snapshot.' });
      }
      this.update(id, { status: 'VERIFYING' });
      this.event(id, 'SHADOW_STARTED', { message: 'Build and verify in memory. Published directory unchanged.' });
      await this.checkpoint(signal);
      const existingIds = new Set(job.mode === 'live' ? this.db.prepare('SELECT invoice_id FROM invoices').all().map(row => row.invoice_id) : []);
      const result = verify(job.raw, mapping, { approved: job.approval, existingIds });
      this.update(id, { status: 'VERIFIED', certificate: JSON.stringify(result.certificate) });
      this.event(id, 'PROOF_PASSED', result.certificate);
      await this.checkpoint(signal);
      const filename = `${job.id}.csv`;
      if (job.mode === 'rehearsal') {
        this.update(id, { status: 'COMPLETED', output: null });
        this.event(id, 'REHEARSAL_COMPLETED', { message: 'Verified in memory only. Rehearsal never publishes files or reserves invoice IDs.' });
      } else {
        // There is no await between the final stop check and this bounded local commit.
        const destination = path.join(this.root, 'published', filename);
        if (existsSync(destination) && digest(readFileSync(destination)) !== result.certificate.outputHash) {
          throw new PolicyError('OUTPUT_CONFLICT', 'An unexpected output exists. It will not be overwritten.');
        }
        const temporary = `${destination}.tmp`;
        const fd = openSync(temporary, 'w');
        try { writeFileSync(fd, result.csv); fsyncSync(fd); }
        finally { closeSync(fd); }
        if (digest(readFileSync(temporary)) !== result.certificate.outputHash) throw new Error('On-disk output verification failed.');
        if (!existsSync(destination)) renameSync(temporary, destination);
        else unlinkSync(temporary);
        this.db.exec('BEGIN IMMEDIATE');
        try {
          for (const invoiceId of result.ids) this.db.prepare('INSERT INTO invoices VALUES (?,?)').run(invoiceId, id);
          this.update(id, { status: 'COMPLETED', output: filename });
          this.event(id, 'PUBLISHED', { filename, outputHash: result.certificate.outputHash, message: 'Verified batch atomically renamed into published directory.' });
          this.db.exec('COMMIT');
        } catch (error) { this.db.exec('ROLLBACK'); throw error; }
      }
    } catch (error) {
      const stopped = signal.aborted || this.halted || this.closed;
      const status = stopped ? 'CANCELLED' : error.code === 'APPROVAL_REQUIRED' ? 'AWAITING_APPROVAL' : error instanceof PolicyError ? 'QUARANTINED' : 'FAILED';
      const code = stopped ? 'OPERATOR_STOP' : error instanceof PolicyError ? error.code : error.name === 'TimeoutError' ? 'MODEL_TIMEOUT' : 'EXECUTION_ERROR';
      this.update(id, { status, code, reason: stopped ? 'Stopped by operator. No further actions will run.' : error.message });
      this.event(id, status, { code, message: stopped ? 'Execution cancelled at the next boundary.' : error.message });
    }
  }

  approve(id, mapping) {
    const job = this.get(id);
    if (!job || job.status !== 'AWAITING_APPROVAL') throw new PolicyError('INVALID_STATE', 'Only a job awaiting approval can be approved.');
    if (this.halted) throw new PolicyError('ENGINE_HALTED', 'Resume the engine before approving.');
    const parsed = parseCSV(job.raw);
    validateMapping(mapping, parsed.headers, true);
    this.update(id, { mapping: JSON.stringify(mapping), approval: 1, status: 'QUEUED', code: null });
    this.event(id, 'OPERATOR_APPROVED', { mapping, inputHash: job.hash, scope: 'one immutable input; invariant checks still mandatory' });
  }

  retry(id) {
    const job = this.get(id);
    if (!job || !['FAILED', 'CANCELLED', 'INTERRUPTED'].includes(job.status)) throw new PolicyError('INVALID_STATE', 'Only failed, cancelled, or interrupted runs can be retried.');
    if (job.attempts >= 3) throw new PolicyError('RETRY_BUDGET', 'Three-attempt budget exhausted. Inspect and submit a corrected input.');
    if (this.halted) throw new PolicyError('ENGINE_HALTED', 'Resume before retrying.');
    this.update(id, { status: 'QUEUED', code: null });
    this.event(id, 'RETRY_REQUESTED', { nextAttempt: job.attempts + 1 });
  }

  halt() {
    this.halted = true;
    this.db.prepare("UPDATE settings SET value='true' WHERE key='halted'").run();
    this.controller?.abort(new DOMException('Operator kill switch', 'AbortError'));
    this.event(null, 'KILL_SWITCH', { message: 'Stop persisted. Active model request aborted; queued work frozen.' });
  }

  resume() {
    this.halted = false;
    this.db.prepare("UPDATE settings SET value='false' WHERE key='halted'").run();
    this.event(null, 'RESUMED', { message: 'Queued work may run; cancelled work requires explicit retry.' });
  }

  scan() {
    if (this.halted || this.closed) return;
    const names = readdirSync(path.join(this.root, 'inbox')).filter(name => name.toLowerCase().endsWith('.csv'));
    const present = new Set(names);
    for (const name of this.fingerprints.keys()) if (!present.has(name)) this.fingerprints.delete(name);
    for (const name of names) {
      const file = path.join(this.root, 'inbox', name);
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink()) continue;
      const fingerprint = `${stat.size}:${stat.mtimeMs}`;
      const previous = this.fingerprints.get(name);
      if (previous?.done && previous.fingerprint === fingerprint) continue;
      if (previous?.fingerprint !== fingerprint) {
        this.fingerprints.set(name, { fingerprint, done: false });
        continue;
      }
      if (stat.size > MAX_BYTES) {
        this.event(null, 'WATCHER_REJECTED', { name, code: 'INPUT_TOO_LARGE', message: 'File exceeds 256 KiB; not loaded.' });
      } else {
        const raw = readFileSync(file, 'utf8');
        const after = lstatSync(file);
        if (`${after.size}:${after.mtimeMs}` !== fingerprint) continue;
        this.ingest(name, raw, 'live');
      }
      this.fingerprints.set(name, { fingerprint, done: true });
    }
  }

  start() {
    this.timer = setInterval(() => {
      try { this.scan(); this.lastWatcherError = null; }
      catch (error) {
        if (this.lastWatcherError !== error.message) this.event(null, 'WATCHER_ERROR', { message: error.message });
        this.lastWatcherError = error.message;
      }
      this.tick().catch(error => {
        this.halt();
        this.event(null, 'ENGINE_ERROR', { message: error.message });
      });
    }, 1000);
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    this.controller?.abort(new DOMException('Shutdown', 'AbortError'));
    while (this.busy) await new Promise(resolve => setTimeout(resolve, 10));
    this.event(null, 'ENGINE_STOPPED', {});
    this.db.close();
    closeSync(this.lockFd);
    unlinkSync(this.lock);
  }
}
