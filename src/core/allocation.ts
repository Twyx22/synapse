import { mergeCandidates, type TaskIn, type TaskSignals } from "./advisor.ts";

export interface AllocationLimits {
  maxAgents?: number;              // hard cap of worker sessions the user allows
  maxConcurrency?: number;         // graph slots limit (admission enforces the real cap)
  sessionBudget?: number;          // total session envelope shared across agents
  reviewRequiredIds?: string[];    // tasks whose review cannot be removed
}

export interface AgentAllocation {
  taskId: string;
  agentCount: number;              // sessions this task may occupy (worker + optional reviewer)
  role: string;                    // specialization carried from the task spec
  autonomy: "supervised" | "independent";  // supervised = mandatory review
  budgetShare: number;             // proportional share of sessionBudget (integer, floor; remainder unused)
  verification: TaskSignals["verification"];
  provenance: "estimate";
}

export interface AllocationWarning {
  kind: "idle_agents" | "artificial_fragmentation" | "redundant_tasks" | "budget_starvation";
  detail: string;
  reason: string;
  provenance: "estimate";
}

export interface AllocationPlan {
  agents: AgentAllocation[];
  mergeCandidates: string[][];
  warnings: AllocationWarning[];
  totalAgents: number;
  provenance: "estimate";
}

export function allocate(tasks: TaskIn[], signals: TaskSignals[], limits: AllocationLimits = {}): AllocationPlan {
  const byId = new Map(signals.map(s => [s.id, s]));
  const independent = new Set(tasks.filter(t => !t.dependsOn?.length).map(t => t.id));
  const reviewedProtection = new Set(limits.reviewRequiredIds ?? []);
  const redundancies = mergeCandidates(tasks);

  // One worker per task + a reviewer slot when review is mandatory (spec default true).
  const agents: AgentAllocation[] = tasks.map(t => {
    const sig = byId.get(t.id);
    const mandatory = (t.review ?? true) || reviewedProtection.has(t.id);
    return {
      taskId: t.id,
      agentCount: mandatory ? 2 : 1,
      role: t.role?.trim() || sig?.skills[0] || "engineer",
      autonomy: mandatory ? "supervised" : "independent",
      budgetShare: 0,
      verification: sig?.verification ?? "review",
      provenance: "estimate",
    };
  });

  const totalAgents = agents.reduce((n, a) => n + a.agentCount, 0);
  const warnings: AllocationWarning[] = [];

  const idleSlots = limits.maxConcurrency !== undefined && independent.size < limits.maxConcurrency
    && tasks.every(t => (t.dependsOn?.length ?? 0) > 0 || true)
    ? Math.max(0, limits.maxConcurrency - Math.max(independent.size, 1)) : 0;
  if (idleSlots >= 2) warnings.push({
    kind: "idle_agents",
    detail: `concurrency ${limits.maxConcurrency} but only ${Math.max(independent.size, 1)} launchable roots`,
    reason: "reduce concurrency to the launchable width; extra slots admit nothing (estimate)",
    provenance: "estimate",
  });

  const trivialSiblings = new Map<string, number>();
  for (const t of tasks) {
    const sig = byId.get(t.id);
    const key = `${(t.dependsOn ?? []).join(",")}`;
    if (sig && ["trivial", "simple"].includes(sig.complexity)) trivialSiblings.set(key, (trivialSiblings.get(key) ?? 0) + 1);
  }
  for (const [deps, count] of trivialSiblings) if (count >= 4) warnings.push({
    kind: "artificial_fragmentation",
    detail: `${count} small tasks sharing the dependencies [${deps}]`,
    reason: "consider merging small siblings into one task; fragmentation multiplies setup overhead (estimate)",
    provenance: "estimate",
  });

  if (redundancies.length) warnings.push({
    kind: "redundant_tasks",
    detail: redundancies.map(g => g.join("+")).join("; "),
    reason: "identical titles with identical dependencies are duplicate investigations — merge before launch (estimate)",
    provenance: "estimate",
  });

  if (limits.sessionBudget !== undefined) {
    const share = Math.floor(limits.sessionBudget / Math.max(totalAgents, 1));
    if (share < 1) warnings.push({
      kind: "budget_starvation",
      detail: `sessionBudget ${limits.sessionBudget} for ${totalAgents} sessions`,
      reason: "budget admits fewer sessions than the graph needs; reduce agents or raise the budget explicitly (estimate)",
      provenance: "estimate",
    });
    // Shares are distributed across SESSIONS (workers+reviewers), not task entries.
    let remainder = limits.sessionBudget - share * Math.max(totalAgents, 1);
    for (const a of agents) {
      const extra = Math.min(a.agentCount, remainder);
      remainder -= extra;
      a.budgetShare = share * a.agentCount + extra;
    }
  }

  if (limits.maxAgents !== undefined && totalAgents > limits.maxAgents) warnings.push({
    kind: "budget_starvation",
    detail: `plan requires ${totalAgents} sessions (workers+reviewers) > maxAgents ${limits.maxAgents}`,
    reason: "drop reviews from optional tasks or raise maxAgents explicitly (estimate)",
    provenance: "estimate",
  });

  return { agents, mergeCandidates: redundancies, warnings, totalAgents, provenance: "estimate" };
}
