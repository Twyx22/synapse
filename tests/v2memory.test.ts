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

test("semantic memory: invalidation refuses paths outside the memory directory", async () => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-memory-path-"));
  try {
    const { mkdir, readFile, writeFile } = await import("node:fs/promises");
    const path = join(dir, "memory");
    await mkdir(path);
    const outside = join(dir, "outside.json");
    const original = JSON.stringify({ value: "keep" });
    await writeFile(outside, original);
    const mem = new SemanticMemory(path);
    await assert.rejects(() => mem.invalidate("../outside", "not a semantic entry"), /Invalid semantic ID/);
    assert.equal(await readFile(outside, "utf8"), original);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("semantic memory: an exact topic match must not be hidden by earlier payload matches", async () => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-memory-ranking-"));
  try {
    const { writeFile } = await import("node:fs/promises");
    const mem = new SemanticMemory(dir);
    for (const [prefix, topic] of [["1", "Unrelated A"], ["2", "Unrelated B"], ["3", "Target topic"]]) {
      const id = `semantic_${prefix.repeat(8)}-0000-4000-8000-000000000000`;
      await writeFile(join(dir, `${id}.json`), JSON.stringify({ schema: 1, id, topic, payload: "Target topic", kind: "note", confidence: "declared", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" }));
    }
    const result = await mem.search("Target topic", 1);
    assert.equal(result.hits[0]?.topic, "Target topic");
  } finally { await rm(dir, { recursive: true, force: true }); }
});


test("semantic memory: malformed persisted timestamps do not break search", async () => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-memory-corrupt-"));
  try {
    const { writeFile } = await import("node:fs/promises");
    const mem = new SemanticMemory(dir);
    const valid = await mem.save({ topic: "Cache", payload: "cache", kind: "note", confidence: "declared" });
    for (const [prefix, createdAt] of [["1", null], ["2", "invalid"]]) {
      const id = `semantic_${String(prefix).repeat(8)}-0000-4000-8000-000000000000`;
      await writeFile(join(dir, `${id}.json`), JSON.stringify({ ...valid, id, createdAt }));
    }
    const result = await mem.search("cache");
    assert.deepEqual(result.hits.map(hit => hit.id), [valid.id]);
    assert.equal(result.scanned, 3);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("verification outcome cannot promote stale exact evidence into procedural memory", () => {
  const task = { status: "completed", attempts: 2, verification: { kind: "exact", expected: "42" }, verificationEvidence: { attempt: 1, passed: true } } as const;
  const outcome = outcomeFor(task);
  assert.equal(outcome.status, "unverified");
  assert.equal(outcome.source, "unavailable");
});
