# TwoTab Features & User Guide

> Verified against **v1.17.0** (commit `e9a416c`). This describes what the code actually does. Known gaps between labels and behaviour are flagged with ⚠️ and tracked in [known_issues.md](known_issues.md).

Related deep dives:
- [tools.md](tools.md): the Tools hub
- [semantic_grouping.md](semantic_grouping.md): Intelligent Grouping
- [design_system.md](design_system.md): themes and appearance
- [privacy_and_network.md](privacy_and_network.md): what leaves the machine

---

## 1. Saving tabs

| Where | Action | What happens |
|---|---|---|
| Popup → **Save Tab** | Saves the active tab and closes it | Implemented in the popup itself. A new tab is opened first if it was the last one. ⚠️ This path ignores *Protect Pinned Tabs* |
| Popup → **Save Window** (split button) | `saveTabs` | Saves all eligible tabs in the current window into a `Window Group`, opens a New Tab page, and closes the saved tabs |
| Popup → ▾ → **Save All Windows** | `saveAllWindows` | One `Window Group` per window |
| Dashboard header → **Save Window** split button | `saveTabs`, plus ▾ **Save All Windows** and **Save Active Tab Only** | Same background handlers |
| Right-click → **TwoTab** menu | Save Tab · Save Selected Tabs · Save Link to TwoTab · Save Current Window · Open Dashboard | Feedback appears as a badge on the toolbar icon (✓ / count / !) |

Eligibility rules for background saves:

- Pinned tabs are skipped and left open while **Protect Pinned Tabs** is on (the default).
- Internal URLs are never saved: `chrome://`, `chrome-extension://`, `about:`, `edge:` and `data:`.
- ⚠️ "Save Window" still **closes** internal pages it did not save, including an open TwoTab dashboard tab in that window.
- Dormant placeholder tabs are saved with their real URL and title.

"Save Selected Tabs" uses the tabs highlighted in Chrome's tab strip (Shift/Cmd-click). "Save Link" stores the link as a new single-tab group named after the selected text or the URL, and does not close anything.

> ⚠️ **There are no global save shortcuts.** The `⌘S` / `⌘⇧S` / `⌘⌥S` hints shown in the save menus and the Help Center are not wired to anything. Pressing ⌘S opens Chrome's "Save Page As". See §11 for the shortcuts that do exist.

---

## 2. Popup

The popup is a 360 px panel. It contains:

- A header with a theme picker (System, 5 dark palettes, 4 light palettes) and a **Dashboard** button.
- **Save Tab** and the **Save Window** split button.
- **Recent Stashes**: the 3 newest groups. Each shows 2 tab previews, "+N more", **Delete** (confirmation dialog, permanent) and **Restore** (uses your restore preferences). The header shows the total count of saved groups.
- A footer button: "View All Saved Tabs in Dashboard".

Errors inside the popup are caught by an error boundary, which offers **Retry** and **Open Dashboard**.

---

## 3. Dashboard layout

The dashboard has a collapsible sidebar with two sections:

- **Navigation:** Dashboard · Archive · Recently Closed · Tools
- **Preferences:** Settings · Help

**Sidebar states:**

- **Expanded** (256 px): the logo, **Workspace Stats** (saved tabs, estimated RAM saved at 95 MB per tab, active groups, archived groups) and a GitHub card showing the version.
- **Collapsed** (68 px compact icon rail): icon-only navigation with tooltips.
- Toggle it with the header button, the logo, or **⌘/Ctrl+B** or **⌘/Ctrl+\\**. The state persists.

**Header cluster**, left to right. Items appear only in the views noted:

1. Search (Dashboard, Archive, Recently Closed)
2. Color-tag filter (Dashboard, Archive)
3. Sort (Dashboard, Archive)
4. **Restore All** (Dashboard)
5. **Group Intelligently** (Dashboard)
6. Theme picker
7. Save split button

The current view, search text, filters and sort are **not** persisted; reloading returns to the Dashboard view.

---

## 4. Group cards

### Layouts

The layout follows **Settings → Card Density**:

| Density | Layout | Virtualised |
|---|---|---|
| Comfortable | Grid, min 280 px wide | Yes |
| Compact | Grid, min 240 px wide | Yes |
| List | Full-width rows | No |

The number of grid columns adapts to the container width, including when the sidebar collapses.

### What a card shows and does

- **Name.** Long names scroll as a marquee on hover. The pencil icon renames inline: Enter saves; ⚠️ Escape is not handled.
- **Tab count and relative age**, e.g. "12 tabs • 3d ago".
- **Color dot.** Grid layouts only.
- **Tab rows** with a favicon (honours *Favicon Style*). The title opens the page in a new tab. A hover ✕ removes the tab after confirmation; ⚠️ this removes *every* tab with that URL in the group.
- **Card actions:**
  - **Delete**, with confirmation.
  - **Copy URLs**: newline-separated.
  - **Archive** (or **Unarchive** in the Archive view), with no confirmation.
  - **Inspect**: opens the Inspector.
  - **Restore**.
- Clicking the title area, double-clicking the card, or pressing the expand button opens the **Inspector**.

### Restoring a group

Restoring follows **Settings → Tab Workflow & Restoration Rules**:

- **Destination:** a dedicated new window (default) or the current window.
- **After restore:** keep the group (default) or remove it.
- **Dormant (lazy) restore:** groups with more than 10 tabs restore as lightweight placeholders.
  - In a new window, the first tab loads normally and the rest are placeholders.
  - In the current window, every tab is a placeholder.
  - Each placeholder loads its page the moment you switch to it, click it or type in it.
  - The threshold and policy (`lazyLoadThreshold`, `lazyLoadRestoration`) exist in storage but have **no Settings UI**.
- Internal URLs (`chrome://` etc.) are skipped.
- **Restore All** in the header asks for confirmation, then restores every active group into a single destination.

> ⚠️ While a search is active, cards show only the matching tabs, and **Restore**/**Copy** act on that subset. With "Remove from TwoTab" enabled, the whole group is still deleted.

---

## 5. Inspector (Tab Group Workspace)

The Inspector opens with a FLIP-style morph from the card's position. It opens in 420 ms and closes in 280 ms, and reduced-motion is not honoured.

**Header**
- Color dot menu: 9 colors; click the current one to clear it.
- Click the title to rename (Enter saves, Escape cancels).
- Tab count and age.
- Search box: filters by title and URL, highlighting matches. Focus it with ⌘/Ctrl+F.
- **Add Link**: URL plus an optional title; `https://` is added if the scheme is missing.

**Domain pills** (shown when the group has 2 or more domains)
- "All (N)" plus one pill per hostname, with a favicon and count, sorted by count.
- The row scrolls horizontally with the mouse wheel.

**Rows**
- Drag a row to reorder it.
- Click a row to select it; Shift+click selects a range.
- Each row has a checkbox and hover actions: open, copy URL, delete.

**Batch bar** (appears when tabs are selected)
- **Open** opens the selected tabs in the background.
- **Extract** creates a new group named `<name> (Extract)` with the same color.
- **Copy** copies the URLs.
- **Delete** removes the selected tabs.
- Single deletes, batch deletes and extracts offer **Undo (⌘Z)** for 6 seconds.

**Footer**
- **Delete Group**: asks for confirmation inside the modal.
- **Export**: Copy as Markdown, or Copy as Plain URLs (copies `url | title` lines). Clipboard only.
- **Archive** / **Unarchive**.
- Restore split button:
  - **Restore All**: restores *this group* into the current window.
  - **Restore in Current Window**.
  - **Restore in New Window**.
  - **Restore as Chrome Tab Group**: creates a native, titled and colored Chrome tab group, collapsed if it has 20 or more tabs.

  ⚠️ Inspector restores ignore your restore preferences: they always keep the group and do not use lazy loading.

**Keyboard** (when focus is not in a text field)

| Key | Action |
|---|---|
| Esc | Close |
| ↑ / ↓ | Move focus |
| Space | Toggle selection |
| Enter | Open the focused tab |
| ⌘/Ctrl+Z | Undo |
| Delete / Backspace | Delete the selection, or the focused tab. No confirmation |

> ⚠️ Known Inspector data issues are tracked in [known_issues.md](known_issues.md):
> - opening it while a dashboard search is active;
> - editing an archived group;
> - Extract followed by Undo.

---

## 6. Color tags, search and sorting

**Color tags.** There are 9 tags, set only from the Inspector: Slate, Blue, Purple, Pink, Red, Orange, Amber, Emerald, Cyan. Groups without a tag count as **Untagged**.

**Color filter** (header dropdown)
- Multi-select, with a live count per color for the current view.
- Includes a "Clear all" shortcut.

**Search**
- Case-insensitive substring match on tab titles, tab URLs and group names. There are no operators and no tag search.
- A group whose tabs match is shown with **only the matching tabs**. A group that matches only by name is shown in full.
- Escape or the ✕ button clears the search, and ⌘/Ctrl+K focuses the search box.

**Sort**

| Key | Label |
|---|---|
| `date-desc` | Newest First (default) |
| `date-asc` | Oldest First |
| `tabs-desc` | Most Tabs |
| `tabs-asc` | Fewest Tabs |
| `title-asc` | Name (A → Z) |
| `title-desc` | Name (Z → A) |
| `color` | Color Tag |

The `color` sort uses this order: blue, cyan, green, yellow, orange, red, pink, purple, grey, untagged.

---

## 7. Archive

The **Archive** view shows `archivedGroups` with the same card UI. Archiving and unarchiving move a group between the two lists in a single atomic write.

> ⚠️ Renaming, recoloring and tab edits on archived groups currently do nothing, even though a success toast appears.

---

## 8. Recently Closed

The background worker records every tab you close, except internal pages, including tabs TwoTab closes when saving.

Each entry offers:
- **Reopen Tab**: opens it and removes the entry.
- **Delete**.

**Clear History** empties the list immediately, without confirmation. The list is capped by **Settings → Tab Workflow & Restoration Rules → Recently Closed Retention Limit** (10 / 25 / 50 / 100 / 250 / 500, default 50).

---

## 9. Settings

The Settings view has five cards.

1. **Appearance & Curated Themes**
   - **System** button, plus a grid of all 9 palettes.
   - **Advanced Display & Interface Settings** (collapsible):
     - Card Density: Comfortable / Compact Grid / List View
     - Ambient Glow: Subtle / Vibrant / Off
     - Favicon Style: Full Color / Monochrome / Hidden
     - UI Scale: 90% / 100% / 110%
     - OLED True Black
     - Film Grain
2. **Tab Workflow & Restoration Rules**
   - Protect Pinned Tabs
   - Restore Destination
   - After-Restore Behavior
   - Recently Closed limit
3. **Multi-Format Data Hub & Backup**
   - **Export:** JSON, Markdown, OneTab TXT, HTML Bookmarks, CSV. Download or copy to the clipboard.
   - **Import:** file or pasted text, in **Merge (Safe)** or **Replace All** mode. Formats are listed in [data_schema.md](data_schema.md#7-import-formats).
   - **Automated Rolling Backups:** every 6 h, 5 kept. **Backup Now**, plus a per-snapshot **Restore** with confirmation.
4. **System & Storage Diagnostics**
   - Runs the storage health check, showing validity, any errors and bytes used.
   - "Inspect Link Health" jumps to Tools.
5. **Danger Zone**
   - **Clear All Saved Data**, with confirmation. It removes active groups, archived groups and Recently Closed.
   - Rolling snapshots survive, so you can restore from the Backups card.
   - ⚠️ The dialog text says preferences are wiped too; they are not.

Preferences sync live across open dashboard tabs through `chrome.storage.onChanged`.

---

## 10. Tools hub

The **Tools** view contains four tools. Each mutating action takes a rolling snapshot first. Full details are in [tools.md](tools.md).

| Tool | What it does |
|---|---|
| **Link Health** (default) | Checks every saved http(s) URL from the background worker and classifies it as Healthy / Redirected / Protected / Broken / Unreachable. Batch actions: Update Redirects, Quarantine Dead, Purge Dead. Wayback Machine lookup for broken links. Results are cached for 7 days |
| **Duplicates** | Finds exact, canonical (tracking-stripped) and same-title duplicates. Strategies: keep first saved, most recent, or the copy in the largest group. Also finds and merges groups that overlap by 70% or more (Jaccard) |
| **Domain Sorter** | Clusters tabs by root domain or subdomain. Consolidate a domain by moving or copying it into a new or existing group, delete a domain's tabs, or **Auto-Organize** the entire library by domain |
| **Stale Tabs** | Reviews groups older than 30 / 90 / 180 / 365 days, measured from the save date. Archive them, delete them, bundle small groups, or copy them as Markdown |

---

## 11. Keyboard shortcuts (actual)

| Context | Shortcut | Action |
|---|---|---|
| Dashboard | ⌘/Ctrl + B, ⌘/Ctrl + \\ | Toggle sidebar |
| Dashboard | ⌘/Ctrl + K | Focus search (Dashboard, Archive, Recently Closed) |
| Dashboard search | Esc | Clear search |
| Card rename | Enter | Save name |
| Inspector | ⌘/Ctrl + F, Esc, ↑/↓, Space, Enter, ⌘/Ctrl + Z, Delete/Backspace | See §5 |

These are in-page handlers. There is no `chrome.commands` entry, so nothing works while the TwoTab dashboard is not focused.

---

## 12. Intelligent Grouping (local AI)

**Group Intelligently** in the dashboard header reorganises **all active groups** into topic-based groups:

1. **First run:** a consent dialog explains that the ~90 MB `Xenova/all-MiniLM-L6-v2` model will be downloaded.
2. **Analysis:** tabs are normalised, embedded locally in a Web Worker, and clustered (complete linkage, cosine ≥ 0.70) on your machine.
3. **Preview:** shows the proposed groups. You can rename, recolor, exclude tabs, dissolve groups, move ungrouped tabs, change granularity (Broad / Balanced / Focused), or re-scan.
4. **Apply:**
   - A rolling snapshot is taken first.
   - All active groups are replaced by the proposed groups, plus an `Ungrouped Tabs` group.
   - The original names, colors and dates are discarded; the archive is untouched.
   - There is no Undo button. Recover from Settings → Rolling Backups.

Results are cached for 24 h while your tabs are unchanged. Full pipeline: [semantic_grouping.md](semantic_grouping.md).

---

## 13. Help Center

The **Help** view is a searchable knowledge base with:

- 7 categories
- 16 guides
- a keyboard-shortcut table
- context-menu cards
- 13 FAQs

Its content is static, in `src/components/help/helpData.ts`.

> ⚠️ Several Help Center statements are out of date with the code: the save shortcuts, the theme count, the lazy-load default and its setting, lock/notes features, settings section names, "Quick Links", and the privacy claims. The list is in [known_issues.md](known_issues.md#help-center-content-drift).
