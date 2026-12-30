# Synapse

![Synapse — Independent intelligence. Collective execution.](assets/brand/banner.svg)

**Coordinate independent agents. Review their work. Keep control.**

[Get started](#install-from-source) · [First run](#first-run) · [Architecture](#how-it-fits-together) · [Documentation](#documentation) · [Français](README.fr.md)

Synapse is an independent, open-source collaborative agent runtime for [OpenCode V2](https://opencode.ai/). It turns a plan into a dependency graph, executes independent tasks concurrently, and brings the results together in the main session. Workers can exchange messages, submit deliverables and request independent reviews. Run history stays on your machine, scoped to the project.

Built by [Matthieu Simon (Twyx22)](https://github.com/Twyx22) around a simple idea: use multiple agents when they help, not just because they are available.

## What makes Synapse different

| Principle | In practice |
| --- | --- |
| **Coordinate deliberately** | Run independent tasks in parallel; enforce dependencies, capacity limits and cancellation. |
| **Verify handoffs** | Engine-checked submission contracts and independent reviews make work inspectable. |
| **Measure the work** | Track reported usage and compare execution strategies; cost advice is advisory. |
| **Keep control** | Workers are read-only by default, history is project-local, and reviewed patches are never merged automatically. |

## Runtime capabilities

- Dependency-graph runs with bounded concurrency, retries and cancellation.
- Explicit submission contracts (send / retrieve / submit), checked by the engine before independent review.
- Reviewed patch proposals, staged manually in a separate worktree — patches are never merged automatically.
- Project-local run history and reviewed results in XDG storage.
- Controlled concurrency experiments and reported usage accounting; cost advice is advisory, never a bill.
- Exact-output fixtures and an opt-in lean tool profile for small, well-defined tasks.
- Provider failure classification, local diagnostics and evidence-linked improvement proposals.

Workers are read-only by default. Synapse does not automatically merge, deploy or rewrite itself.

## Requirements

OpenCode V2, Node.js 22 or newer, npm. Linux is the primary tested environment. The plugin uses the `@opencode/plugin` 2.7.0 SDK; check host compatibility after installation.

## Install from source

Clone this repository into a stable directory — moving it later can change the project identity of stored runs — then:

```sh
npm ci
npm test
npm run typecheck
npm run setup -- --global --dry-run   # preview what will change
npm run setup -- --global            # register globally
```

For a single project, use `npm run setup -- --project /absolute/path` instead of `--global`. Restart OpenCode, open a new session in the target project, and verify the plugin:

```sh
synapse_version          # in an OpenCode session with the Synapse agent
npm run health  -- --project /absolute/path/to/project
npm run doctor  -- --project /absolute/path/to/project
```

## Install from a release (Linux)

One line, as your normal user (not root):

```sh
curl -fsSL https://raw.githubusercontent.com/Twyx22/synapse/main/install.sh | bash
```

It downloads the release archive, verifies it against the published `SHA256SUMS.txt`, and runs the bundled installer. Pin a release with `SYNAPSE_VERSION=x.y.z`. The default destination is `~/.local/share/synapse-opencode`; override it by passing an absolute destination to the wrapper, e.g. `curl -fsSL https://raw.githubusercontent.com/Twyx22/synapse/main/install.sh | bash -s -- /absolute/install/path`. Staging, backups and the install lock are written to `~/.local/state/synapse/`.

Finish active runs and close OpenCode first. Keep the installation path stable between upgrades. The installer backs up the old installation and configuration; [installation and rollback](docs/INSTALLATION.md) covers the details and the manual rollback procedure.

## First run

In an OpenCode session with the Synapse agent:

> Plan a review of the architecture and test coverage of this repository. Run the two investigations independently, then combine their findings. Use independent reviews, keep the workers read-only, and show me the plan before executing anything.

Review the plan, authorize execution, then inspect the outcome with `synapse_status`, `synapse_trace` and `synapse_result`. There are example plans in [examples/team-plan.json](examples/team-plan.json).

To try it without OpenCode: `npm run demo` runs a small graph with a mock adapter, two independent tasks, a dependent integration task and mock reviews — no provider credentials needed.

## How it fits together

```mermaid
graph TD
  A[OpenCode coordinator] --> B[Synapse scheduler]
  B --> C[Worker A]
  B --> D[Worker B]
  C --> E[Dependent task]
  D --> E
  E --> F[Review / contract checks]
  F --> G[Results]
  B <--> H[(Project-local storage)]
```

The core scheduler is independent of OpenCode. `src/opencode/` implements the session adapter, tool registration and hooks; `src/core/` contains the scheduler, storage, communication, validation, accounting and experimental analysis. Tests use mock adapters and temporary stores.

## Data and diagnostics

Data lives under `${XDG_DATA_HOME:-$HOME/.local/share}/synapse/projects/`, keyed by the canonical project path — see [Storage](docs/STORAGE.md). Do not commit runtime data, configuration backups or diagnostic ZIPs. Diagnostic reports are redacted best-effort: inspect them before sharing.

## Documentation

| Topic | Guide |
| --- | --- |
| Install, verify, rollback | [docs/INSTALLATION.md](docs/INSTALLATION.md) |
| Capacity, locks, recovery | [docs/OPERATING.md](docs/OPERATING.md) |
| Task contracts & reviews | [docs/CONTRACTS.md](docs/CONTRACTS.md) |
| Reviewed patch proposals | [docs/CONTRIBUTIONS.md](docs/CONTRIBUTIONS.md) |
| Storage & migration | [docs/STORAGE.md](docs/STORAGE.md) |
| Controlled experiments | [docs/EXPERIMENTS.md](docs/EXPERIMENTS.md) |
| Exact fixtures & lean profile | [docs/TOOLSET.md](docs/TOOLSET.md) |
| Diagnostics & troubleshooting | [docs/DIAGNOSTICS.md](docs/DIAGNOSTICS.md) |
| Priorities & releasing | [docs/ROADMAP.md](docs/ROADMAP.md), [docs/RELEASING.md](docs/RELEASING.md) |
| Brand & communication | [docs/BRAND.md](docs/BRAND.md), [docs/COMMUNICATION.md](docs/COMMUNICATION.md) |

## Stable release: 2.1.2

OpenCode 2.7.0 SDK compatibility, restricted API permissions and reliability fixes for session recovery, messaging, verification and storage. See [release notes](release/v2.1.2.md) for validation and limitations.

Opt-in [bounded agent disagreement](docs/DEBATE.md): explicit peer-challenge discovery without extra model calls, three sequential read-only sessions, explicit coordinator arbitration and durable evidence. Real-host functional qualification is recorded in [the release notes](release/v2.1.0.md).

## v2.0.0 engines

Opt-in engines maximize intelligence per token: plan analysis with "too small to
orchestrate" detection, model-profile routing inside a user allowlist
(`disabled` by default — exact v1 behavior without it), hierarchical budgets
with admission gates and post-run reconciliation (zero usage is never "free"),
verified-claim vocabulary, candidate policies with explicit activation, semantic
memory, and a reproducible A–E benchmark protocol whose external configs stay
honestly `not_measured`. See [docs/V2.md](docs/V2.md).

## Status and security

Version 2.0.0 is a feature-complete local runtime, qualified on a real OpenCode host in December 2026: plan → execute → review cycles with engine-verified contracts and approved independent reviews, a reviewed patch proposal, and a controlled experiment pair executed through the A–E protocol — the evidence bundle is recorded in [the release notes](release/v2.0.0.md). Known limitations (L1–L7) are documented in [limitations](docs/ROADMAP.md) and the honest checklists in the guides above. Synapse relies on OpenCode permissions and OS privileges — it is not a sandbox, and model output and historical memory are untrusted data. Vulnerabilities go through [the security policy](SECURITY.md). Bugs: [getting help](SUPPORT.md). Contributions welcome: [CONTRIBUTING.md](CONTRIBUTING.md).

MIT licensed — independent of the OpenCode project.

[Brand assets and usage](docs/BRAND.md) · [Communication guide](docs/COMMUNICATION.md)
