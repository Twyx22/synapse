# Task contracts

Contracts make collaboration criteria (submission, direct messaging, message retrieval) mandatory and engine-checked instead of hoped-for. They do not prove that a result is semantically correct: independent reviews and fixtures still apply.

## Example plan (`synapse_plan` arguments)

```json
{
  "objective": "Verify a transmission and a review",
  "concurrency": 2,
  "tasks": [
    {"id":"a","title":"Compute","instruction":"Compute 15 × 15, send the result to b, then submit it.","review":false,"maxAttempts":1,"timeoutSeconds":300,"contract":{"requireSubmit":true,"sendTo":["b"]}},
    {"id":"b","title":"Verify","instruction":"Check your inbox, verify the computation and submit your conclusion.","dependsOn":["a"],"review":true,"maxAttempts":1,"timeoutSeconds":300,"contract":{"requireSubmit":true,"receiveFrom":["a"]}}
  ]
}
```

Run with `synapse_execute` after the user authorizes the work and its cost. For a mandatory transmission, the recipient must depend directly or transitively on the producer, and the producer must declare `sendTo`. Simultaneous optional transmissions remain possible but are not guaranteed interactive rendez-vous.

## Contract fields

- `requireSubmit` — the result must arrive through the explicit `synapse_submit` channel, not the context fallback.
- `sendTo` — a direct message must be observed for each declared recipient before that recipient's terminal state. A broadcast is not enough.
- `receiveFrom` — the recipient must retrieve, via `synapse_inbox`, a direct message sent by the producer's successful attempt. Pre-loaded context does not count.

Messages with a recorded expiry must still be active at the time of send or retrieval to qualify for the corresponding obligation. Expired messages remain in the historical trace but do not appear in active inboxes.

The engine checks these obligations before the independent review. A violation fails the task or retries it if the attempt ceiling allows; failed dependencies stay blocked. Violations are recorded in `task.contract_error` and visible through `contractEvidence`.

The contract is optional and is never added retroactively to old runs. Contract compliance does not establish result correctness or model comprehension.

## Session timeouts

`timeoutSeconds` — integer from 10 to 1800, default 600. It bounds prompt/wait/context collection for one worker or review session, not the whole graph. Expiration records `agent.timeout`, requests session interruption and fails the attempt without an automatic worker retry. A prompt or wait transport failure before settlement also requests interruption and fails closed without automatic retry, because remote work may still be running. An unconfirmed remote interruption must be inspected in OpenCode; it does not prove that billing stopped. Heartbeats are adapter activity, not proof of generation.

## Monitoring and testing

- `synapse_status` / `synapse_execute` expose `contractEvidence`, including missing obligations.
- `npm run monitor` and `synapse_profile` expose contract-defect and timeout counters.
- `synapse_diagnostics_export` includes compliance counters, without message bodies or results. Inspect the ZIP before sharing.

The local test suite uses a simulated adapter. Validate the example plan on a real OpenCode host before considering integration proven.
