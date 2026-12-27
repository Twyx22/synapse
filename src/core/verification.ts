import type { TaskRecord } from "./types.ts";

/**
 * Evidence hierarchy, strongest first. An agent's claim is never evidence.
 * Deterministic checks and test results outrank any model review.
 */
export const EVIDENCE_LEVELS = [
  "human_approval",
  "deterministic_check",
  "test_result",
  "compile_or_static",
  "expected_compare",
  "bug_reproduction",
  "independent_review",
  "none",
] as const;
export type EvidenceLevel = (typeof EVIDENCE_LEVELS)[number];

/** Where the evidence was produced: simulated tests are never "real" evidence. */
export type EvidenceSource = "simulated" | "local" | "real_host" | "unavailable";

export interface VerificationOutcome {
  status: "done" | "verified" | "partially_verified" | "unverified" | "failed" | "blocked";
  level: EvidenceLevel;
  source: EvidenceSource;
  provenance: "observed";
  reason: string;
}

/** Derive (never store speculation): the outcome follows the recorded evidence only. */
export function outcomeFor(task: Pick<TaskRecord, "status" | "attempts" | "verification" | "verificationEvidence" | "reviewResult" | "error">): VerificationOutcome {
  const deterministic = task.verification?.kind === "exact";
  const passedVerification = deterministic && task.verificationEvidence?.attempt === task.attempts
    && typeof task.verificationEvidence?.passed === "boolean" ? task.verificationEvidence.passed : undefined;
  const reviewed = typeof task.reviewResult === "string" && !!task.reviewResult.trim();
  const source: EvidenceSource = reviewed || passedVerification !== undefined ? "local" : "unavailable";
  if (task.status === "blocked") return { status: "blocked", level: "none", source, provenance: "observed", reason: "blocked by an upstream failure" };
  if (task.status === "failed") return { status: "failed", level: deterministic && passedVerification === false ? "deterministic_check" : "none", source, provenance: "observed", reason: task.error?.slice(0, 200) ?? "task failed" };
  if (task.status !== "completed") return { status: "unverified", level: "none", source, provenance: "observed", reason: `status ${task.status}` };
  if (deterministic && passedVerification === true) return { status: "verified", level: "deterministic_check", source, provenance: "observed", reason: "exact fixture matched" };
  if (deterministic && passedVerification === false) return { status: "failed", level: "deterministic_check", source, provenance: "observed", reason: "exact fixture mismatch consumed the attempt" };
  if (reviewed) return { status: "partially_verified", level: "independent_review", source, provenance: "observed", reason: "independent review approved (no deterministic evidence — an agent review is not proof)" };
  return { status: "unverified", level: "none", source, provenance: "observed", reason: "completed without recorded verification" };
}
