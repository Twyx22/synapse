import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzePlan, analyzeTask, mergeCandidates } from "../src/core/advisor.ts";
import { allocate } from "../src/core/allocation.ts";
import type { TaskSpec } from "../src/core/types.ts";

const spec = (over: Partial<TaskSpec> & { id: string }): TaskSpec => ({
  title: over.id, instruction: over.instruction ?? "Do the work.", ...over,
} as TaskSpec);

test("advisor: single trivial task is too small to orchestrate", () => {
  const a = analyzePlan("Fix", [spec({ id: "a", instruction: "Change version to 3 in file.ts" })]);
  assert.equal(a.recommended, "single");
  assert.equal(a.tooSmall, true);
  assert.equal(a.provenance, "estimate");
  assert.ok(a.reasons.join(" ").includes("estimate"));
});

test("advisor: independent multi-file investigations justify parallel", () => {
  const tasks = [
    spec({ id: "a", instruction: "Investigate caching in src/cache/store.ts subsystem" }),
    spec({ id: "b", instruction: "Investigate queue in src/queue/runner.ts subsystem" }),
    spec({ id: "c", instruction: "Investigate auth in src/auth/tokens.ts subsystem" }),
  ];
  const a = analyzePlan("Repo audit", tasks);
  assert.equal(a.recommended, "parallel");
  assert.equal(a.tooSmall, false);
  assert.ok(a.width >= 3);
  const sig = a.taskSignals.find(s => s.id === "a")!;
  assert.ok(sig.scope >= 1);
  assert.equal(sig.provenance, "estimate");
});

test("advisor: patches with reviews justify hierarchical", () => {
  const tasks = [
    spec({ id: "a", instruction: "Implement module A in src/a.ts", patch: { baseCommit: "0".repeat(40), paths: ["src/a.ts"] } }),
    spec({ id: "b", instruction: "Implement module B in src/b.ts", patch: { baseCommit: "0".repeat(40), paths: ["src/b.ts"] } }),
    spec({ id: "int", instruction: "Integrate both modules into the index", dependsOn: ["a", "b"] }),
  ];
  const a = analyzePlan("Feature", tasks);
  assert.ok(a.considered.includes("hierarchical"), JSON.stringify(a.considered));
});

test("advisor: uncertainty pushes investigations into hypotheses/swarm", () => {
  const tasks = [
    spec({ id: "a", instruction: "Investigate unknown root cause of flaky queue behavior, hypothesis unclear" }),
    spec({ id: "b", instruction: "Investigate unknown latency spikes under load, hypothesis maybe" }),
    spec({ id: "c", instruction: "Investigate memory growth in the worker pool, hypothesis uncertain" }),
  ];
  const a = analyzePlan("Root cause", tasks);
  assert.ok(a.considered.includes("swarm") || a.considered.includes("hypotheses"), JSON.stringify(a.considered));
});

test("advisor: chain with no independence is sequential", () => {
  const a = analyzePlan("Pipeline", [
    spec({ id: "a", instruction: "Extract the parser from src/parse.ts into its own module", verification: kind() }),
    spec({ id: "b", instruction: "Adapt the callers across multiple files to the new module", dependsOn: ["a"] }),
    spec({ id: "c", instruction: "Update the remaining call sites in other modules", dependsOn: ["b"] }),
  ]);
  assert.equal(a.recommended, "sequential");
  assert.ok(a.width === 1);
});

function kind() { return { kind: "exact" as const, expected: "x" }; }

test("advisor: uncertainty and reasoning dimensions are populated", () => {
  const s = analyzeTask(spec({ id: "t", instruction: "Find out why the cache may be inconsistent; unknown origin" }));
  assert.ok(["medium", "high"].includes(s.uncertainty));
  assert.equal(s.provenance, "estimate");
  assert.ok(s.skills.length >= 0);
});

test("allocation: supervisor + reviewer per mandatory review, budget shares", () => {
  const tasks = [
    spec({ id: "a", instruction: "Task A" }),
    spec({ id: "b", instruction: "Task B", review: false, verification: kind2() }),
  ];
  const analysis = analyzePlan("Run", tasks);
  const plan = allocate(tasks, analysis.taskSignals, { sessionBudget: 3 });
  assert.equal(plan.totalAgents, 3); // a: worker+reviewer = 2, b: review false but default? b has review false => 1
  const a = plan.agents.find(x => x.taskId === "a")!;
  assert.equal(a.agentCount, 2);
  assert.equal(a.autonomy, "supervised");
  const shares = plan.agents.map(x => x.budgetShare);
  assert.equal(shares.reduce((x, y) => x + y, 0), 3);
  for (const x of plan.agents) assert.equal(x.provenance, "estimate");
});

function kind2() { return { kind: "exact" as const, expected: "7" }; }

test("allocation: flags redundant siblings and small-task fragmentation", () => {
  const dup = () => spec({ id: Math.random().toString(36).slice(2, 6), title: "Investigate cache", instruction: "Investigate the cache layer" });
  const tasks = [dup(), dup(), dup(), dup()];
  const analysis = analyzePlan("Dedup", tasks);
  const plan = allocate(tasks, analysis.taskSignals);
  const kinds = plan.warnings.map(w => w.kind).sort();
  assert.ok(kinds.includes("redundant_tasks"), JSON.stringify(plan.warnings));
  assert.ok(plan.mergeCandidates.length >= 1);
  assert.ok(plan.warnings.every(w => w.provenance === "estimate"));
});

test("allocation: flags idle slots when concurrency exceeds launchable width", () => {
  const tasks = [spec({ id: "a", instruction: "Step one" }), spec({ id: "b", instruction: "Step two", dependsOn: ["a"] })];
  const analysis = analyzePlan("Chain", tasks);
  const plan = allocate(tasks, analysis.taskSignals, { maxConcurrency: 5 });
  assert.ok(plan.warnings.some(w => w.kind === "idle_agents" && w.detail.includes("5")), JSON.stringify(plan.warnings));
});

test("allocation: maxAgents starvation warning", () => {
  const tasks = [spec({ id: "a", instruction: "T1" }), spec({ id: "b", instruction: "T2" })];
  const plan = allocate(tasks, analyzePlan("x", tasks).taskSignals, { maxAgents: 1 });
  assert.ok(plan.warnings.some(w => w.detail.includes("maxAgents 1")));
});

test("mergeCandidates groups identical title+deps pending tasks only", () => {
  const g = { id: "g", title: "Investigate cache", instruction: "Investigate cache", dependsOn: [], status: "pending" as const };
  const done = { ...g, id: "h", title: "Investigate cache", status: "completed" as const };
  const other = { ...g, id: "i", title: "Investigate queue" };
  const groups = mergeCandidates([g, { ...g, id: "g2" }, done, other]);
  assert.deepEqual(groups.map(m => [...m].sort()), [["g", "g2"]]);
});
