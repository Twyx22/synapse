# Storage

Synapse keeps project-local history under XDG data. Data is keyed by the canonical project path; runs, reviewed results, experiments and diagnostics stay on your machine.

## Location

```text
${XDG_DATA_HOME:-$HOME/.local/share}/synapse/
  projects/<sha256-of-canonical-path>/
    project.json
    legacy-import.json          (only if a legacy import happened)
    run_*.json
    evolution/
    experiments/
    diagnostics/
    reports/
  backups/<project-id>/<uuid>/
    migration.json
    ... private copies of recognized legacy files
```

The project identity comes from its `realpath`, not the Git name: an alternative symlink to the same directory yields the same identity, actually moving the directory changes it. A different `XDG_DATA_HOME` also changes the store — configure it identically for your terminals and the OpenCode service. There is no automatic cross-project sharing. Store directories are private (0700); migrated files are written 0600.

## Migration from a 0.x installation (Linux)

To replace an older installation, first finish runs and stop OpenCode, extract the new archive to a **different** directory, then run from that new directory:

```bash
OLD="$HOME/.local/share/synapse-opencode"   # your existing install path
npm run storage -- doctor --project "$OLD"
npm run storage -- migrate --project "$OLD"
npm run storage -- doctor --project "$OLD"
```

The CLI needs Node 22+ only, no OpenCode server. Check `persistent.runs`, `persistent.ideas`, `persistent.experiments`, `conflicts`, `invalid`, and the `backup` path returned by the migration. On conflict, **do not overwrite** anything: both variants are kept for manual review. Invalid-but-readable files are archived, not imported; symlinks and irregular files are skipped and reported. Keep the old data until you have compared inventories. Then replace the sources at the **same install path** as before, install, test, run `npm run setup -- --global` from the final directory and restart OpenCode. New releases no longer move data together with the code.

Migration copies `run_*.json`, `evolution/idea_*.json` and `experiments/experiment_*.json` without overwriting; `synapse.jsonl*` logs and `evolution/config.json` are archived only. Old report ZIPs stay in place, old logs are not merged (historical profiles may lack metrics), and old automatic-debate settings are never reactivated.

## Tools

- `npm run storage -- doctor --project /path` — inventory, local paths, marker and lock; no model calls, no writes.
- `npm run storage -- migrate --project /path` — offline manual import with a private backup and manifest. Automatic import at startup happens once for a legacy directory; manual imports stay possible.
- `npm run storage -- migrate --project /path --source /old/synapse-data` — explicit recovery from a backup **of the same project**, only once services are stopped. Never mix projects.
- `synapse_storage_status` — read-only inventory from the coordinator.
- `synapse_evolution_backlog` / `npm run backlog -- --project /path` — heuristic ranking of non-rejected proposals (contracts and recovery first, then quality and coordination, then measurements); advisory only.

CLI commands use the exact project (`--project`) or the current directory; there is no parent search. `--data-dir` selects a data directory explicitly. Monitor, reports and contributions resolve the same path as the plugin.

## Limits and recovery

Migration is not a general backup: it copies only recognized files (64 MiB max per file), published atomically without overwrite. After an interruption, a stale `.migration-lock` may remain — remove it manually only when no migration or instance is active and you have inspected the backups. Re-run migration explicitly: identical files are detected, conflicts preserved. Backups are never purged automatically.

The recommended deployment stays **one writer server per project**: no multi-host synchronization, no global run lock, no guaranteed multi-process logging. Old data can contain code or secrets: never share snapshots, backups or private migration manifests; export a diagnostic report instead and inspect it before sharing.
