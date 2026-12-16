# CI Pipeline: Planned Improvements

> Written after v1.18.1. Nothing here is done yet. The current pipeline is described in [development.md](development.md#4-continuous-integration).
> When you make one of these changes, remove it here and update development.md in the same commit.

## Where things stand

`.github/workflows/ci.yml` ("CI Pipeline & Release") works. When v1.18.1 was released, all 90 runs on GitHub had passed (run #90, the v1.18.1 tag, took about a minute and published the release with the zip).

What it already does well:

- `npm ci` installs exactly what the lock file says, and npm downloads are cached.
- Every push to `master` and every pull request runs the type check and all unit tests.
- A `v*.*.*` tag publishes a GitHub Release with the zip and notes generated from the commits.

It checks less than a local `npm test` plus `npm run test:e2e` does, and a few things will break or cause trouble later. The gaps are listed below, most important first.

## 1. Browser tests do not run in CI

**Problem.** The Playwright tests in `tests/e2e/` (10 at v1.18.1) only run on a developer's machine. They cover what unit tests cannot: that a fresh install binds no shortcut keys, that the Web Lock is shared across contexts, that the AI runtime (`ort/`) loads under the extension's CSP, that the theme is set before first paint, and that favicons load. CI can pass a build that `npm run test:e2e` would fail.

**Change.**

- After the build, install the browser and run the tests:
  - `npx playwright install --with-deps chromium`
  - `npx playwright test`
- The fixtures already use the full Chromium build (`channel: 'chromium'`), which loads extensions in headless mode, so no display server should be needed.
- `playwright.config.ts` already switches to CI behaviour when `CI` is set: one retry, the `github` reporter, and `forbidOnly`.
- On failure, upload `test-results/` (the Playwright traces) as an artifact.
- Optionally cache `~/.cache/ms-playwright`, keyed on the Playwright version in `package-lock.json`.

**Check.** One CI run where the browser tests pass, and one deliberately broken run where they fail and the trace is uploaded.

## 2. The actions run on Node 20, which GitHub has deprecated

**Problem.** Every run shows this warning: actions/checkout@v4, actions/setup-node@v4, actions/upload-artifact@v4 and softprops/action-gh-release@v2 target Node 20 and are being forced to run on Node 24. They work today but will break once GitHub drops Node 20 for actions. (This is separate from the Node 24 that `setup-node` installs for the build itself.)

**Change.** Move each action to its newest major version that runs on Node 24. Check each action's releases page for the right version at the time.

**Check.** A run with no Node 20 warning in the annotations.

## 3. Nothing checks that the tag matches the app's version

**Problem.** A tag that does not match the code is published anyway. For example, `v1.19.0` pushed on code that still says 1.18.1 makes a "v1.19.0" release whose extension reports 1.18.1 (WXT takes the manifest version from `package.json`).

**Change.** On tag runs, before building, fail unless all three version sources match the tag:

- `package.json` `version`;
- `package-lock.json`'s root `version`;
- `APP_VERSION` in `src/lib/version.ts`.

For example, compare `v$(node -p "require('./package.json').version")` with `$GITHUB_REF_NAME`, and do the same for the other two.

**Check.** A test tag on a throwaway branch fails when it does not match, and the next real release passes.

## 4. Every job can write to the repository

**Problem.** `permissions: contents: write` is set for the whole workflow, so pull-request builds and ordinary pushes run with write access. Only the release step needs it.

**Change.**

- Set `permissions: contents: read` at the top of the workflow.
- Move the release into its own job with `contents: write`:
  - it runs only on tags;
  - it runs after the build job (`needs: build-and-test`);
  - it publishes the zip it downloads from the build job's artifact.

**Check.** A pull-request run still passes, and the next tag still publishes its release.

## 5. The same work is done more than once

**Problem.**

- The "Prepare WXT Types" step (`npx wxt prepare`) repeats what `npm ci` already runs through the `postinstall` script.
- The type check runs twice: `npm run test` and `npm run build` both start with `tsc --noEmit`.
- The extension is built twice: `npm run build` builds it, then `npm run zip` builds it again before zipping. (`wxt zip` always builds first; checked locally.)

**Change.** Use these steps:

1. `npm ci`
2. `npm run typecheck`
3. `npx vitest run`
4. `npm run zip`: builds `.output/chrome-mv3/` and zips it.
5. The browser tests (item 1), against that same build.

Keep the local scripts as they are. They are meant to be run one at a time.

**Check.** A run passes and takes less time than before.

## 6. A newer push does not cancel an older run

**Problem.** Two quick pushes to the same branch both run to the end. This is minor now, but it will matter once the browser tests make runs longer.

**Change.** Add a `concurrency` group keyed on the workflow and `github.ref`. Set `cancel-in-progress: true`, except on tag runs, so a release is never cancelled halfway.

**Check.** Two pushes in a row: the first run is cancelled.

## 7. Nothing keeps actions and packages up to date

**Problem.** The Node 20 warning (item 2) went unnoticed because nothing tracks updates.

**Change.**

- Add `.github/dependabot.yml` with weekly updates for `github-actions` and `npm`.
- Group minor and patch npm updates into one pull request so they don't flood the repository.
- These pull requests are checked by the same CI, browser tests included once item 1 is done.

**Check.** Dependabot opens its first pull requests and CI runs on them.

## Worth considering later

- **Pin actions to commit SHAs** instead of version tags, so a moved tag cannot change what runs. Dependabot (item 7) can keep the SHAs current.
- **A coverage floor.** Line coverage is about 91% (`npm run test:coverage`). A threshold in `vitest.config.ts`, a little below the current figure, would catch large drops.
- **A size check on the zip.** The zip is about 13–14 MB, mostly the AI runtime, and the unpacked build carries it twice ([known_issues.md](known_issues.md), open item 1). A step that fails when the zip grows past a set limit would catch accidental growth.
