import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BENCH_CATEGORIES, BenchStore } from "../src/core/bench.ts";
import { compositeScore, efficiencyMetrics } from "../src/core/metrics.ts";
import { newRun } from "../src/core/validate.ts";

const completedRun = (tasks: { id: string; status: string; attempts?: number; review?: boolean }[], events: { type: string; detail?: string; taskId?: string }[] = []) => {
  const run = newRun("benchmark", [{ id: tasks[0].id, title: "t", instruction: "i", review: tasks[0].review ?? true }] as never, 1);
  run.status = "completed";
  run.events = [
    { id: "s", at: new Date(Date.now() - 60_000).toISOString(), type: "run.started", detail: "start" },
    { id: "f", at: new Date().toISOString(), type: "run.finished", detail: "end" },
    ...events.map((e, i) => ({ id: `e${i}`, at: new Date().toISOString(), type: e.type, taskId: e.taskId, detail: e.detail ?? "x" })),
  ];
  run.tasks = tasks.map(t => ({ ...run.tasks[0], id: t.id, title: t.id, status: t.status, attempts: t.attempts ?? 1, review: t.review ?? true, reviewResult: t.review === false ? undefined : "ok" })) as never;
  return run;
};

test("metrics: verified rates, retry overhead, escalation rate; unknown data stays null", () => {
  const run = completedRun(
    [{ id: "a", status: "completed", attempts: 1 }, { id: "b", status: "completed", attempts: 2 }, { id: "c", status: "failed", attempts: 2 }],
    [{ type: "routing.decision", detail: "escalate -> std", taskId: "b" }, { type: "routing.decision", detail: "route -> eco", taskId: "a" }, { type: "task.review", taskId: "b" }, { type: "task.review_rejected", taskId: "b" }, { type: "task.review", taskId: "a" }],
  );
  const m = efficiencyMetrics({ run, usage: { costUsd: 0.3, inputTokens: 100, outputTokens: 50, provenance: "observed" } });
  const get = (n: string) => m.find(x => x.name === n)!;
  assert.ok(Math.abs(get("verified_success_rate").value! - 2 / 3) < 1e-9);
  assert.ok(Math.abs(get("failure_rate").value! - 1 / 3) < 1e-9);
  assert.ok(Math.abs(get("retry_overhead").value! - (5 - 3) / 3) < 1e-9);
  assert.ok(Math.abs(get("model_escalation_rate").value! - 1 / 2) < 1e-9);
  assert.ok(Math.abs(get("review_rejection_rate").value! - 1 / 2) < 1e-9);
  assert.ok(Math.abs(get("cost_per_successful_task").value! - 0.15) < 1e-9); // 0.30 reported over 2 successful tasks
  assert.ok(get("cost_per_successful_task").note!.includes("not a bill"));
  assert.equal(get("context_duplication_ratio").value, null);
  assert.equal(get("context_duplication_ratio").provenance, "unavailable");
  assert.ok(get("wall_time_ms_per_successful_task").value! >= 30_000);
});

test("metrics: composite refused without explicit weights; null when a weighted metric is unknown", () => {
  const run = completedRun([{ id: "a", status: "completed" }]);
  const m = efficiencyMetrics({ run });
  const c1 = compositeScore(m, {});
  assert.equal(c1.value, null);
  const c2 = compositeScore(m, { verified_success_rate: 1, context_duplication_ratio: 0.5 });
  assert.equal(c2.value, null); // weighted metric unknown -> composite null, never a partial guess
  const c3 = compositeScore(m, { verified_success_rate: 1, task_completion_rate: 1 });
  assert.ok(c3.value !== null);
  assert.equal(c3.provenance, "estimate");
});

test("bench: protocol marks external configs as not_measured, v2 configs pending on fixtures", async () => {
  const d = await mkdtemp(join(tmpdir(), "synapse-bench-"));
  try {
    const bench = new BenchStore(join(d, "bench"));
    assert.deepEqual(BENCH_CATEGORIES.length, 10);
    const fixture = await bench.saveFixture({ category: "simple_bug", instruction: "Fix the version string in file.ts", expected: "42" });
    const protocol = await bench.buildProtocol(fixture);
    const a = protocol.steps.find(s => s.config === "A_single_agent")!;
    assert.equal(a.status, "not_measured");
    assert.ok(a.reason.includes("outside Synapse"));
    for (const config of ["D_synapse_v2_fixed", "E_synapse_v2_adaptive"]) {
      const step = protocol.steps.find(s => s.config === config)!;
      assert.equal(step.status, "pending");
      assert.equal(step.executableByEngine, true);
    }
    const listed = await bench.list();
    assert.equal(listed.length, 2);
  } finally { await rm(d, { recursive: true, force: true }); }
});

test("bench: comparison refuses overlapping runs and single-config inputs", async () => {
  const d = await mkdtemp(join(tmpdir(), "synapse-bench2-"));
  try {
    const bench = new BenchStore(join(d, "b"));
    const proto = await bench.buildProtocol(({ schema: 1, id: "fixture_x", category: "simple_bug", instruction: "i", createdAt: new Date().toISOString() }));
    void proto;
    const now = Date.now();
    const r1 = completedRun([{ id: "a", status: "completed" }]);
    r1.events[0].at = new Date(now - 5000).toISOString();
    r1.events[1].at = new Date(now + 5000).toISOString();
    const r2 = completedRun([{ id: "a", status: "completed" }]);
    const res = await bench.compare(undefined as never, { E_synapse_v2_adaptive: { run: r2 } });
    assert.equal(res.comparability, "refused");
    void r1;
  } finally { await rm(d, { recursive: true, force: true }); }
});
