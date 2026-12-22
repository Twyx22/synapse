import type { TaskRecord } from "./types.ts";
import type { TaskSignals } from "./advisor.ts";
import { MIN_SAMPLES, reliabilityOf, type ModelRegistry } from "./registry.ts";
import { SynapseError } from "./types.ts";

export type RouteMode = "disabled" | "advisory" | "adaptive" | "quality-first" | "economy-first";
export const ROUTE_MODES: RouteMode[] = ["disabled", "advisory", "adaptive", "quality-first", "economy-first"];

export interface RoutingConstraints {
  mode: RouteMode;
  allowedAgents: string[];      // user allowlist; a profile outside it is never routed
  maxEscalations?: number;      // per task, default 1
  userPinnedAgent?: string;     // explicit user choice always wins
}

export interface RouteDecision {
  mode: RouteMode;
  profileId: string | null;
  agent: string | null;         // agent switch applied by the adapter, or null
  action: "none" | "recommend" | "route" | "escalate" | "unknown";
  reason: string;
  provenance: "estimate" | "declared" | "observed";
}

const TIER_RANK = { economy: 0, standard: 1, reasoning: 2 } as const;
const COMPLEXITY_RANK = { trivial: 0, simple: 1, moderate: 2, complex: 3 } as const;
const UNCERTAINTY_RANK = { low: 0, medium: 1, high: 2 } as const;

function eligible(signals: TaskSignals, profile: { useFor: { maxComplexity?: keyof typeof COMPLEXITY_RANK; maxUncertainty?: keyof typeof UNCERTAINTY_RANK; needsDeterministicOnly?: boolean } }): boolean {
  const u = profile.useFor;
  if (u.maxComplexity !== undefined && COMPLEXITY_RANK[signals.complexity] > COMPLEXITY_RANK[u.maxComplexity]) return false;
  if (u.maxUncertainty !== undefined && UNCERTAINTY_RANK[signals.uncertainty] > UNCERTAINTY_RANK[u.maxUncertainty]) return false;
  if (u.needsDeterministicOnly && signals.verification !== "deterministic") return false;
  return true;
}

/**
 * Selects a routing decision BEFORE a session spawns.
 * - In `disabled` mode nothing changes (v1 behavior, golden invariant).
 * - In `advisory` mode only a recommendation is produced, execution never changes.
 * - In `adaptive`/`economy-first`/`quality-first` an agent switch may be applied,
 *   only within the user allowlist. Escalation on retry never raises the cost
 *   tier more than `maxEscalations`, and reliability is consulted only with
 *   `MIN_SAMPLES` observations — otherwise the answer stays "unknown".
 */
export async function route(task: Pick<TaskRecord, "id" | "attempts" | "review">, signals: TaskSignals, registry: ModelRegistry, constraints: RoutingConstraints): Promise<RouteDecision> {
  const base = { mode: constraints.mode, profileId: null as string | null, agent: constraints.userPinnedAgent ?? null, provenance: "estimate" as RouteDecision["provenance"] };
  if (constraints.mode === "disabled") return { ...base, agent: null, action: "none", reason: "routing disabled: v1 behavior preserved" };
  if (constraints.userPinnedAgent) return { ...base, action: "none", reason: `user pinned agent ${constraints.userPinnedAgent} — routing never overrides it` };

  let profiles: Awaited<ReturnType<ModelRegistry["list"]>>;
  return (async (): Promise<RouteDecision> => {
    profiles = await registry.list();
    const allowed = profiles.filter(p => constraints.allowedAgents.includes(p.agent));
    const fitting = allowed.filter(p => eligible(signals, p));
    const pool = fitting.length ? fitting : allowed;
    if (!pool.length) return { ...base, action: "unknown", reason: "no registry profile is in the user allowlist — nothing to route to" };

    const withReliability = pool.map(p => ({ p, reliability: reliabilityOf(p) }));
    const measured = withReliability.filter(x => x.reliability.provenance === "observed");
    const sortKey = (x: { p: (typeof pool)[number]; reliability: { provenance: string } }) =>
      constraints.mode === "economy-first" ? TIER_RANK[x.p.tier] : -TIER_RANK[x.p.tier];
    // Prefer measured candidates only when at least one reaches MIN_SAMPLES; never fabricate a score.
    const ranked = [...(measured.length ? withReliability.filter(x => measured.includes(x)) : withReliability)].sort((a, b) => sortKey(a) - sortKey(b));
    const chosen = ranked[0];
    const relNote = measured.length
      ? `reliability ${chosen.reliability.value?.toFixed(2)} over ${chosen.reliability.attempts} attempts (observed)`
      : `reliability unknown below ${MIN_SAMPLES} samples — ranking by declared tier (estimate)`;
    const attempt = task.attempts ?? 0;

    if (constraints.mode === "advisory") {
      return { ...base, profileId: chosen.p.id, agent: null, action: "recommend", provenance: measured.length ? "observed" : "estimate", reason: `recommend profile ${chosen.p.id}: ${relNote} (advisory: execution unchanged)` };
    }
    if (attempt > 1 && (constraints.maxEscalations ?? 1) < attempt - 1) {
      return { ...base, profileId: chosen.p.id, agent: chosen.p.agent, action: "route", provenance: measured.length ? "observed" : "estimate", reason: `attempt ${attempt} reuses tier without escalation (maxEscalations=${constraints.maxEscalations ?? 1}); ${relNote}` };
    }
    if (attempt > 1 && (constraints.maxEscalations ?? 1) >= attempt - 1) {
      // One declared tier per failed attempt, never a jump straight to the top.
      const above = withReliability.filter(x => TIER_RANK[x.p.tier] > TIER_RANK[chosen.p.tier]).sort((a, b) => TIER_RANK[a.p.tier] - TIER_RANK[b.p.tier]);
      const tiers = [...new Set(above.map(x => x.p.tier))];
      const target = tiers[Math.min(attempt - 1, tiers.length) - 1];
      const higher = above.find(x => x.p.tier === target);
      if (higher) return { ...base, profileId: higher.p.id, agent: higher.p.agent, action: "escalate", provenance: measured.length ? "observed" : "estimate", reason: `attempt ${attempt} follows a failing attempt: escalate one tier to ${higher.p.id} (max ${constraints.maxEscalations ?? 1}); ${relNote}` };
    }
    return { ...base, profileId: chosen.p.id, agent: chosen.p.agent, action: "route", provenance: measured.length ? "observed" : "estimate", reason: `mode ${constraints.mode}: profile ${chosen.p.id}, tier ${chosen.p.tier}; ${relNote}` };
  })();
}

export function assertRoutingConstraints(constraints: RoutingConstraints): void {
  if (!ROUTE_MODES.includes(constraints.mode)) throw new SynapseError(`Invalid routing mode: ${constraints.mode}`);
}

/** Compact decision stored on the task record (additive, absent when routing is disabled). */
export interface RouteTrace { mode: RouteMode; profileId: string | null; agentApplied: string | null; action: string; reason: string; provenance: RouteDecision["provenance"] }
export function toTrace(decision: RouteDecision): RouteTrace {
  return { mode: decision.mode, profileId: decision.profileId, agentApplied: decision.agent, action: decision.action, reason: decision.reason.slice(0, 400), provenance: decision.provenance };
}
