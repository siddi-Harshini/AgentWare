import { MAX_BYTES, verifyValues } from './contract.js';

export const HISTORY_LIMIT = 25;
const DATABASE = 'last-good-device-history';
const STORE = 'runs';
const phases = new Set(['planning', 'approval', 'verifying', 'verified', 'error', 'cancelled']);

export async function digest(text) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
    .map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export function snapshotRun(job) {
  const record = {
    version: 1, source: 'online-header-inference', id: job.id,
    created: job.created, updated: new Date().toISOString(), name: job.name,
    raw: job.raw, inputHash: job.hash, phase: job.phase,
    proposal: job.proposal, result: job.result, error: job.error || null,
    events: job.events,
  };
  validateRecord(record);
  return structuredClone(record);
}

export function validateRecord(record) {
  if (!record || record.version !== 1 || record.source !== 'online-header-inference' ||
      typeof record.id !== 'string' || !/^[a-f0-9-]{36}$/.test(record.id) ||
      typeof record.raw !== 'string' || new TextEncoder().encode(record.raw).length > MAX_BYTES ||
      typeof record.name !== 'string' || record.name.length > 500 ||
      !/^[a-f0-9]{64}$/.test(record.inputHash) || !phases.has(record.phase) ||
      !Number.isFinite(Date.parse(record.created)) || !Number.isFinite(Date.parse(record.updated)) ||
      !Array.isArray(record.events)) {
    throw new Error('Saved run is invalid or uses an unsupported format. It has not been opened.');
  }
  if (new TextEncoder().encode(JSON.stringify(record)).length > 1024 * 1024) {
    throw new Error('This run exceeds the 1 MiB device-history record limit. Download a receipt instead.');
  }
  return record;
}

export async function recheckRun(record) {
  validateRecord(record);
  if (await digest(record.raw) !== record.inputHash) throw new Error('Saved input hash mismatch. Downloads are blocked.');
  if (record.phase !== 'verified') return null;
  if (!record.result?.certificate || !record.proposal?.mapping) throw new Error('Saved verification evidence is missing.');
  const checked = verifyValues(record.raw, record.proposal.mapping, { approved: record.result.certificate.approved === true });
  const outputHash = await digest(checked.csv);
  if (checked.csv !== record.result.csv || outputHash !== record.result.certificate.outputHash ||
      record.result.certificate.inputHash !== record.inputHash) {
    throw new Error('Saved output does not match re-verification. Downloads are blocked.');
  }
  return {
    csv: checked.csv,
    certificate: {
      ...checked.certificate, inputHash: record.inputHash, outputHash,
      checks: checked.certificate.checks.filter(check => check !== 'no_cross_batch_duplicates'),
      uniquenessScope: 'This uploaded file only; no cross-batch or accounting-system lookup.',
    },
  };
}

export function runLabel(phase) {
  return { verified: 'Verified', error: 'Stopped', cancelled: 'Cancelled', approval: 'Needs review', planning: 'Interrupted / not resumed', verifying: 'Interrupted / not resumed' }[phase] || 'Invalid record';
}

export function createHistoryStore(factory = globalThis.indexedDB) {
  let connection;
  async function open() {
    if (!factory) throw new Error('On-device history is unavailable in this browser. Nothing was saved.');
    if (!connection) {
      connection = new Promise((resolve, reject) => {
        const request = factory.open(DATABASE, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
        request.onerror = () => reject(new Error(`Cannot open device history: ${request.error?.message || 'storage denied'}`));
        request.onblocked = () => reject(new Error('Device history is blocked by another tab. Close older Last Good tabs and reload.'));
        request.onsuccess = () => {
          request.result.onversionchange = () => { request.result.close(); connection = undefined; };
          resolve(request.result);
        };
      }).catch(error => { connection = undefined; throw error; });
    }
    return connection;
  }
  async function transaction(mode, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      let result, problem;
      const setResult = value => { result = value; };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(problem || new Error(`Device history was not saved: ${tx.error?.message || 'transaction aborted'}`));
      tx.onerror = () => { problem ||= new Error(`Device history error: ${tx.error?.message || 'storage unavailable'}`); };
      try { action(tx.objectStore(STORE), setResult, error => { problem = error; tx.abort(); }); }
      catch (error) { problem = error; tx.abort(); }
    });
  }
  return {
    async list() {
      return transaction('readonly', (store, done) => {
        store.getAll().onsuccess = event => done(event.target.result.sort((a, b) => String(b.updated).localeCompare(String(a.updated))));
      });
    },
    async get(id) {
      return transaction('readonly', (store, done) => { store.get(id).onsuccess = event => done(event.target.result); });
    },
    async put(record) {
      validateRecord(record);
      return transaction('readwrite', (store, done, abort) => {
        store.get(record.id).onsuccess = event => {
          if (event.target.result) { store.put(record); return; }
          store.count().onsuccess = count => {
            if (count.target.result >= HISTORY_LIMIT) abort(new Error(`Device history is full (${HISTORY_LIMIT} runs). Delete a saved run before saving another; nothing was evicted.`));
            else store.put(record);
          };
        };
      });
    },
    async remove(id) {
      return transaction('readwrite', store => { store.delete(id); });
    },
  };
}
