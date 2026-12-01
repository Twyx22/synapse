import type { TaskRecord } from "./types.ts";

/** Every number/string of advisor output is a heuristic estimate, never a measurement. */
export interface TaskSignals {
  id: string;
  complexity: "trivial" | "simple" | "moderate" | "complex";
  uncertainty: "low" | "medium" | "high";
  scope: number;
  parallelizable: boolean;
  reasoning: "low" | "medium" | "high";
  regressionRisk: "low" | "medium" | "high";
  skills: string[];
  verification: "deterministic" | "tests" | "review" | "multi";
  contextVolume: "small" | "medium" | "large";
  provenance: "estimate";
}

export type Strategy = "single" | "sequential" | "parallel" | "hierarchical" | "swarm" | "hypotheses" | "hybrid";

export interface PlanAnalysis {
  provenance: "estimate";
  recommended: Strategy;
  considered: Strategy[];
  tooSmall: boolean;
  taskCount: number;
  width: number;
  maxIndependent: number;
  taskSignals: TaskSignals[];
  reasons: string[];
}

export type TaskIn = Pick<TaskRecord, "id" | "title" | "instruction"> & {
  dependsOn?: string[];
  review?: boolean;
  maxAttempts?: number;
  patch?: TaskRecord["patch"];
  verification?: TaskRecord["verification"];
  toolProfile?: TaskRecord["toolProfile"];
  contract?: TaskRecord["contract"];
  role?: string;
  status?: TaskRecord["status"];
};

const UNCERTAIN = ["unknown", "unclear", "investigate", "exploration", "explore", "discover", "hypothesis", "may", "maybe", "probable", "uncertain", "ambigu", "why"];
const MULTI = ["subsystem", "across", "multiple", "several", "each file", "every file", "per module", "areas"];
const TESTS = ["test", "coverage", "spec", "assert"];
const SKILL_WORDS: [string, string[]][] = [
  ["refactor", ["refactor", "rename", "restructure", "cleanup", "extract"]],
  ["debug", ["bug", "fix", "regression", "crash", "stack", "trace"]],
  ["performance", ["slow", "latency", "benchmark", "profile", "memory", "alloc"]],
  ["security", ["credential", "secret", "injection", "sanitize", "security", "auth"]],
  ["documentation", ["document", "readme", "docstring", "changelog"]],
  ["testing", ["test", "coverage", "fixture", "mock"]],
  ["architecture", ["architecture", "design", "interface", "contract", "module"]],
];

const FILE_RE = /\b[\w./-]+\.(?:ts|tsx|js|mjs|py|rs|go|cpp|hpp|c|h|md|json|yaml|yml|sh|sql)\b/g;

function countMatches(text: string, words: string[]): number {
  const lower = text.toLowerCase();
  return words.reduce((n, w) => n + (lower.includes(w) ? 1 : 0), 0);
}

export function analyzeTask(task: TaskIn): TaskSignals {
  const text = `${task.title} ${task.instruction}`;
  const files = new Set([...text.matchAll(FILE_RE)].map(m => m[0]));
  const scope = files.size + Math.min(9, Math.floor(text.length / 2400));
  const length = text.length;
  // The review flag is a verification concern, not a complexity signal: do not let
  // the default `review: true` inflate task size estimates.
  const complexity: TaskSignals["complexity"] =
    task.patch || task.verification !== undefined || length > 6000 || scope >= 6 ? "complex"
    : length > 2200 || scope >= 3 || (task.dependsOn?.length ?? 0) >= 3 ? "moderate"
    : length > 700 ? "simple" : "trivial";
  const uncertainHits = countMatches(text, UNCERTAIN);
  const uncertainty: TaskSignals["uncertainty"] = uncertainHits >= 4 ? "high" : uncertainHits >= 1 ? "medium" : "low";
  const parallelizable = !task.patch && files.size !== 1 && (countMatches(text, MULTI) > 0 || scope >= 4) ;
  const reasoning: TaskSignals["reasoning"] = complexity === "complex" || uncertainty === "high" ? "high" : complexity === "moderate" ? "medium" : "low";
  const regressionRisk: TaskSignals["regressionRisk"] = task.patch ? "high" : complexity === "complex" ? "medium" : complexity === "trivial" ? "low" : "medium";
  const skills = SKILL_WORDS.filter(([, words]) => countMatches(text, words) > 0).map(([skill]) => skill);
  const verification: TaskSignals["verification"] =
    task.verification?.kind === "exact" ? "deterministic"
    : countMatches(text, TESTS) > 0 || (task.toolProfile === "lean") ? "tests"
    : (task.review ?? true) && complexity !== "trivial" ? "multi" : "review";
  const contextVolume: TaskSignals["contextVolume"] = length > 6000 || scope >= 6 ? "large" : length > 1600 || scope >= 3 ? "medium" : "small";
  return { id: task.id, complexity, uncertainty, scope, parallelizable, reasoning, regressionRisk, skills, verification, contextVolume, provenance: "estimate" };
}

/** Graph width = maximum independent antichain (greedy depth levels — an upper bound is fine for a heuristic). */
function width(tasks: { id: string; dependsOn?: string[] }[]): number {
  const byId = new Map(tasks.map(t => [t.id, t]));
  const depth = (id: string, seen = new Set<string>()): number => {
    if (seen.has(id)) return 0; // cycles are rejected upstream
    seen.add(id);
    const deps = byId.get(id)?.dependsOn ?? [];
    return deps.length ? 1 + Math.max(...deps.map(d => depth(d, seen))) : 1;
  };
  const tasks3 = tasks.map(t => ({ id: t.id, depth: depth(t.id) }));
  const levels = new Map<number, number>();
  for (const t of tasks3) levels.set(t.depth, (levels.get(t.depth) ?? 0) + 1);
  return Math.max(1, ...levels.values());
}

export function analyzePlan(objective: string, tasks: TaskIn[]): PlanAnalysis {
  const signals = tasks.map(analyzeTask);
  const w = width(tasks);
  const independent = tasks.filter(t => !t.dependsOn?.length).length;
  const maxComplex = Math.max(...signals.map(s => ["trivial", "simple"].includes(s.complexity) ? 0 : s.complexity === "moderate" ? 1 : 2));
  const uncertain = signals.filter(s => s.uncertainty === "high").length;
  const patches = tasks.filter(t => t.patch).length;
  const reviews = tasks.filter(t => t.review ?? true).length;
  const investigates = signals.filter(s => ["moderate", "complex"].includes(s.complexity) && !s.parallelizable && s.scope < 3).length;

  const reasons: string[] = [
    `tasks=${tasks.length} maxIndependent=${Math.max(independent, 1)} width=${w} (estimate)`,
    `complex=${maxComplex} uncertain=${uncertain} patches=${patches} mandatoryReviews=${reviews} (estimate)`,
  ];
  const considered: Strategy[] = [];
  const tooSmall = tasks.length === 1 && maxComplex === 0 && (signals[0].verification === "review" || signals[0].verification === "deterministic") && !patches;
  if (tooSmall) reasons.push("single trivial task with no patch and light verification: one agent is enough (estimate)");
  if (!tooSmall && tasks.length > 1 && w === 1) considered.push("sequential");
  if (!tooSmall && w > 1) considered.push("parallel");
  if (!tooSmall && patches > 0 && reviews > 0 && tasks.length > 1) considered.push("hierarchical");
  if (!tooSmall && independent >= 3 && uncertain > 0) considered.push("swarm");
  if (!tooSmall && independent >= 2 && uncertain > 0 && patches === 0) considered.push("hypotheses");
  if (!tooSmall && investigates > 0 && w > 1) considered.push("hybrid");
  if (!tooSmall && considered.length === 0) considered.push(tasks.length > 1 ? "sequential" : "single");
  if (!tooSmall) {
    const preferred = considered[0];
    reasons.push(`recommended=${preferred}: ${preferred === "single" || preferred === "sequential"
      ? "no exploitable independence in the graph (estimate)"
      : preferred === "parallel" ? `${w} independent stages can run concurrently (estimate)`
      : preferred === "hierarchical" ? "patch tasks with mandatory reviews justify staged integration (estimate)"
      : preferred === "swarm" ? `${independent} independent investigations with high uncertainty justify cross-communicating agents (estimate)`
      : preferred === "hypotheses" ? "independent hypotheses beat a shared pool when results do not interact (estimate)"
      : "mixed investigations need a final integration stage (estimate)"}`);
    if (maxComplex === 0) reasons.push("all tasks estimate small; keep concurrency at or below width to avoid idle agents (estimate)");
  }
  reasons.push(`provenance: every dimension above is a lexical heuristic over titles/instructions, not a measurement`);
  return {
    provenance: "estimate", recommended: tooSmall ? "single" : preferredOf(considered),
    considered, tooSmall, taskCount: tasks.length, width: w, maxIndependent: Math.max(independent, 1),
    taskSignals: signals.map(s => ({ ...s })), reasons,
  };
}

function preferredOf(c: Strategy[]): Strategy { return c[0]; }

/** Redundant siblings: same title-ish signature and same dependencies — candidates to merge before launch. */
export function mergeCandidates(tasks: TaskIn[]): string[][] {
  const groups = new Map<string, string[]>();
  for (const t of tasks) {
    if ((t.status ?? "pending") !== "pending") continue;
    const sig = `${t.title.trim().toLowerCase()}|${[...(t.dependsOn ?? [])].sort().join(",")}`;
    groups.set(sig, [...(groups.get(sig) ?? []), t.id]);
  }
  return [...groups.values()].filter(ids => ids.length > 1);
}
