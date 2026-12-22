# Development, Testing & Release

> Describes v1.19.0. On 2026-12-22, `npm test` passed with 54 test files and 1,323 tests, line coverage was about 92%, `npm run test:e2e` passed 11 browser tests, `tsc --noEmit` (with `noUnusedLocals`) reported 0 errors, and `npm run build` succeeded.

---

## 1. Toolchain

| Tool | Version (from `package.json` / lockfile) |
|---|---|
| WXT | ^0.21.3 (`@wxt-dev/module-react`) |
| React / React DOM | ^19.2 |
| TypeScript | ^7.0.2 |
| Tailwind CSS | 3.4.19 via PostCSS (the unused `@tailwindcss/postcss` v4 package was removed) |
| Vitest | ^4.1, with `happy-dom` and `@testing-library/react` |
| Transformers.js | `@huggingface/transformers` ^4.3.0 |
| Node | CI uses **Node 24**. Use 22.12 or later locally (WXT and Vite need it) |

**Path aliases.** `@/` and `~/` both point to `src/`. They are configured in `.wxt/tsconfig.json`, which `tsconfig.json` extends, and in `vitest.config.ts`.

---

## 2. Setup and scripts

```bash
npm install          # postinstall runs `wxt prepare` (generates .wxt/ types)
```

| Script | Command | Purpose |
|---|---|---|
| `npm run dev` | `wxt` | Dev build with hot reload. WXT launches a browser with the extension loaded |
| `npm run build` | `tsc --noEmit && wxt build` | Type-check, then produce `.output/chrome-mv3/` |
| `npm run zip` | `wxt zip` | Package `.output/twotab-<version>-chrome.zip` |
| `npm test` | `tsc --noEmit && vitest run` | Type-check (including `tests/`) plus the full test suite |
| `npm run test:e2e` | `wxt build && playwright test` | Build, then run the browser tests in Chromium (see below). Not part of `npm test` |
| `npm run test:coverage` | `vitest run --coverage` | Test suite with a V8 coverage summary (HTML report in `coverage/`) |
| `npm run eval` | `TWOTAB_EVAL=1 vitest run` | Real-data semantic evaluation only (see below). Never part of `npm test` |
| `npm run showcase` | build, then `scripts/showcase/capture.mjs` and `render.mjs` | Regenerates the README pictures in `.github/assets/` (see below) |
| `npm run typecheck` / `npm run compile` | `tsc --noEmit` | Type-check only (the two scripts are identical) |

### Loading unpacked

1. Run `npm run build`.
2. Open `chrome://extensions` and enable Developer mode.
3. Click **Load unpacked** and select `.output/chrome-mv3`. Do not select the repository root.

### Why `tsc --noEmit` is mandatory

WXT, Vite and esbuild strip types without checking them. The project's quality rule is that the build and test scripts must type-check first.

`tsconfig.json` enables `strict` and `noUnusedLocals`, so dead imports and variables fail the type check (and therefore `npm test` and `npm run build`).

---

## 3. Test layout

| Location | Kind |
|---|---|
| `src/lib/*.test.ts` | Engine unit tests: storage (including the integrity guarantees), importParsers, deduplication, domainOrganizer, linkHealth, staleTabs, theme (including the `theme-init.js` parity checks), colors, version, utils, sorting and filtering |
| `src/lib/semantic/*.test.ts` | Semantic module unit tests (normalisation, similarity, clustering, naming, provider, reorganiser, scan cache) |
| `src/workers/embedding.worker.test.ts` | The embedding worker's message protocol, with `@huggingface/transformers` mocked |
| `src/hooks/*.test.ts` | `useTheme` (ripple and storage guard) and `useCommandShortcuts` |
| `src/entrypoints/__tests__/background.test.ts` | Background worker: listeners, context menus, commands, saves, Link Health messages |
| `src/entrypoints/__tests__/dormant.test.ts` | Dormant page sanitising and wake behaviour |
| `src/entrypoints/{popup,tabs}/App.test.tsx` | The mounted popup and dashboard, driven like a user: saves, restores, import/export, backups, Intelligent Grouping apply/undo |
| `src/components/**/*.test.tsx` | Inspector, Tools, Help and semantic component tests |
| `tests/integration/semantic/` | Production `clusterTabs` and naming on an invented mixed library, plus privacy and UX guards |
| `tests/eval/` | Real-data evaluation. Excluded from `npm test`; run with `npm run eval` |
| `tests/helpers/` | Shared test code: `chromeMock.ts`, `vectors.ts`, `fixtures.ts` |
| `tests/setup/` | Vitest setup: `storageQueueGuard.ts` makes a nested `storageQueue.enqueue()` fail the test |
| `src/assets/designTokens.test.ts` | Fails on raw Tailwind palette classes; checks every theme defines every token |
| `tests/e2e/*.e2e.ts` | Playwright browser tests of the built extension. Run with `npm run test:e2e` |

**Shared Chrome mock.** `tests/helpers/chromeMock.ts` installs an in-memory `chrome` global with `installChromeMock({ local, session })`. It behaves like Chrome where tests depend on it:
- Storage values are deep-cloned on every read and write, so code that mutates a fetched object without saving it is caught.
- `set`, `remove` and `clear` fire `chrome.storage.onChanged`, so cross-context sync can be tested.
- Write failures can be injected with `mock.local.failWritesWith = 'message'`. Callback-style calls see `chrome.runtime.lastError` only while the callback runs; promise-style calls reject.
- `createEvent()` builds any `chrome.*` event with `emit()` for tests.

Call it in `beforeEach`. `vitest.config.ts` sets `unstubGlobals: true`, so the global (and anything else stubbed with `vi.stubGlobal`) is removed after every test.

**Synthetic embeddings.** `tests/helpers/vectors.ts` generates deterministic 384-d unit vectors with controlled cosine similarity, so clustering and naming tests run without the real model. Use `topicEmbedding` for anything that goes through `clusterTabs`: it adds the shared component real embeddings have, which the topic engine's centring removes. Plain random vectors lack it and come out of centring closer together than real unrelated tabs.

**Quality rules.**
- Tests exercise production code and assert user-visible results or stored state, not just that a mock was called. A test must be able to fail when the behaviour breaks.
- Top-level containers are mounted, and disclosure branches (dialogs, accordions, menus, sub-tools) are clicked open, so deferred JSX is actually evaluated.
- No wall-clock assertions: use fake timers. No `toBeDefined()` on values that can be `null`. No assertions hidden behind `if`.
- Tests must not depend on order. Check with `npx vitest run --sequence.shuffle`.

### Useful commands

```bash
npx vitest run src/lib/storage.test.ts          # one file
npx vitest run src/components/tools             # one folder
npx vitest --watch                              # watch mode
npm run test:coverage                           # coverage summary + coverage/index.html
npx vitest run --sequence.shuffle               # check for order-dependent tests
```

`vitest.config.ts` resolves the `@`/`~` aliases with `fileURLToPath(new URL('./src', import.meta.url))`.

### Browser tests (Playwright)

Some behaviour exists only in a real Chrome: shortcut bindings, Web Locks shared between the service worker and pages, the pre-paint theme script, the `_favicon` endpoint, Chrome's tab groups, the extension CSP and real layout (the dashboard at narrow window widths). `tests/e2e/` checks these against the built extension.

```bash
npx playwright install chromium      # once: downloads Playwright's Chromium
npm run test:e2e                     # builds .output/chrome-mv3, then runs the tests
npx playwright test                  # re-run against the existing build
```

- `tests/e2e/fixtures.ts` launches Chromium with a fresh temporary profile per test and loads `.output/chrome-mv3` with `--load-extension`. Extensions need the full Chromium build (`channel: 'chromium'`), which also runs headless.
- Web pages the tests open use `https://e2e.twotab.test`, answered locally by a route handler, so the tests need no network.
- Files are named `*.e2e.ts` so Vitest never picks them up. Failures keep a trace in `test-results/` (gitignored).
- Playwright's key presses bypass Chrome's shortcut handling, so the shortcut test checks the live bindings with `chrome.commands.getAll()` instead.

### Real-world semantic evaluation

Two evaluations use **real** embeddings from the extension's own model, run in Node. They are evaluations, not unit tests, so `npm test` never runs them; `npm run eval` runs both.

**Labelled sample library** (`tests/eval/labelled_library_eval.test.ts`)

- **Input.** `tests/eval/fixtures/labelled_library.json`: 221 invented tabs (16 topics and 24 unrelated tabs, in English, Persian, Spanish and German), each labelled with its topic. It contains no real user's data, so it is committed.
- **What it measures.** For Broad, Balanced and Focused: precision (of the tab pairs placed together, the share that belong together), coverage (topic tabs placed in some group), completeness, unrelated tabs placed, and how often a "Needs a look" suggestion is right. It also checks that small selections (one window about one subject) still form their topics.
- **Bars.** At Balanced: precision ≥ 85%, coverage ≥ 65%, unrelated tabs placed ≤ 25%, suggestion accuracy ≥ 70%.
- **Reference vectors.** It checks that `src/lib/semantic/referenceVectors.ts` still matches the model's mean embedding of the sample library, and prints new values when it does not (after a model change).
- **Embeddings** are cached in `.cache/labelled_embeddings.<dtype>.json`; a cold run downloads the model from huggingface.co. The scores are written to `eval_results/labelled_library.json`.

**Real export** (`tests/eval/real_world_export_eval.test.ts`) runs the full pipeline on a real TwoTab export.

```bash
npm run eval                                            # newest twotab-export-*.json in the repo root
TWOTAB_EXPORT=path/to/export.json npm run eval          # a specific export
```

- **Input.** `$TWOTAB_EXPORT`, or the newest `twotab-export-*.json` in the repo root (gitignored). Without one, the test is skipped.
- **Embeddings.** They are cached in `.cache/real_world_embeddings_cache.<dtype>.json` (today `q8`, the same weights as the extension), so vectors from different weights are never mixed. Missing embeddings are computed with the real `Xenova/all-MiniLM-L6-v2` model in Node, which **downloads it from huggingface.co** on first use. A cold run can take minutes.
- **Output.** Results are written to `eval_results/optimized_grouping.json` and compared with `eval_results/baseline_grouping.json`. Both are gitignored.
- **Assertions.** Sanity checks that hold for any sizeable library: most informative tabs are grouped, no topic holds more than 10% of the tabs, and clustering finishes within 20 s. Inspect the output for quality.

### README visuals

The pictures in the README are captured from the real, built extension, not drawn as mockups. `npm run showcase` rebuilds all of them in about five minutes.

1. **Capture.** `scripts/showcase/capture.mjs` loads `.output/chrome-mv3` in Playwright's Chromium with an invented demo library (`scripts/showcase/library.mjs`) and saves screenshots, plus the positions of the elements the animations point at, to `.cache/showcase/raw/`.
   - Every demo page is answered by a local stub, so Chrome records each site's favicon without visiting the real site.
   - The only network use is fetching each demo domain's favicon once from Google's favicon service into `.cache/showcase/favicons/`. Only the invented demo domains are sent. The extension itself never uses that service.
   - Intelligent Grouping uses the model copy that `npm run eval` leaves in `node_modules/@huggingface/transformers/.cache/`. Without it, the browser downloads the model from huggingface.co, as the extension does.
2. **Render.** `scripts/showcase/render.mjs` places the screenshots into the HTML scenes in `scripts/showcase/scenes/` and writes `.github/assets/`:
   - a dark and a light version of each picture, which the README picks with `prefers-color-scheme`;
   - for each animation, an animated WebP and a still PNG, shown to people who prefer reduced motion;
   - the Privacy Facts label, the download button and the social preview.

   Animations are computed frame by frame (nothing plays in real time) and encoded with `img2webp`, so every run gives the same result.

**When to rerun it:** after a visible UI change, and before a release.

**While working on a scene:** `node scripts/showcase/render.mjs hero --at 3.2,4.6` writes single frames to `.cache/showcase/` instead of the whole animation.

**Requirements:** `img2webp` on the `PATH` (`brew install webp`), and the macOS fonts Helvetica Neue and Iowan Old Style. Elsewhere, close fallbacks are used.

**Keep in step:**
- The Privacy Facts label (`scenes/privacy.html`) restates section 4 of [privacy_and_network.md](privacy_and_network.md). Change both together.
- The social preview, `.github/assets/social.png`, is not used by the README. Upload it by hand in the repository's **Settings → General → Social preview**.

---

## 4. Continuous integration

`.github/workflows/ci.yml` ("CI Pipeline & Release") runs on pushes to `main`/`master`, on `v*.*.*` tags, and on pull requests. It runs on `ubuntu-latest` with Node 24 and these steps:

1. `npm ci`
2. `npx wxt prepare`
3. `npm run test`
4. `npm run build`
5. `npm run zip`
6. Upload `.output/*.zip` as the `twotab-extension-build` artifact (kept 14 days).
7. On a tag only: create a GitHub Release with the zip and auto-generated notes (`softprops/action-gh-release@v2`).

In CI the real-world export is absent, so those evaluation tests are skipped.

The browser tests (`npm run test:e2e`) do not run in CI yet. This and other planned changes are listed in [ci_improvements.md](ci_improvements.md).

---

## 5. Versioning and releases

TwoTab uses SemVer with Conventional Commit messages:

- `feat(scope): …`
- `fix(scope): …`
- `refactor(…)`
- `style(…)`
- `test: …`
- `docs: …`
- `chore(release): bump version to vX.Y.Z`

The version lives in **three** places, and all three must change together:

1. `package.json`: `version`. WXT copies it into `manifest.json`.
2. `package-lock.json`, updated by npm.
3. `src/lib/version.ts`: `APP_VERSION`. This is the fallback shown in the UI when `chrome.runtime.getManifest()` is unavailable (for example in tests).

To make a release:

1. Check the working tree is clean.
2. Run `npm test` and `npm run build`.
3. Bump the version in all three places.
4. Commit with `chore(release): bump version to vX.Y.Z`.
5. Tag `vX.Y.Z`.
6. Push with `--tags`. CI builds the zip and publishes the GitHub Release.

### Release eligibility

Release for:

- user-facing features;
- important fixes;
- performance improvements;
- security or data-integrity work;
- schema changes.

Do not release for:

- refactors;
- tooling changes;
- test-only changes;
- documentation-only changes.

---

## 6. Local-only files (gitignored)

| Path | Purpose |
|---|---|
| `AGENTS.md`, `.agents/` | Agent guidelines, product-experience rules, project skills (release management, color/theme design system, silent-failure audit, feature development), and the shadcn MCP server config |
| `twotab-export-*.json`, `.cache/`, `eval_results/` | Real-world semantic evaluation data, and the README showcase's captures, favicon cache and frames (`.cache/showcase/`) |
| `coverage/`, `.output/`, `.wxt/`, `icon_ideas/` | Generated or scratch files |

Because `AGENTS.md` is untracked, contributors who clone the repo do not get it. The key conventions are summarised in [design_system.md](design_system.md) and in this document.

---

## 7. Conventions worth knowing before changing code

- **Storage.** All storage access goes through `src/lib/storage.ts`. Writes are serialised across popup, dashboard and service worker by `storageQueue` (Web Locks; see [architecture.md](architecture.md#61-storagequeue-cross-context-write-lock)).
  - For bulk changes use `updateLibrary(transform, { snapshot: reason })`. It reads the current lists inside the lock, so never build a write from a UI copy.
  - To remove tabs the UI saw, use `removeTabsByRef()`, which verifies each tab by URL.
  - Never call `storageQueue.enqueue()` from inside a queued operation. Tests fail if you do (`StorageQueueReentrancyError`).
  - To make a bulk change undoable, write it with `changeLibrary()`, whose result carries the `undo` record, and show it with `undoOption()` (`src/components/undoOption.ts`). Add a row to `src/lib/bulkUndo.test.ts`.
  - To make a removal undoable, keep the `undo` record from `removeTabsByRef()` / `removeTabsWithUndo()` and pass it to `restoreRemovedTabs()`.
- **Feedback.** Everything on the dashboard reports through one host: `const { show } = useToast()` (`src/components/Toaster.tsx`). Pass `{ undo }` for a step that can be undone and `{ action }` for any other button. A component that calls it needs a `<ToastProvider>` above it, also in tests.
- **Write helper.** Use `safeStorageSet`, not raw `chrome.storage.local.set`, so write failures reject.
- **Snapshots.** Bulk or destructive mutations must snapshot first (`updateLibrary`'s `snapshot` option does it in the same locked operation).
- **Group ids.** Use `generateUniqueGroupId()` or `appendTabGroup()`; never assume `Date.now()` is unique.
- **Colors.** Group tag colors come from `src/lib/colors.ts`; status colors use the `success` / `warning` / `info` / `destructive` tokens; tool category accents use `archive` / `highlight`.
- **Favicons.** Use `getFaviconUrl()` (Chrome's local endpoint), never a third-party service.
- **Shortcut hints.** Read them from `useCommandShortcuts()`; never hard-code key hints.
- **Styling.** Use semantic tokens (`bg-card`, `text-muted-foreground`, `text-destructive`, …) rather than raw palette classes. Use `cva` for variants.
- **Scrollable cards.** Use the three-tier layout: a `shrink-0` header, a `flex-1 min-h-0 overflow-y-auto` body, and an opaque `shrink-0` footer.
- **Pluralisation.** Pluralise count labels, e.g. `count === 1 ? 'tab' : 'tabs'`.
- **Behaviour changes.** When behaviour changes, update `src/components/help/helpData.ts` and these docs in the same change.
