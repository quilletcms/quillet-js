# Releasing @quillet/sdk

A release is one run of the **release** workflow (`.github/workflows/release.yml`), started by hand
on `main`. It releases the version `package.json` already names: it checks that version is new and
has a changelog entry, runs lint, typecheck, tests and the build, tags the commit `v<version>`,
publishes that tag to npm with provenance, and writes the GitHub release from the changelog.
Nobody publishes from a laptop, and nobody pushes a release tag by hand: the workflow makes the tag
and publishes it in the same run.

## Once, before the first release

1. **Make the repository public.** The workflow publishes with `--provenance`, and npm generates
   provenance only for a public source repository — from a private one the publish step fails. (The
   alternative is dropping `--provenance` from the workflow, which gives up the signed link from
   the package to the commit it was built from.)
2. **Give CI an npm token.** On npmjs.com, as a member of the `quillet` organization with publish
   rights, create a granular access token with read and write on the `@quillet` scope, allowed to
   publish without 2FA. Store it as the repository secret the workflow reads:

   ```bash
   gh secret set NPM_TOKEN --repo quilletcms/quillet-js
   ```

   npm caps a write token's lifetime, so note its expiry; a release after that date needs a new
   token first.

## Every release

1. **Refresh the wire types** if the CMS's delivery API changed since the last release, through a
   pull request:

   ```bash
   npm run api:sync -- ../quillet-cms/openapi.json
   ```

2. **Bump the version and write the changelog**, on a branch, through a pull request. Semver: a
   breaking change bumps the major, a new feature the minor, a fix the patch.

   ```bash
   git switch main && git pull && git switch -c release/1.1.0
   nvm use && npm version 1.1.0 --no-git-tag-version   # package.json and package-lock.json
   ```

   Pull requests add their entries under a `### Unreleased` heading at the top of `README.md`'s
   `## Changelog`; that heading now becomes `### 1.1.0`, with every breaking entry marked
   **Breaking:** and saying what to change. The workflow refuses a version with no such entry, and
   uses it as the GitHub release's notes. Merge the pull request once CI is green. (The first
   release skips this step: `package.json` already says `1.0.0` and the changelog already has its
   entry.)

3. **Rehearse it** with a dry run, which checks and packs everything and tags, publishes and
   releases nothing:

   ```bash
   gh workflow run release --ref main -f version=1.1.0 -f dry_run=true
   gh run watch "$(gh run list --workflow release --limit 1 --json databaseId --jq '.[0].databaseId')"
   ```

   The `publish` step's log lists the files the tarball would hold: only `dist/`, `README.md`,
   `LICENSE` and `package.json`.

4. **Release it.** From the Actions tab (**release** → **Run workflow** on `main`, version
   `1.1.0`), or:

   ```bash
   gh workflow run release --ref main -f version=1.1.0
   gh run watch "$(gh run list --workflow release --limit 1 --json databaseId --jq '.[0].databaseId')"
   ```

   The version is a confirmation, not a choice: a run whose version differs from `package.json` on
   `main` stops before doing anything.

5. **Confirm it landed:**

   ```bash
   npm view @quillet/sdk version dist-tags
   cd "$(mktemp -d)" && npm init -y >/dev/null && npm install @quillet/sdk@1.1.0 \
     && node -e "import('@quillet/sdk').then((m) => console.log(Object.keys(m).length, 'exports'))"
   ```

   The package page on npmjs.com shows a provenance badge linking to the workflow run, and the
   GitHub release `v1.1.0` carries the changelog entry.

## When it goes wrong

- **The run failed before the tag step** (a version mismatch, no changelog entry, a red check):
  nothing was tagged or published. Fix `main` and run it again.
- **The run failed after tagging but before publishing** (an expired `NPM_TOKEN`, npm down): run it
  again from the same `main`. The tag already on that commit is reused, and the release is written
  once the publish succeeds. If `main` has moved on meanwhile, the run refuses the tag on the older
  commit; delete it and release again:

  ```bash
  git push --delete origin v1.1.0
  ```

- **A broken version was published:** npm never accepts the same version twice, so release a fixed
  patch (`1.1.1`) the usual way, then warn anyone still on the broken one:

  ```bash
  npm deprecate @quillet/sdk@1.1.0 "Broken; use 1.1.1"
  ```

  Prefer this to `npm unpublish`, which npm allows only briefly and which breaks every lockfile that
  already resolved the version.

- **Prereleases:** the workflow publishes to the `latest` dist-tag, so release only final versions.
  Trying a build before release means installing the branch from git, which runs the build on
  install: `npm install git+ssh://git@github.com/quilletcms/quillet-js.git#<branch>`.
