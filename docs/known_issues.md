# Known Issues & Remediation Log

> Last updated on the `fix/audit-remediation` branch (after the v1.17.0 audit).
>
> - **Part 1** lists what is still open.
> - **Part 2** records every issue found in the audit and how it was fixed, so reviewers can trace each change.
>
> Severity: 🔴 data loss possible · 🟠 wrong behaviour or misleading UI · 🟡 polish, performance, maintenance.

---

## Part 1 — Open issues

### Needs verification in a real browser

All fixes below are covered by unit and DOM tests. Some, however, depend on Chrome behaviour that the jsdom/happy-dom test environment cannot reproduce. Check them manually by loading `.output/chrome-mv3` unpacked before releasing:

1. **Keyboard commands.**
   - `Alt+Shift+W` / `Alt+Shift+E` / `Alt+Shift+S` are suggested defaults. Chrome leaves a command unbound if its key conflicts with another extension.
   - Check `chrome://extensions/shortcuts` after installing.
2. **Web Locks across contexts.** `storageQueue` uses `navigator.locks`. Concurrent saves from the popup and from the dashboard should both survive.
3. **ORT loading without `web_accessible_resources`.**
   - The embedding worker loads `ort/*.mjs|wasm` from its own extension origin, which should not need web-accessible resources.
   - Run Intelligent Grouping once to confirm.
4. **`public/theme-init.js` runs before first paint** in the popup and the dashboard: there should be no light flash in a dark theme.
5. **Favicons from `chrome-extension://<id>/_favicon/`** render in the popup, the dashboard, the Inspector and the Domain Sorter.

### Open items

| # | Sev | Issue | Notes |
|---|---|---|---|
| 1 | 🟡 | **The ORT WASM (~26 MB) ships twice** (`assets/` and `ort/`), so the unpacked build is about 55 MB | The worker uses the `ort/` copy. Vite still emits a hashed copy because onnxruntime-web references it. A fix (point `wasmPaths.wasm` at the bundled asset URL and drop `public/ort/*.wasm`) needs browser verification |
| 2 | 🟡 | **Semantic clustering is O(N³) in the worst case and runs on the dashboard's main thread**, with no cap on tab count | Lance-Williams updates made it roughly 2.4× faster (7.3 s → 3.1 s on a 1,679-tab corpus). Moving clustering to the worker would remove UI jank on very large libraries |
| 3 | 🟡 | **Most tier-1/tier-2 semantic "e2e" suites test a reference implementation** (`tests/e2e/semantic/harness/oracle.ts`) or in-file mocks, not production code | The tautological f16–f19 suite was rewritten. Production behaviour is covered by `src/lib/semantic/*.test.ts`, f28, and the corpus/export runners |
| 4 | 🟡 | **Unused semantic visualisations ship in the source**: `SemanticConstellation`, `VectorSpectrum`, `CohesionRing`, `projection.ts` | They are tested but not rendered. Remove them, or wire them into the preview; this is a product decision |
| 5 | 🟡 | **Naming heuristics are tuned to the author's own export** (brand lists, Persian prefixes, game titles) | Naming quality on other libraries is unvalidated |
| 6 | 🟡 | **Link Health broadcasts the full results map on every progress tick** (O(n²) messaging), and a HEAD timeout is not retried with GET | Performance only |
| 7 | 🟡 | **Single-item deletes inside the Tools run without confirmation** | Every one is snapshot-protected (Settings → Rolling Backups) |
| 8 | 🟡 | **About 80 raw palette classes remain** (blue/purple/orange…), mostly in Link Health, Stale Tabs, Duplicates and `VectorSpectrum` | The status colours (emerald/amber/rose) were moved to tokens. The rest are category accents and could get their own tokens |
| 9 | 🟡 | **The Help Center shortcut table shows the default capture keys**, not the user's live bindings | Only the Core Workflows card and the save menus read `chrome.commands` live |
| 10 | 🟡 | **Do not nest `storageQueue.enqueue()` calls**: an operation that enqueues another would wait on itself | Use the `*Unlocked` helpers or `updateLibrary()` inside queued work (documented in `storage.ts`) |

### By design (documented, not bugs)

- **Domain Sorter "Auto-Organize"** replaces all active collections. The dialog says so, the confirm button is styled as destructive, and a snapshot is taken first.
- **Intelligent Grouping** replaces all active collections with the proposal. Undo is offered after applying.
- **The semantic scan cache** stores embeddings in `chrome.storage.local` for 24 h. Expired entries are deleted, and Clear All removes them.
- **Recently Closed** records every tab you close in the browser, except internal pages and tabs TwoTab closes after saving them.
- **Inspector restores** always keep the collection. Card restores follow the "After Restore" preference.

---

## Part 2 — Remediation log (audit findings → fixes)

Commits on `fix/audit-remediation`:

- storage `8348843`
- background `ebd5003`
- link-health `b3edc96`
- dashboard `9db80a9`
- duplicates `0745e43`
- domain-sorter `8cda958`
- stale-tabs `405a07c`
- semantic `7dc32f4`
- hygiene `46718f5`
- ui/privacy `be8c6f3`
- tokens `52b4bdc`
- tests `7a9fa15`
- help `aa70071`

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
| Re-importing TwoTab's own HTML or CSV export produced junk tabs | A new `importParsers.ts` reads Netscape HTML, CSV, Markdown and OneTab text. All five export formats now round-trip |
| Stale indices in tool single-deletes could remove a different tab | `removeTabsByRef()` verifies every tab by URL before removing it |

### 🟠 Behaviour and labels

| Finding | Fix |
|---|---|
| The ⌘S / ⌘⇧S / ⌘⌥S shortcuts did not exist | Real `chrome.commands` (`Alt+Shift+W/E/S`, rebindable). Hints read the live bindings (`useCommandShortcuts`). A "Customize keyboard shortcuts…" link was added |
| Save Window closed tabs it had not saved (including the dashboard) | Only the saved tabs are closed. A New Tab page opens only if the window would otherwise close |
| The popup's Save Tab ignored Protect Pinned Tabs | It uses the background `saveActiveTab` |
| Tabs closed by a save appeared in Recently Closed | They are excluded (`tabsClosedBySave`) |
| Inspector restore ignored preferences, and was labelled "Restore All" | It uses the user's lazy-load settings with explicit destination overrides, reports its result, and is labelled "Restore" |
| Lazy-load settings had no UI | Settings → Dormant Tab Restoration (Large Groups Only 5/10/15/20, Always, Never) |
| The Clear All dialog claimed preferences were wiped | The text matches the behaviour. Clear All also removes caches and keeps a snapshot |
| Removing one card tab removed every duplicate of its URL | `deleteTabFromGroup` removes a single tab |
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
| The Undo snapshot timestamp was read after the lock was released, so a concurrent backup could make Undo a no-op | `updateLibrary` reports the pre-change snapshot via `onSnapshot`, inside the lock |
| (Older bug) Cancelling a scan dropped queued requests without settling them, so `scan()` never resolved | `DomainRateLimiter.clearQueue()` rejects dropped tasks |

### 🟡 Accessibility, polish, maintenance

| Finding | Fix |
|---|---|
| The Inspector was not a dialog and hijacked keys | `role="dialog"`, `aria-modal`, a focus trap and focus restore. Keys are ignored on buttons, menus and the confirm overlay. Alt+Arrow reorders. `onDragEnd` added. Reduced motion respected |
| Toasts were not announced and raced each other | `role="status"`/`"alert"` with `aria-live`, and a single timer |
| Selected/expanded state was not exposed | `menuitemradio`/`aria-checked`, `aria-pressed` and `aria-expanded` added. The Tools switcher is a `tablist` |
| `shadow-xs`/`shadow-2xs`/`ease-out-apple` generated no CSS; `@tailwindcss/postcss` was unused | Defined in the Tailwind config; the package was removed |
| Unused code and imports | `noUnusedLocals` enforced; about 80 unused symbols removed; dead CSS, handler and branches removed |
| The colour palette was duplicated 5+ times | `src/lib/colors.ts` |
| Raw emerald/amber/rose classes | Replaced by the `success`/`warning`/`destructive` tokens |
| `web_accessible_resources: ort/*` exposed to every site; `sessions` permission unused | Both removed |
| Personal data in a tracked eval test; tautological tests | Anonymised; f16–f19 rewritten against real components |
| The real-world eval's diagnostic case had no assertions | It asserts prompt invariants and prints only with `TWOTAB_EVAL_VERBOSE=1` |
