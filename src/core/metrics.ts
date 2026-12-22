import { topology } from "./topology.ts";
import { outcomeFor, type VerificationOutcome } from "./verification.ts";
import type { RunRecord } from "./types.ts";

/**
 * Efficiency metrics computed from a finished run. Unknown data stays null:
 * no metric is ever fabricated, and each one carries its provenance.
 */
export interface Metric {
  name: string;
  value: number | null;
  denominator?: number;
  provenance: "observed" | "estimate" | "unavailable";
  note?: string;
}

export interface RunMetricsInput {
  run: RunRecord;
  usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number; provenance: "observed" | "estimate" | "unavailable" };
  memoryReuse?: number;                 // 0..1 when telemetry exists
  budgetCompliant?: boolean | null;     // budget manager report, when declared
}

export function efficiencyMetrics(input: RunMetricsInput): Metric[] {
  const { run } = input;
  const tasks = run.tasks;
  const outcomes = tasks.map(outcomeFor);
  const done = outcomes.filter(o => o.status === "verified" || o.status === "partially_verified" || o.status === "done");
  const verified = outcomes.filter(o => o.status === "verified" || o.status === "partially_verified");
  const failed = outcomes.filter(o => o.status === "failed");
  const started = run.events.find(e => e.type === "run.started");
  const finished = run.events.find(e => e.type === "run.finished");
  const wallMs = started && finished ? Math.max(0, Date.parse(finished.at) - Date.parse(started.at)) : undefined;

  const m: Metric[] = [];
  m.push({ name: "verified_success_rate", value: tasks.length ? verified.length / tasks.length : null, denominator: tasks.length, provenance: tasks.length ? "observed" : "unavailable" });
  m.push({ name: "task_completion_rate", value: tasks.length ? tasks.filter(t => t.status === "completed").length / tasks.length : null, denominator: tasks.length, provenance: tasks.length ? "observed" : "unavailable" });
  m.push({ name: "failure_rate", value: tasks.length ? failed.length / tasks.length : null, denominator: tasks.length, provenance: tasks.length ? "observed" : "unavailable" });
  const firstAttempt = tasks.filter(t => t.attempts === 1 && t.status === "completed");
  const completed = tasks.filter(t => t.status === "completed");
  m.push({ name: "first_attempt_success_rate", value: completed.length ? firstAttempt.length / completed.length : null, denominator: completed.length, provenance: completed.length ? "observed" : "unavailable" });
  const reviews = run.events.filter(e => e.type === "task.review").length;
  const rejections = run.events.filter(e => e.type === "task.review_rejected").length;
  m.push({ name: "review_rejection_rate", value: reviews ? rejections / reviews : null, denominator: reviews, provenance: reviews ? "observed" : "unavailable" });
  const extraAttempts = tasks.reduce((n, t) => n + Math.max(0, (t.attempts ?? 0) - 1), 0); // never-started tasks are not negative retries
  m.push({ name: "retry_overhead", value: tasks.length ? extraAttempts / tasks.length : null, denominator: tasks.length, provenance: "observed", note: "extra starts per task" });
  const routingEvents = run.events.filter(e => e.type === "routing.decision");
  const escalations = routingEvents.filter(e => e.detail.startsWith("escalate")).length;
  m.push({ name: "model_escalation_rate", value: routingEvents.length ? escalations / routingEvents.length : null, denominator: routingEvents.length, provenance: routingEvents.length ? "observed" : "unavailable" });
  const width = tasks.length ? topology(run).maxIndependentTasks : 0;
  m.push({ name: "parallelization_headroom", value: tasks.length ? Math.min(width / tasks.length, 1) : null, denominator: tasks.length, provenance: "estimate", note: "structural width over task count — an opportunity bound, not achieved parallelism" });
  const tokens = (input.usage?.inputTokens ?? 0) + (input.usage?.outputTokens ?? 0);
  const tokensKnown = input.usage?.provenance !== "unavailable" && (input.usage?.inputTokens !== undefined || input.usage?.outputTokens !== undefined);
  m.push({ name: "tokens_per_successful_task", value: tokensKnown && done.length ? tokens / done.length : null, denominator: done.length, provenance: tokensKnown ? input.usage!.provenance === "estimate" ? "estimate" : "observed" : "unavailable" });
  m.push({ name: "cost_per_successful_task", value: input.usage?.costUsd !== undefined && done.length ? input.usage.costUsd / done.length : null, denominator: done.length, provenance: input.usage?.costUsd !== undefined ? input.usage.provenance === "estimate" ? "estimate" : "observed" : "unavailable", note: "reported usage, not a bill" });
  m.push({ name: "wall_time_ms_per_successful_task", value: wallMs !== undefined && done.length ? Math.round(wallMs / done.length) : null, denominator: done.length, provenance: wallMs !== undefined ? "observed" : "unavailable" });
  m.push({ name: "context_duplication_ratio", value: null, provenance: "unavailable", note: "requires per-session input telemetry; reported null until the host exposes it" });
  m.push({ name: "memory_reuse_rate", value: input.memoryReuse ?? null, provenance: input.memoryReuse !== undefined ? "observed" : "unavailable" });
  if (input.budgetCompliant !== undefined) m.push({ name: "budget_compliance", value: input.budgetCompliant === null ? null : input.budgetCompliant ? 1 : 0, provenance: "observed", note: input.budgetCompliant === null ? "incomplete accounting" : undefined });
  return m;
}

/** Optional composite — refused without explicit positive weights. */
export function compositeScore(metrics: Metric[], weights: Partial<Record<string, number>>): Metric {
  const names = new Set(metrics.map(x => x.name));
  const entries = Object.entries(weights ?? {}).filter(([k, v]) => names.has(k) && (v ?? 0) > 0) as [string, number][];
  if (!entries.length) return { name: "efficiency_score", value: null, provenance: "unavailable", note: "refused: composite needs explicit positive weights over existing metrics" };
  let sum = 0, total = 0, anyNull = false;
  for (const [name, weight] of entries as [string, number][]) {
    const metric = metrics.find(x => x.name === name)!;
    total += weight;
    if (metric.value === null) { anyNull = true; continue; }
    sum += weight * metric.value;
  }
  const value = anyNull ? null : Number((sum / total).toFixed(4));
  return { name: "efficiency_score", value, provenance: anyNull ? "unavailable" : "estimate", note: "weighted average of the listed metrics; null when any weighted metric is unknown" };
}

export type { VerificationOutcome };
