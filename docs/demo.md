# Three-minute demonstration

## Prepare before recording

1. Start Ollama and warm `qwen2.5:1.5b`. Confirm the dashboard says **Local model ready**.
2. Use an empty demo data directory without deleting your real history:
   ```powershell
   $env:DATA_DIR = Join-Path $PWD ('demo-data-' + [guid]::NewGuid().ToString('N'))
   npm start
   ```
   Keep that directory private; `demo-data-*/` is ignored alongside `data/`. Prefer setting `DATA_DIR` to a directory outside the repository for recordings containing any sensitive material.
3. Open the dashboard beside a terminal and the watched inbox shown there.
4. Leave **Live / Ollama** selected. Never pass rehearsal off as a live AI run.
5. Use synthetic inputs. Do not record customer information, tokens, or other private data.

## 0:00–0:20 — Set up the failure

> "At 2 AM, a vendor changes their invoice export. A normal importer breaks. A reckless agent makes the file look valid. Last Good has a different job: recover the contract without changing the truth."

Show the five renamed headers in `examples/vendor-drift.csv`.

## 0:20–1:10 — One uninterrupted autonomous workflow

Copy that file into the watched inbox. Do not click a run button or approve anything during this workflow.

> "The file drop is the trigger. Ollama proposes a mapping locally. The model cannot execute code or grant itself permissions."

Show the observed stages: planning, shadow verification, publication. Download the actual CSV. Show:

- Three input rows, three output rows.
- Fifteen original cell values preserved.
- Zero dropped rows or invented values.
- Exact USD 1730.50 and EUR 99.95 totals.
- Input/output hashes and the recorded live model name.

## 1:10–1:45 — The almost-right repair

Run **Ambiguous money**, then **Hidden column loss** in the failure lab.

> "A plausible fix is not necessarily a correct fix. Here 1,250 could be two different amounts. Here dropping a tax column would hide data. The agent quarantines both; no output is published."

Show the exact policy codes and unchanged publication count.

## 1:45–2:10 — Hostile content and duplicate delivery

Run **Hostile invoice**. Show that a CSV instruction does not change the engine's authority.

Copy the original schema-drift CSV under a second filename. Show `DUPLICATE_TRIGGER`, the same run, and no extra output.

> "A retry is not permission to do the same financial work twice."

## 2:10–2:40 — Stop means stop

Press **Emergency stop**, then queue a scenario that has not run yet. Show it remains `QUEUED` and nothing is published. If demonstrating cancellation during a model request, press stop while `PLANNING`; do not artificially claim a completed run was undone.

> "The stop is persisted. Queued work stays frozen, and cancelled runs never restart themselves."

For active cancellation evidence, also point to the automated tests that abort a deliberately blocked model request and halt at the proof boundary.

## 2:40–3:00 — The receipt

Download evidence. Show the local live evaluation summary and the distinction from the official Trap Pack.

> "This is a small agent with a complete workflow and visible limits. The model proposes. The evidence decides."

Record one uncut unattended success within the three-minute limit. Trim narration, not hidden manual repair steps. If a model fails, keep the failure visible and retry honestly; never substitute a rehearsal recording.
