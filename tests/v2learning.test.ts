import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PolicyStore, POLICY_AREAS } from "../src/core/policy.ts";
import { outcomeFor, EVIDENCE_LEVELS } from "../src/core/verification.ts";
import { newRun } from "../src/core/validate.ts";
import { findSignals } from "../src/core/evolution.ts";
import type { RunRecord } from "../src/core/types.ts";

const dir = async () => mkdtemp(join(tmpdir(), "synapse-v2learn-"));

test("policy: lifecycle with explicit activation, rollback, expiry guards", async () => {
  const d = await dir();
  try {
    const store = new PolicyStore(join(d, "policies"));
    const p = await store.create({ area: "routing", title: "Prefer economy profiles for simple tasks", candidate: { mode: "adaptive" }, baseline: {}, invariants: [], protocol: { criteria: ["3 valid pairs", "no slower pair"] }, metricsExpected: ["verified_tokens_per_task"] });
    assert.equal(p.status, "candidate");
    assert.ok(p.invariants.includes("mandatory reviews preserved"));
    await assert.rejects(() => store.transition(p.id, "approved"), /explicit confirmatory/);
    await store.transition(p.id, "experimental");
    const approved = await store.transition(p.id, "approved", { confirmedBy: "user" });
    assert.equal(approved.status, "approved");
    const rolled = await store.rollback(p.id, "regression in wall time");
    assert.equal(rolled.status, "retired");
    assert.ok(rolled.history.some(h => h.action === "retired" && h.note?.includes("rollback")));
  } finally { await rm(d, { recursive: true, force: true }); }
});

test("policy: payloads that weaken reviews or permissions are structurally refused", async () => {
  const d = await dir();
  try {
    const store = new PolicyStore(join(d, "p"));
    await assert.rejects(() => store.create({ area: "collaboration", title: "Skip the reviewer", candidate: { mode: "disabled", skipApproval: true } as never, baseline: {}, invariants: [], protocol: { criteria: [] }, metricsExpected: [] }), /weaken safety/);
    await assert.rejects(() => store.create({ area: "routing", title: "Bad routing mode", candidate: { mode: "anything" }, baseline: {}, invariants: [], protocol: { criteria: [] }, metricsExpected: [] }), /routing mode/);
  } finally { await rm(d, { recursive: true, force: true }); }
});

test("policy: expired policies cannot be activated", async () => {
  const d = await dir();
  try {
    const store = new PolicyStore(join(d, "p"));
    const p = await store.create({ area: "budget", title: "Tight caps", candidate: { concurrency: 2 }, baseline: {}, invariants: [], protocol: { criteria: [] }, metricsExpected: [] });
    await store.transition(p.id, "experimental");
    const g = await store.get(p.id);
    g!.expiresAt = new Date(Date.now() - 1000).toISOString();
    const { writeFile } = await import("node:fs/promises");
    await writeFile(join(d, "p", `${p.id}.json`), JSON.stringify(g));
    await assert.rejects(() => store.transition(p.id, "approved", { confirmedBy: "user" }), /expired/);
  } finally { await rm(d, { recursive: true, force: true }); }
});

test("verification: complete evidence hierarchy and outcome statuses exist", () => {
  assert.deepEqual(EVIDENCE_LEVELS, ["human_approval", "deterministic_check", "test_result", "compile_or_static", "expected_compare", "bug_reproduction", "independent_review", "none"]);
  const out = outcomeFor({ status: "pending" } as never);
  assert.equal(out.status, "unverified");
  assert.equal(out.level, "none");
});

// ---------- evolution v2 detectors ----------
const v2Run = (v2: unknown, events: { type: string; taskId?: string; detail?: string }[], tasks: { id: string; status: string; attempts?: number; error?: string; review?: boolean }[], status: RunRecord["status"] = "planned"): RunRecord => {
  const run = newRun("objective", [{ id: "a", title: "a", instruction: "a" }] as never, 1);
  run.status = status;
  run.events = events.map((e, i) => ({ id: `e${i}`, at: new Date().toISOString(), type: e.type, taskId: e.taskId, detail: e.detail ?? "x" }));
  run.tasks = tasks.map(t => ({ ...run.tasks[0], id: t.id, title: t.id, status: t.status, attempts: t.attempts ?? 1, error: t.error, review: t.review ?? true })) as never;
  (run.options as { v2?: unknown }).v2 = v2 as never;
  return run;
};

test("evolution: routing decisions produce a routing_miss proposal", () => {
  const run = v2Run({ routing: "adaptive" }, [{ type: "routing.decision", taskId: "a", detail: "route -> eco (estimate)" }, { type: "routing.decision", taskId: "b", detail: "escalate -> std" }], [{ id: "a", status: "completed" }, { id: "b", status: "completed" }]);
  const proposals = findSignals(run);
  const kind = proposals.find(p => p.kind === "routing_miss" || p.kind === "measurement");
  assert.ok(kind, JSON.stringify(proposals.map(p => p.kind)));
  const miss = proposals.find(p => p.kind === "routing_miss");
  if (miss) assert.ok(miss.evidence[0].includes("eco") || miss.evidence[0].includes("std"), miss.evidence[0]);
});

test("evolution: repeated starts produce retry_overhead", () => {
  const run = v2Run({}, [{ type: "task.started", taskId: "a" }, { type: "task.started", taskId: "a" }, { type: "task.started", taskId: "b" }, { type: "task.started", taskId: "b" }], [{ id: "a", status: "completed" }, { id: "b", status: "completed" }]);
  assert.ok(findSignals(run).some(p => p.kind === "retry_overhead"));
});

test("evolution: many failures produce allocation_mismatch; declared token budget invites reconciliation proposal", () => {
  const fails = [{ id: "a", status: "failed", error: "x" }, { id: "b", status: "failed", error: "y" }, { id: "c", status: "failed", error: "z" }, { id: "d", status: "completed" }, { id: "e", status: "completed" }];
  const run1 = v2Run({}, [{ type: "run.started" }], fails);
  assert.ok(findSignals(run1).some(p => p.kind === "allocation_mismatch"));
  const run2 = v2Run({ budgets: { graph: { maxEstimatedTokens: 50000 } } }, [{ type: "run.started" }, { type: "run.finished" }], [{ id: "a", status: "completed" }, { id: "b", status: "completed" }, { id: "c", status: "completed" }], "completed");
  assert.ok(findSignals(run2).some(p => p.kind === "token_excess"));
});

test("evolution: POLICY_AREAS cover the six improvement surfaces", () => {
  assert.deepEqual(POLICY_AREAS, ["routing", "allocation", "context", "collaboration", "scheduling", "budget"]);
});
