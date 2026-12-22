import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, writeFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { SynapseError, type RunRecord } from "./types.ts";
import { efficiencyMetrics } from "./metrics.ts";

/**
 * Benchmark framework (A–E). Synapse executes only inside its engine; configs
 * A and B (plain OpenCode, native sub-agents) run OUTSIDE Synapse and are
 * therefore documented as an external protocol here. Nothing in this module
 * fabricates results: unmeasured configurations stay "not_measured".
 */
export const BENCH_CONFIGS = ["A_single_agent", "B_native_subagents", "C_synapse_v1", "D_synapse_v2_fixed", "E_synapse_v2_adaptive"] as const;
export type BenchConfig = (typeof BENCH_CONFIGS)[number];

export const BENCH_CATEGORIES = [
  "simple_bug", "complex_bug", "refactoring", "repo_analysis", "feature_dev",
  "multi_file_investigation", "regression_search", "testing", "compile_error", "long_chain",
] as const;
export type BenchCategory = (typeof BENCH_CATEGORIES)[number];

export interface BenchFixture {
  schema: 1;
  id: string;                     // fixture_<uuid>
  category: BenchCategory;
  instruction: string;
  baseCommit?: string;            // fixed repository state
  expected?: string;              // exact deterministic output when applicable
  files?: string[];               // disjoint surfaces for D/E patch contracts
  createdAt: string;
}

export interface BenchProtocolStep {
  config: BenchConfig;
  executableByEngine: boolean;
  status: "not_measured" | "pending" | "measured";
  reason: string;
}

export interface BenchProtocol {
  schema: 1;
  id: string;
  fixture: BenchFixture;
  steps: BenchProtocolStep[];
  controls: string[];
  metrics: string[];
  createdAt: string;
}

function protocolSteps(verification: boolean): BenchProtocolStep[] {
  return [
    { config: "A_single_agent", executableByEngine: false, status: "not_measured", reason: "single OpenCode session outside Synapse — external protocol: same fixture, same model, one session, manual measurements recorded verbatim" },
    { config: "B_native_subagents", executableByEngine: false, status: "not_measured", reason: "host-native sub-agents outside Synapse — external protocol: same fixture, native spawning, manual measurements" },
    { config: "C_synapse_v1", executableByEngine: false, status: "not_measured", reason: "requires a v1.0.0 checkout against the same store — external protocol or a side-by-side checkout; routing/budget v2 knobs absent" },
    { config: "D_synapse_v2_fixed", executableByEngine: true, status: verification ? "pending" : "not_measured", reason: "Synapse v2 engine with v2 knobs disabled (fixed strategy) — executable via plan/execute when a real host and provider are authorized" },
    { config: "E_synapse_v2_adaptive", executableByEngine: true, status: verification ? "pending" : "not_measured", reason: "Synapse v2 with routing=adaptive and budgets declared — executable via plan/execute when authorized" },
  ];
}

export class BenchStore {
  private dir: string;
  constructor(dir: string) { this.dir = dir; }

  async saveFixture(fixture: Omit<BenchFixture, "schema" | "id" | "createdAt">): Promise<BenchFixture> {
    if (!BENCH_CATEGORIES.includes(fixture.category) || typeof fixture.instruction !== "string" || !fixture.instruction.trim()) throw new SynapseError("A fixture requires a known category and an instruction");
    const record: BenchFixture = { ...fixture, schema: 1, id: `fixture_${randomUUID()}`, createdAt: new Date().toISOString() };
    await this.write(record.id, record);
    return record;
  }

  async buildProtocol(fixture: BenchFixture): Promise<BenchProtocol> {
    const protocol: BenchProtocol = {
      schema: 1, id: `bench_${randomUUID()}`, fixture,
      steps: protocolSteps(Boolean(fixture.expected)),
      controls: [
        "identical base commit, instructions, model/configuration labels, permissions, tool profile and review flags",
        "no configuration may read another configuration's outputs; isolated stores required",
        "alternating execution order for pairs; retries unchanged across configs",
        "in-progress or overlapped runs invalidate the comparison (engine isolation check)",
      ],
      metrics: ["verified_success_rate", "tokens_per_successful_task", "cost_per_successful_task", "wall_time_ms_per_successful_task", "first_attempt_success_rate", "review_rejection_rate", "retry_overhead", "model_escalation_rate", "budget_compliance"],
      createdAt: new Date().toISOString(),
    };
    await this.write(protocol.id, protocol);
    return protocol;
  }

  /** Compare ONLY measured configs with identical fixtures; overlapping runs are refused. */
  compare(protocol: BenchProtocol, runs: Partial<Record<BenchConfig, { run: RunRecord; usage?: Parameters<typeof efficiencyMetrics>[0]["usage"] }>>): { rows: { config: BenchConfig; metrics: ReturnType<typeof efficiencyMetrics> }[]; comparability: "ok" | "refused"; reason?: string } {
    const entries = Object.entries(runs).filter(([, v]) => v) as [BenchConfig, { run: RunRecord; usage?: Parameters<typeof efficiencyMetrics>[0]["usage"] }][];
    if (entries.length < 2) return { rows: [], comparability: "refused", reason: "need at least two measured configurations" };
    const plan = (run: RunRecord) => JSON.stringify([run.objective, run.tasks.map(t => [t.id, t.title, t.instruction, t.dependsOn, t.review, t.verification?.expected ?? null]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))]);
    if (new Set(entries.map(([, { run }]) => run.id)).size !== entries.length) return { rows: [], comparability: "refused", reason: "each configuration needs its own run" };
    if (new Set(entries.map(([, { run }]) => plan(run))).size > 1) return { rows: [], comparability: "refused", reason: "runs do not execute the same fixture plan" };
    const interval = (run: RunRecord): [number, number] | null => {
      const started = run.events.find(e => e.type === "run.started");
      const finished = run.events.find(e => e.type === "run.finished");
      if (!started || !finished) return null;
      const s = Date.parse(started.at), f = Date.parse(finished.at);
      return Number.isFinite(s) && Number.isFinite(f) && f >= s ? [s, f] : null;
    };
    const spans = entries.map(([config, { run }]) => ({ config, span: interval(run) }));
    const missing = spans.filter(s => !s.span).map(s => s.config);
    if (missing.length) return { rows: [], comparability: "refused", reason: `no complete run.started/run.finished interval for: ${missing.join(", ")}` };
    for (let i = 0; i < spans.length; i++)
      for (let j = i + 1; j < spans.length; j++) {
        const [a0, a1] = spans[i].span!; const [b0, b1] = spans[j].span!;
        if (a0 <= b1 && b0 <= a1) return { rows: [], comparability: "refused", reason: `executions overlap: ${spans[i].config}/${spans[j].config}` };
      }
    return {
      comparability: "ok",
      rows: entries.map(([config, { run, usage }]) => ({ config, metrics: efficiencyMetrics({ run, usage }) })),
    };
  }

  private async write(id: string, data: unknown): Promise<void> {
    const file = join(this.dir, `${id}.json`);
    const tmp = `${file}.${randomUUID()}.tmp`;
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    try {
      await writeFile(tmp, JSON.stringify(data, null, 2), { flag: "wx", mode: 0o600 });
      await rename(tmp, file);
    } finally { await unlink(tmp).catch(() => undefined); }
  }

  async list(): Promise<(BenchProtocol | BenchFixture)[]> {
    let names: string[] = [];
    try { names = await readdir(this.dir); } catch { return []; }
    const out: (BenchProtocol | BenchFixture)[] = [];
    for (const name of names.filter(n => /^(?:bench|fixture)_[a-f0-9-]{36}\.json$/.test(n)).sort()) {
      try { out.push(JSON.parse(await readFile(join(this.dir, name), "utf8"))); } catch { /* skip */ }
    }
    return out;
  }
}
