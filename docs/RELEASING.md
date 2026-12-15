# Making a release

This repository is intended for source distribution through GitHub releases, not npm publication. `private: true` is intentional and prevents accidental npm publication.

## Before tagging

1. Review the version in `package.json`, `src/core/version.ts`, installer defaults and release notes.
2. Generate and review `package-lock.json` with the real registry; commit it. The initial source archive does not contain one because dependency resolution was unavailable during packaging. Until it is committed, installs are not fully reproducible.
3. Run `npm test`, `npm run typecheck`, `npm audit`, and `npm run demo`. Resolve or document failures before publishing. `npm audit` must report zero vulnerabilities: the transitive advisories from `@opencode/plugin` are held at fixed versions through the `overrides` field in `package.json`. Run the real OpenCode checks in the README and record which provider tests actually completed.
4. Commit the release changes. Do not include `.opencode/`, XDG data, configuration backups or diagnostic bundles.

## Package and publish

```sh
bash scripts/package-release.sh
```

The script packages committed files only and writes the source ZIP, matching installer, release notes and SHA-256 manifest to `release-assets/`. Check the output and verify the checksums. The `Release assets` workflow requires a committed lockfile, runs equivalent checks for a version tag and uploads a workflow artifact; it does not publish a GitHub release automatically.

Create the tag and push it when ready (example for this version):

```sh
git tag -a v2.0.0-rc.1 -m 'Synapse v2.0.0-rc.1'
git push origin v2.0.0-rc.1
```

In GitHub, open Releases → Draft a new release, select the tag, use `release/v2.0.0-rc.1.md` as the description and attach the versioned ZIP, installer and checksum manifest (plus `RELEASE-NOTES.md`, which is covered by that manifest). Review the draft before publishing. Mark as a pre-release if the remaining production qualification checks are not complete. The tag archives provided automatically by GitHub are not the versioned installer bundle.
