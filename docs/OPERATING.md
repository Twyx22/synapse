# Operating notes

How Synapse behaves at runtime: capacity, locks, health checks, and recovery from an interrupted session.

## Operational checks

- `npm run doctor -- --project /absolute/project/path` inspects inventories, cooperative locks and ledger coverage, without new model requests. Exit 0 means its checks passed; exit 1 means attention needed. It does not certify provider health, dependencies or plugin activation, and the offline CLI may initialize an empty directory while listing records.
- `synapse_doctor` is the coordinator-only runtime counterpart; it includes local resource reservations. A live lock is not necessarily a fault — the check is a snapshot, not a transaction.
- `npm run health -- --project /absolute/project/path` queries OpenCode for the active server plugin and expected source; `synapse_version` confirms the actually loaded version.
- `npm run typecheck`, `npm audit` and `npm test` validate dependencies, types and tests locally after installation.

## Capacity

`synapse_resource_status` shows reserved and available graph slots for this instance. The ceiling is eight slots per Synapse instance; each run reserves at most `min(requested concurrency, DAG width)`. The width is computed from the transitive dependency closure and a maximum bipartite matching — it bounds parallel tasks, it is not a duration prediction. Successive reviews reuse the task slot; reservations are released when the run finishes. A request above capacity is refused before anything starts and the graph stays planned.

## Cooperative locks

On local filesystems that support atomic `mkdir`, `rename` and hard links, a graph update holds `<data>/.locks/run_ID.update` during its read-modify-write transaction, and `run_ID.execute` is held for admission and execution of that graph. Proposal updates, deliberations and configuration edits hold equivalent locks under `<data>/evolution/.locks`. Locks are cooperative: older releases, manual edits and tools that ignore them can still bypass them. There is no multi-host coordination — run **one OpenCode writer per project**.

## Recovering a residual lock

An abrupt process exit can leave a lock directory behind. **Do not delete one during normal use.** To recover:

1. Close all OpenCode interfaces, finish or interrupt outstanding work, and stop the service.
2. Verify that no other local writer or remote session may still be active.
3. Back up the entire project data directory.
4. Use the doctor to identify the precise lock.
5. Only once you are sure the owner is gone, remove the specific empty directory — `rmdir -- /exact/path/to/.locks/run_ID.execute` (or the corresponding update/evolution lock). Never recursively purge the `.locks` directory and never delete graph data.

An old execution may already have consumed attempts or left remote side effects; inspect the run before explicitly resuming it. There is no automatic lock stealing.

## Storage and rollback pointers

Storage layout, migration and backups are in [Storage](STORAGE.md). Install, verify and manual rollback steps are in [Installation](INSTALLATION.md). See also [contracts](CONTRACTS.md) for task obligations and [experiments](EXPERIMENTS.md), [lean profiles](TOOLSET.md) for measurement tools.
