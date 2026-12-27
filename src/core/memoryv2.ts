import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, rename, unlink, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { RunRecord, TaskRecord } from "./types.ts";
import { outcomeFor } from "./verification.ts";

/**
 * Semantic memory: explicitly saved project knowledge with provenance and
 * invalidation. Episodic memory stays the run records themselves (searchMemory);
 * procedural/failure views are derived per run — no duplicated durable state.
 */
export interface SemanticEntry {
  schema: 1;
  id: string;                 // semantic_<uuid>
  topic: string;
  payload: string;
  kind: "architecture" | "decision" | "constraint" | "known-issue" | "validated-solution" | "discovery" | "note";
  confidence: "declared" | "reviewed" | "observed";
  source?: { runId?: string; taskId?: string; agent?: string; codeVersion?: string };
  invalidates?: { at?: string; reason?: string };
  createdAt: string;
  updatedAt: string;
}

export class SemanticMemory {
  private dir: string;
  constructor(dir: string) { this.dir = dir; }

  private file = (id: string) => {
    if (!/^semantic_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id)) throw new Error("Invalid semantic ID");
    return join(this.dir, `${id}.json`);
  };

  async save(entry: Omit<SemanticEntry, "schema" | "id" | "createdAt" | "updatedAt">): Promise<SemanticEntry> {
    const now = new Date().toISOString();
    const id = `semantic_${randomUUID()}`;
    const full: SemanticEntry = { ...entry, schema: 1, id, createdAt: now, updatedAt: now };
    await this.write(full);
    return full;
  }

  private async write(entry: SemanticEntry): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const file = this.file(entry.id);
    const tmp = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(tmp, JSON.stringify(entry, null, 2), { flag: "wx", mode: 0o600 });
      await rename(tmp, file);
    } finally { await unlink(tmp).catch(() => undefined); }
  }

  async search(query: string, limit = 10): Promise<{ hits: (SemanticEntry & { topicHit: boolean })[]; scanned: number }> {
    const terms = query.toLowerCase().split(/\s+/).filter(t => t.length > 1).slice(0, 16);
    const hits: (SemanticEntry & { topicHit: boolean })[] = [];
    const scores = new Map<string, number>();
    let scanned = 0;
    let names: string[] = [];
    try { names = await readdir(this.dir); } catch { return { hits, scanned }; }
    for (const name of names.filter(n => n.startsWith("semantic_") && n.endsWith(".json")).sort()) {
      scanned++;
      try {
        const e = JSON.parse(await readFile(join(this.dir, name), "utf8")) as SemanticEntry;
        if (typeof e.createdAt !== "string" || !Number.isFinite(Date.parse(e.createdAt))) continue; // malformed persisted timestamp
        if (e.invalidates?.at) continue; // invalidated knowledge is not returned
        const text = `${e.topic} ${e.payload}`.toLowerCase();
        const score = terms.reduce((n, t) => n + (text.includes(t) ? 1 : 0), 0);
        scores.set(e.id, score);
        if (score > 0) hits.push({ ...e, topicHit: e.topic.toLowerCase().includes(query.toLowerCase()) });
      } catch { /* skip unreadable */ }
    }
    hits.sort((a, b) => Number(b.topicHit) - Number(a.topicHit) || scores.get(b.id)! - scores.get(a.id)! || a.createdAt.localeCompare(b.createdAt));
    return { hits: hits.slice(0, limit), scanned };
  }

  async invalidate(id: string, reason: string): Promise<void> {
    const raw = JSON.parse(await readFile(this.file(id), "utf8")) as SemanticEntry;
    raw.invalidates = { at: new Date().toISOString(), reason };
    raw.updatedAt = new Date().toISOString();
    await this.write(raw);
  }
}

/** Procedural (validated strategies) and failure memory, derived from runs. */
export function procedureAndFailureViews(run: RunRecord): { procedural: { taskId: string; title: string; level: string }[]; failures: { taskId: string; title: string; reason: string; level: string }[] } {
  const procedural: { taskId: string; title: string; level: string }[] = [];
  const failures: { taskId: string; title: string; reason: string; level: string }[] = [];
  for (const t of run.tasks as TaskRecord[]) {
    const out = outcomeFor(t);
    if (out.status === "verified") procedural.push({ taskId: t.id, title: t.title, level: out.level });
    else if (out.status === "failed") failures.push({ taskId: t.id, title: t.title, reason: out.reason, level: out.level });
  }
  return { procedural, failures };
}
