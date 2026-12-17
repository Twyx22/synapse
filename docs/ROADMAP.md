# Roadmap

The 1.0 release establishes the local graph runtime, contracts, reviewed results, project storage, provider resilience and accounting. The 2.0.0 release qualifies it on a real host (see `release/v2.0.0.md` for the evidence bundle). The next priority is deeper qualification and hardening, not a larger feature list.

## Known limitations (2.0.0)

Recorded during real-host qualification (2026-12-17). These are documented guarantees-boundary items, not bug reports:

- **L1** Run-state updates are rename-atomic but not power-loss durable (`store.ts` writes via rename without `fsync`, unlike `storage.ts` / `ledger.ts`).
- **L2** Capacity slots are single-instance; two plugin instances can oversubscribe.
- **L3** `FileStore.list()` fails wholesale on one corrupt run file (healthy runs stay individually readable). `tests/recovery.test.ts` documents the current behavior.
- **L4** Session-timeout interruption is requested, not confirmed; a metered session may outlive its deadline. Timeouts are never auto-retried.
- **L5** The permission deny-list is advisory; OpenCode host permissions are the security boundary.
- **L6** Exposure to host API/message-shape drift; only the explicit submit channel is shape-stable.
- **L7** Whole-run JSON rewrite per state mutation degrades throughput as runs grow.

## Near term

- Run the full SDK typecheck and dependency audit with the installed V2 SDK; commit a reviewed lockfile.
- Validate a successful standard/Lean comparison with the same provider and model settings.
- Exercise a complex reviewed coding mission and multi-agent provider circuit behavior on the real host.
- Improve coverage for process failure and operational recovery.

## Longer term

- Evidence-based model and team recommendations, with opt-in execution and explicit cost controls.
- Better project-local retrieval and optional, explicitly authorized transfer between projects.
- Shared resource coordination across instances, including uncertain remote interruptions.
- Improved observability and isolated contribution verification.

These are proposals, not commitments or features already shipped. Changes that affect review, permissions, spend or data scope need explicit approval and regression tests.
