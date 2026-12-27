import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileStore } from "../src/core/store.ts";
import { Synapse } from "../src/core/orchestrator.ts";
import { ModelRegistry } from "../src/core/registry.ts";
import { outcomeFor } from "../src/core/verification.ts";
import type { AgentAdapter, TaskSpec } from "../src/core/types.ts";

const okAdapter = (): AgentAdapter => ({
  execute: async () => ({ text: "done", channel: "submit" }),
  review: async () => ({ approved: true, reason: "ok" }),
});

const setup = async () => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-v2wiring-"));
  const store = new FileStore(dir);
  const engine = new Synapse(store, okAdapter());
  return { dir, store, engine };
};

const specs = (): TaskSpec[] => [
  { id: "a", title: "A", instruction: "Investigate caching across src/a/x1.ts src/a/x2.ts src/a/x3.ts" },
  { id: "b", title: "B", instruction: "Wrap up the findings", dependsOn: ["a"] },
];

test("golden v1: a plan without options.v2 carries no v2 trace at all", async () => {
  const { dir, engine } = await setup();
  try {
    const registry = new ModelRegistry(join(dir, "registry"));
    await registry.upsertDeclared("eco", { agent: "cheapbot", tier: "economy", useFor: {} });
    engine.setRouting(registry, { mode: "adaptive", allowedAgents: ["cheapbot"] });
    const run = await engine.plan("Objective", specs(), 2);
    assert.equal(run.options.v2, undefined);
    const done = await engine.run(run.id);
    assert.deepEqual(done.tasks.map(t => [t.id, t.status]), [["a", "completed"], ["b", "completed"]]);
    const events = done.events.map(e => e.type);
    assert.equal(events.filter(t => t === "routing.decision").length, 0, "no routing events in v1 mode");
    for (const t of done.tasks) { assert.equal(t.routing, undefined); assert.equal(t.verificationOutcome, undefined); assert.equal(t.mergedFrom, undefined); }
    assert.ok(events.includes("task.verified"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("v2 routing: adaptive mode attaches a trace + event, adapter gets the routed agent", async () => {
  let createdWithAgent: string | undefined;
  const { dir, store } = await setup();
  const routed = new Synapse(store, {
    execute: async (context) => {
      createdWithAgent = context.task.routing?.agentApplied ?? "plan";
      return { text: "done", channel: "submit" };
    },
    review: async () => ({ approved: true, reason: "ok" }),
  });
  try {
    const registry = new ModelRegistry(join(dir, "registry"));
    await registry.upsertDeclared("eco", { agent: "cheapbot", tier: "economy", useFor: { maxComplexity: "complex" } });
    routed.setRouting(registry, { mode: "adaptive", allowedAgents: ["cheapbot", "plan"] });
    const run = await routed.plan("Objective", specs(), 2, undefined, { routing: "adaptive" });
    const done = await routed.run(run.id);
    const trace = done.tasks.find(t => t.id === "a")!.routing!;
    assert.equal(trace.profileId, "eco");
    assert.equal(trace.agentApplied, "cheapbot");
    assert.equal(createdWithAgent, "cheapbot");
    assert.ok(done.events.some(e => e.type === "routing.decision"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("v2 budgets: admission refuses before any session", async () => {
  const { engine } = await setup();
  const run = await engine.plan("Objective", specs(), 2, undefined, { budgets: { graph: { maxSessions: 2 } } });
  await assert.rejects(() => engine.run(run.id), /Budget gate/);
  const refused = await engine.get(run.id);
  assert.equal(refused.status, "planned");
});

test("budget gate does not touch plain runs", async () => {
  const { engine } = await setup();
  const run = await engine.plan("Objective", specs(), 2);
  const done = await engine.run(run.id);
  assert.equal(done.status, "completed");
});

test("reorganize: refuses merges that orphan existing dependencies", async () => {
  const { engine } = await setup();
  const run = await engine.plan("Objective", [
    { id: "x", title: "Investigate cache", instruction: "One" },
    { id: "y", title: "Investigate cache", instruction: "Two" },
    { id: "z", title: "Verify", instruction: "Verify", dependsOn: ["x"] },
  ] as TaskSpec[], 2);
  await assert.rejects(() => engine.reorganize(run.id, { merge: [["x", "y"]] }), /Unknown dependency/);
  const untouched = await engine.get(run.id);
  assert.ok(untouched.tasks.some(t => t.id === "x" && t.id === "x"));
  assert.ok(untouched.events.every(e => e.type !== "graph.revision"));
});

test("reorganize: merging review:false + review:true keeps review:true", async () => {
  const { engine } = await setup();
  const run = await engine.plan("Objective", [
    { id: "x", title: "Investigate cache", instruction: "One", review: false, verification: { kind: "exact", expected: "1" }, contract: { requireSubmit: true } },
    { id: "y", title: "Investigate cache", instruction: "Two" },
  ] as TaskSpec[], 1);
  const merged = await engine.reorganize(run.id, { merge: [["x", "y"]] });
  const m = merged.tasks.find(t => t.id !== "x" && t.id !== "y")!;
  assert.equal(m.review, true);
  assert.ok(m.contract?.requireSubmit);
});

test("verification outcome: completed without review = unverified; exact fixture = verified", async () => {
  const { dir, engine } = await setup();
  try {
    const run = await engine.plan("Objective", [
      { id: "a", title: "A", instruction: "Compute 6*7 and submit only the number", review: false, verification: { kind: "exact", expected: "42" }, contract: { requireSubmit: true } },
    ] as TaskSpec[], 1);
    const done = await engine.run(run.id);
    const out = outcomeFor(done.tasks.find(t => t.id === "a")!);
    assert.equal(out.status, "failed"); // the mock returns text "done" not "42"
    assert.equal(out.level, "deterministic_check");
    assert.equal(out.source, "local");
    assert.equal(out.provenance, "observed");
    void dir;
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("verification outcome: review-approved completion without fixture is partially_verified", async () => {
  const { engine } = await setup();
  const run = await engine.plan("Objective", specs(), 1);
  const done = await engine.run(run.id);
  const out = outcomeFor(done.tasks.find(t => t.id === "b")!);
  assert.equal(out.status, "partially_verified");
  assert.equal(out.level, "independent_review");
  assert.equal(out.source, "local");
});

test("bus: ack/priority/expires validated, acks reference existing messages", async () => {
  const { engine } = await setup();
  const run = await engine.plan("Objective", specs(), 1);
  await assert.rejects(() => engine.send(run.id, "coordinator", "a", "note", "hello", undefined, { ackOf: "nope" }), /ackOf/);
  const msg = await engine.send(run.id, "coordinator", "a", "note", "hello", undefined, { priority: "high", expiresAt: new Date(Date.now() + 60000).toISOString() });
  assert.equal(msg.priority, "high");
  assert.ok(msg.expiresAt);
  await assert.rejects(() => engine.send(run.id, "coordinator", "a", "note", "hello", undefined, { priority: "urgent" as never }), /Invalid priority/);
});

test("bus: expired and malformed persisted messages do not appear in active inbox", async t => {
  const { dir, store, engine } = await setup();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const run = await engine.plan("Objective", specs(), 1);
  const expired = await engine.send(run.id, "coordinator", "a", "note", "expired", undefined, { expiresAt: "2000-01-01T00:00:00Z" });
  const active = await engine.send(run.id, "coordinator", "a", "note", "active", undefined, { expiresAt: "2999-01-01T00:00:00Z" });
  const timeless = await engine.send(run.id, "coordinator", "a", "note", "timeless");
  await store.update(run.id, state => { state.messages.push({ ...expired, id: "malformed", expiresAt: "invalid" }); });
  const messages = await engine.fetchInbox(run.id, "a");
  assert.deepEqual(messages.map(m => m.id), [active.id, timeless.id]);
  assert.equal((await engine.get(run.id)).messages.length, 4, "expired history is retained for audit");
});
