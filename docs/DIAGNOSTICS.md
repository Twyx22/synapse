# Diagnostics

This system is meant to **reproduce, diagnose, and fix Synapse problems** from a report you can attach to a conversation. It transmits nothing automatically.

## What is recorded

- **Structured JSONL events**, one JSON object per line with a UTC timestamp (`at`).
- Run start and end, task start, errors, retries, review rejection, validation, cancellation, recovery.
- Session creation, agent and reviewer durations, response sizes (but not their text).
- Team messages: only `from`, `to`, `type`, `runId`, **never `body`**.
- Evolution Council ideas and debates: creation, start, end, result, and errors, without the full opinions.
- Errors in abbreviated form with masking of recognizable secrets.

**Logs are enabled automatically** when the plugin loads. No external service or telemetry API is required.

## Locations

Since 0.11.0, under the project's XDG data store (see [Storage](STORAGE.md)):

```text
${XDG_DATA_HOME:-$HOME/.local/share}/synapse/projects/<id>/
├── run_....json                complete private run states (NOT exported)
├── evolution/                  private council data (NOT exported)
├── diagnostics/
│   ├── synapse.jsonl           current log
│   ├── synapse.jsonl.1         rotation
│   ├── synapse.jsonl.2
│   └── synapse.jsonl.3
└── reports/
    └── synapse-diagnostics-....zip
```

By default, **1 MiB per file, 4 files** maximum (about 4 MiB of logs). Older files are replaced on rotation, so logs do not grow indefinitely. Deliberately generated ZIP archives are not deleted automatically: clean up the `reports/` folder if needed.

## The easy way: from OpenCode

Ask OpenCode:

> Use `synapse_diagnostics_status` to check the log state. Then call `synapse_diagnostics_export` and give me the path of the ZIP archive to attach to ChatGPT. Do not send anything automatically.

You can also target a specific run via the `runId` argument of `synapse_diagnostics_export`.

Both diagnostics tools are reserved for the **coordinator**, not agent sessions.

## If OpenCode no longer starts: offline export

From the plugin directory, run:

```bash
npm run report
```

The script targets the current project; use `--project /absolute/path/to/project` for another project. For an explicit older data directory:

```bash
npm run report -- --data-dir /absolute/path/to/project/.opencode/synapse-data
```

For a single run:

```bash
npm run report -- --run run_XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX
```

To check log health:

```bash
npm run log-status
```

The script works with Node.js >=22 and requires neither an active OpenCode server nor Internet access. Archives are created **locally**.

## ZIP contents

| File | Contents |
|---|---|
| `README.txt` | Privacy precautions and instructions |
| `manifest.json` | Synapse version, Node version, platform, timestamp, collection errors |
| `runs.json` | Task statuses, error categories (no free text), attempts, durations, event timeline, exchange metadata |
| `logs.jsonl` | Recent structured log, limited to 2 MiB / 2000 lines |

The scripts deliberately include **no source code, no prompts, no raw objectives, no model outputs, no message text, and no environment variables**. Private JSON files containing run detail are not copied into the ZIP.

Automatic secret removal is **heuristic and imperfect**: **open and verify the archive contents before sharing it**. Project information may remain, notably in error messages or task names.

## When you send me an archive

Simply state what did not work (for example "Synapse stays stuck on the security agent", "reviews loop", "the plugin refuses to start") and **attach the ZIP archive**.

I can then analyze the timeline, identify the symptoms, propose a fix, add a regression test, and produce a new plugin release. Some errors will still require reproduction on a real OpenCode installation.

## Known limitations

- Best-effort logging: if the disk is full or unreachable, execution continues, but the corresponding events may be missing.
- Single-process storage: do not run multiple instances writing the same runs.
- Logs after a hard crash: the very last lines may be missing.
- Logs contain no HTTP requests, API keys, or full session data.
- No automatic upload to a server, no background monitoring outside the OpenCode process.
- The OpenCode V2 plugin still requires validation on a real installation: tests use a simulated adapter.

Since v0.5, local staging of a contribution produces a `contribution.staged` event (run and task identifiers, file count). The diff stays in the run's private data and is not exported into the report.

## Empty response diagnostics (v0.5.2)

`agent.prompt.started` and `agent.wait.started` mark the adapter stages. `agent.heartbeat` reports every 15 seconds that a call is still waiting; it does not prove that the model is producing tokens. `agent.result.received` marks explicit delivery via `synapse_submit`. `agent.result.context` describes only the message count and types when history reading is used. If both methods yield no result, the task fails normally. No result is inferred from team messages.

Before replacing the plugin, finish or cancel active runs cleanly and export their reports. Restart the OpenCode service to load the new version, then create a new run.

### Privacy since v0.10.0

Reports also filter older logs: free-form comments, raw errors, and unrecognized fields are not exported. The targeted `--run` report filters out lines from other runs (except plugin startup). Private run files keep the details useful for resumption; they are not included. Roles, identifiers, timestamps, and relationships remain potentially sensitive metadata. Inspect before sharing.
