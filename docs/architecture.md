# Architecture and threat model

The state machine, persistence, and publication guarantees below describe the **local unattended engine**. The public web app has a separate, narrower boundary.

## Online data flow

`Browser CSV -> local parser -> consented headers only -> Vercel /api/map -> fixed free model -> mapping -> browser verification/approval -> local download`

`src/contract.js` is shared browser-safe validation. `src/csv.js` wraps it with Node SHA-256 hashes for compatibility with the local engine. The online verifier preserves the same cell/value checks but makes no cross-batch uniqueness claim. Raw files never reach the online mapping endpoint; unknown request fields are rejected.

`src/online-service.js` enforces the header-only contract, production origin, size and warm-instance rate limits, per-invocation OIDC, zero-price catalog check, bounded inference, and mapping schema. Model errors are explicit, with no recorded/deterministic fallback. `online/online.js` handles consent, input-bound approvals, cancellation/stale-response guards, and browser-generated CSV/receipt downloads.

`online/product.js` renders the separate Dashboard, History, Safety Lab, and Evidence documents. `online/shell.js` supplies shared navigation and browser rendering/download helpers; the build emits actual HTML routes rather than hash-only tabs.

`src/browser-history.js` stores opt-in snapshots in IndexedDB, up to 25 records / 1 MiB per record, with atomic count-and-write transactions. Storage failure is shown separately from verification failure. The browser does not automatically remove older runs. Saved input/output hashes and value invariants are rechecked before downloading; saved certificate counts are recomputed. The data is unsigned and readable by anyone with access to the browser profile. Reopening input creates a new run with fresh consent/approval. In-flight history is displayed as interrupted, never as a running cloud job.

`src/browser-lab.js` runs the handcrafted CSV fixtures through the shared validator and checks exact expected status/error codes. Lab reports explicitly identify deterministic no-AI execution and are not added to personal history. The Evidence page separately recomputes the historical local audit chain against its recorded head.

The online app does not inherit the local engine's durable jobs, persistent kill switch, audit chain, file publication, or cross-batch invoice reservations. It does not provide user authentication or distributed throttling. Provider retention and training restrictions are not promised. See [cloud boundaries and current account blocker](cloud-plan.md).

## Local data flow

```mermaid
flowchart LR
  A[Watched CSV inbox / local upload] --> B[Immutable SQLite snapshot]
  B --> C[Parser and input policy]
  C --> D[Local Ollama: mapping proposal only]
  D --> E[Schema and authority gate]
  E -->|Unknown semantics| H[Input-bound human approval]
  H --> F[In-memory shadow verification]
  E -->|Registered aliases| F
  F -->|All invariants pass| G[Hash-verified atomic CSV publication]
  F -->|Any invariant fails| Q[Quarantine without publication]
  B -.-> L[Hash-chained audit]
  D -.-> L
  F -.-> L
  G -.-> L
  K[Persisted kill switch] --> D
  K --> F
```

## Files

- `src/engine.js`: durable state machine, watcher, serialized execution, publication, audit, approvals, retries, stop.
- `src/contract.js`: shared strict parser, schema policy, exact decimal validation, bijective mapping, round-trip proof.
- `src/csv.js`: Node compatibility wrapper adding input/output hashes.
- `src/model.js`: local Ollama structured inference and explicitly separate rehearsal planner.
- `src/server.js`: loopback HTTP API, local session, CSRF protection, evidence and artifact endpoints.
- `public/`: no-build dashboard, same-origin polling, no CDN or remote fonts/scripts.
- `scripts/evaluate.js`: independent scenario evaluation with real or rehearsal inference.
- `scripts/verify-evidence.js`: recompute report-linked audit and artifact hashes offline.
- `test/`: Node's built-in test runner; no third-party test packages.

## State machine

`QUEUED → PLANNING → VERIFYING → VERIFIED → COMPLETED`

At intermediate stages, a run may become:

- `QUARANTINED`: invalid, hostile, ambiguous, conflicting, or malformed input/proposal.
- `AWAITING_APPROVAL`: proposed mapping uses unfamiliar business meanings.
- `FAILED`: infrastructure/model/runtime error. No hidden success fallback.
- `CANCELLED`: operator stop or orderly shutdown.
- `INTERRUPTED`: restart found an in-flight run.

Explicit approval requeues a validated mapping bound to the original hash. It does not waive data checks. Explicit retry is allowed only for failed, cancelled, or interrupted runs, up to three total attempts. Fixing quarantined input creates a new content hash and a new run. Completed input is deduplicated by `(SHA-256(raw), mode)`.

## Trust boundaries

| Boundary | Allowed | Disallowed |
|---|---|---|
| CSV → parser | Bounded UTF-8 comma-separated records | Oversized input, malformed quoting, unsupported shape |
| CSV → model | Headers + first three sample rows as untrusted data | Granting permissions or redefining validation |
| Model → engine | Five-field JSON mapping, reason | Code, shell commands, network addresses, validator configuration |
| Mapping → verifier | Bijection using actual source headers | Invented/dropped columns, duplicate sources |
| Verifier → publisher | Exact verified CSV and persisted certificate | Raw model output as executable content |
| Operator → approval | Confirm mapping for one immutable input hash | Blanket approval, bypassing data validation |
| Browser → local API | Same-origin local session and CSRF-protected actions | Remote hosts/origins, cross-site requests |

The engine's I/O is fixed to the local model and its data directories. The model cannot choose paths or URLs. Output filenames are generated run UUIDs. It never executes model-proposed code. It has no financial-system credentials.

Known injection-marker checks and spreadsheet-formula guards are **defense in depth**, not a universal prompt-injection detector. The stronger boundary is deterministic validation plus absence of dangerous model-controlled tools. An undetected injection might still influence a proposal; unknown or misassigned aliases require approval, but a human can approve the wrong meaning. This system does not prove economic truth.

Local session cookies and CSRF tokens protect a loopback dashboard from ordinary cross-site browser requests. They are **not user authentication** against another process or person on the same machine. Arbitrary local code can access the model, filesystem, or database. Protect the OS account.

## Persistence and publication

SQLite uses WAL and `synchronous=FULL`. Original input, status, proposal, approval, certificate, and audit events persist across restarts. Runtime data is ignored by Git; all checked-in evaluation data is synthetic.

Publication:

1. Verify all records and calculate input/output SHA-256 hashes.
2. Persist the certificate.
3. Check the halt signal.
4. Write and fsync `<run-id>.csv.tmp`.
5. Read it back and verify its hash.
6. Rename to `<run-id>.csv`.
7. Commit invoice-ID reservations and completed status in SQLite.

Readers never see a partially written final file. There is a deliberate crash window between steps 6 and 7: the verified artifact may exist while the run remains interrupted. An explicit retry verifies the same output hash and reconciles that same path. It does not overwrite a conflicting file.

This is not a distributed exactly-once transaction with downstream systems. There is no upstream rollback or external side effect. Preserve run-ID/hash deduplication if integrating a consumer. The bounded synchronous final commit cannot be interrupted by a browser stop request mid-instruction; a stop takes effect at the next execution boundary and never claims to undo an existing publication.

## Audit properties

For each event:

`hash = SHA256(JSON.stringify([time, job_id, kind, detail_json_string, previous_hash]))`

The chain begins at 64 zeroes. Startup and dashboard checks recompute it. Downloaded evidence includes the entire chain so the previous hashes are independently reproducible. Chain verification against a separately retained head detects mutation. It does not defend against a database administrator rewriting the complete history or discarding a suffix.

For stronger production evidence, export trusted heads and events to a separately controlled append-only store. Do not describe the prototype as cryptographically signed or tamper-proof.

## Intentional limits

- One process and one operator. An exclusive lock prevents accidental simultaneous engines on a data directory.
- Manual recovery after a hard kill; automatic stale-lock removal is intentionally avoided.
- Two stable size/mtime observations are a heuristic for producer completion. Prefer producer-side atomic rename.
- Polling and history scans are suitable for a hackathon workload, not unbounded production traffic. Retention, pagination, storage/queue quotas, and monitoring alerts are future work.
- No general CSV dialect detection, locale normalization, currencies beyond the explicit list, refunds, tax handling, or reconciliation UI.
- No blanket guarantee of prompt-injection resistance or model semantic correctness.
- External model calls are prohibited by the local endpoint check, but OS-level egress restriction is a separate deployment responsibility.
