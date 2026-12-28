import { conductDebate, decideDebate, debateCandidates, closeInterruptedDebate } from "./debate.ts";
import { ProviderSessionError } from "./provider.ts";
import { createHash } from "node:crypto";
import { assertSessionBudget, sessionEnvelope, exactCheck } from "./lean.ts";
import { estimateGraph, assertGraphBudget, assertBudgets, type HierarchicalBudgets } from "./budget.ts";
import { route, toTrace, assertRoutingConstraints, type RouteMode, type RouteTrace } from "./router.ts";
import type { ModelRegistry } from "./registry.ts";
import { analyzeTask } from "./advisor.ts";
import { topology } from "./topology.ts";
import { ExperimentStore } from "./experiments.ts";
import { extractPatch } from "./contributions.ts";
import type { AgentAdapter, AgentContext, MessageType, PreviousAttempt, RunRecord, TaskRecord, TaskSpec, TeamMessage } from "./types.ts";
import { SynapseError, SessionTimeoutError, SessionUnconfirmedError } from "./types.ts";
import { FileStore } from "./store.ts";
import { newRun, validatePlan } from "./validate.ts";
import { deliver, event, inbox, isActiveMessage } from "./bus.ts";

const clone = <T>(v: T): T => structuredClone(v);
const terminal = new Set(["completed", "failed", "blocked", "cancelled"]);

/** Durable task coordination, bounded parallelism, explicit review, retry and recovery. */
export class Synapse {
  private active = new Map<string, AbortController>();
  private reservations = new Map<string, number>();
  private exclusiveRunId?: string;
  readonly slotLimit = 8;
  private routing: { registry: ModelRegistry; mode: RouteMode; allowedAgents: string[]; maxEscalations: number } | null = null;
  /** v2 routing policy. Null (default) restores the v1.0.0 behavior exactly. */
  routingPolicy() {
    return { mode: this.routing?.mode ?? "disabled", allowedAgents: this.routing?.allowedAgents ?? [], maxEscalations: this.routing?.maxEscalations ?? 1, note: "disabled = exact v1.0.0 behavior; advisory recommends; adaptive/quality-first/economy-first route agents strictly inside the allowlist" };
  }
  setRouting(registry: ModelRegistry | null, constraints?: { mode?: RouteMode; allowedAgents?: string[]; maxEscalations?: number }): void {
    this.routing = registry ? { registry, mode: constraints?.mode ?? "disabled", allowedAgents: constraints?.allowedAgents ?? [], maxEscalations: constraints?.maxEscalations ?? 1 } : null;
  }
  resourceStatus() {
    const reservations = [...this.reservations].map(([runId, slots]) => ({runId, slots}));
    const reserved = reservations.reduce((n, r) => n + r.slots, 0);
    return {scope: "single Synapse engine instance", limit: this.slotLimit, reserved, available: this.slotLimit - reserved, reservations, exclusiveRunId: this.exclusiveRunId ?? null, caveat: "Reservations cover graph workers, their sequential reviews and task disagreement debates, not Evolution Council debates, other plugin instances or remote sessions whose interruption is unconfirmed."};
  }
  private sessions = new Map<string, { runId: string; taskId: string; reviewer: boolean; attempt: number }>();
  readonly store: FileStore;
  readonly adapter: AgentAdapter;
  private finishedHook?: (run: RunRecord) => Promise<unknown>;
  onRunFinished(callback: (run: RunRecord) => Promise<unknown>): void { this.finishedHook = callback; }
  constructor(store: FileStore, adapter: AgentAdapter) { this.store = store; this.adapter = adapter; }

  async plan(objective: string, specs: TaskSpec[], concurrency = 2, sessionBudget?: number, v2?: { routing?: RouteMode; budgets?: HierarchicalBudgets }): Promise<RunRecord> {
    const run = newRun(objective, specs, concurrency, sessionBudget);
    if (v2?.routing !== undefined) assertRoutingConstraints({ mode: v2.routing, allowedAgents: [] });
    if (v2?.budgets !== undefined) assertBudgets(v2.budgets);
    if (v2) { run.options.v2 = { ...(v2.budgets ? { budgets: v2.budgets } : {}), ...(v2.routing ? { routing: v2.routing } : {}) }; }
    await this.store.create(run);
    return clone(run);
  }
  async get(id: string) { return this.store.read(id); }
  async list() { return this.store.list(); }
  actor(sessionID: string) { return this.sessions.get(sessionID); }
  private assertActor(run: RunRecord, actor: string, attempt?: number) {
    if (attempt === undefined) return; // internal callers, not exposed model arguments
    const review = actor.endsWith(":reviewer");
    const task = run.tasks.find(t => t.id === (review ? actor.slice(0,-9) : actor));
    if (run.status !== "running" || !task || task.attempts !== attempt || task.status !== (review ? "review" : "running")) throw new SynapseError("Inactive or stale agent session");
  }
  async send(runId: string, from: string, to: string, type: MessageType, body: string, attempt?: number, opts: { ackOf?: string; priority?: "high" | "normal"; expiresAt?: string } = {}): Promise<TeamMessage> {
    return this.store.update(runId, run => {
      if (run!.status === "cancelled") throw new SynapseError("Run cancelled");
      this.assertActor(run, from, attempt);
      const message = deliver(run!, from, to, type, body, opts);
      const sender = run.tasks.find(t => t.id === from);
      if (sender && sender.status === "running") {
        message.senderAttempt = sender.attempts;
        const evidence = sender.contractEvidence;
        if (isActiveMessage(message) && evidence?.attempt === sender.attempts && sender.contract?.sendTo?.includes(to) && message.recipientStatusAtSend && !terminal.has(message.recipientStatusAtSend) && !evidence.sentTo.includes(to)) evidence.sentTo.push(to);
      }
      if (message.recipientStatusAtSend && terminal.has(message.recipientStatusAtSend))
        event(run, "team.message_late", message.id, to);
      return message;
    });
  }
  async inbox(runId: string, recipient: string) { return inbox(await this.get(runId), recipient); }
  /** Records explicit inbox retrieval, not proof of comprehension. */
  async fetchInbox(runId: string, recipient: string, attempt?: number) {
    return this.store.update(runId, run => {
      this.assertActor(run, recipient, attempt);
      const taskId = recipient.endsWith(":reviewer") ? recipient.slice(0, -9) : recipient;
      if (!run.tasks.some(t => t.id === taskId)) throw new SynapseError("Unknown inbox recipient");
      const messages = inbox(run, taskId);
      const receiver = run.tasks.find(t => t.id === recipient);
      const evidence = receiver?.contractEvidence;
      if (receiver?.status === "running" && evidence && evidence.attempt === receiver.attempts) {
        for (const m of messages) {
          const sender = run.tasks.find(t => t.id === m.from);
          if (m.to === recipient && sender?.status === "completed" && m.senderAttempt === sender.attempts && receiver.contract?.receiveFrom?.includes(m.from) && !evidence.receivedFrom.includes(m.from)) evidence.receivedFrom.push(m.from);
        }
      }
      for (const message of messages) {
        if (message.from === recipient || (message.to !== "all" && message.to !== taskId)) continue;
        message.fetchedBy ??= {};
        if (!Object.hasOwn(message.fetchedBy, recipient)) {
          message.fetchedBy[recipient] = new Date().toISOString();
          event(run, "team.message_fetched", message.id, taskId);
        }
      }
      return messages;
    });
  }

  private async mutateTask(id: string, taskId: string, fn: (run: RunRecord, task: TaskRecord) => void) {
    await this.store.update(id, run => {
      const task = run!.tasks.find(t => t.id === taskId);
      if (!task) throw new SynapseError(`Unknown task ${taskId}`);
      fn(run!, task);
    });
  }
  private makeContext(run: RunRecord, task: TaskRecord, signal: AbortSignal): AgentContext {
    return {
      runId: run.id, objective: run.objective, task: { ...clone(task), verification: undefined }, verificationKind: task.verification?.kind,
      dependencies: task.dependsOn.map(id => {
        const item = run.tasks.find(t => t.id === id)!;
        return { id, result: item.result ?? "" };
      }),
      messages: inbox(run, task.id), signal,
      onSession: sessionID => {
        this.sessions.set(sessionID, { runId: run.id, taskId: task.id, reviewer: false, attempt: task.attempts });
      },
    };
  }
  private async doTask(id: string, taskId: string, signal: AbortSignal, previousAttempt?: PreviousAttempt) {
    const current = await this.get(id);
    const task = current.tasks.find(t => t.id === taskId)!;
    if (signal.aborted || current.status === "cancelled") return;
    const context: AgentContext = { ...this.makeContext(current, task, signal), ...(previousAttempt ? { previousAttempt } : {}) };
    let attemptFinished = false;
    try {
      const response = await this.adapter.execute(context);
      if (!response.text?.trim()) throw new SynapseError("Worker returned no result");
      if (task.patch) { if (response.text.length > 60_000) throw new SynapseError("Patch response exceeds review limit"); extractPatch(response.text); }
      if (signal.aborted) return;
      await this.mutateTask(id, taskId, (run, record) => {
        if (run.status === "cancelled") return;
        record.result = response.text.slice(0, 100_000);
        record.workerSession = response.sessionID;
        record.error = undefined;
        if (record.contract && record.contractEvidence) {
          const evidence = record.contractEvidence;
          evidence.channel = response.channel;
          evidence.missing = [
            ...(record.contract.requireSubmit && response.channel !== "submit" ? ["explicit submit"] : []),
            ...(record.contract.sendTo ?? []).filter(peer => !evidence.sentTo.includes(peer)).map(peer => `direct send to ${peer}`),
            ...(record.contract.receiveFrom ?? []).filter(peer => !evidence.receivedFrom.includes(peer)).map(peer => `inbox retrieval from ${peer}`),
          ];
          if (evidence.missing.length) {
            record.status = record.attempts < record.maxAttempts ? "pending" : "failed";
            record.error = `Contract unmet: ${evidence.missing.join("; ")}`;
            record.endedAt = new Date().toISOString();
            event(run, "task.contract_error", record.error, taskId);
            return;
          }
          event(run, "task.contract_verified", "Observed required collaboration actions", taskId);
        }
        if (record.verification) {
          const passed = exactCheck(record.verification, response.text);
          record.verificationEvidence = {attempt: record.attempts, passed};
          event(run, passed ? "task.exact_verified" : "task.exact_rejected", passed ? "Exact fixture matched" : "Exact fixture mismatch", taskId);
          if (!passed) {
            record.status = record.attempts < record.maxAttempts ? "pending" : "failed";
            record.error = "Exact fixture mismatch";
            record.endedAt = new Date().toISOString();
            return;
          }
        }
        record.status = record.review ? "review" : "completed";
        record.endedAt = new Date().toISOString();
        event(run, record.review ? "task.review" : "task.completed", `Worker finished ${taskId}`, taskId);
      });
      const afterWorker = (await this.get(id)).tasks.find(t => t.id === taskId)!;
      if (afterWorker.status !== "review") return;
      attemptFinished = true;
      if (!this.adapter.review) throw new SynapseError("Review requested but no reviewer configured");
      const latest = await this.get(id);
      const reviewContext = this.makeContext(latest, latest.tasks.find(t => t.id === taskId)!, signal);
      reviewContext.onSession = sessionID => this.sessions.set(sessionID, { runId: id, taskId, reviewer: true, attempt: task.attempts });
      const verdict = await this.adapter.review({ ...reviewContext, result: response.text });
      if (signal.aborted) return;
      await this.mutateTask(id, taskId, (run, record) => {
        if (run.status === "cancelled") return;
        record.reviewerSession = verdict.sessionID;
        record.reviewResult = verdict.reason.slice(0, 10_000);
        if (verdict.protocolError) {
          record.status = "failed";
          record.error = `Review protocol failure: ${verdict.reason.slice(0, 2000)}`;
          record.endedAt = new Date().toISOString();
          event(run, "task.review_protocol_error", record.error, taskId);
        } else if (verdict.approved) {
          record.status = "completed";
          record.endedAt = new Date().toISOString();
          event(run, "task.verified", verdict.reason, taskId);
        } else {
          record.status = record.attempts < record.maxAttempts ? "pending" : "failed";
          record.error = `Review rejected: ${verdict.reason.slice(0, 2000)}`;
          record.endedAt = new Date().toISOString();
          event(run, "task.review_rejected", record.error, taskId);
        }
      });
    } catch (error) {
      if (signal.aborted) return;
      await this.mutateTask(id, taskId, (run, record) => {
        if (run.status === "cancelled") return;
        record.status = error instanceof SessionTimeoutError || error instanceof SessionUnconfirmedError || error instanceof ProviderSessionError ? "failed" : record.attempts < record.maxAttempts ? "pending" : "failed";
        record.error = String(error).slice(0, 2000);
        record.failureSource = error instanceof ProviderSessionError ? error.source : undefined;
        if (attemptFinished) record.reviewResult = record.error;
        record.endedAt = new Date().toISOString();
        event(run, error instanceof ProviderSessionError ? "task.provider_error" : "task.error", record.error, taskId);
      });
    } finally {
      // Session identities are retained until plugin shutdown to permit reading final communication.
    }
  }

  /** Explicit, separately authorized post-run debate. A single slot covers three sequential sessions. */
  async debate(id: string, taskA: string, taskB: string, issue: string, authorized: boolean, signal = new AbortController().signal) {
    if (authorized !== true) throw new SynapseError("Explicit user authorization for up to three additional sessions required");
    const unlock = await this.store.lockExecution(id);
    try {
      if (await new ExperimentStore(this.store).isRegistered(id)) throw new SynapseError("Debates cannot alter registered experiment cost evidence");
      if (this.exclusiveRunId || this.resourceStatus().available < 1 || this.reservations.has(id)) throw new SynapseError("Debate capacity unavailable");
      this.reservations.set(id, 1);
      try { return await conductDebate(this.store,this.adapter,id,taskA,taskB,issue,signal); }
      finally { this.reservations.delete(id); }
    } finally { await unlock(); }
  }
  async debateCandidates(id: string) { return debateCandidates(await this.get(id)); }
  async closeInterruptedDebate(id: string, debateId: string) {
    const unlock=await this.store.lockExecution(id);
    try { return await closeInterruptedDebate(this.store,id,debateId); }
    finally { await unlock(); }
  }
  async debateDecision(id: string, debateId: string, outcome: unknown, retainedArguments: unknown, rationale: unknown, coordinatorSession: string) {
    return decideDebate(this.store,id,debateId,outcome,retainedArguments,rationale,coordinatorSession);
  }

  /**
   * v2 controlled graph reorganization: merge still-pending tasks into a NEW identity
   * (provenance kept, ids never reused), revalidate the graph, journal the inverse.
   * Only merge is supported in 2.0.0; nothing here weakens reviews, contracts
   * or budgets, and any budget-raising change requires explicit authorization.
   */
  async reorganize(id: string, ops: { merge: string[][] }, opts: { authorize?: boolean } = {}): Promise<RunRecord> {
    if (!Array.isArray(ops?.merge) || !ops.merge.length || ops.merge.some(g => !Array.isArray(g) || g.some(x => typeof x !== "string" || !x))) throw new SynapseError("Invalid merge groups");
    return this.store.update(id, run => {
      if (run.status !== "planned" && run.status !== "running") throw new SynapseError("Reorganization only applies to planned or running graphs");
      const status = (tid: string) => run.tasks.find(t => t.id === tid)?.status;
      const used = new Set<string>();
      for (const group of ops.merge) {
        if (group.length < 2) throw new SynapseError("A merge group needs at least two tasks");
        if (new Set(group).size !== group.length) throw new SynapseError("A merge group lists the same task twice");
        const unknown = group.find(tid => status(tid) === undefined);
        if (unknown !== undefined) throw new SynapseError(`Unknown task in merge group: ${unknown}`);
        if (!group.every(tid => status(tid) === "pending")) throw new SynapseError("Merge allowed only for tasks still pending (never running or reviewed)");
        if (group.some(tid => used.has(tid))) throw new SynapseError("A task appears in two merge groups");
        group.forEach(tid => used.add(tid));
      }
      const next: typeof run.tasks = [];
      for (const task of run.tasks) {
        const owner = ops.merge.find(g => g.includes(task.id));
        if (!owner || owner[0] !== task.id) { if (!used.has(task.id)) next.push(task); continue; }
        const parts = owner.map(tid => run.tasks.find(t => t.id === tid)!);
        // Obligations are never dropped silently: refuse what one merged task cannot represent.
        if (parts.some(p => p.patch)) throw new SynapseError("Patch tasks cannot be merged: each keeps its own reviewed base and file scope");
        const fixtures = parts.flatMap(p => p.verification ? [p.verification] : []);
        if (new Set(fixtures.map(f => f.expected.trim())).size > 1) throw new SynapseError("Tasks with different exact fixtures cannot be merged");
        const verification = fixtures[0];
        const timeoutSeconds = parts.some(p => p.timeoutSeconds !== undefined) ? Math.max(...parts.map(p => p.timeoutSeconds ?? 600)) : undefined;
        const mergedId = `m${parts.length}x${parts[0].id.slice(0, 6)}_${createHash("sha256").update(parts.map(p => p.id).join("|")).digest("hex").slice(0, 8)}`;
        const conflict = next.some(t => t.id === mergedId) || run.tasks.some(t => t.id === mergedId && !owner.includes(t.id));
        if (conflict) throw new SynapseError(`Merged id conflict: ${mergedId}`);
        const mergedInstructions = parts.map(p => `[from ${p.id}] ${p.instruction}`).join("\n");
        const mergeContract = () => {
          const contract: { requireSubmit?: boolean; sendTo?: string[]; receiveFrom?: string[] } = parts.some(p => p.contract?.requireSubmit) ? { requireSubmit: true } : {};
          const sendTo = [...new Set(parts.flatMap(p => p.contract?.sendTo ?? []))].filter(x => !owner.includes(x));
          const receiveFrom = [...new Set(parts.flatMap(p => p.contract?.receiveFrom ?? []))].filter(x => !owner.includes(x));
          if (sendTo.length) contract.sendTo = sendTo;
          if (receiveFrom.length) contract.receiveFrom = receiveFrom;
          return contract;
        };
        const needContract = parts.some(p => p.contract);
        const merged: typeof task = {
          id: mergedId, title: parts.map(p => p.title).join(" + ").slice(0, 200),
          instruction: mergedInstructions,
          role: parts[0].role, dependsOn: [...new Set(parts.flatMap(p => p.dependsOn ?? []))].filter(d => !owner.includes(d)),
          priority: Math.max(...parts.map(p => p.priority ?? 0)),
          review: parts.some(p => p.review ?? true), // reviews are never weakened by a merge
          maxAttempts: Math.max(...parts.map(p => p.maxAttempts ?? 2)),
          status: "pending", attempts: 0,
          ...(verification ? { verification } : {}),
          ...(timeoutSeconds !== undefined ? { timeoutSeconds } : {}),
          ...(needContract ? { contract: mergeContract() } : {}),
          mergedFrom: parts.map(p => p.id),
        };
        next.push(merged);
        event(run, "graph.revision", `Merged ${owner.join("+")} into ${mergedId} (provenance kept; inverse = restore tasks ${owner.join(",")}); authorize=${Boolean(opts.authorize)}`);
      }
      const before = sessionEnvelope(run.tasks), after = sessionEnvelope(next);
      if (after > before && opts.authorize !== true) throw new SynapseError(`Merge raises the session envelope from ${before} to ${after}; explicit authorization required`);
      assertSessionBudget(after, run.options.sessionBudget);
      if (run.options.v2?.budgets) assertGraphBudget(run.options.v2.budgets, estimateGraph(run.options.v2.budgets, next));
      run.tasks = next.sort((a, b) => a.id.localeCompare(b.id));
      // Full graph integrity re-check on the merged shape (cycles, unknown deps, contract peers).
      void validatePlan(run.objective, next.map(t => ({
        id: t.id, title: t.title, instruction: t.instruction, dependsOn: [...(t.dependsOn ?? [])],
        role: t.role, priority: t.priority, review: t.review, maxAttempts: t.maxAttempts,
        contract: t.contract, verification: t.verification, patch: t.patch,
      })) as TaskSpec[]);
      return run;
    });
  }

  async run(id: string, externalSignal?: AbortSignal): Promise<RunRecord> {
    if (this.active.has(id)) throw new SynapseError("Run is already executing");
    const unlock=await this.store.lockExecution(id);
    try { return await this.runLocked(id,externalSignal); } finally { await unlock(); }
  }
  private async runLocked(id: string, externalSignal?: AbortSignal): Promise<RunRecord> {
    if (this.active.has(id)) throw new SynapseError("Run is already executing");
    const initial = await this.get(id);
    const experimental = await new ExperimentStore(this.store).isRegistered(id);
    if (this.active.has(id)) throw new SynapseError("Run is already executing");
    if (initial.status === "completed") return initial;
    // Every task already has a final outcome: replaying would only duplicate events and hooks.
    if (initial.status === "failed" && initial.tasks.every(t => terminal.has(t.status))) return initial;
    assertSessionBudget(sessionEnvelope(initial.tasks), initial.options.sessionBudget);
    if (initial.options.v2?.budgets) assertGraphBudget(initial.options.v2.budgets, estimateGraph(initial.options.v2.budgets, initial.tasks));
    if (initial.status === "cancelled") throw new SynapseError("Cancelled runs cannot restart");
    if (this.exclusiveRunId || (experimental && this.reservations.size > 0)) {
      void this.store.logger?.log("warn", "run.isolation_refused", {runId:id, experimental});
      throw new SynapseError("Experiment isolation: wait for the other graph to finish; no agent started");
    }
    const slots = Math.min(initial.options.concurrency, topology(initial).maxIndependentTasks);
    if (!Number.isInteger(slots) || slots < 1 || slots > this.slotLimit) throw new SynapseError("Invalid resource reservation");
    if (this.resourceStatus().available < slots) {
      void this.store.logger?.log("warn", "run.capacity_refused", {runId:id, requestedSlots:slots, availableSlots:this.resourceStatus().available});
      throw new SynapseError("Runtime capacity exhausted; execute later or explicitly plan a smaller graph");
    }
    // No await between admission and reservation; concurrent calls in this engine cannot oversubscribe.
    this.reservations.set(id, slots);
    if (experimental) this.exclusiveRunId = id;
    void this.store.logger?.log("info", "run.capacity_reserved", {runId:id, reservedSlots:slots, totalReserved:this.resourceStatus().reserved, experimental});
    const controller = new AbortController();
    const abort = () => controller.abort();
    externalSignal?.addEventListener("abort", abort, { once: true });
    if (externalSignal?.aborted) controller.abort();
    this.active.set(id, controller);
    const running = new Map<string, Promise<{ id: string; error?: unknown }>>();
    const reap = async () => {
      const finished = await Promise.race(running.values());
      running.delete(finished.id);
      if (finished.error !== undefined) throw finished.error;
    };
    try {
      await this.store.update(id, run => {
        if (run!.status === "cancelled") throw new SynapseError("Cancelled runs cannot restart");
        // Crash recovery: running/review means an orphaned previous execution.
        for (const task of run!.tasks) {
          if (task.status === "running" || task.status === "review") {
            this.releaseInterrupted(task);
            event(run!, "task.recovered", "Reset orphaned task after interruption", task.id);
          }
        }
        if (run!.status === "completed") return;
        run!.status = "running";
        event(run!, "run.started", "Execution started");
      });
      while (!controller.signal.aborted) {
        const state = await this.get(id);
        if (state.status === "cancelled" || state.status === "completed") break;
        const failed = new Set(state.tasks.filter(t => t.status === "failed" || t.status === "blocked").map(t => t.id));
        const blocked = state.tasks.filter(t => t.status === "pending" && t.dependsOn.some(dep => failed.has(dep)));
        if (blocked.length) {
          await this.store.update(id, run => {
            if (run.status === "cancelled" || controller.signal.aborted) return;
            for (const spec of blocked) {
              const task = run!.tasks.find(t => t.id === spec.id);
              if (task?.status !== "pending") continue; // merged by reorganize() since the snapshot
              task.status = "blocked";
              event(run!, "task.blocked", "Dependency failed", task.id);
            }
          });
          continue;
        }
        const completed = new Set(state.tasks.filter(t => t.status === "completed").map(t => t.id));
        const ready = state.tasks.filter(t => t.status === "pending" && !running.has(t.id) && t.dependsOn.every(dep => completed.has(dep)))
          .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))
          .slice(0, Math.max(0, state.options.concurrency - running.size));
        if (!ready.length) {
          if (running.size) { await reap(); continue; }
          await this.store.update(id, run => {
            if (run.status === "cancelled" || controller.signal.aborted) return;
            run!.status = run!.tasks.every(t => t.status === "completed") ? "completed" : "failed";
            event(run!, "run.finished", `Finished with status ${run!.status}`);
          });
          break;
        }
        // v2 routing: computed BEFORE dispatch; absent options.v2 => no trace, v1 identical.
        const routingTraces = new Map<string, RouteTrace>();
        const routeMode = initial.options.v2 && (initial.options.v2.routing ?? this.routing?.mode);
        if (routeMode && routeMode !== "disabled" && this.routing && this.routing.mode !== "disabled") {
          for (const entry of ready) {
            // Route the attempt about to start, from live state: `initial` predates retries and merges.
            const decision = await route({ ...entry, attempts: entry.attempts + 1 }, analyzeTask(entry), this.routing.registry, { mode: routeMode, allowedAgents: this.routing.allowedAgents, maxEscalations: this.routing.maxEscalations });
            if (["route", "escalate", "recommend"].includes(decision.action)) routingTraces.set(entry.id, toTrace(decision));
            void this.store.logger?.log("info", "routing.decision", { runId: id, taskId: entry.id, mode: decision.mode, action: decision.action, profileId: decision.profileId, provenance: decision.provenance, reason: decision.reason.slice(0, 200) });
          }
        }
        const startedTasks: { id: string; attempt: number; previous?: PreviousAttempt; profileId?: string }[] = [];
        await this.store.update(id, run => {
          if (run!.status === "cancelled" || controller.signal.aborted) return;
          for (const entry of ready) {
            const task = run!.tasks.find(t => t.id === entry.id);
            if (task?.status !== "pending") continue; // merged by reorganize() since the snapshot
            // Keep the feedback a retry must address before clearing the previous outcome.
            const previous = task.attempts > 0 ? { error: task.error, review: task.reviewResult, result: task.result } : undefined;
            task.attempts++;
            task.verificationEvidence = undefined;
            task.failureSource = undefined;
            task.error = undefined;
            task.result = undefined;
            task.reviewResult = undefined;
            task.workerSession = undefined;
            task.reviewerSession = undefined;
            if (task.contract) task.contractEvidence = { attempt: task.attempts, sentTo: [], receivedFrom: [] };
            const trace = routingTraces.get(entry.id);
            startedTasks.push({ id: task.id, attempt: task.attempts, previous, ...(trace?.agentApplied && trace.profileId ? { profileId: trace.profileId } : {}) });
            task.routing = trace;
            task.verificationOutcome = undefined;
            task.status = "running";
            task.startedAt = new Date().toISOString();
            task.endedAt = undefined;
            event(run!, "task.started", `Attempt ${task.attempts}`, task.id);
            if (trace) event(run!, "routing.decision", `${trace.action} -> ${trace.profileId ?? "none"}: ${trace.reason}`, task.id);
          }
        });
        if (controller.signal.aborted || (await this.get(id)).status === "cancelled") break;
        for (const task of startedTasks) {
          const work = this.doTask(id, task.id, controller.signal, task.previous)
            .then(async () => {
              if (!task.profileId) return;
              try { await this.observeRouted(id, task.id, task.attempt, task.profileId, controller.signal); }
              catch { void this.store.logger?.log("warn", "routing.observation_error", { runId: id, taskId: task.id }); }
            })
            .then(() => ({ id: task.id }), error => ({ id: task.id, error }));
          running.set(task.id, work);
        }
        if (running.size) await reap();
      }
      await Promise.allSettled(running.values());
      if (controller.signal.aborted) await this.resetInterrupted(id);
      const result = await this.get(id);
      if ((result.status === "completed" || result.status === "failed") && this.finishedHook) {
        try { await this.finishedHook(result); }
        catch (error) {
          await this.store.update(id, state => {
            event(state!, "evolution.error", `Evolution monitoring failed: ${String(error).slice(0, 800)}`);
          });
        }
      }
      return this.get(id);
    } catch (error) {
      controller.abort();
      throw error;
    } finally {
      await Promise.allSettled(running.values());
      externalSignal?.removeEventListener("abort", abort);
      try { if (controller.signal.aborted) await this.resetInterrupted(id); }
      finally {
        this.active.delete(id); this.reservations.delete(id);
        if (this.exclusiveRunId === id) this.exclusiveRunId = undefined;
        void this.store.logger?.log("info", "run.capacity_released", {runId:id, totalReserved:this.resourceStatus().reserved});
      }
    }
  }

  private releaseInterrupted(task: TaskRecord) {
    task.status = task.attempts < task.maxAttempts ? "pending" : "failed";
    if (task.status !== "failed") return;
    task.error = "Interrupted with no attempts remaining";
    task.endedAt = new Date().toISOString();
  }

  /** Feed routing reliability from finished attempts. Provider outages say nothing about the profile. */
  private async observeRouted(id: string, taskId: string, attempt: number, profileId: string, signal: AbortSignal) {
    if (!this.routing || signal.aborted) return;
    const task = (await this.get(id)).tasks.find(t => t.id === taskId);
    if (!task || task.attempts !== attempt || task.failureSource || !["completed", "failed", "pending"].includes(task.status)) return;
    const wallMs = task.startedAt && task.endedAt ? Date.parse(task.endedAt) - Date.parse(task.startedAt) : NaN;
    await this.routing.registry.recordObservation(profileId, { success: task.status === "completed", ...(wallMs >= 0 ? { wallMs } : {}) });
  }

  private async resetInterrupted(id: string) {
    await this.store.update(id, run => {
      if (run.status !== "running") return;
      run.status = "planned";
      for (const task of run.tasks) {
        if (task.status === "running" || task.status === "review") this.releaseInterrupted(task);
      }
      event(run, "run.interrupted", "Execution interrupted; remaining work can be resumed");
    });
  }

  async stop(id: string): Promise<RunRecord> {
    // A different engine cannot safely interrupt sessions it does not own.
    if(this.active.has(id))return this.stopOwned(id);
    const unlock=await this.store.lockExecution(id);
    try { return await this.stopOwned(id); } finally { await unlock(); }
  }
  private async stopOwned(id: string): Promise<RunRecord> {
    this.active.get(id)?.abort();
    await this.store.update(id, run => {
      if (run.status === "completed" || run.status === "failed" || run.status === "cancelled") return; // a recorded outcome is final
      run!.status = "cancelled";
      for (const task of run!.tasks) if (!terminal.has(task.status)) task.status = "cancelled";
      event(run!, "run.cancelled", "Stopped by coordinator");
    });
    const sessions = [...this.sessions].filter(([, identity]) => identity.runId === id);
    await Promise.allSettled(sessions.map(async ([sessionID]) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try { await Promise.race([Promise.resolve().then(() => this.adapter.cancel?.(sessionID)), new Promise<void>(resolve => {timer=setTimeout(resolve, 1500);})]); }
      finally {if(timer)clearTimeout(timer);}
    }));
    return this.get(id);
  }
}
