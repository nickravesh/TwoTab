# TwoTab Features & User Guide

> Describes v1.18.2. Open issues are listed in [known_issues.md](known_issues.md).

Related deep dives:

- [tools.md](tools.md): Tools hub
- [semantic_grouping.md](semantic_grouping.md): Intelligent Grouping
- [design_system.md](design_system.md): themes and appearance
- [privacy_and_network.md](privacy_and_network.md): what leaves the machine

**Terms.** A *collection* is a saved set of tabs; the UI uses this word everywhere (earlier versions also said "group" and, in the popup, "stash"). *Group* is kept for Chrome's own tab groups and for the groups Intelligent Grouping proposes.

---

## 1. Saving tabs

| Where | Action |
|---|---|
| Popup → **Save Tab** | Saves and closes the active tab |
| Popup → **Save Window** (split button) | Saves the window's eligible tabs and closes them. Each Chrome tab group becomes its own collection, and the other tabs one more |
| Popup → ▾ → **Save All Windows** | The same for every browser window. Each window stays open with a New Tab page. Pop-up windows, installed apps and incognito windows are left alone |
| Dashboard header → **Save Window** split button | **Save Window**, **Save All Windows** |
| Keyboard (anywhere in Chrome) | Save window · save all windows · save active tab, with keys you choose. **Off by default, and no keys are reserved**; see below |
| Right-click → **TwoTab** | Save Tab · Save Selected Tabs · Save Link to TwoTab · Save Current Window · Open Dashboard |

### Rules that apply to every save

Every save runs in the background service worker, so the same rules always apply:

- **What gets saved.** Pinned tabs are skipped while **Protect Pinned Tabs** is on (the default). Internal pages are never saved: `chrome://`, `chrome-extension://` (including the TwoTab dashboard), `about:`, `edge:` and `data:`.
- **Chrome tab groups.** Save Window and Save All Windows keep them apart: a group's title and color become the collection's name and color tag. A group with no title keeps its color and is named by its tabs. **Save Tab** and **Save Selected Tabs** always make one collection, because you chose exactly those tabs.
- **What gets closed.** **Only the tabs that were saved are closed.** If nothing would be left in the window, a New Tab page is opened first.
- **Dormant tabs** are saved with their real URL and title.
- **Recently Closed.** Tabs closed by a save do not appear in Recently Closed.
- **What it tells you.** The message says how many tabs were saved and how many stayed open, and why: "Saved 10 tabs. 4 left open (2 pinned, 2 browser pages)". Chrome usually closes the popup during a save, so the popup shows the message the next time you open it (within 10 minutes).
- **Toolbar badge.** After a save from the popup, a shortcut or the menu, the toolbar icon shows ✓ or the number of tabs saved; it shows ! if nothing could be saved, and the popup says why.

### Context-menu saves

- **Save Selected Tabs** saves the tabs highlighted in the tab strip (Shift- or ⌘/Ctrl-click to select them). If you right-click a tab outside the selection, it saves that tab instead.
- **Save Link** saves the link as a new single-tab collection without opening it.

### Turning on and changing the keyboard shortcuts

The save shortcuts close tabs, so they are **off by default**, and they have **no default keys**: TwoTab reserves nothing, so websites, Chrome and other extensions keep every key.

To use them:
1. Turn on **Settings → Saving & Restoring → Keyboard Shortcuts** (or use the dashboard save menu → **Turn on keyboard shortcuts…**).
2. Choose **Choose keys…** and pick a key for each action at `chrome://extensions/shortcuts`. Chrome only lets you set extension keys on that page.

Once they are on:
- the Settings row lists the current key for each save action and has a **Change keys…** link;
- the save menu offers **Customize keyboard shortcuts…**;
- the hints in the menus and the Help Center cheatsheet show your current bindings, and update when you come back from Chrome's shortcut page.

While they are off, no key hints are shown and a key press saves nothing: the toolbar icon shows "off" and the popup says where to turn them on. If you had chosen keys, Chrome still reserves them for TwoTab (an extension can't unbind keys), so Settings lists them with a **Clear keys in Chrome…** link to free them.

---

## 2. Popup

The popup is a 360 px panel with:

- **A header** with a theme picker (System, 5 dark and 4 light palettes) and a **Dashboard** button.
- **Save Tab** and the **Save Window** split button.
- **Recent Collections**: the 3 newest collections, each with 2 tab previews, **Delete** (asks for confirmation) and **Restore** (follows your restore preferences). The restore runs in the background, so it finishes even though Chrome closes the popup when the new window appears.
- **A footer link** to the dashboard. If the dashboard is already open, TwoTab switches to it.

With nothing saved yet, the popup says what Save Window does and offers **Import from OneTab…**, which opens the dashboard on the import box. If everything is archived, or the collections can't be read, it says that instead.

An error boundary catches crashes and offers **Retry** and **Open Dashboard**.

---

## 3. Dashboard layout

### Sidebar

The sidebar has two sections:

- **Navigation:** Dashboard · Archive · Recently Closed · Tools
- **Preferences:** Settings · Help

It has two states:

- **Expanded:** shows Workspace Stats (saved tabs, tabs saved in the last 7 days, collections on the dashboard and in the Archive) and a GitHub card with the version.
- **Collapsed:** an icon rail.

Toggle it with **⌘/Ctrl+B** or **⌘/Ctrl+\\**.

In windows narrower than 900 px the sidebar starts collapsed, so the cards keep their room. Opening it there lasts until the window is widened again and does not change the choice saved for wide windows.

### Header

The page title is the name of the sidebar item you chose (Dashboard, Archive, Recently Closed, Tools, Settings or Help). From left to right, the header holds:

- search (⌘/Ctrl+K);
- the color-tag filter;
- sort;
- **Restore All**;
- **Group Intelligently** (disabled while a run is in progress);
- the theme picker;
- the save split button.

The current view, search, filters and sort are not persisted.

When the header is narrower than 1100 px, Color and Sort show only their icons, and below 900 px **Restore All** and **Group Intelligently** do too (the name stays in the tooltip and for screen readers), below 760 px the search box narrows, and below 640 px the page title is kept for screen readers only (the sidebar rail still marks the current view). **Save Window** always keeps its label. The card grid fits as many columns as the space allows (cards at least 280 px wide, 240 px in Compact).

---

## 4. Collection cards

### Layouts and card contents

- **Layouts.** Comfortable and Compact are virtualised grids; List shows full-width rows.
- **Large collections.** A long list draws its first rows and adds more as you scroll, so a collection of thousands of tabs opens at once. In List view a collection shows 90 tabs, with **Show 90 more tabs** below them.
- **Name.** Until you name a collection, it is called after its websites ("GitHub, YouTube & 3 more"), or after its tab when there is only one. Dates from earlier years show the year.
- **Long names** scroll on hover; with reduced motion they are truncated instead, and the full name appears in the tooltip.
  - Rename with the pencil icon: **Enter** saves, **Esc** cancels.
- **Color dot.** Shown in both grid and list layouts.
- **Tab rows.** Each row shows the favicon (following *Favicon Style*) and a link. **✕** removes **that one tab** at once, and the message offers **Undo** for 10 seconds (⌘/Ctrl+Z works too), which puts it back in the same place. Remove several and one Undo brings them all back. Removing the last tab removes the collection too; Undo brings it back where it was.
- **Keyboard.** The ✕ and the rename pencil appear on hover, and also when they receive keyboard focus; every card control shows a focus ring. The color filter and the color pickers are real menus: arrow keys move, Enter or Space picks. While a dialog is open, page shortcuts such as ⌘/Ctrl+K are off.

### Card actions

- **Delete** (with confirmation), then **Undo** for 10 seconds
- **Copy URLs**
- **Archive** / **Unarchive**, with **Undo** (Unarchive has its own icon, so it is not mistaken for Restore)
- **Inspect**
- **Restore**

To open the Inspector, click the title area, double-click the card, or press the expand button.

### When there is nothing to show

An empty dashboard says what Save Window does, and offers **Save Window** and **Import from OneTab or a File**, which opens the import box in Settings. When everything is archived it offers **Open Archive** instead. If the collections can't be read, it says that nothing is deleted and offers **Try Again**.

### During a search

A line above the cards counts the matching tabs and collections, and links to the matches in the Archive (or on the dashboard, when you search the Archive). Cards are only as tall as their matches need, so more fit on screen.

While you search, a card shows only the tabs that match, its count reads like "1 of 3 tabs", and the matching words are highlighted in tab titles and collection names. A long title starts near its match, and when only the address matches, the address is shown. **Inspect, Restore and Copy still act on the whole collection**; the button says so ("Restore all 90").

### Restoring

Restores follow **Settings → Saving & Restoring**:

- **Destination:** a new window (default) or the current window.
- **After restoring:** keep the collection (default) or remove it. Remove also works for archived collections. It takes out only the tabs that were opened: browser pages (`chrome://` and similar) can't be reopened by an extension, so they stay saved and the message says so.
- **Dormant Tab Restoration:**
  - **Large Collections Only** (the default): restores with more than 10 tabs (configurable to 5, 10, 15 or 20) open as dormant placeholders, which load their page as soon as you switch to them, click them or type. Updating or reloading TwoTab closes placeholders; any that are not in a collection are put into a new one, "Unopened tabs from before the update".
  - **Always.**
  - **Never.**
- **Restore All** in the header says how many tabs it opens, how they load and whether the collections are removed, and asks first. While a search or color filter is on, it reads **Restore N Shown** and restores only the collections on screen, each with all of its tabs.
- **Large collections:** restoring one with more than 100 tabs, from a card or the popup, asks first too.
- When a restore removes collections, the message offers **Undo**, and a snapshot is saved first when there is more than one.

---

## 5. Collection Inspector

The Inspector is an accessible modal dialog: it traps focus, returns focus to the card when closed, and is labelled by the collection name. It opens with a morph from the card, which is skipped when you prefer reduced motion.

### Header

- **Color dot:** pick one of 9 colors; click the current one to clear it.
- **Title:** click it to rename (**Enter** saves, **Esc** cancels).
- **Search:** filters this collection (⌘/Ctrl+F).
- **Add Link:** the address is validated; `https://` is added when no scheme is given.

### Domain pills

One pill per website, with a count. Click a pill to filter; click it again to show all.

### Rows

- **Reorder:** drag a row (the line shows where it will land), or focus it and press **Alt+↑ / Alt+↓**.
- **Select:** click a row; **Shift+click** selects a range. While a filter is on, a range covers only the rows shown, and changing the filter drops hidden tabs from the selection, so batch actions only touch tabs you can see.
- **Selection is preserved:** after a delete or a reorder, the same tabs stay selected.

### Batch bar

- **Open**, **Extract** (to `<name> (Extract)`), **Copy**, **Delete**.
- Deleting a collection's last tab deletes the collection too: the Inspector closes and the message offers **Undo**.
- Deletes and extracts can be undone for 10 seconds with the **Undo** button or **⌘/Ctrl+Z**, even after closing the Inspector. Undo puts those tabs back and keeps anything you changed since. Undoing an extract also removes the collection it created.

### Footer

- **Delete Collection:** asks for confirmation inside the dialog.
- **Export:** *Copy as Markdown* or *Copy as Text (URL | Title)*.
- **Archive** / **Unarchive.**
- **Restore** split button:
  - **Restore**, or **Restore in Current Window** in its menu
  - **Restore in New Window**
  - **Restore as Chrome Tab Group**

  These keep the collection, use your dormant-restore settings, and report the result.

### Keyboard

These keys apply when focus is not in a text field, a button or a menu:

| Key | Action |
|---|---|
| Esc | Close (or close the delete confirmation) |
| Any letter or digit | Goes to the filter box |
| ↑ / ↓ | Move between tabs (↓ in the filter box goes to the first match) |
| Alt+↑ / Alt+↓ | Move the focused tab |
| Space | Toggle selection |
| Enter | Open the focused tab |
| ⌘/Ctrl+Z | Undo |
| Delete / Backspace | Delete the selection, or the focused tab (undoable). Nothing is deleted until a tab is selected or focused |

Edits work the same for archived collections.

---

## 6. Color tags, search and sorting

- **Color tags.** There are 9 tags, set from the Inspector: Slate, Blue, Purple, Pink, Red, Orange, Amber, Emerald and Cyan. The color filter can combine several tags and adds an **Untagged** option.
- **Search.** Finds tabs that contain every word you type, in any order, in the title, the address or the collection's name: "react hooks" finds "Hooks in React". Put words in quotes to keep them together. Case, accents and the Persian and Arabic forms of a letter don't matter. The Inspector, Recently Closed, the Tools and the Help Center search the same way.
- **Sorting.** Newest First (default) · Oldest First · Most Tabs · Fewest Tabs · Name (A → Z) · Name (Z → A) · Color Tag.

---

## 7. Archive

The Archive is a second list of collections, shown with the same cards as the dashboard. Archiving and unarchiving move a collection between the lists in a single write. Rename, recolor, Inspector edits and restore all work on archived collections.

---

## 8. Recently Closed

This list records tabs you close in Chrome. It does not record internal pages, incognito tabs, or tabs that TwoTab closes after saving them.

- **Reopen Tab:** opens the tab and removes it from the list.
- **Delete:** removes one entry.
- **Clear History:** removes every entry, after you confirm.

The list is capped by **Recently Closed Retention Limit** (default 50). Choosing a lower limit removes the older entries at once, with **Undo**.

---

## 9. Settings

Every on/off setting (Protect Pinned Tabs, Keyboard Shortcuts, OLED Pure Black Mode, Tactile Matte Film Grain, Search by meaning, Offer to sort new tabs) is the same switch, announced to screen readers as on or off.

1. **Appearance**
   - System, plus 9 palettes.
   - **Advanced Display & Interface Settings:** Card View Density & Layout, Ambient Studio Lighting, Website Favicon Style, UI Typography Scale, OLED Pure Black Mode, Tactile Matte Film Grain.
2. **Saving & Restoring**
   - Protect Pinned Tabs
   - Keyboard Shortcuts (off by default)
   - Restore Destination
   - After Restoring Collection (**Keep in TwoTab** or **Remove from TwoTab**)
   - Recently Closed Retention Limit
   - **Dormant Tab Restoration**
3. **Import, Export & Backups**
   - **Export:** JSON, Markdown, OneTab TXT, HTML Bookmarks or CSV. Download a file, or copy to the clipboard.
   - **Import:** from a file or pasted text. **Merge (Safe)** takes a snapshot, adds to your library, and skips collections of a TwoTab backup you already have. A damaged entry in a backup is skipped, not the whole file. The message counts what was added and skipped, and offers **Undo**. **Replace All** asks for confirmation and takes a snapshot first. If a list holds lines with no address, the result says how many were not imported, and **Show** lists them. Suspended tabs are imported as the page they stand for.
   - **Backups:** a snapshot every 6 hours and before every bulk change; the 10 most recent are kept, each with the reason it was taken ("Before merging collections"). **Backup Now** takes one. **Restore** replaces your current library, says so and asks first, saves the current one as a snapshot, and can be undone.
4. **On-device AI**
   - **AI model** status, with **Remove Model**.
   - **Search by meaning** (the same setting as the sparkles button in the search box; turning it on asks before the model is downloaded).
   - **Offer to sort new tabs** (on by default).
5. **System & Storage Diagnostics**
   - Where the library is stored and how much space it uses, and a storage check (**Check Storage**).
   - "Inspect Link Health".
6. **Danger Zone**
   - **Clear All Saved Data** removes all collections (dashboard and Archive), Recently Closed, and the cached Link Health and AI results.
   - Preferences and theme are kept.
   - A snapshot is saved first, so you can restore it from Backups.

---

## 10. Tools hub

Every mutating action reads fresh data and takes a snapshot first. Every action, on one tab or many, shows a message with **Undo** for 10 seconds, which stays when you switch tools. Details are in [tools.md](tools.md).

| Tool | Summary |
|---|---|
| **Link Health** | Checks saved URLs as Healthy / Redirected / Protected (sign-in or rate-limited) / Broken / Unreachable. Redirects and broken links are reviewed in a list with a checkbox each, then updated, moved to an Archive collection or deleted; single links can be removed from their row; broken ones have a Wayback lookup. The first scan explains what it contacts and asks before going online. Before it, **Scan Library** is the only scan button; **Re-scan All** appears once there are results and keeps them until each link is rechecked |
| **Duplicates** | Exact, cleaned-URL and same-title matches; keep first / most recent / largest-collection copy. **Clean** acts on what is shown; same-title matches are cleaned only on request. Merge overlapping collections (in either direction) |
| **Domain Sorter** | Groups tabs by website (hosting platforms such as github.io are kept separate). Consolidate (move or copy) and delete. **Auto-Organize** rebuilds the active library by website (names and colors are replaced; each new collection gets the date of its newest tab, and the dialog says so) |
| **Stale Tabs** | Collections older than 30 / 90 / 180 / 365 days: archive, bundle the selected small ones into an Archive collection, delete, or export as Markdown |

---

## 11. Keyboard shortcuts

| Context | Shortcut | Action |
|---|---|---|
| Anywhere in Chrome | Keys you choose (none by default; off until turned on in Settings) | Save window / all windows / active tab |
| Dashboard | ⌘/Ctrl+B, ⌘/Ctrl+\\ | Toggle sidebar |
| Dashboard | ⌘/Ctrl+K | Focus search (Dashboard, Archive, Recently Closed) |
| Search box | Esc | Clear |
| Card rename | Enter / Esc | Save / cancel |
| Inspector | See §5 | |

---

## 12. Intelligent Grouping (local AI)

**Group Intelligently** groups related tabs by topic, in the collections you choose:

1. **Choose collections:** unnamed collections (saved windows and imports) are selected; collections you named are left alone unless you select them. A collection that got its name from a Chrome tab group counts as named.
2. **First use:** a consent dialog explains the ~23 MB download of `Xenova/all-MiniLM-L6-v2` from huggingface.co.
   There is no limit on how many tabs you choose. From 1,000 tabs the picker says the run can take several minutes.
3. **Analysis:** tabs are embedded on your device in a Web Worker and grouped into broad topics in a second worker, so the page stays responsive. A group needs at least 3 tabs on one topic. Tab data never leaves the device. Progress is shown with an estimate of the time left, and Cancel stops the run at once; tabs analysed so far are kept, so the next run continues from there. A run that stops responding fails after 2 minutes instead of hanging.
4. **Preview:**
   - keep or skip each group (all are kept at first; only kept groups are applied);
   - rename or recolor groups;
   - exclude tabs;
   - dissolve groups;
   - **Needs a look:** tabs that might belong to a group, each with **Add to** that group;
   - move ungrouped tabs to any group;
   - choose **Broad**, **Balanced** or **Focused** groups;
   - re-scan.

   Tabs in no kept group stay in the collections they are in now. **Esc** while renaming cancels only the rename, and closing the preview after making edits asks before discarding them.
5. **Apply:** a snapshot is taken first. New groups keep the date of the collections their tabs came from. If your tabs changed since the scan, nothing is changed and you are offered a re-scan. After applying, a message offers **Undo**, which reverses only the grouping: anything you saved meanwhile stays.

Each tab is analysed once and the result kept on this device, so later runs only analyse new tabs. Topics with no clear keyword are named after a general topic ("Personal Finance", "Gardening"). You can remove the model, and with it the stored analysis, in Settings. Full details are in [semantic_grouping.md](semantic_grouping.md).

### Sorting new tabs

Once the model is on your device, the dashboard notices windows you saved since you last sorted and offers to sort their tabs into your **named** collections:

- **Sort new tabs** shows each suggested move, grouped by destination, with where the tab is now. Untick any you want to keep where they are; tabs that fit nowhere stay.
- **Move** takes a snapshot first, and a toast offers **Undo**.
- **Not now** hides the offer until you save again; the next time it also has **Don't offer again**. You can turn it on or off in Settings → On-device AI → **Offer to sort new tabs**.

The model is never downloaded for this: the offer only appears after you have used another AI feature.

### Search by meaning

The sparkles button in the search box (dashboard and Archive) also finds tabs **related** to what you type, even when they share no words with it: "stargazing" finds a telescope guide. Word matches are always shown too, and collections with the closest matches come first.

- The first time, it asks before downloading the model, then analyses your saved tabs once (a status line shows progress and can cancel; word search works meanwhile).
- Click the button again to turn it off. The choice is remembered.

---

## 13. Help Center

The **Help** view is a searchable knowledge base with:

- 7 categories
- 18 guides
- the keyboard shortcuts
- the context menus
- 14 FAQs

The content lives in `src/components/help/helpData.ts`. Keep it in sync with behaviour changes. The Core Workflows card shows your live save shortcut.
