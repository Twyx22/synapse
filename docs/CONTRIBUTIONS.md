# Reviewed patch proposals

Workers and reviewers are read-only. A reviewed diff is a proposal; an agent review is not proof of correctness, and Synapse never merges, tests or applies a patch on its own. Staging is a deliberate, user-invoked local step.

## 1. Prepare the run

In a trusted local Git repository, pick a reference commit and explicit paths; start from a clean checkout so the agents read the committed code (local changes are not copied into the worktree). Example coordinator request:

> Prepare independent contributions for this feature. Use Synapse tasks with patch contracts, disjoint paths and mandatory review. Do not apply the patches. Present the results and their SHA256.

Tasks accept a `patch` field such as:

```json
{"baseCommit":"0123456789abcdef0123456789abcdef01234567","paths":["src/example.ts"]}
```

The result must contain a single Markdown `diff` block of at most 55 000 bytes. Binary changes, renames, copies, special modes and protected paths are refused. Format is checked before review; real applicability is checked at staging.

## 2. Inspect and stage in a worktree

From the Synapse installation directory, with OpenCode stopped or no run in progress:

```bash
npm run contribution -- inspect --project /path/to/project --run RUN_ID --task TASK_ID
```

Read the full diff, the paths and the base; copy the returned SHA256. If you accept the diff:

```bash
npm run contribution -- stage --project /path/to/project --run RUN_ID --task TASK_ID --sha256 HASH
```

The CLI requires Git and Node.js 22+, a finished run and a reviewed patch task. It reports the detached worktree path and `testsExecuted:false`, refuses if HEAD changed (even if the patch would still apply), and never integrates anything into the original branch. The initial repository copy consumes disk space. This is **not a system sandbox** — Git can use local checkout filters; only stage in a trusted repository and configuration.

Inspect the staged diff in the returned worktree (`git -C /path/to/worktree diff --cached`) and run only checks you have yourself reviewed and authorized. Temporary worktrees may disappear after a reboot; save the diff before removing a worktree you care about. The CLI does not clean up successful worktrees.

## 3. Project memory

`synapse_memory_search` searches keywords in the objectives, titles and results of finished, reviewed tasks, with provenance IDs, an excerpt, the review comment and the date. Up to 500 run files per project, up to 20 results. No embeddings, no cross-project search, no automatic injection into worker prompts. Historical data may be stale or wrong — verify before reuse.

## Limits

No isolated native edit session, no automatic merging, no multi-patch integration, no automatic testing of proposed code, and no mechanism rewrites Synapse itself. Real OpenCode permissions and V2 host behavior must be validated on the actual host.
