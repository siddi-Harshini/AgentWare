# What the local agent is allowed to do

| Control | Enforcement | How to check it |
|---|---|---|
| Guardrails | The model proposes source column names, never code. The verifier rejects lossy mappings, ambiguous amounts, invalid dates and duplicate invoice IDs. Unknown semantics need approval bound to the input hash; approval cannot waive value checks. | Run `node --test test/csv.test.js test/engine.test.js`. Compare the [verified output](evaluation/live-drift-verified.csv) with the [quarantined cases](evaluation/live-results.json). |
| Monitoring | The loopback dashboard shows jobs, stage, reasons and events. `npm run judge` streams actual audit event names and times. Local inference needs no paid API; token usage, when returned, is in the proposal event. | Watch `PLANNER_STARTED`, `PROOF_PASSED`, `PUBLISHED` and `DUPLICATE_TRIGGER` for one run. |
| Kill switch | Emergency stop persists the halt and aborts active model I/O. Publication checks cancellation before committing. Resume does not automatically retry cancelled jobs. | Run the engine tests for **active model cancellation** and **halt at the proof boundary**. For the demo, use the local dashboard, not the recorded showcase. |
| Audit | SQLite stores the original input, decision events, certificate and chained SHA-256 hashes. Startup rejects inconsistent audit data. | `npm run verify:evidence` checks exported historical chains and file hashes offline. |

**Limits:** This is a single-operator loopback application, not an OS sandbox. The local model sees headers and sample rows. CSV publication and the SQLite commit are not one transaction. Stop cannot undo a completed write, interrupt synchronous work mid-instruction, or guarantee an already-running provider computation ends immediately. The audit is unsigned: someone controlling the database could rewrite the chain. Passing handcrafted tests does not establish official Trap Pack performance.

See the [threat model and crash recovery notes](docs/architecture.md) and [full demo procedure](docs/demo.md).
