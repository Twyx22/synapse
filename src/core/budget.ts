import type { TaskRecord } from "./types.ts";

/** Budgets declared by the user; never inferred. Every limit is explicit. */
export interface BudgetSpec {
  maxSessions?: number;
  maxAgents?: number;
  maxAttemptsTotal?: number;
  wallTimeSeconds?: number;
  maxEstimatedTokens?: number;
  maxEstimatedCostUsd?: number;
}
export interface HierarchicalBudgets {
  graph?: BudgetSpec;
  task?: BudgetSpec;
  attempt?: BudgetSpec;
}

export type UsageProvenance = "observed" | "unavailable" | "estimate";

export interface UsageReading {
  sessions?: number;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  cacheReadTokens?: number;
  costUsd?: number;
  sourcesCovered: number;
  provenance: UsageProvenance;
  note?: string;
}

export interface BudgetReservation {
  sessionsEstimate: number;
  agentsEstimate: number;
  attemptsCeiling: number;
  tokensEstimate?: number;
  costEstimateUsd?: number;
  provenance: "estimate";
  note: string;
}

export interface BudgetReport {
  limits?: BudgetSpec;
  reservation?: BudgetReservation;
  observed?: UsageReading;
  compliant: boolean | null;   // null = cannot decide (incomplete accounting) — zero is never "free"
  warnings: string[];
}

export const ENVELOPE_PER_TASK = (review: boolean) => (review ? 2 : 1); // mirror of lean.sessionEnvelope

export function estimateGraph(budgets: HierarchicalBudgets, tasks: Pick<TaskRecord, "review" | "maxAttempts" | "toolProfile" | "verification">[]): BudgetReservation {
  const sessionsEstimate = tasks.reduce((n, t) => n + ENVELOPE_PER_TASK(t.review ?? true), 0);
  const agentsEstimate = tasks.filter(t => t.review !== false).length;
  const attemptsCeiling = tasks.reduce((n, t) => n + (t.maxAttempts ?? 2), 0);
  const note = "admission estimate from declared plan shape, not from measured usage";
  const reservation: BudgetReservation = { sessionsEstimate, agentsEstimate, attemptsCeiling, provenance: "estimate", note };
  const est = budgets.graph;
  if (est?.maxEstimatedTokens !== undefined && sessionsEstimate > 0) {
    reservation.tokensEstimate = Math.floor(est.maxEstimatedTokens / sessionsEstimate) * sessionsEstimate;
  }
  return reservation;
}

/** Admission gate: refuses BEFORE anything runs. Pure, no side effects. */
export function assertGraphBudget(budgets: HierarchicalBudgets, estimate: BudgetReservation): void {
  const limits = budgets.graph;
  if (!limits) return;
  const refuse = (msg: string): never => { throw new Error(`Budget gate: ${msg}`); };
  if (limits.maxSessions !== undefined && estimate.sessionsEstimate > limits.maxSessions)
    refuse(`plan needs ~${estimate.sessionsEstimate} sessions (estimate from envelope) but maxSessions=${limits.maxSessions}`);
  if (limits.maxAgents !== undefined && estimate.agentsEstimate > limits.maxAgents)
    refuse(`plan reviews ${estimate.agentsEstimate} tasks but maxAgents=${limits.maxAgents}`);
  if (limits.maxAttemptsTotal !== undefined && estimate.attemptsCeiling > limits.maxAttemptsTotal)
    refuse(`attempt ceiling ${estimate.attemptsCeiling} exceeds maxAttemptsTotal=${limits.maxAttemptsTotal}`);
}

/** Reconcile after the run: observed usage beats estimates; missing data stays missing. */
export function reconcile(budgets: HierarchicalBudgets, estimate: BudgetReservation, observed: UsageReading): BudgetReport {
  const limits = budgets.graph;
  const warnings: string[] = [];
  if (observed.provenance === "unavailable") {
    warnings.push("no usage reading: compliance unknown — zero is never treated as free (observed=unavailable)");
  } else if (observed.provenance === "estimate") {
    warnings.push(`partial accounting only (${observed.note ?? "no per-category coverage"}): totals may undercount`);
  }
  let compliant: boolean | null = null;
  if (limits) {
    const checks: (boolean | null)[] = [];
    if (limits.maxSessions !== undefined) checks.push(observed.sessions === undefined ? null : observed.sessions <= limits.maxSessions);
    if (limits.maxEstimatedTokens !== undefined) {
      const tok = (observed.inputTokens ?? 0) + (observed.outputTokens ?? 0) + (observed.reasoningTokens ?? 0);
      checks.push(observed.inputTokens === undefined && observed.outputTokens === undefined ? null : tok <= limits.maxEstimatedTokens);
      if (tok > limits.maxEstimatedTokens && (observed.inputTokens !== undefined || observed.outputTokens !== undefined))
        warnings.push(`observed ${tok} tokens exceed maxEstimatedTokens=${limits.maxEstimatedTokens}`);
    }
    if (limits.maxEstimatedCostUsd !== undefined)
      checks.push(observed.costUsd === undefined ? null : observed.costUsd <= limits.maxEstimatedCostUsd);
    const decided = checks.filter(c => c !== null) as boolean[];
    compliant = decided.length === 0 ? null : decided.every(Boolean);
    if (limits.maxEstimatedTokens !== undefined && estimate.tokensEstimate !== undefined && estimate.tokensEstimate !== limits.maxEstimatedTokens)
      warnings.push("token estimate is a coarse reservation, not a measurement");
  }
  return { limits, reservation: estimate, observed, compliant, warnings };
}
