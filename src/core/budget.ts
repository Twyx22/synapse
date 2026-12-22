import { SynapseError, type RunRecord, type TaskRecord } from "./types.ts";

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
  wallSeconds?: number;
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

const BUDGET_KEYS: Record<keyof BudgetSpec, "integer" | "number"> = { maxSessions: "integer", maxAgents: "integer", maxAttemptsTotal: "integer", wallTimeSeconds: "integer", maxEstimatedTokens: "integer", maxEstimatedCostUsd: "number" };
/** A limit that is misspelled, mistyped or unsupported must be refused, not silently ignored. */
export function assertBudgets(budgets: HierarchicalBudgets): void {
  if (!budgets || typeof budgets !== "object" || Array.isArray(budgets) || Object.keys(budgets).some(k => k !== "graph")) throw new SynapseError("Only graph-level budgets are supported: {graph:{...}}");
  if (budgets.graph === undefined) return;
  if (!budgets.graph || typeof budgets.graph !== "object" || Array.isArray(budgets.graph)) throw new SynapseError("Invalid graph budget");
  for (const [key, value] of Object.entries(budgets.graph)) {
    if (!Object.hasOwn(BUDGET_KEYS, key)) throw new SynapseError(`Unknown graph budget: ${key}`);
    if (value === undefined) continue;
    const integer = BUDGET_KEYS[key as keyof BudgetSpec] === "integer";
    if (typeof value !== "number" || !Number.isFinite(value) || (integer ? !Number.isSafeInteger(value) || value < 1 : value < 0)) throw new SynapseError(`Invalid graph budget ${key}`);
  }
}

/** Single-pass estimate: one worker plus one reviewer. The worst case with retries is lean.sessionEnvelope (sessionBudget). */
export const ENVELOPE_PER_TASK = (review: boolean) => (review ? 2 : 1);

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
  const refuse = (msg: string): never => { throw new SynapseError(`Budget gate: ${msg}`); };
  if (limits.maxSessions !== undefined && estimate.sessionsEstimate > limits.maxSessions)
    refuse(`plan needs ~${estimate.sessionsEstimate} sessions (estimate from envelope) but maxSessions=${limits.maxSessions}`);
  if (limits.maxAgents !== undefined && estimate.agentsEstimate > limits.maxAgents)
    refuse(`plan reviews ${estimate.agentsEstimate} tasks but maxAgents=${limits.maxAgents}`);
  if (limits.maxAttemptsTotal !== undefined && estimate.attemptsCeiling > limits.maxAttemptsTotal)
    refuse(`attempt ceiling ${estimate.attemptsCeiling} exceeds maxAttemptsTotal=${limits.maxAttemptsTotal}`);
}

type LedgerSummary = Awaited<ReturnType<import("./ledger.ts").CostLedger["summary"]>>;
/** Turn retained session accounting into a reading; anything incomplete is labelled a partial estimate. */
export function observedUsage(run: RunRecord, summary: LedgerSummary): UsageReading {
  const { metrics, sessions } = summary.total, ledger = summary.ledger;
  const started = run.events.find(e => e.type === "run.started"), finished = run.events.filter(e => e.type === "run.finished").at(-1);
  const wall = started && finished ? (Date.parse(finished.at) - Date.parse(started.at)) / 1000 : NaN;
  const wallSeconds = wall >= 0 ? { wallSeconds: wall } : {};
  if (!sessions) return { ...wallSeconds, sourcesCovered: 0, provenance: "unavailable" };
  const fields = { inputTokens: metrics.inputTokens, outputTokens: metrics.outputTokens, reasoningTokens: metrics.reasoningTokens, cacheReadTokens: metrics.cacheReadTokens, costUsd: metrics.reportedCostUsd };
  const values = Object.fromEntries(Object.entries(fields).flatMap(([k, m]) => m.observed === null ? [] : [[k, m.observed]]));
  const complete = !ledger.invalidRecords && !ledger.unavailable && !ledger.retainedWriteErrors && !ledger.unfinished
    && sessions >= run.tasks.reduce((n, t) => n + t.attempts, 0)
    && Object.values(fields).every(m => m.observed === null || m.completeForRetainedSessions);
  return { sessions, ...values, ...wallSeconds, sourcesCovered: summary.total.aggregateSnapshots, provenance: complete ? "observed" : "estimate", ...(complete ? {} : { note: "incomplete session coverage" }) };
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
    // Partial accounting is a lower bound: it can prove an overrun, never compliance.
    const within = (value: number | undefined, limit: number, complete = true): boolean | null =>
      value === undefined ? null : value > limit ? false : complete && observed.provenance === "observed" ? true : null;
    if (limits.maxSessions !== undefined) checks.push(within(observed.sessions, limits.maxSessions));
    if (limits.wallTimeSeconds !== undefined) checks.push(observed.wallSeconds === undefined ? null : observed.wallSeconds <= limits.wallTimeSeconds);
    if (limits.maxEstimatedTokens !== undefined) {
      const tok = (observed.inputTokens ?? 0) + (observed.outputTokens ?? 0) + (observed.reasoningTokens ?? 0);
      checks.push(within(observed.inputTokens === undefined && observed.outputTokens === undefined ? undefined : tok, limits.maxEstimatedTokens, observed.inputTokens !== undefined && observed.outputTokens !== undefined));
      if (tok > limits.maxEstimatedTokens && (observed.inputTokens !== undefined || observed.outputTokens !== undefined))
        warnings.push(`observed ${tok} tokens exceed maxEstimatedTokens=${limits.maxEstimatedTokens}`);
    }
    if (limits.maxEstimatedCostUsd !== undefined)
      checks.push(within(observed.costUsd, limits.maxEstimatedCostUsd));
    compliant = checks.includes(false) ? false : checks.length > 0 && checks.every(c => c === true) ? true : null;
    if (limits.maxEstimatedTokens !== undefined && estimate.tokensEstimate !== undefined && estimate.tokensEstimate !== limits.maxEstimatedTokens)
      warnings.push("token estimate is a coarse reservation, not a measurement");
  }
  return { limits, reservation: estimate, observed, compliant, warnings };
}
