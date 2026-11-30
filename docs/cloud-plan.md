# Online deployment and private agent-backend plan

## Deployed: browser verification and header-only AI endpoint

https://last-good-agentware.vercel.app serves a dashboard, with `/repair`, `/history`, `/lab`, and `/evidence` as separate pages. The only Vercel function remains `/api/map`. The browser keeps CSV rows and filenames local. Only five nonsensitive column names and explicit consent go to the function, which requests a mapping from `reflection/beam-free` through AI Gateway. The browser independently verifies every row, requires approval for unfamiliar meanings, and generates downloads locally.

The endpoint checks zero catalog pricing before each request; no paid-model fallback or automatic retry is implemented. The approved project budget is $1, non-renewing, with no credit purchase or plan upgrade. Current live inference is **blocked by Vercel `customer_verification_required`**, even after a reported account-verification attempt. The owning team must resolve this before a successful online AI run can be claimed.

Model-provider metadata does not promise zero retention or no training. Never submit sensitive headers. The function excludes rows and filenames from its payload and logs only diagnostic codes/request IDs, not inputs or credentials. Vercel/provider infrastructure may retain request metadata and headers under its own policies; this is not a zero-retention service.

Limitations:

- No cloud CSV storage, SQLite, background worker, job recovery, or unattended directory watcher.
- Duplicate protection is within the current file only, not across uploads or accounting systems.
- Opt-in IndexedDB history stores original files, outputs, and receipts on this browser profile only. Maximum 25 records / 1 MiB each; explicit storage errors, no automatic eviction by the app, and confirmed per-record deletion. Browser eviction or data clearing can still remove records. Export important receipts.
- Saved outputs are re-verified before download. Receipts are unsigned, and no permission/consent is reused when reopening input for another attempt. An interrupted browser run never resumes automatically.
- Fixed production-origin checks are not authentication. The in-memory IP throttle is per warm function instance, not a global quota.
- Server deadline: 25 seconds; function limit: 30 seconds. Browser cancellation ignores stale responses but does not guarantee upstream computation stops.
- Vercel OIDC is read per invocation. A missing token, account/credit gate, pricing change, rate limit, or provider failure returns an explicit error without output.

Build with `npm run build:online` and deploy the allowlisted `online-deploy` directory, as described in the [README](../README.md). Do not deploy the entire repository. Historical synthetic evidence is read-only at `/showcase`; it is never a fallback for live requests.

The Safety Lab executes the shared validator locally, with no AI request or personal-history insertion. Evidence-page hash verification reads existing synthetic artifacts. Neither operation creates a cloud job, purchase, or hosted model run.

## Not deployed: private unattended agent backend

**The infrastructure described below has not been provisioned.** The Vercel function does not deploy the local engine or authorize paid infrastructure.

For this hackathon, local inference is the recommended demo path: fewer moving parts, no API keys, and no customer-data transfer. Cloud hosting is optional, not a substitute for a reproducible local run.

## Phase 1: one private VM

Use a provider of your choice with:

- Linux, Node.js 24+, Ollama, and the pinned tested model.
- A starting sizing candidate of 4 vCPU and 8 GiB RAM; measure actual model latency/memory before committing to this size. A CPU-only VM may exceed the 90-second deadline. A GPU instance costs more and is not automatically required.
- Encrypted persistent storage for the data directory and model files; no ephemeral-disk-only state.
- A dedicated non-root OS account, single engine process, restrictive directory ownership.
- No public port 4317 or 11434. Bind both services to loopback.
- Private administrator access via VPN or an SSH tunnel:
  ```text
  local browser -> localhost:4317 -> SSH tunnel -> VM loopback:4317
  ```
- The Node app and Ollama on the same host, preserving the code's loopback-only inference policy.
- Service supervision with graceful SIGTERM and explicit operational alerts. After an unclean death, require an operator to inspect the lock PID and interrupted jobs before clearing the exact stale lock. Do not blindly delete the data directory or auto-replay side effects.

Do not put this local session model directly behind a public reverse proxy. It is not multi-user authentication. An SSH tunnel preserves the single-operator design.

## Phase 2: controlled input and evidence

1. Stage vendor CSVs through an authenticated upstream process to a temporary filename.
2. Atomically rename a complete CSV into the inbox.
3. Do not let external writers access SQLite, the published directory, or engine code.
4. Have downstream consumers deduplicate both run ID and output hash.
5. Back up SQLite using its online backup facilities or during a clean shutdown; don't copy only a live database file while ignoring its WAL.
6. Export audit heads to a separately controlled append-only evidence destination. Exporting raw samples requires a data/privacy review.
7. Add disk/queue quotas, retention, health alerts, and bounded history pagination before sustained production use.

## Phase 3: only if public/team access is needed

This requires implementation beyond the prototype:

- Identity-provider authentication and role-based approval permissions.
- Operator identity attached to approvals and stop/resume actions.
- TLS, origin/host configuration, cookie hardening, and separate public ingress.
- Per-tenant storage and workload isolation.
- Real OS/container egress and filesystem restrictions.
- Server-side secrets management if integrating external systems.
- Load, crash-recovery, adversarial, and kill-latency tests on the actual target hardware.

Do not broaden `OLLAMA_URL` to a cloud endpoint casually. Local-only processing is an intentional invariant. A hosted model requires an explicit data-handling decision and updated tests/documentation.

## Provisioning approval gate

Before creating anything, decide:

1. Provider, account/subscription, region, and allowed data residency.
2. Maximum spend and automatic shutdown schedule.
3. CPU vs GPU after timing representative runs.
4. Storage retention and backup destination.
5. Operator access and incident ownership.

Obtain a current provider quote at that point. This plan does not claim a verified price, quota, region availability, or deployment result.
