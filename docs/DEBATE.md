# Bounded disagreement — 2.1.0-rc.1

This opt-in protocol resolves a **specific material disagreement** between two completed task results from the same finished graph. It is distinct from the Evolution Council. The coordinator identifies the disagreement from evidence, not from mere differences in wording. This release candidate surfaces explicit peer challenges automatically after execution. It does not infer semantic contradictions, start debates automatically, or pause a live DAG. It never replaces independent reviews, contract checks or deterministic verification.

## Protocol

1. A presents one to three prioritized arguments (A1–A3).
2. B rebuts each A argument exactly once and presents one to three arguments (B1–B3).
3. A rebuts each B argument exactly once, with no new arguments.
4. The existing coordinator reads the transcript and records `a`, `b`, `synthesis` or `unresolved`, the retained argument IDs and concrete rationale. No fourth child session is created for arbitration.

The engine enforces the structured JSON shape, number of arguments and rebuttals, maximum 1,200 characters per text item and complete target coverage. It cannot prove arguments are semantically distinct, true or evidence-based. Fresh read-only sessions reconstruct the two positions from the original results, requirements and review feedback; they do not resume original model sessions or guarantee identical model identities. The host's default plan agent is used; OpenCode permissions remain the security boundary.

## Usage

`debateCandidates` in `synapse_execute` (when nonempty) and `synapse_debate_candidates` expose candidate pairs from retained `challenge` messages between completed tasks. Only current sender attempts and non-expired messages qualify; at most 16 pairs and three messages per pair are shown. Pairs already debated are omitted from this advisory list, but a genuinely different issue may still be explicitly debated. A late challenge to a completed dependency is valid advisory evidence, not a required handoff. Do not declare contract.sendTo toward a direct or transitive ancestor: it is necessarily finished before the sender runs, and planning rejects that impossible delivery contract. The coordinator checks whether the challenge remains material and obtains authorization before starting a debate. No extra model call is made to discover candidates.

After explaining the conflict and getting explicit authorization for **up to three additional sessions**, call:

```json
{"runId":"run_<uuid>","taskA":"architecture-a","taskB":"architecture-b","issue":"Which design preserves the invariant under concurrent updates?","authorized":true}
```

Tool: `synapse_debate`. A run must be completed or failed, both selected tasks completed, and each original result between 1 and 30,000 characters; oversized results are refused rather than silently truncated. A single local graph slot is reserved across all three sequential sessions. Registered experiments are excluded. This separately authorized post-run operation is outside the graph-only session envelope; it is not a monetary or token cap. Costs are counted under `byRole.debate` in `synapse_costs`; mixed post-run totals are not suitable for graph-only performance advice.

On `awaiting_decision`, call `synapse_debate_decide` with the returned ID:

```json
{"runId":"run_<uuid>","debateId":"debate_<uuid>","outcome":"synthesis","retainedArguments":["A1","B1"],"rationale":"A1 protects atomicity while B1 identifies the recovery condition; verify both in a fixture."}
```

Use `unresolved` when evidence does not justify choosing; no argument ID is mandatory for this outcome. The engine validates references and prevents decision overwrite. Arbitration is an advisory result, not a task status change or permission to apply a patch. Use `synapse_debate_history` with `runId` (summaries) or `runId` and `debateId` (full transcript). The transcript is private in the run file, including original task IDs, attempts, result SHA-256 digests, session IDs, timestamps, accepted turns, decision and rationale. Each attempted phase now also records its start/end timestamps, status and known session ID, including malformed output and timeout. A crash before completion may leave the session ID unknown; the attempt is not evidence that remote generation stopped. Older RC1 records may lack this field. Diagnostics retain metadata only.

## Failure and limits

Malformed output, provider error or cancellation stops the sequence immediately; accepted earlier turns survive. No automatic retries or forced winner. The same issue/pair cannot be repeated, and no new debate is admitted while another is running or awaiting arbitration. At most eight debates per run. A crash may leave a running record and abandoned execution lock. After offline host inspection and safe lock recovery, explicitly authorize `synapse_debate_close_interrupted` to mark the record failed with reason `interrupted`, preserving every accepted turn without model calls. The tool must acquire the execution lock and never removes an existing one. A timeout does not prove remote generation or billing stopped. The adapter may perform provider transport retries within its existing policy; the debate never adds extra model sessions to repair JSON.

## Qualification

Local simulated adapter and mocked OpenCode tests cover the protocol, bounds, permissions, persistence, cost classification, cancellation and admission. No real-provider performance, semantic improvement or token savings have been established. Test on a real OpenCode host with conflicting designs and objective fixtures before treating the feature as stable.

### Real-host release gate (repeatable smoke test)

- Install from the committed lockfile using a supported Node version and real OpenCode SDK. Run full typecheck, core typecheck, tests, demo and a live registry vulnerability audit.
- Use two reviewed, read-only tasks with different proposed answers to a deterministic fixture. Have one send an explicit `challenge` to the other. Verify that `synapse_execute` exposes the candidate but does not spend debate sessions automatically.
- Authorize three extra sessions, run the debate, and verify three accepted phases, complete rebuttals and the persisted digest for each original result. Confirm the adapter did not allow writes or recursive orchestration.
- Record an evidence-backed arbitration and verify the fixture independently. Restart the host; retrieve the same decision and confirm it cannot be overwritten. Inspect `synapse_costs` for a separate debate role and no graph-only savings claim.
- Repeat with a malformed turn and a cancelled or timed-out session. Confirm no repair session or automatic retry and no mutation of original reviewed task results. Verify interruption handling before claiming a stable release.
- Record the host version, provider/model, dates, commands, observed outcomes and remaining limitations. Do not claim improved accuracy or savings without a controlled comparison.
