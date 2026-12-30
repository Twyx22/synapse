# Changelog

Notable changes by version.


## 2.1.2 — OpenCode 2.7 compatibility and reliability

### Fixed
- Expired or malformed messages no longer count as current inbox deliveries, required handoffs or debate challenges; retained history remains available for audit.
- Invalid run and semantic-memory timestamps are excluded from active history, search and migration; readable invalid records remain in migration backups.
- Deterministic verification uses only valid evidence from the current attempt; new failures cannot inherit stale verification.
- An adapter cannot reuse an assistant response or failure from a previous user request. Unconfirmed prompt/wait transport failures request interruption and do not spawn automatic replacement sessions; failed session registration closes the ledger and requests interruption.
- Installer rejects a missing `--project` argument without consuming `--dry-run`.

### Compatibility and security
- Update the OpenCode SDK and lockfile to 2.7.0, including compatible transitive dependency updates; TypeScript 7.1.2 is retained from the post-2.1.1 dependency updates.
- Explicitly deny the new `opencode_api` permission for restricted worker, reviewer and debate sessions, alongside existing shell, edit and web restrictions. OpenCode and OS permissions remain the security boundary, not a Synapse sandbox.
- Keep runtime, package, lockfile, release installer and documentation version references consistent.

## 2.1.1 — Full code audit

### Fixed
- Retried workers now receive the reviewer objection, error and previous result; the engine cleared them before building the prompt.
- Routing: escalation on retry now happens (the attempt number was always read as 0), climbs one declared tier at a time, records reliability per attempt, shows advisory recommendations, and never moves the reviewer off the default agent.
- `reorganize`: unknown or repeated task ids no longer delete tasks; patch scopes, fixtures, contracts and timeouts are never dropped; raising the session envelope requires authorization; safe during execution.
- Stopping a completed or failed run no longer rewrites its outcome as cancelled; re-running a finished failed run no longer duplicates events and hooks.
- A corrupt run or proposal file no longer hides healthy ones; `synapse_doctor` counts unreadable runs.
- Required handoffs stay retrievable from the inbox behind more than 60 broadcasts.
- Budgets and routing modes are validated at planning time; `synapse_budget` and `synapse_metrics` reconcile with the ledger, and partial accounting is never reported as compliant.
- Metrics: completion rate, first-attempt rate and retry overhead (previously negative for never-started tasks). Registry wall time is a true average.
- Benchmarks read each run's own usage and refuse different plans; experiments refuse pairs with different v2 options.
- Advisor and allocation use the exact DAG width. Policies cannot be created in an already approved state, and transitions are locked.
- Interrupted council syntheses can finish. Diagnostics keep redacted log lines parseable, export current proposal kinds and prerelease versions, and select the most recent runs.

### Changed
- `synapse_benchmark compare` no longer accepts `inputTokens`, `outputTokens` or `costUsd`: one value was applied to every configuration.

## 2.1.0 — Stable bounded agent disagreement

- Graduates the release candidate after real OpenCode 2.6.6 functional qualification on Arch Linux.
- Rejects impossible required delivery contracts to ancestors and clarifies phase-specific debate JSON prompts.
- Adds visual identity and terminal branding.
- See [release evidence](release/v2.1.0.md) for limitations and validation.

## 2.1.0-rc.1 — Bounded agent disagreement (release candidate)

- Zero-extra-session candidate discovery from explicit current-attempt peer challenges, surfaced after execution; no semantic conflict or automatic launch claim.
- Interrupted debate closure under the execution lock without replay; exact duplicate arguments rejected.
- Retains the alpha protocol and compatibility guarantees below.

- Explicit coordinator-authorized A/B/A debate between two completed task results; at most three extra read-only sessions and three arguments per side, with complete target-ID rebuttals checked by the engine.
- Durable transcript, source-result SHA-256 provenance, reasoned arbitration with retained argument IDs, and an unresolved outcome. No task/review mutation or automatic launch.
- Coordinator-only `synapse_debate`, `synapse_debate_decide`, `synapse_debate_history`; separate debate cost role, graph capacity reservation and experiment exclusion.
- Development preview; real-host qualification and semantic quality/cost comparisons remain pending. See [debate guide](docs/DEBATE.md).

## 2.0.0 — Qualified stable release

Graduates `2.0.0-rc.1` to stable after real-host qualification. No engine behavior changes from rc.1: the golden regression (plans without `options.v2` produce zero v2 traces) is unchanged.

### Qualification (recorded evidence, see release/v2.0.0.md)
- Real OpenCode host (December 2026): complete `plan → execute → review` cycles with engine-verified submission contracts and approved independent reviews; one reviewed patch proposal (SHA-256 recorded, manual staging only); one controlled concurrency-experiment pair registered and evaluated through the A–E protocol with exact-fixture quality gate (no speedup claim — the gate failed on one fixture, `gain: null` reported honestly).
- Failure semantics exercised live: session timeouts are never auto-retried, dependents block fail-closed, capacity is released and interruptions journaled.
- Known limitations L1–L7 published in docs/ROADMAP.md.

### Validation
213/213 tests (210 from rc.1 + 3 recovery tests from the reviewed patch, integrated after digest verification and test execution), `npm run typecheck` + `npm run typecheck:core` + `npm run demo` green, `npm audit` = 0 vulnerabilities (transitive advisories held via `overrides`).


## 2.0.0-rc.1 — Adaptive Intelligence & Economics Engine (prerelease)

### Added (all engines default to v1 behavior; anything absent from `options.v2` keeps the v1.0.0 execution path)
- **Adaptive plan analysis** (`synapse_analyze`): explainable lexical estimates per task (complexity, uncertainty, scope, verification level...) plus strategy recommendation (single/sequential/parallel/hierarchical/swarm/hypotheses/hybrid), "too small to orchestrate" detection and allocation warnings (idle slots, artificial fragmentation, redundant siblings, budget starvation). Every value carries provenance `estimate`.
- **Controller reorganization** (`engine.reorganize`): merge still-pending tasks into a NEW identity with provenance (`mergedFrom`), reviews never weakened, graph re-validated, revision journaled (`graph.revision`), failures leave no partial state.
- **Model registry** (`synapse_models`): user-declared profiles (provider, model, pricing — never fabricated) with observed reliability published only at >= 5 samples, otherwise explicitly unknown.
- **Routing** (`synapse_route`, per-plan `routing` option): modes `disabled` (v1 parity) | `advisory` (recommendation only) | `adaptive` | `quality-first` | `economy-first`. Decisions switch agents strictly inside a user allowlist, escalate at most `maxEscalations` per task, and are traced on the run (`routing.decision` events + task traces). The model of the host session itself is not exposed by the OpenCode SDK v2 API used here; routing acts on agent profiles, and any eventual host-side model binding is a config concern.
- **Budgets** (`budgets` option, `synapse_budget`): hierarchical caps (sessions/agents/attempts/tokens/cost declared by the user) enforced at admission for sessions/agents/attempts; token/cost ceilings are advisory, reconciled after the run against the durable ledger; unknown usage keeps compliance `null` — zero is never treated as free.
- **Task verification vocabulary** (`outcomeFor`): `done|verified|partially_verified|unverified|failed|blocked` derived from recorded evidence with levels (deterministic check > independent review > none) and source labels (simulated/local/real_host). An agent review is not proof.
- **Evolution detections v2**: routing audit, retry churn, allocation mismatch, budget reconciliation proposals — advisory, never auto-adopted.
- **Candidate policies** (`synapse_policy`): versioned lifecycle candidate→experimental→approved→retired with rollback, expiry guard, explicit user confirmation for activation, and structurally refused payloads that would weaken reviews or permissions.
- **Benchmark framework** (`synapse_benchmark`): fixtures, reproducible A–E protocol (A/B/C documented as external manual protocols), isolation refusal on overlapping runs, efficiency metrics (verified success rate, tokens/cost per successful task, retry overhead, escalation rate...) with per-metric provenance; composite score refused without explicit weights.
- **Semantic memory** (`SemanticMemory`): user/agent-saved project knowledge with provenance, confidence and invalidation; procedural/failure views derived from run outcomes. Lexical, local, no vector backend required.
- Team messages gain optional `ackOf`/`priority`/`expiresAt` with validation.

### Not measured
No real-provider benchmark was executed for this release; benchmarks remain a protocol plus local test double validation. Performance claims in this changelog are zero.

### Validation
210 local tests passed (164 inherited + 46 new), `npm run typecheck` + `npm run typecheck:core` + `npm run demo` green. Golden regression test: a plan without `options.v2` executes with zero v2 traces (bit-identical v1 path).

## 1.0.0 — Collective Intelligence

### Added and changed
- Cooperative disk locks for graph updates and execution admission; competing instances cannot execute or stop the same graph while the owner holds the execution lease.
- Cooperative proposal update/deliberation and evolution configuration locks. Atomic exclusive proposal creation.
- `synapse_doctor` and `npm run doctor` report local graph inventory, outstanding locks, storage integrity, retained ledger status and (in runtime) local resources. No models or repairs.
- Separate functional completion from economic eligibility. Legacy `performanceEligible` is stricter and requires clean retained input metrics and minimum recorded session coverage. No invented historical usage.
- Storage doctor reports outstanding locks, diagnostic storage snapshot exports counts, installer preserves a private copy of the initialized target XDG store and refuses outstanding target locks.
- Existing storage schemas and dependency declarations unchanged.

### Validation
164 local tests passed (157 inherited + 7 new). Core TypeScript check passed. Four independent Node processes performed 64 read-modify-write updates without losing events. Tests also cover competing execution/stop, crash locks, release after exceptions, economic coverage, doctor authorization and concurrent evolution config updates.

A subsequent real-host diagnostic confirmed plugin activation. Not certified: complete SDK typecheck, fresh dependency audit, successful real Lean benchmark or complex multi-agent coding mission. Single-writer deployment remains recommended; no global distributed lock or power-loss durability guarantee. See docs/OPERATING.md and docs/RELEASING.md.


## Synapse v0.19.0 — Release Candidate

### Reliability
- Publish new run snapshots atomically without overwriting existing IDs; concurrent creation leaves no temporary files in normal execution.
- Clear stale attempt-local result, review, error, session and verification metadata when a new attempt begins. Completed tasks remain untouched.
- Bound OpenCode session creation, agent switching and permission setup by a shared setup deadline (15 seconds or the shorter configured task/adapter deadline). Late-created sessions never receive a prompt; interruption is requested best effort.
- Classify provider errors during creation and setup; hard quota/rate/auth failures trip the existing graph-local circuit. Close known setup-failure ledger entries with unknown usage rather than a fabricated zero. No automatic model fallback.
- Bound waiting for explicit stop() interruption requests (1.5 seconds); remote cessation is not certified.

### Diagnostics
- Persist the actual observed failureSource enum on provider failures. Export only valid scalar sources, and omit unknown historical or successful sources; no retroactive guesses.
- Export economics.json for up to 12 latest included runs, with explicit omission count. Recommendations are recomputed from current retained observations.
- Export coordinator.json when the runtime export tool can obtain the caller's cumulative usage. Numeric allowlist only; session ID and unrelated fields omitted. Not combined with graph costs. CLI reports do not invent this snapshot.

### Validation and limitations
- 157 local tests pass (147 baseline + 10 new); core TypeScript check passes.
- Stress: 32-task DAG with 8 slots, 64 concurrent updates on one FileStore, 24 competing creates; injected setup failures, timeout, interruption and orphan recovery.
- No new dependency or XDG migration. Fresh npm resolution failed with EAI_AGAIN; no current dependency audit or full real-SDK typecheck is certified.
- One engine/store instance only: multiple independent writers to the same data directory remain unsupported. Remote interruption is best effort, and power-loss durability is not guaranteed by atomic publication alone.
- No real model calls were made. Lean benchmark, multi-agent provider circuit on the real host, economic routing and complex project validation remain open.

See docs/RELEASE-CANDIDATE.md.

## Synapse v0.18.0 — Production Readiness / Provider Resilience

### Added
- Typed provider failure categories and conservative task-level stop on terminal failures.
- Scoped OpenCode V2 retry veto, terminal event observation and terminal context inspection.
- Graph-local circuit on quota, rate-limit and authentication failure; no automatic provider/model fallback.
- Read-only cumulative coordinator usage snapshot, kept separate from graph cost accounting.
- Sanitized provider failure telemetry and economic eligibility marker for incomplete runs.
- Regression tests for actual incident shape, context and event handling, review failure, circuit isolation, diagnostics and coordinator accounting.

### Compatibility
- No new dependencies or data migration. Existing XDG records remain compatible.
- Installer continues to back up configuration and verify actual plugin activation.
- Node 22 strip-only syntax; existing opt-in lean profile remains unchanged.
- Real OpenCode host validation, fresh npm audit and model-level cost routing remain pending.

See docs/PROVIDER.md for scope and limitations.

## Synapse v0.17.0 — Specialized Intelligence

- Optional `toolProfile: "lean"` for exact-fixture tasks with explicit submission and no patch. Preserves mandatory communication tools and independent reviews.
- Request-scoped `context` hook removes unnecessary tool definitions from active opted-in worker sessions only. No mutation of global tool registration or permissions. Missing required direct tools (including Code Mode), unsupported hook and immutable registry fall back without filtering.
- Metadata-only diagnostics: profile, filtering outcome, before/after counts and serialized schema character sizes, not token counts. No raw tool descriptions or fixture answers exported.
- Existing plan fingerprints include the optional profile; concurrency experiments reject different profiles. Manual comparisons must be labelled as such.
- Retained persistent XDG data, installer health check, graph session budget, and contracts. No dependency changes or migration.
- 136 local automated tests; core TypeScript checked. Actual host hook compatibility and token savings pending real integration. Coordinator accounting, automatic model routing and fresh dependency audit not included.

## Synapse v0.16.0 — Lean Intelligence

- Optional exact fixture checks, gated by explicit submission; no replacement of a required independent review. Mismatch retries remain bounded and dependencies remain blocked on failure.
- Optional graph session budget admission check includes all planned attempts and reviewer protocol retries. No hard monetary budget.
- Coordinator-only lean advice and offline CLI, with exact-check status and conservative session envelope.
- Diagnostics export check outcomes without expected answers; experiment fingerprints include the new plan fields.
- Existing storage, installer health checks and permissions retained. No new dependencies or migration.
- Toolset optimizer, automatic routing and coordinator accounting remain unimplemented.
## Synapse v0.15.0 — Economic Strategy & Runtime Reliability

- Targeted deduplication of verified local Synapse package declarations in the selected configuration, with backups; ambiguous/custom entries are not silently changed.
- Bounded project-specific OpenCode API health check, integrated in the Bash installer; nonzero exit when activation is not verified.
- New coordinator-only economic advice tool and offline CLI: structural concurrency, separate cache/input metrics, conservative profile reconciliation and review input share.
- Per-pair economic observations in experimental evaluation, gated by fixture correctness, local isolation and metric coverage. No automatic adoption.
- Retained XDG storage and existing task/review/permission contracts; no new dependencies or migration.
- Runtime version check remains a separate explicit step. No claim of measured cost savings or actual host toolset reduction.

## Synapse v0.16.0 — Lean Intelligence

- Optional exact fixture checks, gated by explicit submission; no replacement of a required independent review. Mismatch retries remain bounded and dependencies remain blocked on failure.
- Optional graph session budget admission check includes all planned attempts and reviewer protocol retries. No hard monetary budget.
- Coordinator-only lean advice and offline CLI, with exact-check status and conservative session envelope.
- Diagnostics export check outcomes without expected answers; experiment fingerprints include the new plan fields.
- Existing storage, installer health checks and permissions retained. No new dependencies or migration.
- Toolset optimizer, automatic routing and coordinator accounting remain unimplemented.
## Synapse v0.15.0 — Economic Strategy & Runtime Reliability

- Targeted deduplication of verified local Synapse package declarations in the selected configuration, with backups; ambiguous/custom entries are not silently changed.
- Bounded project-specific OpenCode API health check, integrated in the Bash installer; nonzero exit when activation is not verified.
- New coordinator-only economic advice tool and offline CLI: structural concurrency, separate cache/input metrics, conservative profile reconciliation and review input share.
- Per-pair economic observations in experimental evaluation, gated by fixture correctness, local isolation and metric coverage. No automatic adoption.
- Retained XDG storage and existing task/review/permission contracts; no new dependencies or migration.
- Runtime version check remains a separate explicit step. No claim of measured cost savings or actual host toolset reduction.

## Synapse v0.15.0 — Economic Strategy & Runtime Reliability

- Targeted deduplication of verified local Synapse package declarations in the selected configuration, with backups; ambiguous/custom entries are not silently changed.
- Bounded project-specific OpenCode API health check, integrated in the Bash installer; nonzero exit when activation is not verified.
- New coordinator-only economic advice tool and offline CLI: structural concurrency, separate cache/input metrics, conservative profile reconciliation and review input share.
- Per-pair economic observations in experimental evaluation, gated by fixture correctness, local isolation and metric coverage. No automatic adoption.
- Retained XDG storage and existing task/review/permission contracts; no new dependencies or migration.
- Runtime version check remains a separate explicit step. No claim of measured cost savings or actual host toolset reduction.

## Synapse v0.14.0 — Economic Optimization

- Added persistent session cost ledger in the project XDG directory, atomic immutable start/finish observations and deduplication with retained logs.
- Added bounded visible assistant/compaction message profiling; no additional model generation; preserves known aggregate on profiling failure.
- Shortened worker protocol while retaining structured contracts and read-only restrictions.
- Added review share of reported input tokens when aggregate coverage permits, ledger health, profile detail and explicit truncation to the existing cost report.
- CLI, coordinator tool and ZIP diagnostics share the same durable summary.
- No new dependencies, migration, automatic model selection, permission changes, or enforced spending caps.
- 109 automated tests passed; core TypeScript check passed. Live OpenCode integration not yet validated.
