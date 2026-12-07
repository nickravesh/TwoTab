# Known Issues & Code/Doc Discrepancies

> Compiled from a full code audit at **v1.17.0** (commit `e9a416c`). Every item below was traced in the source; file references point to where it can be confirmed. Nothing listed here has been fixed yet. This file replaces the old "Resolved Gaps" changelog, which described a legacy plain-JS version (`background.js`, `tabs.js`, `utils.js`) that no longer exists.
>
> Severity: 🔴 data loss or corruption possible · 🟠 wrong behaviour or misleading UI · 🟡 polish, accessibility, dead code.

---

## 🔴 Data integrity

1. **Opening the Inspector during a dashboard search edits the wrong tabs.** (`tabs/App.tsx` `handleInspectGroup`; `TabGroupInspectorModal.tsx`)
   - **Cause:** cards receive the search-filtered group, which contains only the matching tabs, and the Inspector is opened with that subset.
   - **Delete / reorder / extract:** these apply its indices to the full stored array, so they hit the wrong tabs.
   - **Undo:** writes the subset back, deleting every non-matching tab.

2. **Card Restore / Copy during a search act on the matching tabs only.** With *Remove from TwoTab* enabled, the whole group is still deleted afterwards, so the hidden tabs are lost.

3. **Tools receive a stale or wrong `tabGroups` prop.** (`tabs/App.tsx` `loadData` + `<ToolsView tabGroups={groups}>`)
   - **Stale prop:** `groups` is refreshed only on the Dashboard and Archive views. Inside Tools it stays stale after every change.
   - **Coming from Archive:** it holds the **archived** groups.
   - **Duplicates and Domain Sorter:** they build their `saveGroups()` payload from this prop, so they can resurrect deleted tabs or overwrite the active library with the archive. A forced snapshot is taken first, so this is recoverable while that snapshot survives.
   - **Stale Tabs single-tab delete:** uses stale indices against fresh storage.

4. **Edits to archived groups silently do nothing.** (`storage.ts`)
   - **Affected helpers:** `renameGroup`, `setGroupColor`, `deleteTabFromGroup`, `reorderTabsInGroup`, `addTabToGroup`, `deleteMultipleTabsFromGroup` and `extractTabsToNewGroup` all read and write `tabGroups` only.
   - **UI:** the Archive view and the Inspector still show success toasts.
   - **Restore + remove:** restoring an archived group with *remove* calls `deleteGroup`, which only touches the active list.

5. **JSON "Replace All" import can wipe the library.** (`storage.ts` `importData`)
   - **Cause:** a JSON object with neither `tabGroups` nor `archivedGroups` (e.g. `{}`), or a bare array, passes validation. Replace mode then writes empty arrays to both keys.
   - **No safeguard:** there is no confirmation and no dedicated snapshot before Replace.

6. **Inspector: Extract then Undo duplicates tabs.** Undo restores the source group, but the extracted group is not removed.

7. **Inspector selection indices go stale.** A single delete does not shift the selected indices, and reordering does not clear the selection, so later batch actions can hit the wrong tabs.

8. **Cross-context write races.** (`storage.ts` `StorageQueue`)
   - **Per-context queue:** the queue is per JavaScript context. The popup, dashboard and service worker each have their own, so their writes are not serialised against each other.
   - **Unqueued popup save:** the popup's Save Tab does an unqueued `getGroups()` + `saveGroups()`.
   - **Reads outside the queue:** the Tools engines and the semantic reorganiser read state outside the queue and enqueue only the final write.
   - **Effect:** a concurrent background save can be lost.

9. **Domain Sorter "Auto-Organize" rewrites the whole library.** All group names, colors and dates are discarded, exact duplicates are dropped silently, and the preview counts differ from the result.

10. **Duplicates "Clean All" deletes "Similar Titles" matches**, which are different URLs with the same normalised title on the same host. It also ignores the active filter and search. Fragment stripping collapses hash-routed pages, such as Gmail threads, into one "duplicate".

11. **Rolling-backup ring is shallow.**
    - Only 5 snapshots are kept, and every tool action, even a single-tab delete, forces a new one.
    - A short burst of edits evicts the pre-session snapshot.
    - `_emergencyBackup`, written by Clear All, has no restore path.

12. **Intelligent Grouping "Apply" overwrites concurrent changes.** Tabs added to, or deleted from, original groups while the preview is open are dropped or resurrected. The preview also closes even when apply fails, so the user's edits are lost.

13. **Re-importing TwoTab's own HTML or CSV export creates junk tabs.** Those formats go through the plain-text parser, which treats any line containing `.` as a URL.

---

## 🟠 Behaviour and labels

### Keyboard shortcuts

14. **⌘S / ⌘⇧S / ⌘⌥S save shortcuts do not exist.**
    - **Where they are advertised:** the save menus (popup and dashboard), the dashboard tooltip, the Help Center (guides, shortcuts table, FAQ, search placeholder, Core Workflows card) and the README.
    - **Why they do nothing:** the manifest has no `commands`, and no keydown handler exists. ⌘S opens Chrome's "Save Page As".

### Save, restore and data controls

15. **Save Window closes tabs it didn't save.** `processTabsForWindow` closes every non-protected tab, including `chrome://` pages and the TwoTab dashboard itself.

16. **Popup "Save Tab" ignores *Protect Pinned Tabs*** and does not unwrap dormant URLs. It uses a different code path from the background's `saveActiveTab`.

17. **Recently Closed records tabs closed by TwoTab's own save actions**, which duplicates what was just saved.

18. **Inspector restore ignores preferences.** It always keeps the group and never lazy-loads. Its main "Restore All" button restores only this group into the current window, despite sharing a name with the dashboard's restore-everything button.

19. **Lazy-load settings have no UI.** `lazyLoadRestoration` and `lazyLoadThreshold` (default 10) can't be changed. The Help Center says the default is 5 and that it is configurable under "Restoration & Memory (1–20)".

20. **"Clear All Saved Data" dialog says preferences are wiped.** `clearAllData()` removes only active groups, archived groups and Recently Closed. The `deleteConfirm.type === 'all'` path in `App.tsx` is dead code.

21. **Removing one tab from a card removes every tab with that URL** in the group (`deleteTabFromGroup` filters by URL).

22. **Dashboard storage listener checks the wrong key**: `changes.archivedTabGroups` instead of `archivedGroups` (`tabs/App.tsx`). Archive changes made in another context do not refresh the dashboard.

### Link Health

23. **Link Health concurrency bugs.** (`linkHealth.ts` `HealthScanController`, `background.ts`)
    - **Scan never settles:** `resume()` and `cancel()` resolve only `pauseResolvers`, never `networkResolvers`. After the 10-minute offline timeout, or a Stop during a network wait, workers never wake.
    - **Orphaned controller:** starting a new scan while one is running lets the old scan's completion handler null `activeHealthScanController`. Pause and Stop then stop working, and the UI receives a stale `linkHealthCompleted`. The tool auto-starts scans after batch actions.
    - **Stuck "scanning" state:** if the service worker dies mid-scan, `isScanning: true` remains persisted.

24. **Link Health "redirected" is too broad, and Update trusts it blindly.**
    - **Too broad:** http→https, login and locale redirects all count as redirects.
    - **Blind update:** "Update Redirects" rewrites saved URLs to the final URL and marks the result healthy without re-checking.
    - **Cache:** transient `unreachable`/429 results are cached for 7 days.

### Labels and copy

25. **Labels that don't match behaviour:**
    - "Cold Storage Archive" and "Broken Links Archive" are **active** groups, not archived.
    - The Stale Tabs badge says "100% Reversible" next to a permanent delete.
    - "Copy as Plain URLs" copies `url | title`.
    - "Distinct Web Pages" shows the cluster count.
    - "Est. Memory Saved" multiplies by 35 MB per saved tab (saved tabs use no memory). The sidebar uses 95 MB.
    - The semantic preview says ungrouped tabs are "Preserved in your active window" (they become an `Ungrouped Tabs` group).
    - The ProgressDialog shows "Zero network transmission" while downloading the model.
    - Two error toasts in Intelligent Grouping use success styling.
    - The file picker accepts `.csv`, but the label doesn't list it.
    - The sidebar GitHub tooltip renders `TwoTab vv1.17.0`: a doubled "v", because `getAppVersion()` already adds it.

### Privacy

26. **Privacy claims are overstated.**
    - **The claim:** README, the Help Center and code comments say "zero network requests".
    - **What actually goes out:** Google Fonts on every page open, and Google S2 favicons for every displayed domain. See [privacy_and_network.md](privacy_and_network.md).
    - **Embeddings are persisted:** comments claim they never are, but the semantic scan cache stores every tab's embedding, keeps it after expiry, and survives Clear All Data.

27. **Semantic consent is inferred, not recorded.**
    - **Partial download treated as consent:** any partial model file in CacheStorage counts as "cached". The consent dialog is then skipped while the rest of the ~90 MB downloads.
    - **No way to remove the model:** there is no UI to delete it.

### Crashes, timeouts and data-handling edge cases

28. **No timeouts in the semantic pipeline.**
    - **Hang:** a stalled download or worker leaves the progress dialog up indefinitely.
    - **Cancel:** drops pending promises without rejecting them.
    - **Main thread:** clustering is O(N³) on the main thread, with no cap on tab count.

29. **Stale Tabs can crash the dashboard.** An unguarded `new URL(tab.url)` during render throws on a malformed URL, and the app-level error boundary replaces the whole page.

30. **Pre-paint theme script is blocked by CSP.** The inline `<script>` in `popup/index.html` and `tabs/index.html` ships inline in the build, and MV3 forbids inline scripts. Dark-theme users likely see a brief light flash before React applies the theme.

31. **Deduplication normaliser edge cases.**
    - **Trailing slash:** only stripped when the URL ends with `/`, so `/a/?q=1` does not match `/a?q=1`.
    - **Port check:** the `http:` + port 80 branch is unreachable, because the protocol has already been forced to `https`.
    - **Mirror handling:** a code comment claims generic `m.`/`mobile.` handling that doesn't exist.

32. **Domain grouping has no Public Suffix List.** `*.github.io`, `*.vercel.app`, `*.blogspot.com` and similar collapse into one domain, although the comments claim `.github.io` support.

33. **Stale Tabs Markdown export doesn't escape URLs.** Links containing `)` (e.g. `…/React_(software)`) break.

---

## 🟡 Accessibility, polish and dead code

34. **Inspector accessibility.**
    - **Not a real dialog:** no `role="dialog"`, no `aria-modal`, no focus trap, and focus isn't restored on close.
    - **Hijacked keys:** its window-level key handler takes Space/Enter from focused buttons, closes on Escape inside nested menus and the confirm overlay, and deletes on Backspace while the confirm overlay is open.
    - **Focus movement:** arrow-key focus is visual only and doesn't scroll.
    - **Drag and drop:** there is no `onDragEnd`, so a cancelled drag leaves the row faded. There is no keyboard reordering.

35. **Motion and announcements.**
    - **Reduced motion:** not honoured by the Inspector morph or the marquee.
    - **Toasts:** they have no `aria-live` and race each other.
    - **Selected state:** theme pickers, Help category pills and guide toggles don't expose it (`aria-pressed`/`aria-checked`/`aria-expanded`).

36. **No-op styling.**
    - **Tailwind v4 classes:** `shadow-xs` and `shadow-2xs` generate nothing under Tailwind 3.4.
    - **Dead variant:** `data-[state=open]:ease-out-apple` in `dialog.tsx` is a no-op.
    - **Unused package:** `@tailwindcss/postcss` is installed but unused.

37. **Unused code.**
    - **Visualisations:** `SemanticConstellation`, `VectorSpectrum`, `CohesionRing`, and the projection module.
    - **Functions:** `rollbackReorganization`, `computeSimilarityMatrix`, `analyzeStaleLibrary`/`categorizeAge` in production, `toggleTheme`, and `archiveMultipleGroups`/`deleteMultipleGroups` on the dashboard.
    - **Handlers and permissions:** the `getLinkHealthScanStatus` handler, the disabled branch in `ToolsView`, and the `sessions` permission.
    - **CSS:** several classes in `tailwind.css`.
    - **Imports:** many unused imports in `tabs/App.tsx`, `HelpCenterView.tsx` and `ToolsView.tsx`.

38. **Duplicated definitions.**
    - **Color palette:** defined three or more times (`COLOR_FILTER_ITEMS`, `COLOR_PALETTE`, `COLOR_MAP`, `GROUP_COLOR_MAP`).
    - **Pre-paint script:** keeps its own list of dark themes.
    - **Sidebar state:** stored twice (localStorage and preferences), and the two can drift.

39. **Design-token deviations.** Raw palette classes (`emerald-*`, `amber-*`, `rose-*`, …) and hex colors appear in the Tools and semantic dialogs, contrary to the token guidelines.

40. **The ORT WASM (~26 MB) ships twice** in the build (`assets/` and `ort/`). `web_accessible_resources: ort/*` exposes it to all sites.

41. **The real-world eval test contains personal data**: hard-coded local file paths and chat URLs (`tests/e2e/semantic/real_world_export_eval.test.ts`). Most tier-1/tier-2 "e2e" semantic suites test an oracle or literals, not production code.

---

## Help Center content drift

`src/components/help/helpData.ts` (its header comment still says v1.15.0) disagrees with the code on:

- **Save shortcuts:** ⌘S / ⌘⇧S / ⌘⌥S (do not exist).
- **Sidebar shortcut:** Windows lists Ctrl+B only; Ctrl+\ also works.
- **Rename Escape:** Esc to cancel a card rename (not handled; works only in the Inspector title).
- **Themes:** "7 curated themes" (there are 9).
- **Lazy load:** default 5 and configurable (actual: 10, no UI).
- **Save Link:** "Save Link" appends to a "Quick Links" collection (it creates a new single-tab group). "Open Dashboard" is not documented.
- **Settings section names:** "Window Capture Behaviors", "Restoration & Memory", "History Retention" (actual: *Tab Workflow & Restoration Rules*, *Recently Closed Retention Limit*, etc.).
- **Lock and notes:** "Lock Collection" and "locks and notes" in JSON backups (no such fields).
- **Restore as Chrome Tab Group:** said to be in the card's Restore dropdown (it is only in the Inspector).
- **Search:** said to include "tags" (it doesn't).
- **Privacy:** "Zero outgoing network calls".
- **Inspector shortcuts:** not documented at all.

Verified correct:

- 6-hour backups keeping 5;
- Recently Closed limits;
- 9 color tags;
- 7 sort modes;
- MiniLM fp32 with single-threaded WASM.

---

## Historical note

Earlier versions of this file listed fixes from the original plain-JavaScript MV3 extension:

- the `triggerImport` messaging bridge;
- the quote-aware CSV parser;
- the JSON import validator;
- the shared `utils.js`;
- the popup rename modal;
- the 10-group popup notice.

That code base was replaced by the current WXT/React/TypeScript implementation. None of those files or messages exist any more; for example, there is no `triggerImport` action and no CSV *import* parser.
