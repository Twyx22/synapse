import { randomUUID } from "node:crypto";
import { type MessageType, type RunRecord, type TeamMessage, SynapseError } from "./types.ts";

export function deliver(run: RunRecord, from: string, to: string, type: MessageType, body: string, opts: { ackOf?: string; priority?: "high" | "normal"; expiresAt?: string } = {}): TeamMessage {
  if (!["proposal", "evidence", "question", "challenge", "handoff", "blocker", "result", "note", "improvement"].includes(type)) throw new SynapseError("Invalid message type");
  const ids = new Set(run.tasks.map(t => t.id));
  if (from !== "coordinator" && !ids.has(from) && !(from.endsWith(":reviewer") && ids.has(from.slice(0, -9)))) throw new SynapseError("Unknown message sender");
  if (to !== "all" && to !== "coordinator" && !ids.has(to)) throw new SynapseError("Unknown message recipient");
  if (type === "improvement" && to !== "coordinator") throw new SynapseError("Improvement feedback must target coordinator");
  if (opts.ackOf !== undefined && !run.messages.some(m => m.id === opts.ackOf)) throw new SynapseError("ackOf references an unknown message");
  if (opts.expiresAt !== undefined && (typeof opts.expiresAt !== "string" || !Number.isFinite(Date.parse(opts.expiresAt)))) throw new SynapseError("Invalid expiresAt timestamp");
  if (opts.priority !== undefined && !["high", "normal"].includes(opts.priority)) throw new SynapseError("Invalid priority");
  if (typeof body !== "string" || !body.trim() || body.length > 12_000) throw new SynapseError("Empty or oversized message");
  const message: TeamMessage = { id: randomUUID(), at: new Date().toISOString(), runId: run.id, from, to, type, body,
    ...(opts.ackOf !== undefined ? { ackOf: opts.ackOf } : {}),
    ...(opts.priority !== undefined ? { priority: opts.priority } : {}),
    ...(opts.expiresAt !== undefined ? { expiresAt: opts.expiresAt } : {}) };
  const target = run.tasks.find(t => t.id === to);
  if (target) message.recipientStatusAtSend = target.status;
  run.messages.push(message);
  if (run.messages.length > run.options.maxMessages) run.messages.splice(0, run.messages.length - run.options.maxMessages);
  return message;
}

/** Expiry affects active delivery, not the retained audit trail. */
export function isActiveMessage(message: Pick<TeamMessage, "expiresAt">, now = Date.now()): boolean {
  return message.expiresAt === undefined || (typeof message.expiresAt === "string" && Date.parse(message.expiresAt) > now);
}

export function inbox(run: RunRecord, recipient: string): TeamMessage[] {
  const now = Date.now();
  const relevant = run.messages.filter(m => isActiveMessage(m, now) && (m.to === "all" || m.to === recipient || m.from === recipient));
  const selected = new Set(relevant.slice(-60));
  // A chatty broadcast must not push a contractual handoff out of reach: keep each required sender's latest.
  for (const sender of run.tasks.find(t => t.id === recipient)?.contract?.receiveFrom ?? []) {
    const handoff = relevant.filter(m => m.from === sender && m.to === recipient).at(-1);
    if (handoff) selected.add(handoff);
  }
  return relevant.filter(m => selected.has(m));
}

export function event(run: RunRecord, type: string, detail: string, taskId?: string): void {
  run.events.push({ id: randomUUID(), at: new Date().toISOString(), type, detail, taskId });
  if (run.events.length > run.options.maxEvents) run.events.splice(0, run.events.length - run.options.maxEvents);
}
