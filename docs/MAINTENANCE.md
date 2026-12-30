# Autonomous maintenance

GitHub Actions is the source of truth for CI, not an agent's local report.

## Daily maintenance procedure

1. Read the current main SHA, recent commits, open PRs and failed runs. Inspect failed job logs, not just status badges.
2. Reproduce a real defect and create a minimal patch plus regression test on a branch based on current main. Do not invent bugs or modify the product version.
3. Open a PR. Inspect Actions runs for the exact PR head SHA and require successful CI gate, CodeQL and gitleaks. A queued, missing, cancelled or skipped check is not a pass.
4. If a check fails, inspect the failing job and fix the root cause. Retry infrastructure failures only, without hiding intermittent test failures. Do not bypass security checks or force-push main.
5. Before merging, verify the reviewed head SHA is unchanged and that GitHub reports the PR mergeable; use a SHA-guarded merge. Verify post-merge CI on main. If a regression slips through, prepare a minimal revert or fix on a new branch.
6. Record the PR/commit, workflow links, tests and remaining blockers. If no real defect is found, make no change.

## CI contract

The CI gate requires both Node.js 22 and 24, a reproducible npm install, tests, full TypeScript checks, a demo, shell syntax, an isolated installer dry run, a high-severity dependency audit and a package/checksum smoke test. CodeQL and gitleaks are separate checks. Test/typecheck/demo run independently after successful dependency installation so one failure does not hide another. No paid model API calls or credentials are required.

Dependabot proposes dependency and Actions upgrades through normal PRs. Review major upgrades and changes to permissions explicitly.

## Repository settings (administrator)

Enable a ruleset on main requiring pull requests and the CI gate, CodeQL and gitleaks checks (select their exact names from successful runs). Require an up-to-date branch, prohibit force pushes and deletion, and enable auto-merge if appropriate. Do not give the maintenance agent a bypass. Protect release tags separately. Keep default Actions permissions read-only; use narrowly scoped write permissions only in trusted release jobs.

The regular maintenance task never creates release tags, publishes releases, modifies security settings or grants additional privileges. The release workflow validates an explicit version tag and prepares assets. Stable publication requires a separate, explicit maintainer `workflow_dispatch` on main with the validated commit SHA; routine maintenance must never dispatch it with `publish: true`. Real-provider qualification remains opt-in.
