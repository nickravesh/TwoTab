# TwoTab Architecture

> Describes the code of v1.19.0. Open limitations are tracked in [known_issues.md](known_issues.md).

TwoTab is a Chromium **Manifest V3** extension built with:

- **WXT 0.21**
- **React 19**
- **TypeScript 7**
- **Tailwind CSS 3.4**
- **shadcn/ui** (Radix primitives)

All source lives under `src/` (the WXT `srcDir`).

---

## 1. Runtime contexts

TwoTab runs code in five separate JavaScript contexts. Each one has its own globals, its own copy of every module, and its own lifetime.

```mermaid
graph TD
    subgraph Extension
        BG["Background service worker<br/>src/entrypoints/background.ts"]
        POP["Popup (360px)<br/>src/entrypoints/popup/"]
        DASH["Dashboard page (tabs.html)<br/>src/entrypoints/tabs/"]
        DORM["Dormant placeholder page<br/>src/entrypoints/dormant/"]
        WRK["Embedding Web Worker<br/>src/workers/embedding.worker.ts"]
    end

    subgraph Chrome
        LOCAL[(chrome.storage.local)]
        SESS[(chrome.storage.session)]
        LOCKS{{Web Locks: twotab-storage-write}}
        TABS[chrome.tabs / windows / tabGroups]
        CMDS[chrome.commands]
        MENUS[chrome.contextMenus]
        ALARMS[chrome.alarms]
        CACHE[(CacheStorage: transformers-cache)]
    end

    POP -- "sendMessage saveActiveTab / saveTabs / saveAllWindows" --> BG
    DASH -- "sendMessage save* and *LinkHealthScan" --> BG
    BG -- "broadcast linkHealthProgress / linkHealthCompleted" --> DASH
    CMDS --> BG
    BG --> LOCAL
    BG --> SESS
    BG --> TABS
    BG --> MENUS
    BG --> ALARMS
    POP --> LOCAL
    DASH --> LOCAL
    BG -. writes under .-> LOCKS
    POP -. writes under .-> LOCKS
    DASH -. writes under .-> LOCKS
    DASH -- "new Worker()" --> WRK
    WRK --> CACHE
    DASH -- "restore (lazy)" --> DORM
```

| Context | Entry | Lifetime | Responsibilities |
|---|---|---|---|
| **Background service worker** | `src/entrypoints/background.ts` (`defineBackground`) | Event-driven; Chrome may stop it when idle | Schema migration and health check, context menus, keyboard commands, the 6-hourly `autoBackup` alarm, the tab-metadata cache behind "Recently Closed", **every save** (window, all windows, active tab, selection, link), and Link Health scans |
| **Popup** | `src/entrypoints/popup/{index.html,main.tsx,App.tsx}` | Lives while the popup is open | Save Tab, Save Window and Save All Windows (all sent to the background), theme picker, the 3 most recent groups (restore and delete), dashboard link |
| **Dashboard** | `src/entrypoints/tabs/{index.html,main.tsx,App.tsx}` → `tabs.html` | A normal browser tab | Dashboard, Archive, Recently Closed, Tools, Settings and Help views; the Inspector; Intelligent Grouping |
| **Dormant page** | `src/entrypoints/dormant/{index.html,main.ts}` → `dormant.html` | One per lazily restored tab | Placeholder that navigates to its real URL when the tab becomes visible or receives input |
| **Embedding worker** | `src/workers/embedding.worker.ts` | Created on the first Intelligent Grouping run; terminated on cancel, on a hang, or on model removal | Transformers.js + ONNX Runtime Web (WASM) embeddings |

The dashboard is an unlisted WXT page, not an `options_page`. It is opened from:

- the popup;
- the context menu ("Open Dashboard");
- the dormant page's error state.

---

## 2. Directory map

```text
public/
├── icons/                         Extension icons and logo
└── theme-init.js                  Pre-paint theme bootstrap (external because MV3 CSP blocks inline scripts)

src/
├── assets/tailwind.css            Design tokens (9 themes), custom utilities, view-transition CSS
├── components/
│   ├── ui/                        shadcn primitives
│   ├── TabGroupInspectorModal.tsx Per-group workspace (accessible dialog, FLIP animation)
│   ├── Toaster.tsx                The one message host: stacking, Undo, ⌘/Ctrl+Z
│   ├── ProgressiveList.tsx        Draws long lists as they scroll
│   ├── HighlightedText.tsx · ColorTagMenuItems.tsx · RestoreConfirmDialog.tsx   Shared by the dashboard, popup, Inspector and Review
│   ├── help/                      Help Center view + content (helpData.ts)
│   ├── semantic/                  Consent / Progress / Preview dialogs
│   └── tools/                     ToolsView + Link Health, Duplicates, Domain Sorter, Stale Tabs, and their shared LinkReviewDialog and SnapshotNote
├── entrypoints/                   background, popup, tabs (dashboard), dormant, __tests__
├── hooks/
│   ├── useTheme.ts                Theme state, cross-context sync, circular ripple
│   └── useCommandShortcuts.ts     Live chrome.commands bindings for shortcut hints (empty while shortcuts are off)
├── lib/
│   ├── storage.ts                 Storage engine: types, lock, CRUD, updateLibrary, restore, import/export, backups
│   ├── importParsers.ts           Pure parsers for HTML bookmarks, CSV, Markdown, OneTab/plain text
│   ├── colors.ts                  The single group colour palette
│   ├── theme.ts                   Theme registry and persistence
│   ├── textSearch.ts              Word search and highlighting, shared by every search box
│   ├── collectionName.ts · siteInfo.ts   Names for unnamed collections, and which website an address belongs to
│   ├── saveReport.ts · notices.ts · placeholders.ts · dashboardTab.ts   Save results, popup notices, placeholder recovery, opening the dashboard
│   ├── deduplication.ts · domainOrganizer.ts · linkHealth.ts · staleTabs.ts   Tool engines
│   ├── semantic/                  Normalisation, provider, clustering, naming, scan cache, reorganiser
│   ├── utils.ts · version.ts · platform.ts   Helpers, the version, and ⌘ or Ctrl in shortcut labels
└── workers/embedding.worker.ts

tests/helpers/                     Shared test code: chrome mock, synthetic vectors, fixtures
tests/integration/semantic/        Production clustering/naming on synthetic corpora, privacy guards
tests/eval/                        Opt-in real-data evaluation (npm run eval)
```

---

## 3. Manifest (generated from `wxt.config.ts`)

| Field | Value | Why |
|---|---|---|
| `permissions` | `tabs`, `storage`, `unlimitedStorage`, `alarms`, `contextMenus`, `tabGroups`, `favicon` | Capture and restore tabs, storage, the backup alarm, menus, native tab groups, and Chrome's local `_favicon` endpoint (used everywhere a favicon is shown) |
| `host_permissions` | `<all_urls>` | Link Health `fetch()`es saved URLs from the service worker |
| `content_security_policy.extension_pages` | `script-src 'self' 'wasm-unsafe-eval'; object-src 'self';` | `wasm-unsafe-eval` allows the ORT WASM. Inline scripts are blocked, which is why the theme bootstrap is an external file |
| `commands` | `save-window`, `save-all-windows`, `save-active-tab`, with **no `suggested_key`** | Global save shortcuts. No default keys, so Chrome reserves nothing on install; users choose keys at `chrome://extensions/shortcuts` (extensions cannot bind keys themselves). They also do nothing until the `keyboardShortcutsEnabled` preference is on (off by default) |
| `action.default_popup` | `popup.html` | Toolbar popup |
| `web_accessible_resources` | *none* | The ORT files are loaded by the extension's own worker, so they do not need to be exposed to websites |

---

## 4. Messaging protocol

### UI → background (`chrome.runtime.sendMessage`)

| `action` | Sent by | Behaviour | Response |
|---|---|---|---|
| `saveTabs` | Popup and dashboard "Save Window" | `saveCurrentWindowTabs()` | A `SaveReport` (`src/lib/saveReport.ts`): `status` `success` or `no_tabs`, the tabs saved, and how many stayed open and why. Or `{status:'error', message}` |
| `saveAllWindows` | Popup and dashboard save menu | `saveAllWindowsTabs()`: `saveWindow()` for each browser window (`windowType: 'normal'`; pop-up and app windows are left alone) | same |
| `saveActiveTab` | Popup "Save Tab" | `saveSpecificTabs([tab])` | same |
| `restoreGroup` `{groupId}` | Popup "Restore" | `restoreSavedGroup()` → `restoreTabGroup`. Runs here because Chrome closes the popup when the new window takes focus, which would stop a restore part-way. A second request for the same collection answers `busy` | `{status:'success', result}` / `{status:'busy'}` / `{status:'error', message}` |
| `startLinkHealthScan` | Link Health tool | Connectivity pre-flight, then a new `HealthScanController` over the unique checkable URLs of **active** groups | `{status:'started', total}` / `{status:'offline', message}` / `{status:'error', message}` |
| `pauseLinkHealthScan` / `resumeLinkHealthScan` / `stopLinkHealthScan` | Link Health tool | Controls the running controller and persists state | `{status:'paused'\|'resumed'\|'stopped', state}` |

### Background → UI (broadcast)

| `action` | Payload |
|---|---|
| `linkHealthProgress` | `{progress, currentResult, results}`. Ignored if the scan has been superseded |
| `linkHealthCompleted` | `{progress, results}`. Sent only by the current controller |

### `chrome.commands`

The commands have no default keys, so on a fresh install Chrome reserves no key for TwoTab and websites, Chrome and other extensions keep every key. Keys exist only after the user chooses them at `chrome://extensions/shortcuts`.

`background.ts` first reads the user preferences. While `keyboardShortcutsEnabled` is off (the default), nothing is saved or closed. Because the user has chosen the key, the toolbar icon shows "off" and the popup says where to turn shortcuts on; the command descriptions on Chrome's shortcuts page say so too. A key the user has bound is still reserved by Chrome while the setting is off (an extension cannot unbind keys), so Settings lists such keys with a **Clear keys in Chrome…** link. `useCommandShortcuts` re-reads the bindings when the page regains focus, so this stays current after the user changes keys.

When it is on, `background.ts` maps each command to the same functions the messages use:

| Command | Function |
|---|---|
| `save-window` | `saveCurrentWindowTabs` |
| `save-all-windows` | `saveAllWindowsTabs` |
| `save-active-tab` | `saveActiveTab` |

`describeSave()` turns the report into the message every surface shows. A save from the popup, the menu or a shortcut also leaves it as a notice for the popup (`src/lib/notices.ts`), because Chrome closes the popup when the active tab goes. Feedback also appears as a badge on the toolbar icon:

- ✓ or the number of tabs saved, in green;
- ! in amber when nothing was saved.

### Storage events

- **Dashboard:**
  - reloads on `tabGroups`, `archivedGroups` and `recentlyClosed`;
  - refreshes the snapshot list on `_backupSnapshots`;
  - merges `twotab_user_preferences` over the defaults.
- **`useTheme`** (popup and dashboard): applies `twotab_theme_mode` changes coming from other contexts. These are skipped while `<html>` has the `theme-transitioning` class.
- **Link Health tool:** watches its cache key and scan-state key.

---

## 5. Background service worker

### Startup (`onStartup()`, runs on every worker start)

1. `migrateIfNeeded()`: stamps `_schemaVersion = 1`.
2. `runHealthCheck()`: validates the storage shapes and logs the bytes in use.
3. `initializeTabCache()`: writes `tab_<id> → {title, url}` into `chrome.storage.session`, falling back to `local`. Dormant URLs are unwrapped first.
4. `syncOpenPlaceholders()`: records the placeholder tabs that are open (also after tab changes, debounced).
5. `setupContextMenus()`.
6. `ensureBackupAlarm()`: creates the `autoBackup` alarm (every 360 minutes) only if there is none. The worker starts many times an hour, and creating the alarm again would restart its countdown.
7. `recoverInterruptedLinkHealthScan()`: a freshly started worker cannot have a running scan, so a persisted `isScanning` / `isWaitingForNetwork` flag is cleared.

`runtime.onInstalled` also re-creates the menus, makes sure the alarm exists, and takes an initial `createRollingBackup()`.

### Placeholders closed by an update

Dormant placeholders are TwoTab's own pages, so Chrome closes them when the extension is updated or reloaded. Unvisited ones are not in the history, and after a restore with *remove* they are in no collection either. On `onInstalled` with reason `update`, `recoverLostPlaceholders()` (`src/lib/placeholders.ts`) compares the recorded list with the open tabs and the library, and puts what is missing into a new collection, "Unopened tabs from before the update".

### Recently Closed tracking

- `tabs.onCreated` and `tabs.onUpdated` keep the session cache current.
- `tabs.onRemoved` handles each closed tab:
  1. Reads the cached entry, then deletes it.
  2. Skips tabs that TwoTab closed itself after saving them (the in-memory `tabsClosedBySave` set).
  3. Skips internal pages.
  4. Otherwise prepends a `ClosedTabItem`, capped at `recentlyClosedLimit` (default 50).

### Saving

| Function | Trigger | Group name |
|---|---|---|
| `saveCurrentWindowTabs()` → `saveWindow()` | `saveTabs`, `save-window`, menu "Save Current Window" | One group per Chrome tab group, with its title and color, and one for the other tabs, with no name (shown by its tabs, see `collectionName()`) |
| `saveAllWindowsTabs()` | `saveAllWindows`, `save-all-windows` | The same, for each window |
| `saveActiveTab()` → `saveSpecificTabs([tab])` | `saveActiveTab`, `save-active-tab` | None |
| `saveSpecificTabs(tabs, close)` | Menus "Save Tab", "Save Selected Tabs", "Save Link to TwoTab" (`close=false`) | None |

Rules shared by all saves:

- **Eligibility** (`sortOutTabs`), which also counts what stays open and why (blank pages and TwoTab's own pages are not counted):
  - A pinned tab is skipped while `protectPinnedTabs` is on.
  - Internal URLs are skipped: `chrome-extension://`, `chrome://`, `about:`, `edge:`, `data:`.
- **Chrome tab groups:** `splitByChromeGroup()` splits a window's tabs by `tab.groupId` and reads the titles and colors from `chrome.tabGroups`. If those can't be read, the groups are still saved apart, without names.
- **Closing:** only the tabs that were saved are closed, through `closeSavedTabs()`. A New Tab page is opened first only when nothing would remain in the window.
- **Partial failures:** once the tabs are written the save has succeeded. If closing a tab then fails, the report says some are still open; if one window can't be saved, the others still are, and the report says how many failed.
- **Writing:** all groups of a window are written in one go with `appendTabGroups()`, so either all are saved or none, and nothing is closed before that. Ids that are already taken are re-keyed.

### Context menus

The root item `TwoTab` appears in the `tab`, `page`, `link`, `selection` and `action` contexts. Its children:

- `Save Tab`
- `Save Selected Tabs`
- `Save Link to TwoTab` (link context only)
- `Save Current Window`
- `Open Dashboard`

---

## 6. Storage engine (`src/lib/storage.ts`)

### 6.1 `storageQueue`: cross-context write lock

Read-modify-write operations run through `storageQueue.enqueue()`. Two layers protect them:

1. **An in-context promise chain**, which keeps operations from one context in submission order.
2. **The Web Locks API.** `navigator.locks.request('twotab-storage-write', …)` is shared by every context of the extension origin: popup, dashboard and service worker. A popup save therefore cannot interleave with a dashboard edit.

Where `navigator.locks` is missing (tests), only the chain applies.

> Never call `enqueue()` from inside a queued operation: it would wait on itself. Inside queued work, use the `*Unlocked` helpers or `updateLibrary()`.

**Guards against a nested call.** Browsers have no async-context API, so production code cannot tell a nested call from a concurrent one. Two guards cover it instead:

- **In tests**, `tests/setup/storageQueueGuard.ts` installs a context tracker (`setStorageQueueContextTracker`) built on Node's `AsyncLocalStorage`. A nested `enqueue()` rejects with `StorageQueueReentrancyError`, so any test that reaches one fails.
- **In production**, a watchdog logs an error when one operation has held the queue for more than 30 s (`STORAGE_QUEUE_WATCHDOG_MS`), so a hang shows up in the console instead of passing silently.

### 6.2 Primitives

| Primitive | Purpose |
|---|---|
| `safeStorageSet(data)` | `chrome.storage.local.set` that rejects on `runtime.lastError` |
| `updateLibrary(transform, { snapshot, onUndo })` | **The bulk-mutation primitive.** Inside the lock it reads the current active and archived lists, runs `transform`, optionally writes a rolling snapshot, and writes the changed lists in one `set`. If `transform` returns `null`, nothing is written. Used by all four tools and by the semantic reorganiser |
| `undoLibraryChange(undo)` | Reverses one `updateLibrary` change from the record its `onUndo` received: the groups it added, removed, edited or moved, and nothing else. If one of those groups was edited since, it rejects and changes nothing |
| `removeTabsByRef(groups, refs)` | Pure helper. Removes the referenced tabs, verifying each one by URL (the index is a hint), skips references that no longer match, and prunes empty groups. Also returns an `undo` record: each affected group's metadata and position, and each removed tab with its index |
| `restoreRemovedTabs(undo)` | Targeted undo for `removeTabsByRef`. Inside the lock it puts each tab back at its index (or at the end if the group is now shorter), recreates a pruned group at its old position, restores into the Archive if the group moved there, and leaves every other change untouched |
| `mutateGroupById(id, fn)` (internal) | Finds a group in **either** list and updates it. Used by rename, colour, reorder and add |
| `removeTabsWithUndo(refs)` | Removes referenced tabs from either list and returns the `undo` record. Used by the cards and the Inspector |
| `extractTabsToNewGroup(id, refs)` / `undoExtract(extracted)` | Moves tabs into a new group and back. The undo refuses, changing nothing, if the extracted tabs are no longer all in the new group |
| `updateGroups(transform)` | Atomic read-modify-write of the active list |
| `appendTabGroup` / `appendTabGroups` / `generateUniqueGroupId` | Add one or several groups in one write, with collision-free ids |
| `changeLibrary(reason, transform)` | `updateLibrary` for actions the user can take back: snapshots first, and adds the `undo` record to the result |
| `deleteGroupFromAnyList(id)`, `archiveGroup(id)`, `unarchiveGroup(id)` | Delete or move a group, wherever it is, and return the `undo` record |

`extractTabsToNewGroup` places the new group in the **same list** as its source.

### 6.3 Who writes what

| Writer | Mechanism |
|---|---|
| Background saves | `appendTabGroups` (under the lock) |
| Popup | Saves through the background; deletes with `deleteGroupFromAnyList` |
| Dashboard CRUD | The group helpers above, `archiveGroup`/`unarchiveGroup` (both lists in one `set`), `deleteGroupFromAnyList` |
| Inspector | `reorderTabsInGroup`, `addTabToGroup`, `removeTabsWithUndo`, `extractTabsToNewGroup`, with `restoreRemovedTabs` and `undoExtract` for undo |
| Tools | `updateLibrary(…, { snapshot: reason })` (see [tools.md](tools.md)) |
| Intelligent Grouping | `applyReorganization()` → `updateLibrary` (see [semantic_grouping.md](semantic_grouping.md)) |
| Imports / Clear All / Restore snapshot | Inside the lock, with a snapshot written first |

### 6.4 Restore engines

All three share `openTabsForRestore(tabs, destination, prefs)`.

| Function | Used by | Behaviour |
|---|---|---|
| `restoreTabGroup(group, prefs, overrides?)` | Card "Restore", popup "Restore" (through the background), Inspector restores | Honours `restoreDestination` and `restoreBehavior`. `overrides` can force the destination and behaviour (the Inspector always passes `behavior: 'keep'`). Removing after a restore works for archived groups too |
| `restoreAllTabGroups(groups, prefs)` | Header "Restore All" | Opens all tabs in one destination. With *remove*, a snapshot is saved first |
| `restoreTabsAsChromeGroup(name, tabs, color, destination, prefs)` | Inspector "Restore as Chrome Tab Group" | Opens the tabs, then calls `chrome.tabs.group` and `chrome.tabGroups.update`. The group starts collapsed when it has 20 or more tabs |

Shared rules:

- **Skipped:** internal URLs (`isRestorableUrl`). The result counts them (`skipped`), and `describeRestore()` turns a result into the message every surface shows.
- **Remove:** only the tabs that were opened are taken out (`removeTabsWithUndo`), from whichever list holds them. A group is deleted only when nothing is left in it. The result carries the `undo` record.
- **Confirmation:** `RestoreConfirmDialog` is shown for Restore All and for a collection of more than `LARGE_RESTORE` (100) tabs.
- **Lazy restore:** used when `lazyLoadRestoration === 'always'`, or when it is not `'never'` and the tab count is above `lazyLoadThreshold` (default 10). The setting is in Settings → Dormant Tab Restoration.
  - **New window:** the first tab is real and the rest are `dormant.html?url=…&title=…`.
  - **Current window:** every tab is a placeholder.
  - Only web pages get a placeholder. Local files open directly, because Chrome doesn't let the placeholder page navigate to them.

### 6.5 Dormant page

`dormant/main.ts`:

- sanitises the target URL (`http`, `https`, `chrome`, `edge`, `chrome-extension` only);
- sets the title;
- sets the favicon from Chrome's `_favicon` endpoint. There is no third-party fallback;
- navigates with `location.replace` when the tab becomes visible, gets focus, or receives a click, touch or key press.

The page uses TwoTab's theme and announces its status with `role="status"`.

---

## 7. Dashboard composition (`src/entrypoints/tabs/App.tsx`)

- **`AppContent`** holds the state, wrapped in an `ErrorBoundary`.
- **`activeTab`** selects the view. It is not persisted.
- **`loadData()`** reads the preferences, snapshots, both group lists and Recently Closed.
- **`groups`** is **derived** from those lists: Dashboard shows the active list, Archive shows the archive.
- **`findStoredGroup(id)`** returns the full stored group. Cards may show a search-filtered copy, so every action (Inspect, Restore, Copy, rename) goes through it.
- **`ToolsView`** always receives the active library.

Sub-components:

- `VirtualizedCardGrid`, which uses `@tanstack/react-virtual`
- `ProgressiveList` (`src/components/ProgressiveList.tsx`), used for every other list that can hold thousands of rows: tabs in a card, the Inspector, Duplicates, Domain Sorter, Stale Tabs and the grouping Review. It draws the first rows and adds more when its end scrolls into view or its button is used
- `GridCardItem` / `ListCardItem`
- `MarqueeText`, which respects reduced motion
- `TabGroupInspectorModal`, which receives `userPreferences` and `onNotify`
- `ToolsView`
- `HelpCenterView`
- the semantic dialogs

Destructive actions use `AlertDialog` confirmations:

- delete
- Restore All
- restore snapshot
- **Replace import**
- **Clear All**
- **Clear History**

Feedback goes through one toast host (`src/components/Toaster.tsx`, `useToast()`), shared by the dashboard, the Inspector and the Tools:

- each toast has `role="status"` or `"alert"`, and is shown above open dialogs;
- a plain message replaces the last plain one, while messages with an action (Undo, Show, Re-scan) stack, up to 3;
- similar undoable steps merge ("3 tabs removed"), and one Undo reverses them all;
- timers pause on hover and focus, and ⌘/Ctrl+Z runs the newest Undo unless the user is typing.

---

## 8. Build output

`npm run build` runs `tsc --noEmit` (which enforces `noUnusedLocals`) and then `wxt build`. It produces `.output/chrome-mv3/`:

- `manifest.json`, `background.js`
- `popup.html`, `tabs.html`, `dormant.html`
- `theme-init.js`
- `chunks/`, `assets/`, `icons/`

The unpacked build is about 28 MB, almost all of it the ONNX Runtime WebAssembly binary (`assets/ort-wasm-simd-threaded.asyncify-<hash>.wasm`, about 26 MB). It ships once: Vite emits it from `onnxruntime-web`, and the embedding worker points at that same file. The zip is about 7.4 MB.

`npm run zip` packages the build. CI uploads it, and on `v*.*.*` tags attaches it to a GitHub Release (see [development.md](development.md)).
