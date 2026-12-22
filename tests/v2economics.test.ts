import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeTask, analyzePlan } from "../src/core/advisor.ts";
import { assertGraphBudget, estimateGraph, reconcile } from "../src/core/budget.ts";
import { MIN_SAMPLES, ModelRegistry, reliabilityOf } from "../src/core/registry.ts";
import { route, assertRoutingConstraints, ROUTE_MODES } from "../src/core/router.ts";
import { SynapseError } from "../src/core/types.ts";

const task = (over: Record<string, unknown> = {}) => ({ id: "a", title: "a", instruction: "Investigate the caching layer across multiple files", attempts: 1, review: true, ...over });

test("budget: admission refuses plans beyond declared session cap", () => {
  const tasks = [{ id: "a", review: true, maxAttempts: 2 }, { id: "b", review: true, maxAttempts: 1 }, { id: "c", review: false, maxAttempts: 1 }] as never[];
  const estimate = estimateGraph({ graph: { maxSessions: 3 } }, tasks);
  assert.ok(estimate.sessionsEstimate >= 5); // 2+2+1
  assert.equal(estimate.provenance, "estimate");
  assert.throws(() => assertGraphBudget({ graph: { maxSessions: 4 } }, estimate), /Budget gate/);
  assert.doesNotThrow(() => assertGraphBudget({ graph: { maxSessions: 5 } }, estimate));
});

test("budget: attempt ceiling is enforced at admission", () => {
  const tasks = [{ id: "a", review: false, maxAttempts: 3 }, { id: "b", review: false, maxAttempts: 3 }] as never[];
  assert.throws(() => assertGraphBudget({ graph: { maxAttemptsTotal: 5 } }, estimateGraph({}, tasks)), /maxAttemptsTotal/);
});

test("budget: missing usage is unknown compliance, zero is never free", () => {
  const estimate = estimateGraph({}, []);
  const report = reconcile({ graph: { maxSessions: 2 } }, estimate, { sourcesCovered: 0, provenance: "unavailable" });
  assert.equal(report.compliant, null);
  assert.ok(report.warnings.some(w => w.includes("zero is never treated as free")));
});

test("budget: observed over-limit is non-compliant with warning; partial accounting flags estimate", () => {
  const estimate = estimateGraph({}, []);
  const bad = reconcile({ graph: { maxEstimatedTokens: 1000 } }, estimate, { inputTokens: 1500, outputTokens: 0, sourcesCovered: 1, provenance: "observed" });
  assert.equal(bad.compliant, false);
  assert.ok(bad.warnings.some(w => w.includes("exceed maxEstimatedTokens")));
  const partial = reconcile({ graph: {} }, estimate, { inputTokens: 10, sourcesCovered: 0, provenance: "estimate", note: "context partial" });
  assert.ok(partial.warnings.some(w => w.includes("partial accounting")));
});

test("registry: declared data recorded, observed rate unknown below MIN_SAMPLES", async () => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-registry-"));
  try {
    const reg = new ModelRegistry(join(dir, "registry"));
    await reg.upsertDeclared("fast", { agent: "plan", tier: "economy", useFor: { maxComplexity: "simple" }, declared: { provenance: "declared", providerId: "x", modelId: "m", pricing: { inputUsdPerMTok: 0.1 }, declaredAt: new Date().toISOString() } });
    const p = await reg.get("fast");
    assert.equal(p?.declared?.pricing?.inputUsdPerMTok, 0.1);
    assert.equal(p?.declared?.provenance, "declared");
    for (let i = 0; i < MIN_SAMPLES - 1; i++) await reg.recordObservation("fast", { success: true, wallMs: 100 });
    const low = reliabilityOf((await reg.get("fast"))!);
    assert.equal(low.provenance, "unknown");
    assert.equal(low.value, null);
    await reg.recordObservation("fast", { success: false, wallMs: 300 });
    const rel = reliabilityOf((await reg.get("fast"))!);
    assert.equal(rel.provenance, "observed");
    assert.ok(rel.value !== null && Math.abs(rel.value - 4 / 5) < 1e-9); // 4 successes out of 5 attempts
    assert.ok((await reg.get("fast"))!.observed!.avgWallMs! >= 100);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("registry: observations never attach to undeclared profiles", async () => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-registry2-"));
  try {
    const reg = new ModelRegistry(join(dir, "r"));
    await reg.recordObservation("ghost", { success: true });
    assert.deepEqual(await reg.list(), []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("router: disabled mode is the v1 no-op", async () => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-router-"));
  try {
    const reg = new ModelRegistry(join(dir, "r"));
    const d = await route(task(), analyzeTask(task() as never), reg, { mode: "disabled", allowedAgents: ["plan"] });
    assert.equal(d.action, "none");
    assert.equal(d.agent, null);
    assert.ok(d.reason.includes("v1 behavior"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("router: user-pinned agent always wins", async () => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-router2-"));
  try {
    const reg = new ModelRegistry(join(dir, "r"));
    await reg.upsertDeclared("eco", { agent: "cheapbot", tier: "economy", useFor: {} });
    const d = await route(task(), analyzeTask(task() as never), reg, { mode: "adaptive", allowedAgents: ["cheapbot"], userPinnedAgent: "plan" });
    assert.equal(d.agent, "plan");
    assert.equal(d.action, "none");
    assert.ok(d.reason.includes("user pinned"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("router: advisory recommends without execution change; reliability unknown stated", async () => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-router3-"));
  try {
    const reg = new ModelRegistry(join(dir, "r"));
    await reg.upsertDeclared("eco", { agent: "cheapbot", tier: "economy", useFor: { maxComplexity: "simple" } });
    const d = await route(task(), analyzeTask(task() as never), reg, { mode: "advisory", allowedAgents: ["cheapbot"] });
    assert.equal(d.action, "recommend");
    assert.equal(d.agent, null);
    assert.ok(d.reason.includes(`below ${MIN_SAMPLES} samples`));
    assert.equal(d.provenance, "estimate");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("router: economy-first routes to cheapest fitting tier, escalates once on retry", async () => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-router4-"));
  try {
    const reg = new ModelRegistry(join(dir, "r"));
    await reg.upsertDeclared("eco", { agent: "cheapbot", tier: "economy", useFor: { maxComplexity: "simple" } });
    await reg.upsertDeclared("std", { agent: "plan", tier: "standard", useFor: { maxComplexity: "complex" } });
    const constraints = { mode: "economy-first" as const, allowedAgents: ["cheapbot", "plan"], maxEscalations: 1 };
    const simple = task({ instruction: "Change a version string in file.ts" });
    const d1 = await route(simple, analyzeTask(simple as never), reg, constraints);
    assert.equal(d1.profileId, "eco"); // cheapest fitting tier wins
    assert.equal(d1.action, "route");
    const retrySimple = task({ instruction: "Change a version string in file.ts", attempts: 2 });
    const d2 = await route(retrySimple, analyzeTask(retrySimple as never), reg, constraints);
    assert.equal(d2.action, "escalate");
    assert.ok(d2.reason.includes("escalate one tier"), d2.reason);
    void analyzeTask;
    const capped = task({ instruction: "Change a version string in file.ts", attempts: 3 });
    const d3 = await route(capped, analyzeTask(capped as never), reg, constraints);
    assert.equal(d3.action, "route");
    assert.equal(d3.profileId, "eco");
    assert.ok(d3.reason.includes("without escalation"), d3.reason);
    assert.ok(d3.reason.includes("without escalation"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("router: allowlist is a hard boundary", async () => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-router5-"));
  try {
    const reg = new ModelRegistry(join(dir, "r"));
    await reg.upsertDeclared("pro", { agent: "premiumbot", tier: "reasoning", useFor: {} });
    const d = await route(task(), analyzeTask(task() as never), reg, { mode: "quality-first", allowedAgents: ["plan"] });
    assert.equal(d.action, "unknown");
    assert.equal(d.agent, null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("router: invalid mode rejected", () => {
  assert.throws(() => assertRoutingConstraints({ mode: "aggressive" as never, allowedAgents: [] }), SynapseError);
  assert.deepEqual(ROUTE_MODES, ["disabled", "advisory", "adaptive", "quality-first", "economy-first"]);
  void analyzePlan;
});

test("budget: missing cost data cannot be reported compliant merely because sessions fit", () => {
  const budgets = { graph: { maxSessions: 2, maxEstimatedCostUsd: 1 } };
  const observed = { sessions: 1, sourcesCovered: 1, provenance: "observed" as const };
  assert.equal(reconcile(budgets, estimateGraph(budgets, []), observed).compliant, null);
  assert.equal(reconcile(budgets, estimateGraph(budgets, []), { ...observed, sessions: 3 }).compliant, false);
});

test("registry: parallel observations across instances preserve every attempt", async () => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-registry-race-"));
  try {
    const path = join(dir, "registry");
    const a = new ModelRegistry(path), b = new ModelRegistry(path);
    await a.upsertDeclared("fast", { agent: "plan", tier: "economy", useFor: {} });
    await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? a : b).recordObservation("fast", { success: i % 2 === 0, inputTokens: 10 })));
    const observed = (await a.get("fast"))?.observed;
    assert.equal(observed?.attempts, 12);
    assert.equal(observed?.successes, 6);
    assert.equal(observed?.failures, 6);
    assert.equal(observed?.inputTokens, 120);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
