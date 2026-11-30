# Agentware submission checklist

## Included in this workspace

- [x] Real local Ollama integration with no cloud credentials.
- [x] Trigger-to-result watched-folder workflow and actual CSV output.
- [x] Live control room, approval gate, persisted stop, explicit failures.
- [x] Hash-chained audit, input/output hashes, verification certificates.
- [x] Automated tests and handcrafted adversarial evaluation.
- [x] Rehearsal and real-model runs labeled separately.
- [x] Architecture, permissions, limitations, setup, and demo script.
- [x] MIT license.
- [x] Cloud deployment plan without provisioning.
- [x] Public upload/preview workspace and header-only AI endpoint at https://last-good-agentware.vercel.app, with explicit model errors and no simulated fallback.
- [x] Five connected product pages, opt-in on-device history with re-verification/deletion, interactive no-AI Safety Lab, and independent recorded-audit checking.
- [x] Read-only historical evidence at https://last-good-agentware.vercel.app/showcase, labeled separately from new execution.

## Still required before submitting

- [ ] Submit by **November 30, 2026, 18:00 UTC (11:30 PM IST)** per the [official brief](https://agentwarehack.com/brief/); check organizer announcements for changes. Confirm every member registered individually. One person submits for the team.
- [ ] Run the [official Trap Pack](https://agentwarehack.com/trap-pack/), starting with Developer Workflow. Keep `EXPECTED.md` and `manifest.json` out of the agent's context. Commit actual outcomes; current handcrafted fixtures are **not** that pack.
- [ ] Have a teammate or another machine reproduce setup and the real unattended workflow.
- [ ] Run `npm test`, `npm run evaluate`, `node scripts/evaluate.js --live`, `npm run smoke:watcher`, and `npm run verify:evidence` on the submitted version.
- [ ] Record a maximum-three-minute video showing one complete, unattended, real-model execution.
- [ ] Confirm an anonymous judge can clone [the submission repository](https://github.com/siddi-Harshini/AgentWare) and reproduce the run from the submitted revision.
- [ ] Review staged files for actual customer data, runtime state, local paths, credentials, and accidental model files. Include only synthetic examples/evaluation artifacts.
- [ ] Include a truthful limitations section and explain what each test proves.
- [ ] Submit repository URL, video URL, docs, and requested traces through the [main submission form](https://tally.so/r/WJzRbk). Pushing code is not an event submission.
- [ ] Make sure all team members can explain the code and the difference between verified value preservation and semantic correctness.

## Positioning

The public site's hosted AI has an unresolved Vercel team verification gate. Do not rely on that path in the video or claim a working hosted model-to-download run. It is not a requirement for the local-model submission.

Official rubric: autonomy 30%, usefulness 25%, reliability 20%, engineering 15%, demo 10%. Prioritize the real watched-folder run and official adverse cases rather than additional UI features. Judges should be able to reproduce the live workflow in under 15 minutes; the preinstalled-model check is not a clean-machine installation benchmark.

**One-line pitch:** An overnight recovery agent that repairs broken invoice-import schemas only when it can demonstrate that every record and value survived.

**Differentiator:** The interesting result is not just the successful repair; it is the almost-correct repair that gets stopped with reproducible evidence.

**Avoid claiming:** guaranteed victory, general autonomous accounting, universal prompt-injection immunity, tamper-proof audit storage, official Trap Pack compliance before running it, fully sandboxed execution, or distributed exactly-once processing.
