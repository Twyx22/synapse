# Controlled experiments

A pre-registered, quality-gated way to measure one variable — concurrency — between two identical runs. The engine never launches agents on its own initiative, never installs anything, never modifies settings or code; normal runs always go through `synapse_execute` with user authorization.

## What is available

- `synapse_experiment_register` — register 1–5 pairs of blank plans, expected outputs and a model/config label. All plans must be identical (objective, order, instructions, roles, dependencies, contracts, reviews, timeouts, retries, history limits) except concurrency. Patch tasks are not accepted.
- `synapse_experiment_list` — lists persistent local experiments without disclosing expected answers.
- `synapse_experiment_evaluate` — measures all pairs, including failures, and refuses a recommendation on any invalid result. No model calls.
- An experiment may reference an existing council idea via `proposalId`; that link is neither approval nor validation of the idea.

## Running a first pair in OpenCode

1. Confirm the runtime with `synapse_version`.
2. Create two identical plans with `synapse_plan`: two independent tasks, no repository modification — arithmetic instructions requiring exact single-number submission (e.g. 17 × 13 and 23 × 7) without giving the answers away. Fix `maxAttempts: 1`, `contract: {"requireSubmit":true}`, `review: false` (simple fixture, no review requested), `timeoutSeconds: 120`. The only differing values: `concurrency: 1` and `concurrency: 2`.
3. Register **before any run**:

```json
{
  "pairs": [{"baselineRunId": "<plan 1 run id>", "candidateRunId": "<plan 2 run id>"}],
  "expected": [{"taskId":"a", "text":"221"}, {"taskId":"b", "text":"161"}],
  "modelLabel": "<the actual model + configuration>"
}
```

4. With explicit user authorization, execute the two plans separately and sequentially, with no other concurrent run, same model and settings. Never run new plans to erase a failure.
5. Evaluate the experiment. One valid trial proves the mechanics and normally yields `insufficient_pairs` — not a strategy recommendation.

For a more solid exploratory comparison, register at least three pairs, alternate variant order between pairs, and fix the budget before executing. Max 5 pairs per experiment; no automatic looping.

## Offline CLI

```bash
npm run experiments                                                 # current project
npm run experiments -- --experiment experiment_<UUID>
npm run experiments -- --project /path/to/project [--experiment ...]
```

Registrations live in `experiments/` of the project store (see [Storage](STORAGE.md)); results are recomputed from local run files — deleting or corrupting runs makes the analysis incomplete. Registration files are private and contain the expected answers; never share them directly.

## Criteria and limits

- Wall time: difference between `run.started` and `run.finished`. Interrupted/resumed runs, missing measurements or overlapping executions justify no recommendation.
- Quality gate: every task must finish, match the exact expected text (outer whitespace ignored), satisfy its contracts and pass any required reviews. This does not measure general correctness of an application.
- Gain: `(baseline - candidate) / baseline` per pair. The engine reports the median of valid, quality-passing pairs.
- `candidate_promising` requires ≥ 3 valid pairs, all quality-passing, none slower, median gain ≥ 10 % — a conservative heuristic, not statistical significance. One valid pair → `insufficient_pairs`; false results → `quality_gate_failed`; interrupted or overlapping experiments → `inconclusive`.
- The model label is declarative; provider load and external conditions are not controlled. Cost and tokens are **not** measured by this engine — see the coordinator cost tooling for reported usage. Nothing is adopted automatically; reviews, permissions and spending policy are never weakened by an experiment.
- Diagnostic exports add `experiments.json` when an experiment exists: derived metrics and identifiers only, never expected answers, instructions or the model label. Inspect ZIPs before sharing.

Tests use a local simulated adapter with deterministic time fixtures plus real scheduler runs with a mock adapter: they validate logic, not AI-provider speedup.
