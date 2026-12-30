# Making a release

This repository is intended for source distribution through GitHub releases, not npm publication. `private: true` is intentional and prevents accidental npm publication.

## Before tagging

1. Review the version in `package.json`, `src/core/version.ts`, installer defaults and release notes.
2. Generate and review `package-lock.json` with the real registry; commit it. The versioned installer uses the committed lockfile for reproducible installs.
3. Run `npm test`, `npm run typecheck`, `npm audit`, and `npm run demo`. Resolve or document failures before publishing. `npm audit` must report zero vulnerabilities: the transitive advisories from `@opencode/plugin` are held at fixed versions through the `overrides` field in `package.json`. Run the real OpenCode checks in the README and record which provider tests actually completed.
4. Commit the release changes. Do not include `.opencode/`, XDG data, configuration backups or diagnostic bundles.

## Package and publish

```sh
bash scripts/package-release.sh
```

The script packages committed files only and writes three assets to `release-assets/` : the source ZIP, `install.sh` and the SHA-256 manifest. It also prints the one-liner for the release body. Check the output and verify the checksums. The `Release assets` workflow requires a committed lockfile, runs equivalent checks for a version tag and uploads a workflow artifact. It never publishes on a tag push. For stable releases, an authorized maintainer may explicitly dispatch the workflow on `main` with `publish: true` and the full, independently validated `expected_sha` (CI gate, CodeQL and gitleaks green). The read-only build must pass; a separate, narrowly scoped publication job verifies the assets, refuses an existing version tag/release, produces a draft targeting that exact commit, downloads and verifies the uploaded checksums, and only then makes the release public. If the run fails after draft creation, inspect the draft manually before retrying.

Alternatively, to publish manually (or create a prerelease), create the tag and push it when ready:

```sh
git tag -a v2.0.0 -m 'Synapse v2.0.0'
git push origin v2.0.0
```

In GitHub, open Releases → Draft a new release, select the tag and use `release/v2.0.0.md` as the body, preceded by the install one-liner. Attach the three assets from `release-assets/`. Review the draft before publishing. Mark as a pre-release if the remaining production qualification checks are not complete. The tag archives provided automatically by GitHub are not the installer bundle.

The one-liner installs the latest release, so it stays valid across versions:

```sh
curl -fsSL https://raw.githubusercontent.com/Twyx22/synapse/main/install.sh | bash
```
