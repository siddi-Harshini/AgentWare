# Last Good | Developer Workflow

**Job:** Recover a failed invoice-import contract for an on-call data engineer. If the vendor merely renamed the columns, produce a canonical CSV. If it changed what a column means, stop for review. The agent has no accounting-system credentials and never makes payments.

**Run the judged workflow:** follow the [judge quickstart](README.md#judge-quickstart). `npm run judge` writes a synthetic export into a new temporary inbox. No run button, intermediate approval or cloud account is needed for this fixture. The command keeps a fresh receipt outside the repository and does not replace historical evidence.

| Step | Tool or decision | Observable result |
|---|---|---|
| Detect | Node filesystem watcher polls for stable CSVs | SQLite captures the immutable input and its content hash |
| Propose | Local Ollama, `qwen2.5:1.5b`, one bounded structured-output request | Five source names mapped to canonical fields; proposal and usage logged |
| Decide | Deterministic parser and bijection/alias policy | Unknown meanings await approval; invalid inputs stop |
| Verify | Check every mapped cell, IDs, money, dates and row counts | Certificate with hashes, totals and checks |
| Publish | Local filesystem and SQLite | One verified CSV; identical redelivery resolves to the same run |

Implementation: [engine](src/engine.js), [planner](src/model.js), [contract](src/contract.js). Inspect a [recorded filesystem-triggered run](evaluation/watcher-results.json), its [audit](evaluation/watcher-audit.jsonl), and the [published CSV](evaluation/watcher-verified.csv).

**Other modes are not the judged agent.** Rehearsal uses fixed aliases and does not publish. The public website uses browser verification plus optional `reflection/beam-free` header inference (currently account-gated). Its help assistant uses the browser's optional on-device language model. Neither website feature runs the unattended watcher. See [safety boundaries](SAFETY.md).
