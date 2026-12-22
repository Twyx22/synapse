import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileStore } from "../src/core/store.ts";
import { Synapse } from "../src/core/orchestrator.ts";
import { ModelRegistry } from "../src/core/registry.ts";
import { PolicyStore } from "../src/core/policy.ts";
import { BenchStore } from "../src/core/bench.ts";
import { ExperimentStore } from "../src/core/experiments.ts";
import { EvolutionCouncil, EvolutionStore } from "../src/core/evolution.ts";
import { DiagnosticLogger, exportLogMetadata } from "../src/core/diagnostics.ts";
import { analyzePlan } from "../src/core/advisor.ts";
import { estimateGraph, observedUsage, reconcile } from "../src/core/budget.ts";
import { CostLedger } from "../src/core/ledger.ts";
import { efficiencyMetrics } from "../src/core/metrics.ts";
import { newRun } from "../src/core/validate.ts";
import { deliver, inbox } from "../src/core/bus.ts";
import { OpenCodeAdapter, type SessionApi } from "../src/opencode/adapter.ts";
import type { AgentAdapter, AgentContext, TaskSpec } from "../src/core/types.ts";

const spec = (id: string, over: Partial<TaskSpec> = {}): TaskSpec => ({ id, title: id, instruction: `Do ${id}`, ...over });
const patch = { baseCommit: "a".repeat(40), paths: ["x.ts"] };
async function withEngine(adapter: Partial<AgentAdapter>, fn: (engine: Synapse, dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "synapse-audit-"));
  try { await fn(new Synapse(new FileStore(dir), { execute: async () => ({ text: "x" }), review: async () => ({ approved: true, reason: "ok" }), ...adapter }), dir); }
  finally { await rm(dir, { recursive: true, force: true }); }
}

test("retry: the second worker prompt contains the objection and the previous result, end to end", async () => {
  const prompts: string[] = []; let n = 0;
  let adapter!: OpenCodeAdapter;
  const api: SessionApi = {
    create: async () => ({ id: `s${++n}` }), switchAgent: async () => {}, update: async () => {}, wait: async () => {}, context: async () => [], interrupt: async () => {},
    prompt: async ({ sessionID, text }) => {
      if (text.startsWith("You are an independent")) adapter.submitReview(sessionID, prompts.length > 1, "MISSING_EDGE_CASE");
      else { prompts.push(text); adapter.submit(sessionID, `DRAFT_${prompts.length}`); }
    },
  };
  adapter = new OpenCodeAdapter(api);
  await withEngine({ execute: c => adapter.execute(c), review: c => adapter.review(c) }, async engine => {
    const run = await engine.plan("o", [spec("a")]);
    assert.equal((await engine.run(run.id)).status, "completed");
    assert.equal(prompts.length, 2);
    assert.doesNotMatch(prompts[0], /MISSING_EDGE_CASE/);
    assert.match(prompts[1], /MISSING_EDGE_CASE/);
    assert.match(prompts[1], /DRAFT_1/);
  });
});

test("routing: a retry escalates, observations are recorded, and advisory leaves execution unchanged", async () => {
  const agents: unknown[] = [];
  await withEngine({ execute: async c => { agents.push(c.task.routing?.agentApplied); return { text: "x" }; }, review: async () => ({ approved: agents.length > 1, reason: "no" }) }, async (engine, dir) => {
    const registry = new ModelRegistry(join(dir, "registry"));
    for (const [id, tier] of [["eco", "economy"], ["std", "standard"], ["pro", "reasoning"]] as const) await registry.upsertDeclared(id, { agent: id, tier, useFor: {} });
    engine.setRouting(registry, { mode: "economy-first", allowedAgents: ["eco", "std", "pro"] });
    await engine.run((await engine.plan("o", [spec("a")], 1, undefined, { routing: "economy-first" })).id);
    assert.deepEqual(agents, ["eco", "std"]);
    assert.equal((await registry.get("eco"))?.observed?.failures, 1);
    assert.equal((await registry.get("std"))?.observed?.successes, 1);
    const advisory = await engine.run((await engine.plan("o", [spec("a")], 1, undefined, { routing: "advisory" })).id);
    assert.equal(advisory.tasks[0].routing?.action, "recommend");
    assert.equal(agents.at(-1), null);
  });
});

test("routing: reviewers stay on the default agent", async () => {
  const switched: string[] = []; let n = 0; let adapter!: OpenCodeAdapter;
  adapter = new OpenCodeAdapter({ create: async () => ({ id: `s${++n}` }), switchAgent: async ({ agent }) => { switched.push(agent); }, update: async () => {}, wait: async () => {}, context: async () => [], interrupt: async () => {},
    prompt: async ({ sessionID }) => { if (sessionID === "s1") adapter.submit(sessionID, "x"); else adapter.submitReview(sessionID, true, "ok"); } });
  const run = newRun("o", [spec("a")], 1);
  const task = { ...run.tasks[0], attempts: 1, routing: { mode: "adaptive", profileId: "eco", agentApplied: "cheapbot", action: "route", reason: "r", provenance: "estimate" } as const };
  const context: AgentContext = { runId: run.id, objective: "o", task, dependencies: [], messages: [], signal: new AbortController().signal };
  await adapter.execute(context); await adapter.review({ ...context, result: "x" });
  assert.deepEqual(switched, ["cheapbot", "plan"]);
});

test("reorganize: refuses unknown, repeated and patch tasks; keeps fixtures; guards the envelope", async () => {
  await withEngine({}, async engine => {
    const exact = { review: false, verification: { kind: "exact" as const, expected: "1" }, contract: { requireSubmit: true } };
    const run = await engine.plan("o", [spec("a"), spec("b"), spec("p", { patch }), spec("x", exact), spec("y", { ...exact, verification: { kind: "exact", expected: "2" } }), spec("many", { review: false, maxAttempts: 3 }), spec("one", { maxAttempts: 1 })]);
    await assert.rejects(engine.reorganize(run.id, { merge: [["ghost", "a", "b"]] }), /Unknown task/);
    await assert.rejects(engine.reorganize(run.id, { merge: [["a", "a"]] }), /twice/);
    await assert.rejects(engine.reorganize(run.id, { merge: [["a", "p"]] }), /Patch tasks/);
    await assert.rejects(engine.reorganize(run.id, { merge: [["x", "y"]] }), /different exact fixtures/);
    await assert.rejects(engine.reorganize(run.id, { merge: [["many", "one"]] }), /explicit authorization/);
    assert.equal((await engine.get(run.id)).tasks.length, 7);
    const merged = await engine.reorganize(run.id, { merge: [["b", "x"]] });
    assert.equal(merged.tasks.find(t => t.mergedFrom)?.verification?.expected, "1");
  });
});

test("reorganize during execution: merged tasks run once and the graph completes", async () => {
  const executed: string[] = [];
  await withEngine({}, async (_unused, dir) => {
    const engine: Synapse = new Synapse(new FileStore(dir), { execute: async c => {
      executed.push(c.task.id);
      if (c.task.id === "a") await engine.reorganize(c.runId, { merge: [["b", "c"]] });
      return { text: "x" };
    } });
    // Routing must resolve the merged task, which did not exist when execution began.
    const registry = new ModelRegistry(join(dir, "registry"));
    await registry.upsertDeclared("eco", { agent: "eco", tier: "economy", useFor: {} });
    engine.setRouting(registry, { mode: "adaptive", allowedAgents: ["eco"] });
    const run = await engine.plan("o", ["a", "b", "c"].map(id => spec(id, { review: false, ...(id === "a" ? {} : { dependsOn: ["a"] }) })), 2, undefined, { routing: "adaptive" });
    const done = await engine.run(run.id);
    assert.equal(done.status, "completed");
    assert.equal(executed.length, 2);
  });
});

test("finished runs: stop keeps the outcome and a failed run is not replayed", async () => {
  await withEngine({}, async engine => {
    const ok = await engine.run((await engine.plan("o", [spec("a")])).id);
    assert.equal((await engine.stop(ok.id)).status, "completed");
  });
  let hooks = 0;
  await withEngine({ execute: async () => { throw new Error("boom"); } }, async engine => {
    engine.onRunFinished(async () => { hooks++; });
    const first = await engine.run((await engine.plan("o", [spec("a", { maxAttempts: 1 })])).id);
    const again = await engine.run(first.id);
    assert.equal(again.status, "failed"); assert.equal(hooks, 1);
    assert.equal(again.events.filter(e => e.type === "run.started").length, 1);
  });
});

test("inbox: a required handoff survives a flood of broadcasts", () => {
  const run = newRun("o", [spec("a", { contract: { sendTo: ["b"] } }), spec("b", { dependsOn: ["a"], contract: { receiveFrom: ["a"] } }), spec("c")], 1);
  const handoff = deliver(run, "a", "b", "handoff", "data");
  for (let i = 0; i < 80; i++) deliver(run, "c", "all", "note", `n${i}`);
  assert.equal(inbox(run, "b")[0].id, handoff.id);
  assert.equal(inbox(run, "b").length, 61);
});

test("planning rejects invalid budgets, routing modes and field types", async () => {
  await withEngine({}, async engine => {
    const plan = (v2: unknown) => engine.plan("o", [spec("a")], 1, undefined, v2 as never);
    await assert.rejects(plan({ budgets: { graph: { maxSession: 1 } } }), /Unknown graph budget/);
    await assert.rejects(plan({ budgets: { graph: { maxSessions: "2" } } }), /Invalid graph budget/);
    await assert.rejects(plan({ budgets: { task: { maxSessions: 1 } } }), /Only graph-level/);
    await assert.rejects(plan({ routing: "fast" }), /Invalid routing mode/);
    await assert.rejects(engine.plan("o", [spec("a", { review: "false" as never })]), /Invalid review flag/);
    await assert.rejects(engine.plan("o", [spec("a", { dependsOn: "b" as never })]), /Invalid dependsOn/);
  });
});

test("budget: complete ledger proves compliance, partial accounting never does", async () => {
  await withEngine({}, async (engine, dir) => {
    const run = await engine.run((await engine.plan("o", [spec("a", { review: false })])).id);
    const ledger = new CostLedger(dir), id = { runId: run.id, sessionId: "s1", role: "worker" as const };
    const limits = { graph: { maxEstimatedTokens: 1000 } }, estimate = estimateGraph(limits, run.tasks);
    const check = async () => reconcile(limits, estimate, observedUsage(run, await ledger.summary("", run.id))).compliant;
    assert.equal(await check(), null);
    await ledger.start(id);
    assert.equal(await check(), null);
    await ledger.finish(id, true, { usageSource: "session_get", inputTokens: 10, outputTokens: 5 }, 1);
    assert.equal(await check(), true);
    assert.equal(reconcile(limits, estimate, { inputTokens: 10, outputTokens: 5, sourcesCovered: 1, provenance: "estimate" }).compliant, null);
    assert.equal(reconcile(limits, estimate, { inputTokens: 2000, sourcesCovered: 1, provenance: "estimate" }).compliant, false);
  });
});

test("metrics: completion counts unreviewed work and retry overhead is never negative", () => {
  const run = newRun("o", [spec("a", { review: false }), spec("b", { dependsOn: ["a"] })], 1);
  Object.assign(run.tasks[0], { status: "completed", attempts: 1 }); run.tasks[1].status = "blocked";
  const value = (name: string) => efficiencyMetrics({ run }).find(m => m.name === name)?.value;
  assert.equal(value("task_completion_rate"), 0.5);
  assert.equal(value("retry_overhead"), 0);
});

test("registry: wall time is a true mean and a damaged profile is not overwritten", async () => {
  await withEngine({}, async (_engine, dir) => {
    const root = join(dir, "registry"), registry = new ModelRegistry(root);
    await registry.upsertDeclared("p", { agent: "plan", tier: "economy", useFor: {} });
    for (const wallMs of [100, 100, 400]) await registry.recordObservation("p", { success: true, wallMs });
    assert.equal((await registry.get("p"))?.observed?.avgWallMs, 200);
    const { createHash } = await import("node:crypto");
    await writeFile(join(root, `model_${createHash("sha256").update("p").digest("hex").slice(0, 32)}.json`), "{broken");
    await assert.rejects(registry.upsertDeclared("p", { agent: "plan", tier: "economy", useFor: {} }), SyntaxError);
  });
});

test("policy: lifecycle state cannot be injected at creation", async () => {
  await withEngine({}, async (_engine, dir) => {
    const created = await new PolicyStore(join(dir, "policies")).create({ area: "budget", title: "t", candidate: {}, baseline: {}, invariants: [], protocol: { criteria: [] }, metricsExpected: [], status: "approved", id: "x" } as never);
    assert.equal(created.status, "candidate"); assert.match(created.id, /^policy_/);
  });
});

test("comparisons refuse runs that are not equivalent", async () => {
  await withEngine({}, async (engine, dir) => {
    const done = async (id: string) => engine.run((await engine.plan("o", [spec(id)])).id);
    const a = await done("a"); await new Promise(r => setTimeout(r, 5)); const b = await done("b");
    const result = new BenchStore(join(dir, "bench")).compare(undefined as never, { D_synapse_v2_fixed: { run: a }, E_synapse_v2_adaptive: { run: b } });
    assert.match(result.reason ?? "", /same fixture plan/);
    const base = await engine.plan("o", [spec("a")], 1), candidate = await engine.plan("o", [spec("a")], 2, undefined, { routing: "adaptive" });
    await assert.rejects(new ExperimentStore(engine.store).register([{ baselineRunId: base.id, candidateRunId: candidate.id }], [{ taskId: "a", text: "x" }], "m"), /identical/);
  });
});

test("advisor: width is exact for nested dependencies", () => {
  assert.equal(analyzePlan("o", [spec("a"), spec("b", { dependsOn: ["a"] }), spec("c", { dependsOn: ["a", "b"] }), spec("d", { dependsOn: ["a"] }), spec("e", { dependsOn: ["d"] })]).width, 2);
});

test("council: an interrupted synthesis finishes without new sessions; a corrupt idea stays isolated", async () => {
  let calls = 0;
  await withEngine({}, async (engine, dir) => {
    const store = new EvolutionStore(join(dir, "evolution"));
    const council = new EvolutionCouncil(store, { execute: async () => { calls++; return { text: '{"stance":"support","reason":"r","alternative":"","tests":[]}' }; } });
    const [idea] = await council.scan(await engine.run((await engine.plan("o", [spec("a")])).id));
    await council.deliberate(idea.id, 1);
    await store.update(idea.id, p => { p.status = "deliberating"; });
    assert.equal((await council.deliberate(idea.id, 1)).status, "ready_for_experiment");
    assert.equal(calls, 3);
    await writeFile(join(dir, "evolution", "idea_00000000-0000-4000-8000-000000000001.json"), "broken");
    assert.deepEqual((await store.list()).map(p => p.id), [idea.id]);
  });
});

test("diagnostics: redaction keeps lines parseable; kinds and prerelease versions are exported", async () => {
  await withEngine({}, async (_engine, dir) => {
    const logger = new DiagnosticLogger(join(dir, "diagnostics"));
    await logger.log("info", "x.event", { access_token: "abc123", detail: { password: "hunter2" } });
    const raw = await logger.recent();
    assert.equal(JSON.parse(raw).event, "x.event");
    assert.doesNotMatch(raw, /abc123|hunter2/);
    const line = JSON.stringify({ at: new Date().toISOString(), level: "info", event: "x", fields: { kind: "routing_miss", version: "2.1.0-rc.1" } });
    assert.deepEqual(JSON.parse(exportLogMetadata(line)).fields, { kind: "routing_miss", version: "2.1.0-rc.1" });
  });
});
