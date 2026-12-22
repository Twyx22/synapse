import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, rename, readdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { acquireLock } from "./locks.ts";

/**
 * Candidate orchestration policies with explicit lifecycle. A policy is
 * compared against a baseline protocol BEFORE activation; activation is always
 * an explicit user action. Non-negotiable invariants are enforced structurally:
 * a policy payload cannot weaken reviews, permissions or verification.
 */

export type PolicyStatus = "candidate" | "experimental" | "approved" | "retired" | "expired";

export type PolicyArea = "routing" | "allocation" | "context" | "collaboration" | "scheduling" | "budget";

export const POLICY_AREAS: PolicyArea[] = ["routing", "allocation", "context", "collaboration", "scheduling", "budget"];

export interface PolicyPayload {
  mode?: string;                      // routing mode etc.
  allowedAgents?: string[];
  concurrency?: number;
  [key: string]: unknown;
}

export interface PolicyRecord {
  schema: 1;
  id: string;                         // policy_<uuid>
  area: PolicyArea;
  title: string;
  status: PolicyStatus;
  candidate: PolicyPayload;
  baseline: PolicyPayload;
  invariants: string[];
  protocol: { experimentHint?: string; criteria: string[] };
  metricsExpected: string[];
  history: { at: string; action: string; by: string; note?: string }[];
  createdAt: string;
  updatedAt: string;
  expiresAt?: string;
}

const POLICY_ID = /^policy_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function expiryTime(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw new Error("Invalid policy expiry");
  return Date.parse(value);
}

const FORBIDDEN_IN_POLICY = ["\"review\":false", "review:false", "bypass", "escalatepermission", "skipapproval", "\"permissions\":" ];

function assertSafePayload(policy: Omit<PolicyRecord, "schema" | "id" | "status" | "createdAt" | "updatedAt" | "history">): void {
  const text = JSON.stringify(policy.candidate).toLowerCase();
  const forbidden = FORBIDDEN_IN_POLICY.filter(f => text.includes(f));
  if (forbidden.length) throw new Error(`Policy payload is refused: it must never weaken safety — found ${forbidden.map(f => `"${f}"`).join(", ")}`);
  if (policy.area === "routing" && policy.candidate.mode !== undefined && !["advisory", "adaptive", "quality-first", "economy-first"].includes(String(policy.candidate.mode)))
    throw new Error('Policy routing mode must be one of advisory|adaptive|quality-first|economy-first ("disabled" is the absence of a policy)');
}

export class PolicyStore {
  private dir: string;
  constructor(dir: string) { this.dir = dir; }

  private path(id: string): string {
    if (!POLICY_ID.test(id)) throw new Error("Invalid policy ID");
    return join(this.dir, `${id}.json`);
  }

  async create(input: Omit<PolicyRecord, "schema" | "id" | "status" | "createdAt" | "updatedAt" | "history"> & { createdBy?: string }): Promise<PolicyRecord> {
    const { createdBy, ...fields } = input;
    if (!POLICY_AREAS.includes(fields.area) || typeof fields.title !== "string" || !fields.title.trim()) throw new Error("A policy requires a known area and a title");
    if (!fields.candidate || typeof fields.candidate !== "object" || Array.isArray(fields.candidate)) throw new Error("A policy requires a candidate payload object");
    assertSafePayload(fields);
    expiryTime(fields.expiresAt);
    const now = new Date().toISOString();
    const record: PolicyRecord = {
      ...fields,
      // After the caller's fields: lifecycle state can never be supplied as input.
      schema: 1, id: `policy_${randomUUID()}`, status: "candidate", createdAt: now, updatedAt: now,
      invariants: ["mandatory reviews preserved", "permissions preserved", "verification level never lowered", ...fields.invariants],
      history: [{ at: now, action: "created", by: createdBy ?? "coordinator", note: "candidate — baseline/candidate comparison required before activation" }],
    };
    await this.write(record);
    return record;
  }

  async list(): Promise<PolicyRecord[]> {
    let names: string[] = [];
    try { names = await readdir(this.dir); } catch { return []; }
    const out: PolicyRecord[] = [];
    for (const name of names.filter(n => n.endsWith(".json") && POLICY_ID.test(n.slice(0, -5))).sort()) {
      const record = await this.get(name.slice(0, -5));
      if (record) out.push(record);
    }
    return out;
  }

  async get(id: string): Promise<PolicyRecord | undefined> {
    const path = this.path(id);
    try {
      const record = JSON.parse(await readFile(path, "utf8"));
      return record?.schema === 1 && record.id === id ? record : undefined;
    } catch { return undefined; }
  }

  /** Apply a lifecycle transition. `activate` requires explicit `confirmedBy`. */
  async transition(id: string, to: Exclude<PolicyStatus, "candidate">, opts: { confirmedBy?: string; note?: string } = {}): Promise<PolicyRecord> {
    this.path(id);
    const unlock = await acquireLock(this.dir, `${id}.update`, 10000);
    try { return await this.applyTransition(id, to, opts); } finally { await unlock(); }
  }
  private async applyTransition(id: string, to: Exclude<PolicyStatus, "candidate">, opts: { confirmedBy?: string; note?: string }): Promise<PolicyRecord> {
    const record = await this.get(id);
    if (!record) throw new Error(`Unknown policy ${id}`);
    if (to === "approved" && !opts.confirmedBy) throw new Error("Activation/upgrade requires an explicit confirmatory user action");
    const transitions: Record<PolicyStatus, PolicyStatus[]> = {
      candidate: ["experimental", "retired"],
      experimental: ["approved", "retired"],
      approved: ["retired"],
      retired: [],
      expired: ["retired"],
    };
    if (!transitions[record.status]?.includes(to) && record.status !== to) throw new Error(`Illegal transition ${record.status} -> ${to}`);
    if (to === "approved") {
      const expiresAt = expiryTime(record.expiresAt);
      if (expiresAt !== undefined && expiresAt <= Date.now())
        throw new Error(`Policy ${id} expired at ${record.expiresAt} — renew it explicitly before activation`);
    }
    record.status = to;
    record.updatedAt = new Date().toISOString();
    record.history.push({ at: record.updatedAt, action: to, by: opts.confirmedBy ?? "coordinator", note: opts.note });
    await this.write(record);
    return record;
  }

  /** Rollback = immediate retirement; the applied payload returns to the baseline. */
  async rollback(id: string, note?: string): Promise<PolicyRecord> {
    return this.transition(id, "retired", { note: note ? `rollback: ${note}` : "rollback" });
  }

  private async write(record: PolicyRecord): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const file = this.path(record.id);
    const tmp = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(tmp, JSON.stringify(record, null, 2), { flag: "wx", mode: 0o600 });
      await rename(tmp, file);
    } finally { await unlink(tmp).catch(() => undefined); }
  }
}

