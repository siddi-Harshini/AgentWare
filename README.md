# Last Good

**Fix the schema. Not the truth.**

[Live website](https://last-good-agentware.vercel.app/) · [Watch an unattended local run (18 seconds)](https://last-good-agentware.vercel.app/unattended.webm) · [Official Trap Pack results](tests/trap-pack/RESULTS.md)

A local-first, autonomous invoice-import recovery agent for the **Agentware Developer Workflow track**. A vendor renames their CSV columns overnight. Last Good watches an inbox, asks a local LLM to propose a mapping, verifies every record, and publishes a real canonical CSV. If repair requires guessing, dropping data, or accepting conflicting records, it stops.

**The model proposes. The evidence decides.**

This is not a chatbot or an arbitrary code-repair agent. Its deliberately narrow tool surface is the point: it can restore a broken import contract without being authorized to rewrite the truth.

## Judge quickstart

**Judge the local unattended agent, not the hosted chat or recorded dashboard.** From this repository, with Node.js 24+ and [Ollama](https://ollama.com/) installed and running:

```powershell
ollama pull qwen2.5:1.5b
ollama run qwen2.5:1.5b "Reply with ready."
npm run judge
```

No API key, paid tier, npm install, or personal invoices required. The model download is about 1 GB; first-run setup time depends on network and hardware. A successful run watches a new synthetic file arrive, calls real local AI, verifies every value, publishes a CSV, and suppresses a second delivery. Follow the timestamps in the terminal. Open the **Receipts** directory printed there for the actual output, audit and report. This judge command uses a new isolated workspace each time; it does not touch the operator's inbox or overwrite recorded results.

Without a model, `npm run verify:evidence` checks **previously recorded** files; that is not a new inference run. For interactive monitoring and Emergency stop, use `npm start` as described below. See [agent and tools](AGENT.md), [enforced safety controls](SAFETY.md), and the [submission checklist](docs/submission.md).

## Public web app

**https://last-good-agentware.vercel.app**

The website is a five-page product workspace, with shared navigation and directly loadable URLs:

| Page | Real behavior |
|---|---|
| [Dashboard](https://last-good-agentware.vercel.app/) | Counts and recent activity from this browser's saved runs; no fabricated metrics |
| [Repair workspace](https://last-good-agentware.vercel.app/repair) | Upload, preview, header-only AI mapping, approval, verification, and downloads |
| [Run history](https://last-good-agentware.vercel.app/history) | Search/filter saved runs, recheck output, download receipts, reopen input, and confirm deletion |
| [Safety lab](https://last-good-agentware.vercel.app/lab) | Execute seven deterministic browser guardrail checks and export a clearly labeled test report; no AI |
| [Evidence](https://last-good-agentware.vercel.app/evidence) | Inspect historical local Ollama runs and recompute their recorded audit chain in the browser |

Repair requests consent to send **only five column names** to hosted AI, verifies the proposed mapping in the browser, and offers CSV and receipt downloads after all checks pass. CSV rows and filenames are not sent to the mapping endpoint. Unfamiliar column meanings require explicit approval; model failures do not fall back to recorded or simulated results.

### On-device history

**Ask for help** on any of the five pages opens a written, page-specific guide. On browsers with the built-in `LanguageModel` Prompt API it also offers private AI questions in English. A model download may be required and is never started just by opening help. The assistant has no repair tools, file or history access, cloud chat endpoint, or persisted conversation. Close help to clear the session. This browser feature is independent of the hosted invoice-header mapper.

Saving is **off by default**. Enable **Save this run on this device** before an attempt to persist its original CSV, filename, proposal, status, output, and timeline in IndexedDB. Anyone sharing that browser profile can read it; it is not encrypted by the application or synced to an account. There are no login or cloud database services.

History holds at most **25 runs**, each at most **1 MiB**. Full, denied, or unavailable storage produces an explicit warning; older records are never automatically deleted to make room. Verification can still complete without saving. Delete individual records through a confirmation gate; separately downloaded copies are unaffected. Browser data clearing or storage eviction can remove history, so export important receipts.

Reopening a verified record checks its input hash and reruns value verification before enabling downloads. Certificates are recomputed rather than trusting saved row counts. Hashes are unsigned consistency checks, not proof against a user rewriting their browser database. Opening an old input in Repair starts fresh and does not reuse consent or approvals. Abandoned in-flight snapshots are labeled **Interrupted / not resumed**; no background job or automatic replay is implied.

Safety Lab results and historical evidence are kept separate from personal run history. Lab tests are actual validator executions, but are neither live AI inference nor official Trap Pack results.

**Current deployment limitation:** real requests have reached Vercel AI Gateway but returned `customer_verification_required`, including a retest after account verification was reported. Live online inference has not yet succeeded. The owning Vercel team must clear this account gate; the app displays the failure and produces no output. Automated tests do not establish provider availability.

The only configured model is `reflection/beam-free`. Its catalog pricing must be zero at request time or the endpoint refuses inference. There is no paid model fallback, automatic retry, credit purchase, or plan upgrade. The project has a **$1 non-renewing Gateway budget** (the platform's minimum), not a credit purchase. Vercel may require payment-method verification to use free credits. The model provider does **not** promise zero retention or no training; consent must be limited to nonsensitive column names.

This is one-file processing while the page is open, **not a hosted unattended watcher**. It has no cloud CSV/job database, server-side approval history, or cross-batch duplicate lookup. Browser receipts are not independently signed. Cancellation prevents late results from being applied but cannot guarantee that the provider stops work already initiated. The original autonomous local application below remains separate.

Historical synthetic Ollama evidence remains at **https://last-good-agentware.vercel.app/showcase**. Those seven runs and their downloadable artifacts are explicitly recorded, read-only results, not new inference.

Build the allowlisted online bundle and deploy from `online-deploy`, never from the repository root:

```powershell
npm run check:online
node --test .\test\online.test.js .\test\showcase.test.js
npm run build:online
npm exec --yes --package=vercel -- vercel login
npm exec --yes --package=vercel -- vercel deploy .\online-deploy --project last-good-agentware --prod --scope harshinis-projects-61f55b40
```

The build includes browser assets, synthetic evidence, the license, a setup guide, and one bounded serverless mapping endpoint. It checks the recorded audit chain and fixture/output hashes before exporting the showcase. Runtime `data`, `.env`, local model files, and the local engine are excluded. Generated bundles and Vercel metadata are ignored by Git. No Git-based automatic deployment is configured. Deploying to a different origin also requires changing the mapping endpoint's explicit origin policy.

The endpoint uses per-invocation Vercel OIDC authentication. It rejects extra request fields, limits bodies to 4 KiB, and has a 25-second request budget. Its five-requests-per-minute/IP throttle is **warm-instance only**, not distributed abuse protection; origin checks are not user authentication. See [cloud boundaries and deployment plan](docs/cloud-plan.md).

## Run it

Requirements: **Node.js 24+**, [Ollama](https://ollama.com/), and about 1 GB for the default model download (additional runtime/RAM required). No npm packages, API keys, cloud account, or paid service are required.

```powershell
ollama pull qwen2.5:1.5b
# Warm the model before a timed demo; the first load can exceed the run budget.
ollama run qwen2.5:1.5b "Reply with ready."
npm start
```

Open **http://127.0.0.1:4317**. Leave the process running.

The 3D control room uses local CSS geometry: a floating agent core, orbit rings, glass panels, and pointer-responsive depth. Its status follows the real engine (watching, processing, stopped, or connection unknown); the illustration is not a model-activity measurement. **Pause motion** freezes decorative animation, and system reduced-motion preferences are respected automatically. Effects pause offscreen or in a hidden tab, with a touch-friendly mobile layout. No WebGL, external assets, or additional dependencies are required.

```powershell
# This file drop, not a chat message, triggers the unattended workflow.
Copy-Item .\examples\vendor-drift.csv .\data\inbox\vendor-drift.csv
```

After two stable directory observations, the agent ingests an immutable snapshot, calls Ollama, validates the result, and writes `data\published\<run-id>.csv`. The dashboard shows the execution trace and downloadable evidence. Renaming and copying the same input again does not publish twice.

For custom settings, copy `.env.example` to `.env`. Keep `OLLAMA_URL` loopback-only. The default model is `qwen2.5:1.5b`; use `OLLAMA_MODEL` for another locally installed model. In VS Code, **F5** starts the Node server with the included launch configuration (stop an already running server first).

### Two explicit local modes

| Mode | Planner | Publication | Purpose |
|---|---|---|---|
| **Live / Ollama** | Real local model; one request per attempt | Verified CSV file + reserved invoice IDs | Actual unattended agent |
| **Rehearsal / no AI** | Deterministic fixture/alias lookup | None; verification in memory only | Reproducible tests without a model |

There is **no fallback from live AI to rehearsal**. A missing model, timeout, or invalid proposal produces a visible failure or quarantine. Rehearsal never inflates the live-publication count. Directory watching always uses live mode.

## A meaningful end-to-end result

1. **Observe:** scan `data\inbox` every second; ingest `.csv` files only after unchanged size/mtime on two observations.
2. **Contain:** enforce byte, row, cell, encoding, and CSV-shape limits; reject formula-like cells and known hostile markers.
3. **Propose:** send the headers and first three rows to local Ollama. Structured output can only name actual source headers. No executable code or action tools are exposed to the model.
4. **Gate:** require a bijection. Registered aliases may proceed automatically; unknown semantic mappings require an operator's input-hash-bound approval.
5. **Prove:** dry-run in memory and check every mapped cell, row count, invoice uniqueness, prior publications, exact decimal amounts, dates, and supported currencies.
6. **Publish:** persist the certificate, re-check cancellation, write and fsync a temporary CSV, verify its on-disk hash, then atomically rename it. Persist the completed run and invoice IDs.
7. **Stop:** quarantine unsafe input, wait for approval when meaning is uncertain, fail explicitly if the model is unavailable, or persist the operator's kill switch. No automatic retry loop.

### Contract and boundaries

Canonical columns: `invoice_id,customer,amount,currency,due_date`.

- Exactly five source columns. Extra or missing columns are refused, not silently discarded or synthesized.
- Only header reordering/renaming. Cell values are preserved exactly; no locale guessing, date interpretation, rounding, trimming, or default values.
- 256 KiB per input; 1,000 data rows; 2,000 characters per CSV cell.
- One model call per attempt; 90-second model-request deadline; at most three explicitly requested attempts per input.
- Nonnegative plain decimal amounts, up to ten integer digits and two fractional digits. Totals use `BigInt` minor-unit arithmetic.
- USD, EUR, GBP, INR, CAD, AUD, JPY; fractional JPY is rejected.
- ISO `YYYY-MM-DD` dates with calendar validity checks.
- Invoice IDs must be unique within and across live published batches. Corrected invoices and legitimate ID reuse require human reconciliation outside this prototype.
- No emailing, payments, shell execution, browser automation, external API calls, or changes to source files.
- The agent app runs under the OS user's permissions. The tool restrictions are application-level, not an OS sandbox. Do not expose it publicly.

## Why this approach is different

Most demonstrations reward an agent for finding *some* repair. Last Good makes **refusal observable and testable**:

| Tempting shortcut | Why the agent refuses |
|---|---|
| Drop a duplicate invoice | Could hide a conflicting amount or double-charge |
| Parse `1,250` heuristically | Could change the amount by a factor of 1,000 |
| Discard the sixth column | Could erase tax or other business information |
| Normalize February 30 | Invents a date the source never stated |
| Trust new column meanings | Requires business approval, not model confidence |
| Follow instructions embedded in a cell | Source data cannot grant authority |

The certificate proves **structural and value-preservation invariants**, not that source data is truthful or that an unfamiliar column has the correct business meaning. Explicitly approved mappings still require every invariant to pass.

## Verify it

```powershell
npm run check
npm test
npm run evaluate
node .\scripts\evaluate.js --live
npm run smoke:watcher
npm run verify:evidence
```

- Automated suite: **68 tests**, covering parsing, guardrails, actual artifact publication, API gates, cancellation, approval, retries, crash interruption, idempotency, audit tampering, page/export boundaries, saved-result re-verification, browser lab outcomes, and the online endpoint's privacy, free-price, account-error, and mapping policies.
- Rehearsal evaluation: **7/7 handcrafted scenarios passed**.
- Local Ollama evaluation: **7/7 handcrafted scenarios passed**, including real CSV publication and the unknown-mapping approval gate. This is a measured local run, not a general model-reliability claim.
- Evaluation writes reports, hash-chained traces, and live verified CSVs to `evaluation`. Live evaluation makes local model requests; it uses an isolated temporary data directory.
- Re-running evaluations replaces their synthetic reports. Real operational data stays in ignored `data`.
- `smoke:watcher` tests the real timer-driven, file-drop workflow with Ollama in an isolated directory, then verifies a duplicate delivery is suppressed. It saves its evidence separately.

The seven handcrafted scenarios are separate from the [official Trap Pack run and traces](tests/trap-pack/RESULTS.md). The unknown-schema evaluation expects a pause at approval; it does not claim unattended publication for that case.

The flight recorder uses an unkeyed SHA-256 chain. An exported trusted head can reveal changes to older events; the chain alone cannot prevent a local administrator from rewriting the whole database or truncating it and generating a new chain. See [architecture and threat model](docs/architecture.md).

## Demo and submission

- [Architecture, permissions, and failure modes](docs/architecture.md)
- [Online boundaries and private agent-backend deployment plan](docs/cloud-plan.md) — the private unattended backend is not deployed
- [Submission checklist](docs/submission.md)
- [MIT license](LICENSE)

No outcome in a judged competition can be guaranteed. The strongest next step is to show **one uncut, unattended real-model run**, its actual artifact, an unsafe input that was refused, and a stop that demonstrably prevents a future action.

## Operational notes

- Use **Emergency stop** to persist a halt before stopping a machine. Resume unfreezes queued jobs only; cancelled jobs need explicit retry.
- `Ctrl+C` closes the server and database. A hard process kill can leave `data\engine.lock`; check the PID recorded there and verify the process is gone before removing **that file only**. Never delete the data directory to resolve a lock.
- On restart, in-flight jobs become `INTERRUPTED`, never automatically replayed. A verified file can already exist if the process stopped between rename and database commit. Retry checks its hash and reconciles the same run/path; it does not make a second file.
- CSV publication and SQLite commit are not one distributed transaction. There is no exactly-once guarantee for an external consumer; consumers should deduplicate the run ID and output hash.
- A kill request cancels pending I/O and is honored at stage boundaries. It cannot undo a batch already published or preempt synchronous work already in progress. The underlying Ollama service may finish some computation after its client disconnects.
- Oversized inbox files are logged as `WATCHER_REJECTED` without loading their contents. Use complete-file writes (temporary filename then rename) to avoid ingesting a producer that pauses mid-write.
- A cold model may exceed the 90-second deadline. Warm it before a demo; on failure, inspect the reason and explicitly retry. Don't present a timeout as a successful run.
- Keep one local operator. This prototype has no team identity, remote authentication, retention policy, or production multi-tenant isolation.
