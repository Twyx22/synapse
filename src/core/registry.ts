import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, writeFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { acquireLock } from "./locks.ts";

/**
 * Durable model registry. DECLARED data comes from the user (pricing, context
 * window, capabilities) and is never fabricated. OBSERVED data comes from local
 * run accounting and is only published as a rate once `minSamples` is reached —
 * below that, values stay explicitly unknown.
 */
export const MIN_SAMPLES = 5;

export interface ObservedStats {
  attempts: number;
  successes: number;
  failures: number;
  avgWallMs?: number;
  wallSamples?: number;          // attempts behind avgWallMs (absent on older records)
  inputTokens?: number;
  outputTokens?: number;
  provenance: "observed" | "estimate";
  lastAt: string;
}

export interface ModelProfile {
  schema: 1;
  id: string;                    // profile id, user-chosen
  agent: string;                 // OpenCode agent this profile routes to (must exist in the user config)
  tier: "economy" | "standard" | "reasoning";
  useFor: {                      // declared applicability, user-authored
    maxComplexity?: "trivial" | "simple" | "moderate" | "complex";
    maxUncertainty?: "low" | "medium" | "high";
    needsDeterministicOnly?: boolean;
  };
  declared?: {                   // host-declared facts, only when the user provides them
    provenance: "declared";
    providerId?: string;
    modelId?: string;
    contextWindow?: number;
    pricing?: { inputUsdPerMTok?: number; outputUsdPerMTok?: number };
    declaredAt: string;
  };
  observed?: ObservedStats;
}

export interface Reliability {
  value: number | null;          // null = unknown (below MIN_SAMPLES)
  attempts: number;
  provenance: "observed" | "unknown";
}

const safeId = (profileId: string) => createHash("sha256").update(profileId).digest("hex").slice(0, 32);

export function reliabilityOf(profile: ModelProfile): Reliability {
  const obs = profile.observed;
  if (!obs || obs.attempts < MIN_SAMPLES) return { value: null, attempts: obs?.attempts ?? 0, provenance: "unknown" };
  return { value: obs.successes / obs.attempts, attempts: obs.attempts, provenance: "observed" };
}

export class ModelRegistry {
  private dir: string;
  constructor(dir: string) { this.dir = dir; }

  private path(profileId: string): string { return join(this.dir, `model_${safeId(profileId)}.json`); }

  async list(): Promise<ModelProfile[]> {
    let names: string[] = [];
    try { names = await readdir(this.dir); } catch { return []; }
    const out: ModelProfile[] = [];
    for (const name of names.filter(n => n.startsWith("model_") && n.endsWith(".json")).sort()) {
      try { out.push(JSON.parse(await readFile(join(this.dir, name), "utf8"))); } catch { /* unreadable entry stays unlisted */ }
    }
    return out;
  }

  async get(profileId: string): Promise<ModelProfile | undefined> {
    try { return JSON.parse(await readFile(this.path(profileId), "utf8")); }
    // Only absence means "undeclared": treating a damaged profile as missing would overwrite its history.
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
  }

  /** DECLARED data is written only through this user-driven upsert. */
  async upsertDeclared(profileId: string, patch: Omit<ModelProfile, "schema" | "id" | "observed"> & { declared?: Partial<ModelProfile["declared"]> }): Promise<ModelProfile> {
    const unlock = await acquireLock(this.dir, `model_${safeId(profileId)}.update`, 10000);
    try {
      const existing = await this.get(profileId);
      const next: ModelProfile = {
        schema: 1, id: profileId,
        agent: patch.agent, tier: patch.tier, useFor: patch.useFor,
        ...(patch.declared || existing?.declared ? {
          declared: { provenance: "declared", ...existing?.declared, ...patch.declared, declaredAt: patch.declared?.declaredAt ?? existing?.declared?.declaredAt ?? new Date().toISOString() },
        } : {}),
        ...(existing?.observed ? { observed: existing.observed } : {}),
      };
      await this.write(next);
      return next;
    } finally { await unlock(); }
  }

  async recordObservation(profileId: string, reading: { success: boolean; wallMs?: number; inputTokens?: number; outputTokens?: number; provenance?: ObservedStats["provenance"] }): Promise<void> {
    const unlock = await acquireLock(this.dir, `model_${safeId(profileId)}.update`, 10000);
    try {
      const profile = await this.get(profileId);
      if (!profile) return; // observations only attached to declared profiles — no phantom models
      const o: ObservedStats = profile.observed ?? { attempts: 0, successes: 0, failures: 0, provenance: "observed", lastAt: "" };
      o.attempts += 1;
      if (reading.success) o.successes += 1; else o.failures += 1;
      if (reading.wallMs !== undefined) {
        const samples = o.wallSamples ?? (o.avgWallMs === undefined ? 0 : 1);
        o.avgWallMs = ((o.avgWallMs ?? 0) * samples + reading.wallMs) / (samples + 1);
        o.wallSamples = samples + 1;
      }
      if (reading.inputTokens !== undefined) o.inputTokens = (o.inputTokens ?? 0) + reading.inputTokens;
      if (reading.outputTokens !== undefined) o.outputTokens = (o.outputTokens ?? 0) + reading.outputTokens;
      // One estimated reading taints the totals: they cannot become "observed" again.
      if (reading.provenance === "estimate") o.provenance = "estimate";
      o.lastAt = new Date().toISOString();
      await this.write({ ...profile, observed: o });
    } finally { await unlock(); }
  }

  private async write(profile: ModelProfile): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const file = this.path(profile.id);
    const tmp = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(tmp, JSON.stringify(profile, null, 2), { flag: "wx", mode: 0o600 });
      await rename(tmp, file);
    } finally { await unlink(tmp).catch(() => {}); }
  }
}
