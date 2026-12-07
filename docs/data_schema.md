# TwoTab Data Schema

> Verified against **v1.17.0** (commit `e9a416c`). Source of truth: `src/lib/storage.ts`, `src/lib/theme.ts`, `src/lib/linkHealth.ts`, `src/lib/semantic/scanCache.ts`, `src/entrypoints/background.ts`.

This document lists **every** piece of persisted state TwoTab creates and every file format it reads or writes.

---

## 1. Storage locations at a glance

| Location | Key | Written by | Contents |
|---|---|---|---|
| `chrome.storage.local` | `tabGroups` | everything | `TabGroup[]`, the active library (newest first when appended) |
| | `archivedGroups` | archive actions, Stale Tabs, import | `TabGroup[]` |
| | `recentlyClosed` | background `tabs.onRemoved` | `ClosedTabItem[]`, capped at `recentlyClosedLimit` |
| | `twotab_user_preferences` | Settings, sidebar toggle | `UserPreferences` |
| | `twotab_theme_mode` | `useTheme` | `ThemeMode` string (also mirrored to localStorage) |
| | `_schemaVersion` | `migrateIfNeeded()` | `1` |
| | `_backupSnapshots` | `createRollingBackup()` | `BackupSnapshot[]`, at most 5 |
| | `_emergencyBackup` | `clearAllData()` | `{ timestamp, data: { tabGroups?, archivedGroups? } }`. **Never read by any code** |
| | `twotab_link_health_cache` | Link Health | `Record<url, LinkHealthResult>` with a 7-day read TTL |
| | `twotab_link_health_scan_state` | background scan | `LinkHealthScanState` |
| | `twotab_semantic_scan_cache` | Intelligent Grouping | `CachedSemanticScan` with a 24 h read TTL, **including embeddings** |
| `chrome.storage.session` (falls back to `local`) | `tab_<tabId>` | background | `{ title, url }` for each open tab, used to build Recently Closed entries |
| `localStorage` (extension origin) | `twotab_theme_mode` | `theme.ts` | Theme mode mirror (read first) |
| | `twotab_ui_scale` | dashboard only | `compact` / `standard` / `large` |
| | `twotab_oled` | dashboard only | `'true'` / `'false'` |
| | `twotab_sidebar_collapsed` | dashboard | `'true'` / `'false'` (duplicates `UserPreferences.sidebarCollapsed`) |
| `CacheStorage` | `transformers-cache` | Transformers.js (worker) | The `Xenova/all-MiniLM-L6-v2` model files downloaded from huggingface.co |

`unlimitedStorage` is granted, so `chrome.storage.local` is not limited to the default 10 MB quota.

---

## 2. Core types (`src/lib/storage.ts`)

```ts
interface Tab {
  title: string;
  url: string;
}

type TabGroupColor =
  'grey' | 'blue' | 'red' | 'yellow' | 'green' | 'pink' | 'purple' | 'cyan' | 'orange';

interface TabGroup {
  id: number;            // usually Date.now() (+ random 0..999 for background saves)
  date: string;          // ISO-8601 creation/save time — the ONLY timestamp TwoTab keeps
  name?: string;         // UI fallback: "Saved Group"
  color?: TabGroupColor; // undefined = untagged
  tabs: Tab[];
}

interface ClosedTabItem {
  id: string;            // `closed_${Date.now()}_${rand}`
  title: string;
  url: string;
  timestamp: string;     // ISO-8601
}
```

Notes:

- There is **no** last-accessed timestamp, lock flag, notes field, or per-tab metadata. "Age" in the Stale Tabs tool always means `group.date`.
- Group colors use Chrome's native tab-group color names, so they can be passed straight to `chrome.tabGroups.update`. The UI labels are: `grey`→Slate, `yellow`→Amber, `green`→Emerald, and the rest are capitalised. The filter adds a pseudo-value, `none`→Untagged.
- `getGroups()` / `getArchivedGroups()` coerce a missing `tabs` to `[]`.

### Example

```json
{
  "tabGroups": [
    {
      "id": 1759400000123,
      "date": "2026-10-02T08:13:20.000Z",
      "name": "Window Group",
      "color": "blue",
      "tabs": [
        { "title": "GitHub - nickravesh/TwoTab", "url": "https://github.com/nickravesh/TwoTab" }
      ]
    }
  ],
  "archivedGroups": [],
  "_schemaVersion": 1
}
```

### Default group names

| Origin | Name |
|---|---|
| Save Window / Save All Windows | `Window Group` |
| Save Active Tab / single-tab context menu | Tab title, truncated to 35 chars + `...` (the popup's Save Tab truncates to 32) |
| Context menu with several tabs | `Selected Tabs (N)` |
| Inspector extract | `<source name> (Extract)` |
| Text / OneTab import | `Imported Tabs`, `Imported Group 2`, … |
| Domain consolidate (new collection) | `<Display> (<root domain>)` as suggested in the dialog |
| Domain auto-organize | `<Display> (<root>)` and `Miscellaneous & Single Links` |
| Stale "Bundle Small Groups" | `Cold Storage Archive (<Mon YYYY>)` |
| Link Health quarantine | `Broken Links Archive (<Mon D>)` |
| Intelligent Grouping | generated names + `Ungrouped Tabs` |

---

## 3. User preferences (`twotab_user_preferences`)

`getUserPreferences()` returns `{ ...DEFAULT_USER_PREFERENCES, ...stored }`.

| Key | Type | Default | Settings UI | Effect |
|---|---|---|---|---|
| `protectPinnedTabs` | boolean | `true` | Yes | Background saves skip *and keep open* pinned tabs |
| `restoreDestination` | `'new_window'` \| `'current_window'` | `'new_window'` | Yes | Destination for card restore, popup restore, and Restore All |
| `restoreBehavior` | `'keep'` \| `'remove'` | `'keep'` | Yes | Delete the group after restoring |
| `recentlyClosedLimit` | number | `50` | Yes (10/25/50/100/250/500) | Recently Closed cap |
| `cardDensity` | `'comfortable'` \| `'compact'` \| `'list'` | `'comfortable'` | Advanced | Grid / list layout |
| `ambientGlow` | `'subtle'` \| `'vibrant'` \| `'none'` | `'subtle'` | Advanced | Background glow |
| `faviconStyle` | `'color'` \| `'monochrome'` \| `'hidden'` | `'color'` | Advanced | Favicon rendering |
| `uiScale` | `'compact'` \| `'standard'` \| `'large'` | `'standard'` | Advanced | Root font size 13 / 14 / 15.5 px (`data-ui-scale`) |
| `oledBlack` | boolean | `false` | Advanced | Pure-black background in dark themes |
| `enableFilmGrain` | boolean | `true` | Advanced | Noise overlay |
| `lazyLoadRestoration` | `'threshold'` \| `'always'` \| `'never'` | `'threshold'` | **No UI** | Dormant-tab restore policy |
| `lazyLoadThreshold` | number | `10` | **No UI** | Tabs above this count restore as dormant |
| `sidebarCollapsed` | boolean | `false` | Sidebar toggle | Dashboard sidebar state |

---

## 4. Rolling backups

```ts
interface BackupSnapshot {
  timestamp: number; // ms
  data: { tabGroups?: TabGroup[]; archivedGroups?: TabGroup[] };
}
```

**`createRollingBackup(force = false)`:**

- Without `force`, it skips when the library is empty, or when the data is identical (by JSON comparison) to the most recent snapshot.
- It keeps the **last 5** snapshots: the previous 4 plus the new one.

**When snapshots are taken:**

- the `autoBackup` alarm, every 360 minutes;
- `runtime.onInstalled`;
- Settings → "Backup Now", unforced;
- before every Tools mutation (forced for Duplicates, Domain Sorter and Stale Tabs; unforced for Link Health);
- before applying Intelligent Grouping (forced).

All of these share one 5-slot ring. A burst of tool actions can therefore push out the snapshot taken before the burst started.

**`restoreFromRollingBackup(ts)`** overwrites **both** `tabGroups` and `archivedGroups`. It is exposed in Settings → Automated Rolling Backups, behind a confirmation dialog.

**`clearAllData()`:**

- writes `_emergencyBackup`;
- removes `tabGroups`, `archivedGroups` and `recentlyClosed`.

It does **not** remove preferences, theme, snapshots, the Link Health cache or the semantic scan cache. Snapshots survive a Clear All, so recovery is possible from Settings. `_emergencyBackup` has no restore UI.

---

## 5. Feature caches

### Link Health (`src/lib/linkHealth.ts`)

```ts
type LinkHealthStatus = 'healthy' | 'redirected' | 'protected' | 'broken' | 'unreachable';
// cache: Record<originalUrl, { url, status, statusCode?, finalUrl?, error?, checkedAt }>
// read TTL: 7 days. The cache map is replaced with the current scan's map
// every 20 results and at completion.

interface LinkHealthScanState {
  isScanning: boolean; isPaused: boolean; isWaitingForNetwork: boolean;
  total: number; checked: number;
  healthy: number; redirected: number; protected: number; broken: number; unreachable: number;
  velocity: number;      // links/sec
  lastUpdated: string;   // ISO
}
```

### Semantic scan cache (`src/lib/semantic/scanCache.ts`)

```ts
interface CachedSemanticScan {
  version: 1;                 // written, never checked
  timestamp: number;
  tabsFingerprint: string;    // `${fnvA}-${fnvB}-${count}` over sorted "url:::title"
  clusters: ClusterGroup[];
  ungroupedTabs: Tab[];
  serializedItems: { tab: Tab; embedding: number[] /* 384 floats */ }[];
  targetGroupIds: number[];   // written, never read
}
```

- An entry is valid for 24 h, and only while the fingerprint matches.
- Expired entries are ignored but **not deleted**.
- The entry is removed only after a successful "Apply".

---

## 6. Export formats (Settings → Multi-Format Data Hub)

All exporters include **active and archived** groups. Downloads are named `twotab-export-YYYY-MM-DD.<ext>`, using the UTC date. Each format can also be copied to the clipboard.

| Format | Function | Shape |
|---|---|---|
| JSON (`.json`) | `exportAsJson()` | `{ _metadata: { version: 1, exportedAt, totalGroups, totalTabs }, tabGroups, archivedGroups }`, pretty-printed. Preferences, theme, Recently Closed and snapshots are **not** included |
| Markdown (`.md`) | `exportAsMarkdown()` | `# TwoTab Saved Collections`, `## 📂 Active Tab Groups (n)`, `### <name> — *<date>* (N tabs)`, `- [title](url)` (square brackets stripped from titles), then `## 📦 Archived Groups (n)` |
| OneTab text (`.txt`) | `exportAsPlainText()` | One `url \| title` line per tab, with a blank line between groups. No names, colors or dates |
| HTML bookmarks (`.html`) | `exportAsHtmlBookmarks()` | Netscape bookmark file: folder `TwoTab Collections`, one sub-folder per group, archived groups under an `Archive` sub-folder, HTML-escaped |
| CSV (`.csv`) | `exportAsCsv()` | Header `"Section","Group Name","Tab Title","URL","Saved Date"`. `Section` is `Active` or `Archived`. Every field is quoted, with `"` doubled |

Single-group copy actions (Inspector → Export menu, clipboard only):

- `exportSingleGroupAsMarkdown()`: `## <name> (N tabs)`, `*Created: <locale date>*`, then `- [title](url)` lines.
- `exportSingleGroupAsPlainText()`: `url | title` lines. The menu labels this "Plain URLs".

The Stale Tabs tool has its own Markdown export (see [tools.md](tools.md)).

---

## 7. Import formats

**Default mode.** Imports default to **Merge (Safe)**. **Replace All** has no confirmation dialog and does not take a dedicated snapshot.

**Entry points:**

- **File picker:** accepts `.json`, `.txt`, `.md`, `.html` and `.csv`. Files ending in `.json` go to `importData`; everything else goes to `importOneTabOrPlainText`.
- **Paste box:** if the text starts with `{` or `[`, `importData` is tried first. If that fails, the text parser is used.

### 7.1 `importData(json, mode)`

- Rejects input larger than 50 MB.
- Requires `tabGroups` / `archivedGroups`, when present, to be arrays whose groups have a numeric `id` and a `tabs` array of objects with a string `url`.
- **Replace:**
  - rejects duplicate IDs across both arrays;
  - writes both keys.
  - Missing arrays become `[]`. A JSON object with **neither** key, or a bare array, passes validation and **wipes** both lists in Replace mode.
- **Merge:**
  - imported IDs that collide with existing ones are re-keyed to `max(existingIds, Date.now()) + n`;
  - the imported groups are appended to both lists.
  - A bare array imports nothing but reports success.

### 7.2 `importOneTabOrPlainText(text, mode)`

- Rejects input larger than 10 MB.
- Splits the text into blocks on blank lines. Each block becomes a group.
- Each line is parsed with the first rule that matches:
  1. Markdown link `[Title](http…)`, optionally prefixed by `-`, `*` or `•`
  2. `url | title`
  3. `url|title`
  4. the bare line (used as both URL and title)
- A line is kept if the URL starts with `http://`, `https://`, `chrome://` or `edge://`, **or contains a `.` anywhere**. `https://` is prepended when the scheme is missing.
- **Replace** overwrites `tabGroups` only and leaves the archive untouched. **Merge** appends.

**Round-trip compatibility:**

| Source | Round-trips? |
|---|---|
| TwoTab JSON export | Yes, full fidelity |
| TwoTab OneTab `.txt` | Yes; group boundaries are kept, names are lost |
| OneTab's own export | Yes |
| TwoTab Markdown export | Partly. URLs survive, names don't, and heading lines containing a `.` may become junk tabs |
| TwoTab HTML / CSV export | **No.** Markup and CSV rows are parsed as text, which produces junk tabs |

---

## 8. Schema versioning

- `CURRENT_SCHEMA_VERSION = 1`.
- `migrateIfNeeded()` only stamps `_schemaVersion`.
- JSON exports carry `_metadata.version`, but `importData` does not read it.

Future migrations are meant to be added as incremental `if (version < N)` blocks in `migrateIfNeeded()`.
