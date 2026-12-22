# TwoTab Data Schema

> Describes v1.18.2.
>
> Sources of truth:
> - `src/lib/storage.ts`
> - `src/lib/importParsers.ts`
> - `src/lib/theme.ts`
> - `src/lib/linkHealth.ts`
> - `src/lib/semantic/scanCache.ts`
> - `src/entrypoints/background.ts`

This page lists every piece of persisted state TwoTab creates, and every file format it reads or writes.

---

## 1. Storage locations at a glance

### `chrome.storage.local`

| Key | Written by | Contents |
|---|---|---|
| `tabGroups` | Everything | `TabGroup[]`: the active library |
| `archivedGroups` | Archive actions, Stale Tabs (archive and bundle), Link Health (Move to Archive), imports | `TabGroup[]` |
| `recentlyClosed` | Background `tabs.onRemoved` | `ClosedTabItem[]`, capped at `recentlyClosedLimit` |
| `twotab_user_preferences` | Settings, sidebar toggle | `UserPreferences` |
| `twotab_theme_mode` | `useTheme` | A `ThemeMode` string |
| `_schemaVersion` | `migrateIfNeeded()` | `1` |
| `_backupSnapshots` | `createRollingBackup()` and the internal snapshot writer | `BackupSnapshot[]`, at most **10** |
| `twotab_link_health_cache` | Link Health | `Record<url, LinkHealthResult>`. Read TTL: 7 days, or 6 h for transient results |
| `twotab_link_health_scan_state` | Background scan | `LinkHealthScanState` |
| `twotab_semantic_scan_cache` | Intelligent Grouping | `CachedSemanticScan` with a 24 h TTL. **Includes embeddings.** Deleted when it expires |
| `twotab_sorted_through` | Sorting new tabs | Epoch ms. Collections with automatic names saved after it are offered for sorting. Set to "now" when first read |
| `twotab_sort_offer_declined` | Sorting new tabs | `true` after **Not now**, `false` after sorting. While true, the offer also shows **Don't offer again** |
| `twotab_open_placeholders` | Background | `Tab[]`: the pages behind the placeholder tabs open now, so an update that closes them can put them back (`src/lib/placeholders.ts`) |
| `_emergencyBackup` | *Legacy (before the fix).* No longer written | Removed by Clear All Data |

### Other storage

| Location | Key | Written by | Contents |
|---|---|---|---|
| `chrome.storage.session` (falls back to `local`) | `tab_<tabId>` | Background | `{ title, url }` for each open tab |
| `chrome.storage.session` | `twotab_notice` | Background | `{ text, type, at }`: the result of the last save or restore, shown once by the popup within 10 minutes (`src/lib/notices.ts`) |
| `localStorage` (extension origin) | `twotab_theme_mode` | `theme.ts` | Theme mirror. Read first, and read by `public/theme-init.js` |
| | `twotab_ui_scale` | Dashboard and popup | `compact` / `standard` / `large` (read by `theme-init.js`) |
| | `twotab_oled` | Dashboard and popup | `'true'` / `'false'` (read by `theme-init.js`) |
| | `twotab_sidebar_collapsed` | Dashboard | `'true'` / `'false'`. Mirrors `UserPreferences.sidebarCollapsed` |
| IndexedDB `twotab-embeddings` | store `vectors`, key = semantic prompt | `embeddingStore.ts` | `Float32Array(384)` per analysed tab. Emptied by Clear All Data and Remove Model |
| IndexedDB `twotab-embeddings` | store `meta`, key `format` | `embeddingStore.ts` | `model id \| dtype \| 384`. A different value drops all stored vectors |
| `CacheStorage` | `transformers-cache` | Transformers.js in the worker | The model files, downloaded from huggingface.co. Removable in Settings |

`unlimitedStorage` is granted, so `chrome.storage.local` has no 10 MB quota.

---

## 2. Core types

```ts
interface Tab { title: string; url: string }

type TabGroupColor =
  'grey' | 'blue' | 'red' | 'yellow' | 'green' | 'pink' | 'purple' | 'cyan' | 'orange';

interface TabGroup {
  id: number;            // unique across BOTH lists; ms timestamp by convention (generateUniqueGroupId)
  date: string;          // ISO-8601 save time. The only timestamp TwoTab keeps
  name?: string;         // The user's own name, or a Chrome tab group's title. Unset = shown by its tabs, see collectionName()
  color?: TabGroupColor; // undefined = untagged
  tabs: Tab[];
}

interface ClosedTabItem { id: string; title: string; url: string; timestamp: string }
```

- **Colors.** All colors live in `src/lib/colors.ts`. The keys are Chrome's own tab-group color names. The UI labels are Slate, Blue, Purple, Pink, Red, Orange, Amber, Emerald and Cyan. The color filter adds one more option, `none` (Untagged).
- **No hidden fields.** There is no last-access time, lock flag or notes field. Imports drop any unknown fields.

### Default group names

| Origin | Name | List |
|---|---|---|
| Save Window / All Windows: tabs in a Chrome tab group | The group's title, and its color; no name when it has no title | active |
| Save Window / All Windows: the other tabs | No name | active |
| Save Active Tab, or a context-menu save | No name | active |
| Inspector Extract | `<source> (Extract)` | same list as the source |
| Placeholders closed by an update | `Unopened tabs from before the update (<Mon D>)` | active |
| Text import without names | No name | active or archive (TwoTab exports keep their sections) |
| Domain consolidate (new collection) | `<Display> (<root domain>)` (as suggested in the dialog) | active |
| Domain Auto-Organize | `<Display> (<root>)` and `Miscellaneous & Single Links` | active (replaces the list) |
| Stale "Bundle Small Collections" | `Cold Storage Archive (<Mon YYYY>)` | **archive** |
| Link Health → Move to Archive | `Broken Links Archive (<Mon D>)` | **archive** |
| Intelligent Grouping | Generated names (dated with the newest source collection) | active (inserted where the first chosen collection was; tabs that fit no group stay in their collections) |

A collection with no name is shown by its tabs (`collectionName()` in `src/lib/collectionName.ts`): the tab's title when there is one, otherwise its websites, most tabs first ("GitHub, YouTube & 3 more"). Automatic names stored by earlier versions ("Window Group", "Imported Group 2", "Selected Tabs (4)") count as no name, so old libraries read the same way without a migration.

---

## 3. User preferences (`twotab_user_preferences`)

`getUserPreferences()` returns `{ ...DEFAULT_USER_PREFERENCES, ...stored }`.

| Key | Default | Settings UI | Effect |
|---|---|---|---|
| `protectPinnedTabs` | `true` | Saving & Restoring | Pinned tabs are neither saved nor closed |
| `restoreDestination` | `'new_window'` | same | Destination for card, popup and Restore All restores |
| `restoreBehavior` | `'keep'` | same | `remove` takes the opened tabs out of the library (either list) after restoring; tabs that can't be opened stay |
| `recentlyClosedLimit` | `50` | same (10 / 25 / 50 / 100 / 250 / 500) | Recently Closed cap |
| `lazyLoadRestoration` | `'threshold'` | same → Dormant Tab Restoration | `threshold` / `always` / `never` |
| `lazyLoadThreshold` | `10` | same (5 / 10 / 15 / 20) | Restores with more tabs than this open as dormant tabs |
| `cardDensity` | `'comfortable'` | Advanced Display | Grid or list layout |
| `ambientGlow` | `'subtle'` | Advanced Display | Background glow |
| `faviconStyle` | `'color'` | Advanced Display | Favicon rendering (cards, Inspector, Recently Closed, popup) |
| `uiScale` | `'standard'` | Advanced Display | Root font size 13 / 14 / 15.5 px |
| `oledBlack` | `false` | Advanced Display | Pure-black background in dark themes |
| `enableFilmGrain` | `true` | Advanced Display | Noise overlay |
| `sidebarCollapsed` | `false` | Sidebar toggle | Dashboard sidebar state |
| `keyboardShortcutsEnabled` | `false` | Saving & Restoring | Whether the save shortcuts do anything. Keys are chosen in Chrome |
| `offerToSortNewTabs` | `true` | On-device AI | Whether the dashboard offers to sort the tabs of newly saved windows |
| `searchByMeaning` | `false` | On-device AI, and the sparkles button in the search box | Whether search also finds related tabs |
| `linkHealthOnlineConfirmed` | `false` | Asked before the first Link Health scan | Whether the user agreed that a scan contacts the saved websites |

---

## 4. Rolling backups

```ts
interface BackupSnapshot {
  timestamp: number;
  reason?: string;   // shown in Settings, e.g. "Before merging collections"; missing on older snapshots
  data: { tabGroups?: TabGroup[]; archivedGroups?: TabGroup[] };
}
```

### Writing a snapshot

All snapshot writes go through one internal function, called inside the storage lock:

- It keeps the **10 most recent** snapshots (`MAX_BACKUP_SNAPSHOTS`).
- It **never writes a snapshot identical to the latest one**, even when forced. The newest snapshot therefore always reflects the current state, and repeated safety snapshots do not push older history out.
- **Removing tabs one by one** in the Tools takes one snapshot for the series (10 minutes), not one per tab.
- **Trying out snapshots loses none:** a restore takes no snapshot of a state that is already kept, and when it needs room it drops the oldest timed one (`Every 6 hours`) first.
- Bulk changes also snapshot an empty library; the timed and manual ones skip it.

### When snapshots are taken

- every 360 minutes (`autoBackup` alarm), and on `runtime.onInstalled`;
- from Settings → "Backup Now";
- before every Tools mutation (through `changeLibrary(reason, …)` or `updateLibrary(…, { snapshot: reason })`);
- before Intelligent Grouping is applied, and before new tabs are sorted;
- before every import, **Merge** or **Replace**;
- before **Restore All** takes more than one collection out of the library;
- before **Clear All Data**;
- before **restoring a snapshot**, so a restore can be undone.

### Restoring

`restoreFromRollingBackup(ts)` overwrites both lists and returns the record that undoes it. It is available in Settings → Backups, behind a confirmation.

### Clear All Data (`clearAllData()`)

1. Takes a snapshot.
2. Removes:
   - `tabGroups`, `archivedGroups`, `recentlyClosed`;
   - the derived caches (`DERIVED_DATA_KEYS`: the Link Health cache and scan state, and the semantic scan cache);
   - the legacy `_emergencyBackup` key.
3. Empties the stored AI analysis (IndexedDB `twotab-embeddings`).

It keeps preferences, the theme and the snapshots themselves, so the library can be restored afterwards.

---

## 5. Feature caches

### Link Health (`src/lib/linkHealth.ts`)

```ts
type LinkHealthStatus = 'healthy' | 'redirected' | 'protected' | 'broken' | 'unreachable';
// cache: Record<originalUrl, { url, status, statusCode?, finalUrl?, error?, checkedAt }>
```

- **TTL** (`getCacheTtlForResult`): 7 days in general, 6 hours for `unreachable` and for HTTP 429.
- **Writes:** the cache is replaced with the current scan's map every 20 results and when the scan finishes.
- **Redirect updates:** an applied redirect copies the result to the new URL, as healthy. The old entry stays until it expires, so Undo shows the redirect again.

### Semantic scan cache (`src/lib/semantic/scanCache.ts`)

```ts
interface CachedSemanticScan {
  version: 3;               // SCAN_CACHE_VERSION; entries with another version are ignored (1 = fp32 model, 2 = earlier grouping engine)
  timestamp: number;
  tabsFingerprint: string;  // non-cryptographic FNV pair over sorted "url:::title" + count
  clusters: ClusterGroup[];
  ungroupedTabs: Tab[];
  suggestions: { url: string; title: string; clusterId: string; score: number }[]; // groups offered under Needs a look
  serializedItems: { tab: Tab; embedding: number[] /* 384 floats */ }[];
  targetGroupIds: number[];
}
```

The cache is valid for 24 h while the fingerprint matches.

It is deleted when:

- it is read after it has expired;
- Intelligent Grouping is applied successfully;
- Clear All Data runs;
- the AI model is removed in Settings.

---

## 6. Export formats (Settings → Import, Export & Backups)

- Every exporter includes **active and archived** groups.
- Download names follow `twotab-export-YYYY-MM-DD.<ext>`.
- Each format can also be copied to the clipboard.

| Format | Function | Shape |
|---|---|---|
| JSON (`.json`) | `exportAsJson()` | `{ _metadata: { version: 1, exportedAt, totalGroups, totalTabs }, tabGroups, archivedGroups }`. Preferences, theme, Recently Closed and snapshots are not included |
| Markdown (`.md`) | `exportAsMarkdown()` | `# TwoTab Saved Collections`, then `## 📂 Active Collections (n)` / `## 📦 Archived Collections (n)`, then `### <name> — *<date>* (N tabs)`, then `- [title](url)` lines |
| OneTab text (`.txt`) | `exportAsPlainText()` | `url \| title` lines, with a blank line between groups |
| HTML bookmarks (`.html`) | `exportAsHtmlBookmarks()` | A Netscape bookmark file: a `TwoTab Collections` folder with one folder per group, and an `Archive` sub-folder for archived groups |
| CSV (`.csv`) | `exportAsCsv()` | Columns `"Section","Collection","Tab Title","URL","Saved Date"`, every field quoted |

**Inspector export** (clipboard only):

- "Copy as Markdown" (`exportSingleGroupAsMarkdown`)
- "Copy as Text (URL | Title)" (`exportSingleGroupAsPlainText`)

**Stale Tabs export:** Markdown with URLs escaped (`escapeMarkdownUrl`).

---

## 7. Import formats

### Modes

| Mode | Behaviour |
|---|---|
| **Merge (Safe)** (default) | Writes a snapshot, then adds the imported groups to the library. From a JSON backup, groups that are already there with the same content are skipped. Ids that collide are re-keyed |
| **Replace All** | Asks for confirmation, writes a snapshot, then replaces **both** lists with the imported data |

### Entry points

- **File picker:** files ending in `.json` go to `importData`; all other files go to `importOneTabOrPlainText`.
- **Paste box:** text starting with `{` or `[` is tried as JSON first.

### 7.1 `importData(json, mode)`: TwoTab JSON backups

- **Size limit:** inputs over 50 MB (`MAX_JSON_IMPORT_BYTES`) are rejected.
- **Accepted shapes:**
  - an object with at least one of `tabGroups` / `archivedGroups` as an array;
  - a bare `TabGroup[]` (legacy backup), imported as active groups.
- **Refused, changing nothing** (`JsonImportError`):
  - text that is not JSON, or a backup that was cut off (`incomplete`);
  - objects with neither array, and backups with no readable groups. This means Replace can never wipe the library by accident.
- **Repaired or skipped, and counted in the result:**
  - only known fields are kept;
  - a missing or invalid `date` becomes now, a missing `id` gets a new one, an unknown `color` is dropped, a missing tab title becomes the URL;
  - a tab without an address, and an entry that is not a group, are skipped. The rest of the backup is still imported.
- **Ids** that repeat, in the payload or in the library, are re-keyed.

Every import, JSON or text, returns the record that undoes it, and the message offers **Undo**. `describeJsonImport()` words the result.

### 7.2 `importOneTabOrPlainText(text, mode)`: everything else

The 10 MB limit applies (`MAX_TEXT_IMPORT_BYTES`). `parseTextImport()` detects the format:

| Detected format | Rule | Parser |
|---|---|---|
| HTML bookmarks | `<!DOCTYPE NETSCAPE-Bookmark-file…>` or `<DT><A HREF=` | `parseHtmlBookmarks`: each folder occurrence becomes a group, even when names repeat. TwoTab's `Archive` folder goes back to the archive |
| CSV | First line contains a `url` column | `parseCsvImport`: RFC 4180 parsing. Rows are grouped by Section, Collection (`Group Name` in older exports) and Saved Date. `Archived` rows go to the archive |
| Markdown | At least one `[t](https://…)` link line (a heading alone does not count) | `parseMarkdownImport`: headings become collection names. The section headings of older exports (`Active Tab Groups`, `Archived Groups`) are also understood. Link lines, bare URLs, bullets and `url \| title` lines are all accepted. TwoTab's "Archived Collections" section goes to the archive |
| OneTab / plain | Anything else | `parsePlainTextImport`: blank lines separate groups. Lines may be `url \| title`, `url\|title`, a Markdown link or a bare URL |

A line counts as a URL only if it is one of:

- a full `scheme://` address: web pages, local files (`file://`), browser pages and extension pages. `javascript:`, `vbscript:`, `data:` and `blob:` are refused;
- a bare domain with an optional path (`https://` is added);
- a bare IPv4 address with an optional port and path (`http://` is added).

**Suspended tabs.** Placeholders made by tab-suspender extensions (`chrome-extension://…/suspended.html#…uri=…`, `…?url=…`) are replaced by the page they stand for (`unwrapSuspendedUrl`).

**Skipped entries.** Everything else (notes, headings in a plain list, bookmarklets, CSV rows with no address) is left out and returned in `TextImportResult.skipped`, in the original wording. Settings says how many lines were left out and lists them.

**All five export formats round-trip**, including local files and browser pages. Names and dates are kept wherever the format carries them.

---

## 8. Schema versioning

- `CURRENT_SCHEMA_VERSION = 1`.
- `migrateIfNeeded()` only stamps `_schemaVersion`.
- Future migrations are added as incremental `if (version < N)` blocks in `migrateIfNeeded()`.
