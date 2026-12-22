# Known Issues & Remediation Log

> Last updated for v1.19.0 (the audit of v1.17.0, its fixes, the grouping redesign, the UI/UX review fixes, the runtime shipped once, and the UI/UX analysis fixes).
>
> - **Part 1** lists what is still open.
> - **Part 2** records every issue found in the audit and how it was fixed, so reviewers can trace each change.
>
> Severity: 🔴 data loss possible · 🟠 wrong behaviour or misleading UI · 🟡 polish, performance, maintenance.

---

## Part 1 — Open issues

### Needs verification in a real browser

All fixes below are covered by unit and DOM tests. Some, however, depend on Chrome behaviour that the jsdom/happy-dom test environment cannot reproduce. `npm run test:e2e` (Playwright, see [development.md](development.md#browser-tests-playwright)) now checks most of them automatically in a real Chromium; the items marked **manual** still need a person. Load `.output/chrome-mv3` unpacked before releasing:

1. **Keyboard commands.**
   - The save commands have no default keys. On a fresh install, `chrome://extensions/shortcuts` should show them as "Not set", and Alt+Shift+W/E/S should reach pages and other extensions.
   - With Settings → Keyboard Shortcuts on and keys chosen, they save; with it off, they save nothing, the toolbar icon shows "off", and Settings warns that the keys are still reserved.
   - On an **update** from a version that suggested Alt+Shift+W/E/S, Chrome may keep the old bindings. Settings then shows the reserved-keys warning with a link to clear them.
   - *Automated:* a fresh install binds no keys.
   - **Manual:** choosing keys, the setting on and off, and the update case (Playwright cannot bind keys or simulate an update).
2. **Web Locks across contexts.** `storageQueue` uses `navigator.locks`. *Automated:* a slow locked write from the dashboard and a background save both survive (the test fails when the lock is not shared).
3. **ORT loading without `web_accessible_resources`.**
   - *Automated:* the build holds exactly one `.wasm` (the bundled ONNX Runtime under `assets/`), the embedding worker points at it, and it loads from the extension origin and compiles under the extension CSP.
   - **Manual:** run Intelligent Grouping once (the model download is not automated). Done on 2026-12-17 after the runtime moved from `ort/` to the copy bundled into the worker: grouping started and showed its preview.
4. **`public/theme-init.js` runs before first paint** in the popup and the dashboard. *Automated:* the dark theme is set before `<body>` exists.
5. **Favicons from `chrome-extension://<id>/_favicon/`.** *Automated:* the endpoint serves an image, and saved tabs show loaded favicons in the dashboard. **Manual:** a glance at the popup, the Inspector and the Domain Sorter.

### Manual checks to do

These fixes from the [UI/UX analysis](uiux_analysis.md) pass their automated tests, but the test browser cannot show the last step. Check each one once in a real Chrome with `.output/chrome-mv3` loaded unpacked (`npm run build` first). When a check passes, delete its row; when it fails, move it to **Open items**.

| Done | Check | Steps | Expected | Why it needs a person |
|---|---|---|---|---|
| ☐ | **Placeholders survive an update** (R6) | 1. In Settings → Saving & Restoring, set After Restoring Collection to **Remove from TwoTab**. 2. Restore a collection of 20 web pages. 3. Switch to 2 of the tabs that have not loaded yet. 4. At `chrome://extensions`, click the reload icon on TwoTab's card. 5. Open the dashboard | The placeholders close, and every page that had not loaded is in a new collection, "Unopened tabs from before the update". In a new window the first tab loads at once, so that is 17 tabs | The test browser treats every tab as visible, so placeholders load at once, and the extension does not come back after a reload there |
| ☐ | **Restoring and saving from the toolbar popup** (O1, O2) | 1. Click the TwoTab icon in the toolbar and restore a collection of 11 or more tabs. 2. Count the tabs in the new window. 3. Click the icon again and choose **Save Window**. 4. Open the popup once more within 10 minutes | Step 2: every web page of the collection is there. Step 4: the popup says how many tabs were saved, and how many stayed open and why | Tests open the popup as a page in a tab. Chrome closes the real popup when another window or tab takes over |
| ☐ | **Save Selected Tabs on a tab outside the selection** (M11) | 1. Select two tabs in the tab strip (⌘/Ctrl-click). 2. Right-click a third tab and choose TwoTab → **Save Selected Tabs** | Only the third tab is saved and closed; the two selected tabs stay open | Tests cannot open Chrome's own tab menu |
| ☐ | **A private page is not offered for deletion** (O25) | 1. Save a link to an issue in a private GitHub repository that you can open. 2. Run Tools → Link Health → **Scan Library**. 3. Open **Review N Broken Links** | The link is listed as one that may only need a sign-in, and its checkbox starts unticked | It needs a real private page; tests answer every address locally |

### Open items

| # | Sev | Issue | Notes |
|---|---|---|---|
| 3 | 🟡 | **Names of mixed topics can still be weak** | Most topics get a clear keyword name ("Python", "Tokyo & Japan"), and weak ones are now named after a general topic when one fits well. Topics that mix several subjects can still get a vague name ("Online"), or one taken from a common foreign word |
| 8 | 🟡 | **The Arabic-script reference mean comes from only 18 sample tabs, and Cyrillic and CJK have none** (they use the Latin one) | Centring only leans on the reference for small selections. More non-Latin sample tabs, or a multilingual model, would improve small Persian, Russian or Japanese selections |

Items 1, 2 and 4–7 and the Re-scan All question are fixed; see [Remaining issues fixed](#remaining-issues-fixed). Item 9, the smaller UI/UX review findings, is fixed; see [UI/UX review fixes](#uiux-review-fixes-v1181).

A second, full [UI/UX analysis](uiux_analysis.md) followed on v1.18.2. Its [fix log](uiux_analysis.md#part-4--fix-log) lists every finding with its commit. All of them are fixed or decided; four fixes are listed under [Manual checks to do](#manual-checks-to-do).

### By design (documented, not bugs)

- **Domain Sorter "Auto-Organize"** replaces all active collections. The dialog says so, the confirm button is styled as destructive, and a snapshot is taken first.
- **Intelligent Grouping** changes only the collections you choose (unnamed ones by default). Tabs that fit no group stay where they were, and Undo is offered after applying.
- **The semantic scan cache** stores embeddings in `chrome.storage.local` for 24 h. Expired entries are deleted, and Clear All removes them.
- **The stored AI analysis** keeps each tab's embedding in IndexedDB with no expiry, so tabs are analysed only once. Clear All Data and Remove Model empty it.
- **Sorting new tabs** is only offered once the model is on the device, and only into collections you named.
- **Recently Closed** records every tab you close in the browser, except internal pages, incognito tabs, and tabs TwoTab closes after saving them.
- **Save All Windows** closes the saved tabs but keeps every window open, with a New Tab page. Pop-up windows and installed apps are left alone.
- **Save Tab** and **Save Selected Tabs** make one collection even when the tabs come from different Chrome tab groups; only saving a window splits by group.
- **Inspector restores** always keep the collection. Card restores follow the "After Restoring Collection" preference.

---

## Part 2 — Remediation log (audit findings → fixes)

Commits on `fix/audit-remediation`:

- storage `0216831`
- background `020201f`
- link-health `74cfda7`
- dashboard `6681a80`
- duplicates `3e56885`
- domain-sorter `e0acdd5`
- stale-tabs `0fb8d24`
- semantic `8de7221`
- hygiene `fcf658b`
- ui/privacy `f88ae15`
- tokens `ed41802`
- tests `131e472`
- help `9513a26`
- docs `22fb7cb`
- review fixes `5bfdaba`
- remove unused visualisations `cc9dbb9`
- test helpers `6979d90`
- test suite `203d137`
- test docs `40e8e71`
- test-audit fixes `8b6203a`
- remaining known issues `73f8695`

### 🔴 Data integrity

| Finding | Fix |
|---|---|
| Opening the Inspector during a search edited the wrong tabs; Undo could delete the hidden tabs | Inspect, Restore and Copy look up the full stored group by id (`findStoredGroup`). Undo uses `setGroupTabs` |
| Card Restore/Copy during a search acted on the matching tabs only, then deleted the whole group | Same fix |
| Tools received stale data, or the archive when opened from the Archive view | `ToolsView` always gets the current active library. All tool mutations re-read storage through `updateLibrary()` |
| Edits to archived groups silently did nothing | Group helpers locate the group in either list (`mutateGroupById`). Remove-after-restore uses `deleteGroupFromAnyList` |
| JSON "Replace All" with `{}` or a bare array wiped the library | Payloads without groups are rejected. Bare arrays are imported as legacy backups. Replace asks for confirmation and snapshots first |
| Extract followed by Undo duplicated tabs | Undo removes the extracted group |
| Inspector selection indices went stale after deletes and reorders | Selections are re-mapped (`shiftSelectionAfterRemoval` / `shiftSelectionAfterMove`) |
| Cross-context write races (per-context queue; popup saved unqueued; tools read outside the queue) | Web Locks serialise writes across all contexts. The popup saves through the background. `updateLibrary()` reads inside the lock |
| Auto-Organize silently lost data and its preview did not match the result | One `planAutoOrganize()` powers both preview and write. Merged duplicates are reported, ages are kept, and the replacement is clearly warned |
| Duplicates "Clean All" removed same-title matches (different URLs), ignored filters, and collapsed Gmail threads | Clean acts on the shown clusters and excludes same-title matches unless that filter is chosen. Routing fragments are kept |
| Shallow backup ring (5 snapshots, churned by forced snapshots); `_emergencyBackup` could not be restored | 10 snapshots, never a duplicate of the latest. Clear All writes a normal restorable snapshot. Restores snapshot the current state first |
| Intelligent Grouping Apply overwrote changes made meanwhile; the preview closed on failure | Apply refuses when the scanned groups changed and offers a re-scan. The preview stays open on failure. Undo is offered after applying |
| Re-importing TwoTab's own HTML or CSV export produced junk tabs | A new `importParsers.ts` reads Netscape HTML, CSV, Markdown and OneTab text. All five export formats now round-trip (local files and browser pages were still dropped until finding R2 of the [UI/UX analysis](uiux_analysis.md)) |
| Stale indices in tool single-deletes could remove a different tab | `removeTabsByRef()` verifies every tab by URL before removing it |

### 🟠 Behaviour and labels

| Finding | Fix |
|---|---|
| The ⌘S / ⌘⇧S / ⌘⌥S shortcuts did not exist | Real `chrome.commands` (`Alt+Shift+W/E/S`, rebindable). Hints read the live bindings (`useCommandShortcuts`). A "Customize keyboard shortcuts…" link was added |
| Save Window closed tabs it had not saved (including the dashboard) | Only the saved tabs are closed. A New Tab page opens only if the window would otherwise close |
| The popup's Save Tab ignored Protect Pinned Tabs | It uses the background `saveActiveTab` |
| Tabs closed by a save appeared in Recently Closed | They are excluded (`tabsClosedBySave`) |
| Inspector restore ignored preferences, and was labelled "Restore All" | It uses the user's lazy-load settings with explicit destination overrides, reports its result, and is labelled "Restore" |
| Lazy-load settings had no UI | Settings → Dormant Tab Restoration (Large Collections Only 5/10/15/20, Always, Never) |
| The Clear All dialog claimed preferences were wiped | The text matches the behaviour. Clear All also removes caches and keeps a snapshot |
| Removing one card tab removed every duplicate of its URL | A single tab is removed (`deleteTabFromGroup`; since the UI/UX review, `removeTabWithUndo`) |
| The dashboard listened for a misspelled key (`archivedTabGroups`) | Listens to `archivedGroups`. Preference changes merge over defaults |
| Link Health scans could hang (Stop, or the offline timeout) and orphan the controller; the worker died with "scanning" persisted | Both wait gates are woken. Superseded controllers are ignored. Stale state is recovered on worker startup |
| Paused requests were recorded as "Aborted by parent signal" | Abort controllers are created when a request starts, and scan aborts are re-queued |
| Login redirects counted as "redirected", so Update could save login URLs; transient failures were cached for 7 days | Sign-in redirects are classed as `protected`. `unreachable` and 429 results expire after 6 h. Redirect updates avoid duplicates |
| Labels did not match behaviour (Cold Storage/Broken Links were active groups, "100% Reversible", "Plain URLs", "Est. Memory Saved", ungrouped "kept in window", "Zero network" while downloading, success-styled errors, `vv1.17.0`, the CSV hint) | All corrected. Quarantine and Bundle now place their groups in the Archive |
| Privacy claims overstated (Google Fonts, Google S2 favicons, persisted embeddings) | The Fonts import was removed. Favicons come from Chrome's local `_favicon` endpoint. Embeddings are documented and cleaned up |
| Semantic consent inferred from any cached file; no way to remove the model | Only cached `.onnx` weights count as consent. Settings → Remove Model was added |
| No timeouts in the semantic pipeline; cancel leaked promises | A 2-minute inactivity watchdog. `terminate()` rejects pending requests and always terminates the worker |
| Stale Tabs crashed the dashboard on a malformed URL | Uses `getSafeDomain` |
| The pre-paint theme script was blocked by the CSP | Moved to `public/theme-init.js` |
| The dedup normaliser mishandled `/a/?q=1`, had an unreachable port branch, and its comments claimed generic m. handling | Trailing slashes are stripped from the path. Known mobile mirrors are handled explicitly |
| No Public Suffix List for hosting platforms | `HOSTING_PLATFORM_SUFFIXES` + `getRootDomain()` |
| The Stale Tabs Markdown export broke links containing `)` | `escapeMarkdownUrl()` |
| The Help Center drifted from the product | Content rewritten to match the product |

### Independent review of the branch

An independent review of the full branch diff found four defects in the new code, plus one older bug. All are fixed and covered by regression tests:

| Finding | Fix |
|---|---|
| HTML bookmark import merged sibling folders with the same name (for example several "Window Group"s) | Each folder occurrence becomes its own group |
| A paste starting with a `# heading` was treated as Markdown, so plain URLs were dropped; Markdown files with bare URLs imported nothing; bare IPv4 addresses were rejected | Only real Markdown links trigger Markdown mode. The Markdown parser also accepts bare URLs, bullets and `url \| title` lines. IPv4 addresses are accepted |
| Restarting Intelligent Grouping during the 1.5 s dispose grace period reused the dying worker, and the run hung | `terminate()` detaches the worker before waiting, and the old worker's replies are ignored |
| The Undo snapshot timestamp was read after the lock was released, so a concurrent backup could make Undo a no-op | `updateLibrary` reported the pre-change snapshot inside the lock (since finding O9 of the [UI/UX analysis](uiux_analysis.md), Undo reverses the change itself through `onUndo` instead of restoring a snapshot) |
| (Older bug) Cancelling a scan dropped queued requests without settling them, so `scan()` never resolved | `DomainRateLimiter.clearQueue()` rejects dropped tasks |

### Test suite audit

Every test file was reviewed for whether it exercises production code and can fail when behaviour breaks.

| Finding | Fix |
|---|---|
| About two-thirds of the semantic "e2e" suites tested a reference copy of the code (`oracle.ts`), an in-file mock provider, or literals they set up themselves (e.g. `expect(27).toBe(27)`). Some encoded behaviour the product does not have (a WebGPU fallback, `EMBED_BATCH` messages, a 5-snapshot cap, "no embeddings in storage"). One file imported another test file, running 33 tests twice | Removed. Cases worth keeping were ported to the production unit tests with expectations taken from production. The real suites moved to `tests/integration/semantic/` |
| Tests that could not fail: assertions only inside un-awaited timers, `toBeDefined()` on values that can be `null`, assertions behind `if`, "open the dialog, click Cancel, assert nothing", a concurrent-write test that passed without the queue, a regex test that passed with an unescaped regex | Rewritten to assert stored state and what the user sees. New key tests were checked by breaking the production line they guard |
| Tests that passed for the wrong reason: clustering and naming regressions whose "unrelated" tabs were too far apart to ever merge, and a centroid-naming test that produced the same name without embeddings | Rebuilt with close vectors; each fails when the logic it guards is disabled |
| Order-dependent leaks (`useTheme`, `dormant`) and globals never restored (`fetch`, `navigator.clipboard`, `matchMedia`, `window.location`) | Shared `tests/helpers/chromeMock.ts`, `vi.stubGlobal` plus `unstubGlobals: true`. The suite passes under `--sequence.shuffle` |
| Wall-clock assertions ("within 50 ms") that failed under coverage | Removed or moved to fake timers |
| A copy of the dashboard's colour-count logic was tested instead of the real code | Extracted as `countGroupsByColor()` in `storage.ts` and tested there |
| `tests/` was never type-checked; fixtures used the wrong `TabGroup` shape | `tsconfig.json` includes `tests/`; fixtures fixed |
| The real-data evaluation ran inside `npm test` whenever a local export was present (model download, slow, writes files) | Moved to `tests/eval/`, run only with `npm run eval` |
| Untested: the embedding worker, Intelligent Grouping apply/Undo/conflict/failure in the dashboard, restore, export/import, backups, Link Health scan messages, write-failure paths | Covered. Line coverage 82% → 90%, branches 72% → 79%; `clustering.ts` 64% → 93% from unit tests alone; the worker 0% → 100% |

### Found by the test audit, then fixed

Each fix has a test that fails on the old code.

| # | Finding | Fix |
|---|---|---|
| T1 | Dashboard archive, unarchive, Recently Closed remove/clear, export, copy export and the Inspector's delete had no error handling: a storage failure was an unhandled rejection with no message | Each shows an error toast and reloads the library |
| T2 | Popup delete and restore failures were only logged | Both show an error. The delete dialog closes so the message is visible. The popup toast now has `role="alert"` / `role="status"` |
| T3 | Link Health pause/resume/stop were thought able to fail without answering | Not reachable today (the scan-state read and write already catch storage errors), but the three handlers now share one helper that always answers, with `{status:'error'}` if anything throws |
| T4 | One group with an invalid or missing date made the date sort return NaN, leaving valid groups unsorted | Invalid dates sort as the oldest |
| T5 | Without a `Worker`, the embedding provider reported `ready` and returned all-zero vectors | `initialize()` fails and the provider goes to `error`; there is no zero-vector path left |
| T6 | Equal names always counted as compatible topics, so the strict second-stage bar for single-word and generic names never applied | Compatible-topic matching applies only to different names |
| T7 | On a multi-topic platform an unrelated tab next to a real pair was absorbed into it; products sharing only "مدل" (model) were grouped under that word | Only tabs containing the naming phrase stay on a multi-topic host; phrases made only of boilerplate or generic nouns no longer count as shared |
| T8 | Stale Tabs archive/bundle/delete errors rendered behind the still-open dialog, so screen readers did not announce them | The dialog closes on error, as in the other tools |
| T9 | Closing the Inspector before its opening animation frame could call `onClose` twice | The opening frame is cancelled when closing starts |
| T10 | Stored Link Health scan state was used unvalidated; an empty favicon URL rendered `<img src="">`; the Recently Closed remove button had no accessible name; the badge reset sat outside its `try`; `VALID_GROUP_COLORS` duplicated `colors.ts`; `archiveMultipleGroups` / `deleteMultipleGroups` had no callers | Scan state is validated field by field; a globe icon replaces a missing favicon; the button has an `aria-label`; the reset is guarded; the colour list is derived from `TAB_GROUP_COLORS`; the two unused functions were removed |

### Keyboard shortcuts made opt-in

| Finding | Fix |
|---|---|
| The save shortcuts (Alt+Shift+W/E/S) were bound on install. They close tabs, so a stray key press could close a window, and Chrome reserved the keys away from websites and other extensions | The commands have no default keys, and a **Keyboard Shortcuts** setting (off by default) gates them in the background. Settings guides the user to choose keys, and warns with a link when keys are still reserved while the setting is off |
| The Help Center shortcut table showed the default capture keys, not the user's bindings | The cheatsheet shows the live binding, "No key set", or "Off" |

### Remaining issues fixed

| Was | Finding | Fix |
|---|---|---|
| Open #2 | Semantic clustering was O(N³) in the worst case, ran on the dashboard's main thread, and had no cap on tab count | Topic grouping uses average linkage through the nearest-neighbour chain, O(N²): about 1.7 s for 1,679 tabs. It runs in a dedicated worker (`clustering.worker.ts`) with progress and Cancel, so the page stays responsive. Above 5,000 tabs it keeps one summed vector per group instead of every pair's similarity (same groups, memory linear in the tab count), so there is no limit on library size: 20,000 tabs cluster in about 2 minutes |
| Open #7 | Nesting `storageQueue.enqueue()` deadlocked silently: the inner operation waited on the outer one | Browsers have no async-context API, so a nested call cannot be detected reliably in production. Instead the test setup (`tests/setup/storageQueueGuard.ts`) tracks queued work with Node's `AsyncLocalStorage`, and a nested call fails every test that reaches it with `StorageQueueReentrancyError`. In production a watchdog logs an error when one operation holds the queue for more than 30 s, so a hang is visible instead of silent |
| Open #5 | Single deletes in the Tools ran without confirmation | Each one now shows a toast with **Undo** for 10 s (paused while hovered or focused). Undo puts the exact tabs back where they were (`restoreRemovedTabs`), recreating a pruned collection at its old position, restoring into the Archive if the collection moved there, and keeping any other changes made meanwhile. Snapshots remain as a second line of recovery |
| Product question | Re-scan All cleared every Link Health result before re-checking | Re-scan All re-checks every link but keeps the previous results visible and cached until each one is replaced, so stopping midway loses nothing |
| Open #4 | Every progress tick broadcast the full results map (O(n²) messaging); a HEAD timeout was not retried | Progress messages carry only the newest result; the full map is sent once on completion. A HEAD timeout is retried once with GET before the link is reported as timed out |
| Open #6 | About 65 raw palette classes (blue/purple/orange…) in Link Health, Stale Tabs and Duplicates | Replaced by the `info` token and two new category tokens, `archive` and `highlight`, defined for every theme. `src/assets/designTokens.test.ts` fails on any new raw palette class and checks that every theme defines every status and category token |
| Open #1 | The ONNX Runtime WebAssembly binary (~26 MB) shipped twice, once copied from `public/ort/` (used) and once emitted by Vite from `onnxruntime-web` (unused), so the unpacked build was about 53 MB and the zip about 14 MB | The worker imports the bundled binary's URL and sets only `wasmPaths.wasm`, so onnxruntime-web uses the glue bundled into the worker; `public/ort/` is deleted. The build is about 28 MB and the zip about 7.4 MB. A browser test checks that the build holds one `.wasm` and that the worker points at it |
| Manual browser checklist | Chrome-only behaviour was verified by hand | Playwright tests (`npm run test:e2e`) load the built extension in Chromium and check the shortcut bindings, cross-context locking, the pre-paint theme, favicons and the ORT files |

### UI/UX review fixes (v1.18.1)

| Sev | Finding | Fix |
|---|---|---|
| 🟠 | Narrow windows broke the dashboard: at 1024 px the header overflowed and cut off Save Window; the grid kept 3 columns at every width, so card titles collapsed and Restore buttons were clipped; the sidebar stayed open | The grid's width observer never attached, because the grid first renders a loading placeholder without its ref; it now follows the element through a callback ref, so columns follow the real width (cards ≥ 280 px). Below 900 px the header shows icon-only buttons (names kept in tooltips and `aria-label`), and the sidebar starts collapsed without changing the saved choice |
| 🟠 | Settings said "1 of 5 preserved" while 10 snapshots are kept | The label reads `MAX_BACKUP_SNAPSHOTS`: "1 of 10 kept" |
| 🟠 | Keyboard focus on card buttons was invisible: the ✕ and the rename pencil stayed transparent when focused, and tab links had no focus ring | They appear on `:focus-visible`, and links and the pencil show a focus ring. The ✕ and the pencil have descriptive names ("Remove <tab>", "Rename <collection>") |
| 🟡 | One thing had three names: groups, collections and stashes | The UI says "collection" everywhere. "Group" is kept for Chrome tab groups and the groups Intelligent Grouping proposes. The Help Center calls the Inspector the "Collection Inspector" and still finds the old words |
| 🟡 | Removing one tab from a card needed a confirmation dialog, unlike the Inspector and the Tools | It is removed at once with **Undo** for 10 s (`removeTabWithUndo` / `restoreRemovedTab`). Undo puts the tab back in place; when the last tab took its collection with it, Undo brings the collection back where it was, following it to the Archive if it moved there |

The smaller findings of the same review (open item 9) were fixed next:

| Finding | Fix |
|---|---|
| A searched card said "1 tab" for a collection of 3, and matches were not highlighted | The count reads "1 of 3 tabs", and matching text is marked in tab titles and collection names |
| Unarchive used Restore's circular-arrow icon on the same card | Unarchive uses the archive-restore icon, with a tooltip that says where the collection goes |
| Page titles differed from the sidebar ("Preferences & Diagnostics", "Power Tools & Optimization", "Help & Shortcuts Guide") | Each page is titled with its sidebar name |
| On/off settings were "Protected", "On", "Enabled" buttons in different styles, plus status badges | One `Switch` (`role="switch"`) for every on/off setting, named and described for screen readers |
| AI settings sat under System & Storage Diagnostics, next to storage details | A Settings → **On-device AI** section holds the model status, Remove Model, Search by meaning and Offer to sort new tabs. The storage card uses plain words ("This browser", "No size limit", "Check Storage") |
| Technical wording ("4-tier URL normalizer", "Mirror Cleaner", "1-click batch destination optimizer", "Web Worker", "embedding") | Tools are titled with their names (Link Health, Duplicates, Domain Sorter) and described in plain words. The AI progress and consent dialogs and the Help Center no longer use model or runtime jargon (the consent dialog still did until finding O22 of the [UI/UX analysis](uiux_analysis.md)) |
| Link Health showed three scan buttons before any scan | **Scan Library** is the only one until there are results; then **Re-scan All** appears |
| Theme and export-format descriptions were cut off with no way to read them | They wrap instead of being truncated, as do the display-option descriptions |
| "Est. RAM Saved" assumed 95 MB per tab | It assumes 35 MB, the figure Duplicates already used, is shown as approximate ("~1.3 GB"), and a tooltip explains it. Later replaced by **This Week**, a plain count (finding M1 of the [UI/UX analysis](uiux_analysis.md)) |

### 🟡 Accessibility, polish, maintenance

| Finding | Fix |
|---|---|
| The Inspector was not a dialog and hijacked keys | `role="dialog"`, `aria-modal`, a focus trap and focus restore. Keys are ignored on buttons, menus and the confirm overlay. Alt+Arrow reorders. `onDragEnd` added. Reduced motion respected |
| Toasts were not announced and raced each other | `role="status"`/`"alert"` with `aria-live`, and a single timer |
| Selected/expanded state was not exposed | `menuitemradio`/`aria-checked`, `aria-pressed` and `aria-expanded` added. The Tools switcher is a `tablist` |
| `shadow-xs`/`shadow-2xs`/`ease-out-apple` generated no CSS; `@tailwindcss/postcss` was unused | Defined in the Tailwind config; the package was removed |
| Unused code and imports | `noUnusedLocals` enforced; about 80 unused symbols removed; dead CSS, handler and branches removed |
| Semantic visualisations (`SemanticConstellation`, `VectorSpectrum`, `CohesionRing`, `projection.ts`) were tested but never rendered | Removed with their tests |
| The colour palette was duplicated 5+ times | `src/lib/colors.ts` |
| Raw emerald/amber/rose classes | Replaced by the `success`/`warning`/`destructive` tokens |
| `web_accessible_resources: ort/*` exposed to every site; `sessions` permission unused | Both removed |
| Personal data in a tracked eval test; tautological tests | Anonymised; f16–f19 rewritten against real components |
| The real-world eval's diagnostic case had no assertions | It asserts prompt invariants and prints only with `TWOTAB_EVAL_VERBOSE=1` |
