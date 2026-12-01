import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SemanticMemory, procedureAndFailureViews } from "../src/core/memoryv2.ts";
import { outcomeFor } from "../src/core/verification.ts";

test("semantic memory: save + search lexical, invalidated entries excluded", async () => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-memv2-"));
  try {
    const mem = new SemanticMemory(join(dir, "memory"));
    const a = await mem.save({ topic: "Cache layer", payload: "The cache layer uses fsync + tmp rename", kind: "architecture", confidence: "reviewed", source: { runId: "run_x" } });
    await mem.save({ topic: "Deploy", payload: "Deploy happens on tag push", kind: "decision", confidence: "declared" });
    const hits = await mem.search("cache layer");
    assert.equal(hits.hits.length, 1);
    assert.equal(hits.hits[0].id, a.id);
    assert.equal(hits.hits[0].source?.runId, "run_x");
    await mem.invalidate(a.id, "superseded by the queue design");
    const after = await mem.search("cache");
    assert.equal(after.hits.length, 0);
    const unused = await mem.search("deploy");
    assert.equal(unused.hits.length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("views: procedural and failure memory derived from outcomes", () => {
  const run = {
    tasks: [
      { id: "a", title: "Compute", instruction: "x", status: "completed", review: false, verification: { kind: "exact", expected: "42" }, verificationEvidence: { attempt: 1, passed: true }, maxAttempts: 2, dependsOn: [], priority: 0, attempts: 1 } as never,
      { id: "b", title: "Fail", instruction: "y", status: "failed", error: "fixture mismatch", verification: { kind: "exact", expected: "1" }, verificationEvidence: { attempt: 1, passed: false }, maxAttempts: 2, dependsOn: [], priority: 0, attempts: 2 } as never,
      { id: "c", title: "Reviewed", instruction: "z", status: "completed", reviewResult: "ok", maxAttempts: 2, dependsOn: [], priority: 0, attempts: 1 } as never,
    ],
  } as never;
  const views = procedureAndFailureViews(run);
  assert.deepEqual(views.procedural.map(p => p.taskId), ["a"]);
  assert.deepEqual(views.procedural.map(p => p.level), ["deterministic_check"]);
  assert.deepEqual(views.failures.map(f => f.taskId), ["b"]);
  void outcomeFor;
});
