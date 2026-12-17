import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { FileStore } from "../src/core/store.ts";
import { Synapse } from "../src/core/orchestrator.ts";
import { inspectLocks } from "../src/core/locks.ts";
import { doctor } from "../src/core/doctor.ts";

// Closes the "process failure and operational recovery" gap (docs/ROADMAP.md): hard-kill a
// live engine process mid-task with a registered worker session, then verify recovery from
// a fresh engine over the same store (orchestrator.ts runLocked recovery, assertActor stale
// session refusal, and fail-closed execute-lock handling in store/locks).
const storeUrl = new URL("../src/core/store.ts", import.meta.url).href;
const orchestratorUrl = new URL("../src/core/orchestrator.ts", import.meta.url).href;

/** Bounded poll for a marker file written by the child process; never waits past `ms`. */
async function waitForFile(dir: string, name: string, ms: number): Promise<string> {
  const deadline = Date.now() + ms;
  for (;;) {
    try { return await readFile(join(dir, name), "utf8"); }
    catch {
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${name}`);
      await new Promise(r => setTimeout(r, 50));
    }
  }
}

test("hard-kill mid-task: fresh engine sees consistent state, refuses the stale session and recovers the task", async () => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-recovery-"));
  // Real child process: real engine + real FileStore over `dir`; the adapter registers a
  // worker session and then hangs mid-task so the parent can SIGKILL at a deterministic point.
  const childCode = `
import {FileStore} from ${JSON.stringify(storeUrl)};
import {Synapse} from ${JSON.stringify(orchestratorUrl)};
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const [dir]=process.argv.slice(1);
// Failsafe and event-loop keepalive: the hang below owns no timer of its own.
setTimeout(()=>process.exit(2),25000);
const engine=new Synapse(new FileStore(dir),{execute:async ctx=>{
  ctx.onSession('worker-session-1'); // register the live worker session in this process
  await writeFile(join(dir,'task.started'),JSON.stringify(engine.actor('worker-session-1')));
  await new Promise(()=>{}); // hang mid-task; only SIGKILL ends this
  return {text:'never'};
}});
const run=await engine.plan('HARD_KILL_RECOVERY',[{id:'a',title:'a',instruction:'test',review:false,maxAttempts:2}]);
await engine.run(run.id);
`;
  let proc: ChildProcess | undefined;
  let stderr = "";
  try {
    const child = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", childCode, dir], { stdio: ["ignore", "ignore", "pipe"] });
    proc = child;
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => { stderr += chunk; });
    try {
      // Bounded wait until the child is provably mid-task with its worker session registered.
      // The marker doubles as proof of the in-process session registration before the kill.
      const marker = JSON.parse(await waitForFile(dir, "task.started", 15_000)) as { runId: string; taskId: string; reviewer: boolean; attempt: number };
      assert.match(marker.runId, /^run_[0-9a-f-]{36}$/);
      assert.equal(marker.taskId, "a");
      assert.equal(marker.reviewer, false);
      assert.equal(marker.attempt, 1);
      const runId = marker.runId;

      // Hard-kill the engine process mid-execution: no cleanup runs, the execute lock stays.
      const gone = new Promise<boolean>(resolve => {
        child.once("exit", () => resolve(true));
        setTimeout(() => resolve(false), 5_000).unref();
      });
      child.kill("SIGKILL");
      assert.equal(child.exitCode !== null || child.signalCode !== null || (await gone), true, "child must exit after SIGKILL");

      // Fresh engine and fresh store handle over the same directory. The killed child was the
      // only other writer and is confirmed dead, so the test owns the store from here on.
      const store = new FileStore(dir);
      const engine = new Synapse(store, { execute: async () => ({ text: "recovered-ok" }) });

      // (1) Durable state is consistent after the kill: the interrupted task is orphaned in
      //     "running" and the run never recorded a terminal event.
      const crashed = await store.read(runId);
      assert.equal(crashed.status, "running");
      assert.equal(crashed.tasks[0].status, "running");
      assert.equal(crashed.tasks[0].attempts, 1);
      assert.ok(crashed.events.some(e => e.type === "run.started"));
      assert.ok(!crashed.events.some(e => e.type === "run.finished"));

      // (2) Stale host-session handling (assertActor): the fresh engine has no record of the
      //     dead worker session and refuses attempt-stamped actions from it.
      assert.equal(engine.actor("worker-session-1"), undefined);
      await assert.rejects(engine.send(runId, "a", "all", "note", "stale", 2), /stale agent session/);

      // (3) Fail-closed first: the abandoned execute lock is visible, never auto-stolen, and
      //     doctor reports the operational problem left by the kill.
      assert.equal((await inspectLocks(dir)).runs[0]?.key, `${runId}.execute`);
      await assert.rejects(engine.run(runId), /Lock busy or abandoned/);
      assert.equal((await doctor(dir)).checks.find(c => c.name === "disk_locks")?.status, "attention");

      // (4) Explicit offline recovery: remove the abandoned lock (the child is confirmed dead),
      //     then a fresh engine.run() resets the orphaned task (task.recovered) and finishes it.
      await rmdir(join(dir, ".locks", `${runId}.execute`));
      const result = await engine.run(runId);
      assert.equal(result.status, "completed");
      assert.equal(result.tasks[0].result, "recovered-ok");
      assert.equal(result.tasks[0].attempts, 2);
      assert.ok(result.events.some(e => e.type === "task.recovered"));
      assert.deepEqual((await inspectLocks(dir)).runs, []);

      // (5) After recovery the interrupted session can no longer act on the run at all.
      await assert.rejects(engine.send(runId, "a", "all", "note", "late", 1), /stale agent session/);
    } catch (err) {
      throw new Error(`${(err as Error).message}\nchild stderr: ${stderr}`);
    }
  } finally {
    try { proc?.kill("SIGKILL"); } catch { /* child already gone */ }
    await rm(dir, { recursive: true, force: true });
  }
});

// Companion crash-state simulation (core.test.ts style): the fail-closed branch of the same
// recovery rule — an interrupted task that already exhausted its attempts is never retried.
test("recovery is fail-closed when the interrupted task exhausted its attempts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-recovery-"));
  try {
    const store = new FileStore(dir);
    let calls = 0;
    const engine = new Synapse(store, { execute: async () => { calls++; return { text: "late" }; } });
    const run = await engine.plan("FAIL_CLOSED", [
      { id: "a", title: "a", instruction: "x", review: false, maxAttempts: 1 },
      { id: "b", title: "b", instruction: "y", dependsOn: ["a"], review: false },
    ]);
    // Simulate the on-disk state a hard kill leaves behind: run and task stuck in "running".
    await store.update(run.id, r => { r!.status = "running"; r!.tasks[0].status = "running"; r!.tasks[0].attempts = 1; });
    const result = await engine.run(run.id);
    assert.equal(result.status, "failed");
    assert.equal(result.tasks[0].status, "failed"); // attempts(1) !< maxAttempts(1): fail-closed
    assert.equal(result.tasks[1].status, "blocked");
    assert.equal(calls, 0); // no second life: the exhausted task is never re-dispatched
    assert.ok(result.events.some(e => e.type === "task.recovered"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// Documents a KNOWN LIMITATION (current behavior, not a desired guarantee): FileStore.list()
// reads every run file, so a single corrupt run file rejects the whole listing and hides the
// healthy runs from list() consumers (doctor surfaces this as run_inventory=unavailable).
test("known limitation: one corrupt run file rejects the whole FileStore.list()", async () => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-recovery-"));
  try {
    const store = new FileStore(dir);
    const engine = new Synapse(store, { execute: async () => ({ text: "ok" }) });
    const run = await engine.plan("GOOD_RUN", [{ id: "a", title: "a", instruction: "x", review: false }]);
    // Corrupt payload whose file name still matches the run_*.json inventory pattern.
    await writeFile(join(dir, "run_00000000-0000-4000-8000-000000000001.json"), "PRIVATE_CORRUPT");
    await assert.rejects(store.list(), /Cannot load run/);
    // The healthy run stays individually readable despite the corrupt neighbour.
    assert.equal((await store.read(run.id)).status, "planned");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
