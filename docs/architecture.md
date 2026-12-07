# TwoTab Architecture

> Verified against the source at **v1.17.0** (commit `e9a416c`). Where a statement describes a limitation or bug, it is cross-referenced in [known_issues.md](known_issues.md).

TwoTab is a Chromium **Manifest V3** extension built with **WXT 0.21**, **React 19**, **TypeScript 7**, **Tailwind CSS 3.4** and **shadcn/ui (Radix)** primitives. All source lives under `src/` (WXT `srcDir`).

---

## 1. Runtime contexts

TwoTab runs code in five separate JavaScript contexts. Each has its own globals, its own copy of every imported module, and its own lifetime.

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
        TABS[chrome.tabs / windows / tabGroups]
        MENUS[chrome.contextMenus]
        ALARMS[chrome.alarms]
        CACHE[(CacheStorage: transformers-cache)]
    end

    POP -- "sendMessage saveTabs / saveAllWindows" --> BG
    DASH -- "sendMessage save* and *LinkHealthScan" --> BG
    BG -- "broadcast linkHealthProgress / linkHealthCompleted" --> DASH
    BG --> LOCAL
    BG --> SESS
    BG --> TABS
    BG --> MENUS
    BG --> ALARMS
    POP --> LOCAL
    DASH --> LOCAL
    DASH -- "new Worker()" --> WRK
    WRK --> CACHE
    DASH -- "restore (lazy)" --> DORM
```

| Context | Entry | Lifetime | Responsibilities |
|---|---|---|---|
| **Background service worker** | `src/entrypoints/background.ts` (`defineBackground`) | Event-driven; Chrome may stop it when idle | Schema migration and health check on startup, context menus, the 6-hour `autoBackup` alarm, the tab-metadata cache for "Recently Closed", saving tabs (window / all windows / active tab), and running Link Health scans |
| **Popup** | `src/entrypoints/popup/{index.html,main.tsx,App.tsx}` | Lives while the toolbar popup is open | Save Tab, Save Window, Save All Windows, theme picker, the 3 most recent groups (restore and delete), link to the dashboard |
| **Dashboard** | `src/entrypoints/tabs/{index.html,main.tsx,App.tsx}`, served as `tabs.html` | A normal browser tab | The full UI: Dashboard, Archive, Recently Closed, Tools, Settings, Help; the Inspector modal; Intelligent Grouping |
| **Dormant page** | `src/entrypoints/dormant/{index.html,main.ts}`, served as `dormant.html` | One per lazily restored tab | A lightweight placeholder that navigates to its real URL when the tab becomes visible or receives input |
| **Embedding worker** | `src/workers/embedding.worker.ts` | Created by the dashboard on first Intelligent Grouping run; terminated on cancel | Runs Transformers.js + ONNX Runtime Web (WASM) to embed tab prompts |

> The dashboard is **not** registered as an `options_page`. It is an unlisted WXT HTML entrypoint reached from the popup, the context menu ("Open Dashboard"), or the dormant page's error state.

---

## 2. Directory map

```text
src/
├── assets/tailwind.css            Design tokens (9 themes), custom utilities, view-transition CSS
├── components/
│   ├── ui/                        shadcn primitives (button, badge, dialog, alert-dialog, dropdown-menu,
│   │                              accordion, card, input, scroll-area, separator)
│   ├── TabGroupInspectorModal.tsx The per-group workspace (custom FLIP-animated overlay)
│   ├── help/                      Help Center view + static help content (helpData.ts)
│   ├── semantic/                  Consent / Progress / Preview dialogs (+ unused visualisations)
│   └── tools/                     ToolsView hub + Link Health, Duplicates, Domain Sorter, Stale Tabs
├── entrypoints/
│   ├── background.ts              Service worker
│   ├── popup/                     Toolbar popup
│   ├── tabs/                      Dashboard (App.tsx is ~3,900 lines and holds most UI state)
│   ├── dormant/                   Lazy-restore placeholder page
│   └── __tests__/                 background + dormant tests
├── hooks/useTheme.ts              Theme state, cross-context sync, circular view-transition ripple
├── lib/
│   ├── storage.ts                 Storage engine: types, queue, CRUD, restore, import/export, backups
│   ├── theme.ts                   Theme palette registry and persistence helpers
│   ├── deduplication.ts           Duplicate detection engine
│   ├── domainOrganizer.ts         Domain clustering engine
│   ├── linkHealth.ts              Link checker, rate limiter, scan controller, cache
│   ├── staleTabs.ts               Age-based review engine
│   ├── semantic/                  Normalisation, embedding provider, similarity, clustering, naming,
│   │                              projection, scan cache, reorganiser
│   ├── utils.ts                   cn() = twMerge(clsx())
│   └── version.ts                 APP_VERSION + getAppVersion()
└── workers/embedding.worker.ts    Transformers.js worker

public/
├── icons/                         Extension icons and logo
└── ort/                           ONNX Runtime Web asyncify build (.mjs + 26 MB .wasm), shipped in the package

tests/e2e/semantic/                Semantic test harness (oracle, fixtures, mock storage), tier1/tier2 suites,
                                   and real-world evaluation tests
```

---

## 3. Manifest (generated from `wxt.config.ts`)

WXT generates `manifest.json` at build time. Its `version` comes from `package.json`.

| Field | Value | Why it is needed |
|---|---|---|
| `permissions` | `tabs`, `storage`, `sessions`, `unlimitedStorage`, `alarms`, `contextMenus`, `tabGroups`, `favicon` | Tab capture/restore, storage, the backup alarm, context menus, native tab groups, and `chrome-extension://<id>/_favicon/` (used only by the dormant page). `sessions` is declared but **not used** by any code. |
| `host_permissions` | `<all_urls>` | Lets Link Health `fetch()` any saved URL from the service worker. |
| `content_security_policy.extension_pages` | `script-src 'self' 'wasm-unsafe-eval'; object-src 'self';` | `wasm-unsafe-eval` allows ONNX Runtime WASM. |
| `web_accessible_resources` | `ort/*` for `<all_urls>` | Exposes the ORT runtime files. Not strictly necessary for an extension-page worker (see known issues). |
| `action.default_popup` | `popup.html` | Toolbar popup. |
| `commands` | **not defined** | There are no global keyboard shortcuts. |

---

## 4. Messaging protocol

All messages use `chrome.runtime.sendMessage` with an `action` field. The background listener is in `background.ts`.

### UI → background

| `action` | Sent by | Background behaviour | Response |
|---|---|---|---|
| `saveTabs` | Popup "Save Window", dashboard "Save Window" | `saveCurrentWindowTabs()` | `{status:'success', count}` / `{status:'no_tabs', reason}` / `{status:'error', message}` |
| `saveAllWindows` | Popup + dashboard save dropdown | One group per window via `processTabsForWindow()` | same shape |
| `saveActiveTab` | Dashboard save dropdown ("Save Active Tab Only") | `saveActiveTab()` | same shape |
| `startLinkHealthScan` | Link Health tool | Connectivity pre-flight, then starts a `HealthScanController` over unique checkable URLs in **active** groups | `{status:'started', total}` / `{status:'offline', message}` / `{status:'error', message}` |
| `pauseLinkHealthScan` / `resumeLinkHealthScan` / `stopLinkHealthScan` | Link Health tool | Controls the running controller and persists `isPaused` / `isScanning` | `{status:'paused'|'resumed'|'stopped', state}` |
| `getLinkHealthScanStatus` | *(nothing; the handler is unused)* | Returns persisted scan state | `{status:'success', state}` |

### Background → UI (broadcast)

| `action` | Payload |
|---|---|
| `linkHealthProgress` | `{progress, currentResult, results}`. `results` is the full map, sent on every tick. |
| `linkHealthCompleted` | `{progress, results}` |

The popup's **Save Tab** button does *not* message the background. It writes to storage directly (see §6.2).

### Storage events

The dashboard and the Link Health tool also react to `chrome.storage.onChanged`:

- **Dashboard** (`tabs/App.tsx`): reloads on `tabGroups` and `recentlyClosed`. It also checks a misspelled key, `archivedTabGroups` (a bug: the real key is `archivedGroups`). It refreshes snapshots on `_backupSnapshots` and replaces preference state on `twotab_user_preferences`.
- **`useTheme`** (popup + dashboard): applies `twotab_theme_mode` changes from other contexts. Changes that arrive while `<html>` has the `theme-transitioning` class are skipped.
- **Link Health tool**: listens to `twotab_link_health_cache` and `twotab_link_health_scan_state`.

---

## 5. Background service worker lifecycle

On every service-worker start (`onStartup()`, called at module evaluation):

1. `migrateIfNeeded()`: tags storage with `_schemaVersion = 1` if missing. No data transformation exists yet.
2. `runHealthCheck()`: validates the shapes of `tabGroups`, `archivedGroups` and `recentlyClosed`, logs issues, and logs bytes in use.
3. `initializeTabCache()`: writes `tab_<id> → {title, url}` for every open tab into `chrome.storage.session`, falling back to `local` if `session` is unavailable. Dormant URLs and titles are unwrapped first.
4. `setupContextMenus()`.
5. `chrome.alarms.create('autoBackup', { periodInMinutes: 360 })`.

`runtime.onInstalled` also re-creates menus and the alarm, and takes an initial `createRollingBackup()`.

### Recently Closed tracking

- `tabs.onCreated` and `tabs.onUpdated` (title or URL change) keep the session cache current.
- `tabs.onRemoved` reads the cached entry, deletes it, and unless the URL is internal (`chrome-extension://`, `chrome://`, `about:`, `edge:`, `data:`) prepends a `ClosedTabItem` via `addRecentlyClosedItem()`. The list is capped at `recentlyClosedLimit` (default 50).
- Tabs closed **by TwoTab itself** while saving are also recorded, because there is no exclusion.

### Saving tabs

| Function | Trigger | Group name | Notes |
|---|---|---|---|
| `saveCurrentWindowTabs()` → `processTabsForWindow()` | `saveTabs`, context menu "Save Current Window" | `Window Group` | Saves eligible tabs, opens `chrome://newtab` in that window, then closes **every** tab that is not a protected pinned tab, including internal pages that were not saved |
| `saveAllWindowsTabs()` | `saveAllWindows` | `Window Group` (one per window) | |
| `saveActiveTab()` | `saveActiveTab` | Tab title, truncated to 35 chars + `...` | Opens a new tab first if it was the window's last tab |
| `saveSpecificTabs(tabs, close)` | Context menus "Save Tab", "Save Selected Tabs", "Save Link to TwoTab" | Title (1 tab) or `Selected Tabs (N)` | "Save Link" passes `close=false` and uses the selection text as the title, falling back to the URL |

Eligibility (`extractEligibleTab`): a tab is skipped if it is pinned while `protectPinnedTabs` is on, or if its unwrapped URL is internal. Group IDs are `Date.now() + random(0..999)`. Writes go through `appendTabGroup()` (queued).

Context-menu saves give feedback through the action badge: `✓` or a count in green, `!` in amber, cleared after 2.5 s.

### Context menus

There is a root `TwoTab` item, shown in the `tab`, `page`, `link`, `selection` and `action` contexts. Its children are:

- `Save Tab`
- `Save Selected Tabs` (uses highlighted tabs in the current window)
- `Save Link to TwoTab` (link context only)
- `Save Current Window`
- `Open Dashboard` (focuses an existing `tabs.html` tab if one is open)

---

## 6. Storage engine (`src/lib/storage.ts`)

`storage.ts` is the single data-access layer. Its main parts:

- **Types:** `Tab`, `TabGroup`, `ClosedTabItem`, `UserPreferences`, `BackupSnapshot`.
- **The write queue:** `storageQueue`.
- **Write helper:** `safeStorageSet` rejects on `chrome.runtime.lastError`.
- **Maintenance:** migration and health check.
- **CRUD:** for groups, archive, and Recently Closed.
- **Restore engines:** for groups and native tab groups.
- **Data transfer and recovery:** import/export, rolling backups, Clear All.

The full key catalogue is in [data_schema.md](data_schema.md).

### 6.1 The `StorageQueue` and its scope

`storageQueue` is a promise-chain mutex. Operations passed to `storageQueue.enqueue()` run one at a time, so a read-modify-write inside one operation cannot interleave with another queued operation.

**Important limitation:** the queue is a module-level singleton, so it serialises writes **only within one JavaScript context**. The popup, the dashboard and the service worker each have their own queue. Cross-context races are therefore still possible, for example:

- a background save landing while a dashboard tool is writing;
- the popup's Save Tab doing an unqueued `getGroups()` + `saveGroups()`.

Several callers also compute new state *outside* the queue and only enqueue the final `saveGroups()`:

- the four Tools engines;
- the semantic reorganiser;
- the Inspector's undo.

### 6.2 Who writes what

| Writer | Mechanism |
|---|---|
| Background saves | `appendTabGroup` (queued read-modify-write) |
| Popup "Save Tab" | `getGroups()` then `saveGroups([new, ...old])`. This does not use the background's eligibility rules: pinned tabs are saved, dormant URLs are not unwrapped, and it is not atomic with other writers |
| Dashboard CRUD | `renameGroup`, `setGroupColor`, `deleteGroup`, `deleteTabFromGroup`, `archiveGroup`/`unarchiveGroup` (both keys in one atomic `set`), etc. |
| Inspector | `reorderTabsInGroup`, `addTabToGroup`, `deleteMultipleTabsFromGroup`, `extractTabsToNewGroup`; undo uses `getGroups`/`saveGroups` |
| Tools | Compute a new array, call `createRollingBackup()`, then `saveGroups()` (see [tools.md](tools.md)) |
| Intelligent Grouping | `applyReorganization()` (see [semantic_grouping.md](semantic_grouping.md)) |

All group-editing helpers (`renameGroup`, `setGroupColor`, `deleteTabFromGroup`, `reorderTabsInGroup`, `addTabToGroup`, `deleteMultipleTabsFromGroup`, `extractTabsToNewGroup`) operate on **`tabGroups` only**. They do nothing when used on an archived group.

### 6.3 Restore engines

| Function | Used by | Behaviour |
|---|---|---|
| `restoreTabGroup(group, prefs)` | Card "Restore", popup "Restore" | Honours `restoreDestination`, `restoreBehavior` and the lazy-load preferences |
| `restoreAllTabGroups(groups, prefs)` | Header "Restore All" | Flattens every group into a single window or the current window |
| `restoreTabsAsChromeGroup(name, tabs, color, destination, prefs)` | Inspector "Restore as Chrome Tab Group" | Creates tabs, then `chrome.tabs.group` and `chrome.tabGroups.update({title, color, collapsed: tabs ≥ 20})` |

Shared rules for all three:

- **Skipped URLs:** anything starting with `chrome-extension://`, `chrome://`, `about:`, `edge:` or `data:`.
- **When tabs restore lazily:** if `lazyLoadRestoration === 'always'`, or if it is not `'never'` and the tab count is greater than `lazyLoadThreshold` (default `'threshold'` / `10`).
- **Lazy restore into a new window:** the first tab loads normally, and the rest open as `dormant.html?url=…&title=…`.
- **Lazy restore into the current window:** every tab is dormant.
- **Throttling:** large restores pause 15 ms every 5 tabs once there are more than 15.

### 6.4 Dormant page

`dormant/main.ts` reads `url` and `title` from the query string and sanitises the URL. It allows only the `http:`, `https:`, `chrome:`, `edge:` and `chrome-extension:` schemes, and rejects `javascript:`/`vbscript:`.

It then:

- sets `document.title`;
- injects a favicon from `chrome-extension://<id>/_favicon/?pageUrl=…`;
- calls `location.replace(target)` immediately if the tab is visible or focused, otherwise on `visibilitychange`, `focus`, `click`, `touchstart` or `keydown`.

An invalid target shows an "Unable to wake tab" state with a link to the dashboard. `unwrapDormantUrl` / `unwrapDormantTitle` in `storage.ts` reverse the wrapping whenever tabs are saved or cached.

---

## 7. Dashboard composition (`src/entrypoints/tabs/App.tsx`)

`App.tsx` holds nearly all dashboard state in one component, `AppContent`, wrapped in a class `ErrorBoundary`.

**Views.** `activeTab` is one of `dashboard | archive | closed | tools | settings | help`. It is plain React state: it is not persisted and not reflected in the URL.

**Data loading.** `loadData()` runs whenever `activeTab` changes and on storage events. It:

- reads preferences, snapshots, `tabGroups`, `archivedGroups` and `recentlyClosed`;
- sets `groups` **only** when the view is `dashboard` (active groups) or `archive` (archived groups). Other views keep whatever `groups` held before.

**Sub-components:**

- `VirtualizedCardGrid`: `@tanstack/react-virtual` rows for the grid densities; the list density is not virtualised.
- `GridCardItem` / `ListCardItem`
- `MarqueeText`
- `TabGroupInspectorModal`
- `ToolsView`: receives `groups`.
- `HelpCenterView`
- The semantic dialogs.

**Search, filter and sort** are done by `filterAndSortTabGroups()` in `storage.ts`, run on a `useDeferredValue` copy of the search string.

See [features.md](features.md) for the user-facing behaviour and [design_system.md](design_system.md) for theming.

---

## 8. Build output

`npm run build` runs `tsc --noEmit && wxt build` and produces `.output/chrome-mv3/`:

- `manifest.json`
- `background.js`
- `popup.html`, `tabs.html`, `dormant.html`
- `chunks/`
- `assets/`: Tailwind CSS, the bundled worker, and a hashed copy of the ORT `.wasm`
- `icons/`
- `ort/`: copied from `public/ort/`

The ~26 MB ORT WASM is present **twice**, once in `assets/` and once in `ort/`, so the unpacked build is about 53 MB. The worker points ONNX Runtime at the `ort/` copy through `wasmPaths`. Vite emits the hashed `assets/` copy because the bundled ORT code references it as its default location, so in practice it is dead weight.

`npm run zip` packages `.output/*.zip`. The CI workflow uploads that zip as an artifact and, on `v*.*.*` tags, attaches it to a GitHub Release (see [development.md](development.md)).
