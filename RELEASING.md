# Releasing @quillet/sdk

A release is a `v<version>` tag on `main`. Pushing it runs `.github/workflows/publish.yml`, which
checks that the tag matches `package.json`, runs lint, typecheck, tests and the build, and publishes
to npm with provenance. Nobody publishes from a laptop: a local `npm publish` skips those checks and
carries no provenance.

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

1. **Start from a current `main`** with a clean tree, on the Node `.nvmrc` names:

   ```bash
   git switch main && git pull
   nvm use && npm ci
   ```

2. **Refresh the wire types** if the CMS's delivery API changed since the last release, and commit
   what changes:

   ```bash
   npm run api:sync -- ../quillet-cms/openapi.json
   ```

3. **Bump the version and write the changelog**, on a branch, through a pull request. Semver, read
   for a `0.x` package: a breaking change bumps the minor, anything else the patch.

   ```bash
   git switch -c release/0.2.0
   npm version 0.2.0 --no-git-tag-version   # package.json and package-lock.json
   ```

   Pull requests add their entries under a `### Unreleased` heading at the top of `README.md`'s
   `## Changelog`; that heading now becomes `### 0.2.0`, with every breaking entry marked
   **Breaking:** and saying what to change. Merge the pull request once
   CI is green. (The first release skips this step: `package.json` already says `0.1.0` and the
   changelog already has its entry.)

4. **Check the package** from the merged `main`:

   ```bash
   git switch main && git pull && npm ci
   npm run lint && npm run typecheck && npm test
   npm pack --dry-run   # only dist/, README.md, LICENSE and package.json; no .tsbuildinfo
   ```

   To run the smoke suite against a real CMS as well, set `QUILLET_SMOKE_URL`,
   `QUILLET_SMOKE_PROJECT`, `QUILLET_SMOKE_ENV`, `QUILLET_SMOKE_KEY_ID` and
   `QUILLET_SMOKE_KEY_SECRET` before `npm test`.

5. **Tag and push the tag.** The tag is `v` and the version, on the commit that is `main`'s head:

   ```bash
   git tag v0.2.0
   git push origin v0.2.0
   gh run watch "$(gh run list --workflow publish --limit 1 --json databaseId --jq '.[0].databaseId')"
   ```

6. **Confirm it landed**, then write the GitHub release from the changelog entry:

   ```bash
   npm view @quillet/sdk version dist-tags
   cd "$(mktemp -d)" && npm init -y >/dev/null && npm install @quillet/sdk@0.2.0 \
     && node -e "import('@quillet/sdk').then((m) => console.log(Object.keys(m).length, 'exports'))"
   gh release create v0.2.0 --title v0.2.0 --notes "<the changelog entry>"
   ```

   The package page on npmjs.com shows a provenance badge linking to the workflow run.

## When it goes wrong

- **The workflow failed before `npm publish`** (tag mismatch, a red check): nothing was published.
  Delete the tag, fix `main`, and tag again:

  ```bash
  git push --delete origin v0.2.0 && git tag -d v0.2.0
  ```

- **A broken version was published:** npm never accepts the same version twice, so release a fixed
  patch (`0.2.1`) the usual way, then warn anyone still on the broken one:

  ```bash
  npm deprecate @quillet/sdk@0.2.0 "Broken; use 0.2.1"
  ```

  Prefer this to `npm unpublish`, which npm allows only briefly and which breaks every lockfile that
  already resolved the version.

- **Prereleases:** the workflow publishes to the `latest` dist-tag, so tag only final versions.
  Trying a build before release means installing the branch from git, which runs the build on
  install: `npm install git+ssh://git@github.com/quilletcms/quillet-js.git#<branch>`.
