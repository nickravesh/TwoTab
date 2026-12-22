# UI/UX Analysis (v1.18.2)

> Done on 2026-12-21, on the build of commit `b321b0a` (v1.18.2).
>
> - **Part 1** summarises what was found and what to do first.
> - **Part 2** lists every finding, most severe first, with steps to reproduce and a fix.
> - **Part 3** records what works well, what could not be verified, and how the analysis was run.
> - **Part 4** tracks the fixes: what changed for each finding, and in which commit.
>
> **Status on 2026-12-22:** 60 of the 62 findings are fixed, and so are 5 problems found along the way (X1–X5). M8 and part of M9 wait for a product decision. Parts 1 and 2 describe the app **before** the fixes.

TwoTab's main action closes the user's tabs, so the product is really asking for trust: *close every tab, lose nothing*. This analysis weighs every problem by that standard. A missing loss is worse than a misaligned icon, and a misleading message is worse than a plain one.

It builds on the v1.18.1 UI/UX review recorded in [known_issues.md](known_issues.md). It does not repeat the fixes listed there, and it respects that file's "By design" list. Where that review's fixes are incomplete, this document says so.

---

## Part 1 — Summary

### How severe

The scale is the one in [known_issues.md](known_issues.md), applied as consequence × frequency:

| | Meaning |
|---|---|
| 🔴 | Saved tabs can be lost or silently changed, with no clear way back |
| 🟠 | Wrong or misleading behaviour, a broken step in save → find → restore, or a group of users (keyboard, screen reader) blocked |
| 🟡 | Friction, inconsistency, polish |

How each finding was checked:

- **Seen**: reproduced in the built extension, running in Chromium.
- **Code**: confirmed by reading the code; not reproduced.
- **Likely**: the code path is confirmed, but the final effect depends on Chrome behaviour the test browser can't show. Each one says what to check.

Counts: 6 🔴, 26 🟠, 30 🟡.

### What stands out

1. **Things vanish without a word.** A restore that "removes the collection" also deletes tabs it never opened (R1). A OneTab paste drops lines it doesn't understand and reports success (R2). The Inspector deletes a whole collection when its last tab is removed, with no Undo (R3). Shift-click selects tabs hidden by the filter (R4). Each of these is a small fix.
2. **The safety net is weaker than the product says.** Settings promises a snapshot every 6 hours, but every service-worker start postpones it (O6). Undo is a single toast that any other message replaces (O7). Most bulk actions have no Undo at all (O8). Undoing a grouping rolls back the whole library (O9).
3. **The core loop doesn't report back.** A save from the popup closes tabs but never says what it saved or what it left open (O2). Restore from the popup can open only part of a collection (O1). Restore All ignores the filter the user is looking at (O3).
4. **Finding one tab is harder than it should be.** Search needs the exact phrase (O12). Results come as large, mostly empty cards (O13). Every saved window is called "Window Group" (O14).
5. **Accessibility has real blockers.** The Restore button, the main action on every card, fails contrast in the default theme (O15). Most text is 9–10.5 px, and much of it ignores the Interface Size setting (O16). Several controls can't be used from the keyboard at all (O17).
6. **The words still need a pass.** "Group" for collections, jargon in the AI consent dialog (which the v1.18.1 notes list as fixed), brand names in theme titles, and Help Center links that open the wrong tool.

### What to do first

All of this is done, except M8 and part of M9 from the 🟡 list; see [Part 4](#part-4--fix-log).

| Order | Work | Fixes | Size |
|---|---|---|---|
| 1 | Stop silent loss | R1, R2, R3, R4, O18 | Small, local changes |
| 2 | Make the 6-hour snapshot actually run | O6 | One line |
| 3 | Restore from the popup in the background, as saves already do; report every save's result | O1, O2 | Medium |
| 4 | One shared toast with Undo that pauses and stacks; Undo for bulk actions | O7, O8, O9 | Medium |
| 5 | Make Update Redirects and Purge reviewable item by item | R5, O25 | Medium |
| 6 | Search by words, include the Archive, flatter results | O12, O13 | Medium |
| 7 | Accessibility sweep: contrast tokens, rem sizes, keyboard blockers, names | O15–O19 | Medium |
| 8 | Language pass with the Help Center in the same change | O14, 🟡 list | Small |

Quick wins that take under an hour each:

- O6: create the alarm only if it doesn't exist.
- Name the Save ▾ button.
- O17: fix the Domain Sorter key handler.
- O20: handle Esc in the Review rename.
- R4: build the Inspector range from visible rows.
- O3: Restore All uses the filtered list.
- M17: Help "Launch" targets.
- O22: consent dialog wording.
- M1: cap the RAM estimate.

---

## Part 2 — Findings

### 🔴 Critical

#### R1. Restore with "Remove from TwoTab" deletes the tabs it could not open

**Seen.**

**Steps:**

1. Settings → After Restoring → Remove from TwoTab.
2. Have a collection containing `chrome://extensions` and one web page. The importer accepts `chrome://` lines, and Edge and JSON imports bring them in.
3. Press Restore.

**What happens:**

- Only the web page opens.
- The toast says "Restored 1 tab & removed the collection".
- The `chrome://` tab is gone from storage.
- There is no Undo and no snapshot. A collection of only internal pages reports "Restored 0 tabs" as a success.

**Why it matters:** the user asked to move tabs back into the browser. Instead, some were deleted.

**Where:** `restoreTabGroup` and `restoreAllTabGroups` in `src/lib/storage.ts`. Both delete by collection id after `filterRestorableTabs` has dropped what can't be opened.

**Fix:**

- With Remove, delete only the tabs that were opened.
- Keep the rest and say so: "1 browser page can't be reopened and was kept".
- Treat 0 opened tabs as an error.

#### R2. Text import drops lines it doesn't understand and reports success

**Seen.**

**Steps:** in Settings, paste these three lines into "Paste OneTab / URL List" and click Parse & Import:

- a `file:///…/report.pdf` line;
- one `https://` line;
- a suspended-tab URL (`chrome-extension://…/suspended.html#uri=…`).

**What happens:**

- The toast says "Imported 1 tab in 1 collection from text (Merged)!".
- The other two lines are dropped without a word. So is any line that isn't a URL.
- TwoTab itself saves `file://` tabs, so its own TXT, HTML, CSV and Markdown exports lose them on re-import.
- [known_issues.md](known_issues.md) says "All five export formats now round-trip".

**Why it matters:** this is the OneTab migration path. A user who sees "Imported…" and then deletes their OneTab data loses every local PDF and suspended tab.

**Where:** `normaliseImportedUrl` in `src/lib/importParsers.ts`, and the text-import result in `src/lib/storage.ts`.

**Fix:**

- Accept any absolute URL with a scheme.
- Return the skipped lines and report them: "Imported 120 tabs · 3 lines skipped (Show)".
- Correct the round-trip claim in known_issues.md.

#### R3. In the Inspector, removing a collection's last tab deletes the collection with no message and no Undo

**Seen.**

**Steps:** open a one-tab collection in the Inspector, then press Delete or click the row's ✕.

**What happens:**

- The Inspector disappears.
- The collection is gone from storage.
- No toast appears, ⌘Z does nothing, and focus falls to the page body.
- No snapshot is taken first.

The same removal on a card shows "Tab removed, and its empty collection with it" with Undo.

**Where:** `handleDeleteTab` and `handleDeleteSelected` in `src/components/TabGroupInspectorModal.tsx`, through `deleteMultipleTabsFromGroup` (`pruneEmpty: true`) in `src/lib/storage.ts`. The dashboard then sets the inspected group to null, and the modal renders nothing.

**Fix:**

- Remove through `removeTabsByRef` / `restoreRemovedTabs`, as the card's ✕ does.
- When the collection is pruned, close the Inspector properly and show the dashboard toast with Undo.

#### R4. Shift-click in a filtered Inspector selects tabs the user can't see

**Seen.**

**Steps:**

1. Open a collection with mixed sites.
2. Click the "youtube.com" filter pill (3 rows shown).
3. Click the first visible row, then Shift-click the last.

**What happens:**

- The bar reads "5 tabs selected": the 2 hidden tabs in between are included.
- Delete, Extract and Open then act on all 5.
- If the range covers the whole collection, R3 follows.

**Where:** the range selection in `TabGroupInspectorModal.tsx` loops over stored positions, not visible ones. The selection is never trimmed when the filter changes.

**Fix:**

- Build the range from the visible rows.
- When the filter changes, drop hidden tabs from the selection, or show "5 selected (2 hidden)".

#### R5. Link Health "Update Redirects" overwrites saved URLs with wherever the server ended up

**Code.**

**What happens:**

- Any request that ends below status 400 at a different address is a "redirect".
- "Update N Redirects" replaces the saved URL with that final address and marks it Healthy. That address can be:
  - an article that now redirects to the site's homepage;
  - an expired domain that now redirects to a for-sale page;
  - a consent interstitial.
- `Response.url` never carries a `#fragment`, so every anchor and hash route is dropped.
- The dialog shows only a count ("replace N old URLs with their destination targets"), not the pairs.
- There is no Undo, and once the original URL is gone, Wayback can no longer find the page.

**Where:** `fetchWithTimeout` and the classifier in `src/lib/linkHealth.ts` (`finalUrl: res.url`), and the redirect rewrite in the same file.

**Fix:**

- List old → new pairs with checkboxes, in the scrollable card layout.
- Untick cross-site redirects and redirects to `/` by default.
- Carry the original fragment over.
- Offer Undo from the result.

#### R6. Placeholder tabs disappear when TwoTab updates or reloads

**Mechanism seen; full chain likely.**

**Seen:** reloading the extension closed every open TwoTab page. Restored tabs in "dormant" mode are TwoTab pages (`dormant.html`) until they are visited.

**Likely chain:**

1. With After Restoring = Remove, the collection is deleted as soon as the placeholders open.
2. Unvisited placeholders never loaded their real page, so they aren't in Chrome's history.
3. Recently Closed can't record them, because TwoTab is unloaded at that moment.
4. A silent update then removes those tabs with no copy left anywhere.

With the default "Keep", the restored window is lost but the collection survives.

**What to check:** restore a 20-tab collection with Remove, visit two tabs, reload TwoTab at `chrome://extensions`, then look for the other 18 tabs.

**Where:** `openTabsForRestore` and `restoreTabGroup` in `src/lib/storage.ts`.

**Fix:**

- When a restore opens placeholders and the setting is Remove, move the collection to the Archive instead of deleting it, and say so.
- Consider deferring updates while placeholders are open (`chrome.runtime.onUpdateAvailable`).

---

### 🟠 High

#### Saving and restoring

##### O1. Restore from the popup opens only part of a large collection

**Seen, in a simulation.**

**What happens:**

- The popup runs the restore itself.
- With the default settings (new window, placeholders for more than 10 tabs), creating the window takes focus.
- Chrome then closes the popup, and its script stops part-way through.

**Simulation result:** the popup page was closed as soon as the new window appeared. 5 of 20 tabs opened. With the popup kept open, all 20 opened.

There is also:

- no success message and no busy state;
- nothing to stop a double click, which restores twice.

**Where:** `handleRestoreGroup` in `src/entrypoints/popup/App.tsx` calls `restoreTabGroup` directly.

**Fix:**

- Send a restore message to the background worker, as saves already do. The comment above `sendSaveMessage` gives this exact reason.
- Reuse the saving busy state.

##### O2. Saves report almost nothing, and never what was left open

**Seen, Code, Likely.**

**Seen:**

- A window with 2 pinned tabs, `chrome://version`, a blank tab and 4 pages → popup → Save Window.
- 4 tabs closed and the toast said "Saved 4 tabs!".
- Nothing mentioned the 4 tabs left open, or why.

**Code:**

- Popup saves set no toolbar badge.
- Context-menu and shortcut saves show only a badge for 2.5 s.
- The background works out a reason for "!" and then discards it.

**Likely:** the popup's own toast is rarely seen. Closing the active tab makes Chrome close the popup. Check it in a real popup.

**Why it matters:** "where did my tabs go?" is the first question a new user asks.

**Fix:**

- Return skipped counts by reason from the save functions in `background.ts`.
- Store the last result in `chrome.storage.session`.
- Show it at the top of the popup the next time it opens: "Saved 10 tabs · 4 left open (2 pinned, 2 browser pages) · Undo". Link it to Protect Pinned Tabs.

##### O3. Restore buttons don't say how much they will open or remove

**Seen.**

- **Restore All:**
  - It ignores the search and colour filter. With Blue selected and 1 card on screen, it offered "This will open 47 tabs across 8 collections".
  - With a 6,714-tab library it offered "This will open 6714 tabs across 400 collections" (unformatted number, no warning).
  - With After Restoring = Remove it deletes every collection, takes no snapshot, and the dialog doesn't mention the deletion.
- **A card's Restore during a search** restores the whole collection while the card reads "1 of 90 tabs". This is deliberate (the code comment says so), but the button doesn't say "all 90".
- **Single restores** from the popup or a card give no warning at any size, so a 1,000-tab OneTab import opens at once.

**Where:** `handleRestoreAllGroups` (uses `groups`, not the filtered list) and the Restore All dialog in `src/entrypoints/tabs/App.tsx`; `restoreAllTabGroups` in `src/lib/storage.ts`.

**Fix:**

- While filtered, label the button "Restore N shown" and pass the filtered list.
- Say "and removes these N collections from TwoTab" when Remove is on, and snapshot first.
- Label card restores "Restore all 90" during a search.
- Reuse the Restore All dialog above about 100 tabs.

##### O4. The popup hides the third collection's buttons under its footer

**Seen.**

**What happens:**

- Three collections with "+N more tabs" don't fit the popup's 580 px maximum.
- The list doesn't scroll, so the third card's Delete and Restore sit under the translucent footer.
- This is the normal state for any regular user.

**Where:** the root `max-h-[580px] overflow-hidden` and the recent-collections list in `src/entrypoints/popup/App.tsx`.

**Fix:** make the list the scrolling middle tier of the AGENTS.md §5 card layout, or show two cards.

##### O5. First run offers one button, which closes tabs without saying so, and no way to import

**Seen.**

**What happens:**

- On install nothing opens.
- The empty dashboard reads "Click '+ Save Window' in the top bar…" above a differently named "Save Current Window" button.
- Nothing says the tabs will close.
- Nothing points OneTab users, the main audience, to import. That lives at Settings → Import & Migration Hub → Paste.
- Elsewhere, "Save Tab" and "Save Window" carry a bookmark icon, and the tooltips read "Save all tabs in current window". That is inaccurate, since pinned and browser pages are skipped. Only Chrome's own shortcuts page says "Save and close".
- The same empty state also appears when every collection is archived.

**Fix:**

- Empty-state copy: "Saves this window's tabs and closes them. Restore them any time."
- Add a secondary "Import from OneTab…" button that opens the paste box.
- Mention the Archive when it isn't empty.
- Reword the save tooltips.

#### The safety net

##### O6. The "every 6 hours" snapshot keeps being postponed

**Seen.**

**What happens:**

- `onStartup` runs every time the service worker starts. It calls `chrome.alarms.create('autoBackup', …)`, which replaces the alarm and restarts its 6-hour countdown.
- In the test, one worker restart moved the next snapshot 998 s later. MV3 workers restart many times an hour while browsing.
- So the timed snapshot rarely runs.
- Deleting a collection takes no snapshot, so the Help FAQ's advice to restore a snapshot often finds none to restore.

**Where:** `onStartup` and `onInstalled` in `src/entrypoints/background.ts`.

**Fix:** create the alarm only when `chrome.alarms.get('autoBackup')` returns nothing.

##### O7. Undo is easy to lose

**Code.**

- **Dashboard:**
  - The dashboard toast has one slot.
  - Any other message replaces it, including "Setting updated" or a second removal, and the first Undo is gone.
  - It doesn't pause on hover or focus, and there is no ⌘Z.
  - The Tools toast already pauses on hover and focus.
- **Inspector:**
  - Undo lasts 6 s.
  - It lives inside the modal, so it disappears on close.
  - It restores the whole earlier tab list, which wipes a link added in the meantime.
- **Tools:** switching tabs unmounts the toast and its Undo.

**Fix:** one toast host shared by all surfaces, based on `ToolToast`. It should pause on hover and focus, and stack or merge Undos ("2 tabs removed · Undo").

##### O8. Bulk actions offer no Undo, though single removals do

**Code.**

**Affected:** Clean All duplicates, Purge dead links, Merge collections, Auto-Organize, Delete domain, Delete collection, Archive.

**Two of them already compute an Undo and discard it:** `cleanAllDuplicates` in `src/lib/deduplication.ts` and `deleteDomainTabs` in `src/lib/domainOrganizer.ts`.

**Fix:**

- Return those undos.
- For the rest, offer a snapshot-restore Undo, as Intelligent Grouping does. Combine this with O9 so it doesn't discard later changes.

##### O9. Undo after Intelligent Grouping or "Sort new tabs" restores the whole library

**Code.**

**What happens:**

- `rollbackReorganization` calls `restoreFromRollingBackup`, which replaces every collection, the Archive included.
- A window saved from the popup during the 10-second Undo window disappears when Undo is clicked.
- It survives only in a snapshot, and nobody is told.

**Fix:**

- Undo by reversing the moves.
- At minimum, refuse with a message when the library changed after Apply.

##### O10. Snapshots are hard to use at the moment they're needed

**Code.**

- **No labels:** rows show only a time and counts, never why the snapshot was taken (automatic, before Clear All, before an import).
- **Restoring evicts the oldest:** each restore first snapshots the current library and pushes out the oldest of the 10. Someone trying them newest-first loses the oldest before reaching it.
- **The restore dialog** doesn't say it replaces the current library.
- **The location has five names**, none of them a link: "Settings → Rolling Backups", "revert anytime in Settings", "undo this in Settings", "Settings > Backups", "rolling backup snapshot".

**Where:** `writeRollingSnapshotUnlocked` and `restoreFromRollingBackup` in `src/lib/storage.ts`; the snapshot list in Settings.

**Fix:**

- Store and show a reason ("Before Purge: 12 dead links").
- Let the pre-restore snapshot evict the oldest automatic one, not an earlier safety snapshot.
- Say "Replaces your current library (N collections). Your current library is saved first."
- Use one name and an "Open backups" action in the toasts.

##### O11. JSON import: Merge duplicates the library, and one bad tab rejects the whole file

**Code.**

- **Merge (Safe) on your own backup:** every collection appears twice (ids are re-keyed and nothing is de-duplicated). No snapshot is taken, although Settings says snapshots are taken "before every bulk change (imports…)". The toast "JSON backup imported (Merged)!" gives no counts.
- **A single tab with a missing URL, or a truncated file,** gives "This JSON is not a TwoTab backup… Nothing was changed". The user's real backup can't be restored, and the message blames the file type.

**Fix:**

- Snapshot before merging and skip collections that already exist.
- Report counts.
- Import the valid collections and say which were skipped.

#### Finding things

##### O12. Search needs the exact phrase

**Seen.**

**Dashboard:**

- "hooks in react" finds "Hooks in React – docs"; "react hooks" and "hooks react" find nothing.
- No folding of accents, or of the Persian ی/ي and ک/ك letters.

**Help Center (same problem):** "backup", "duplicates" and "onetab" find topics; "restore backup", "remove duplicates" and "import onetab" find nothing.

**Where:** the search filter in `filterAndSortTabGroups` (`src/lib/storage.ts`) and the Help search in `src/components/help/helpData.ts`.

**Fix:**

- Split on spaces and require every word to match the title, URL or collection name.
- Normalise (NFKD, strip marks, fold Arabic/Persian variants).
- Highlight each word.

##### O13. Search results are hard to scan and leave out the Archive

**Seen, Code.**

- **Results come as full cards:**
  - With 6,714 tabs, "kyoto ryokan" showed 9 cards a screen, each holding one tab in a mostly empty card.
  - In 2 of the 9, the matched words were past the truncation point, so nothing was highlighted.
  - Nothing shows the total number of matches.
- **The Archive isn't searched from the Dashboard,** and "No collections match" doesn't mention matches there.
- **URL-only matches** show no URL, so the user can't tell why a tab matched.

**Fix:**

- While searching, show compact rows (tab, site, collection) with a match count.
- Add "3 matches in Archive — Show".
- Show the domain under URL matches.

##### O14. Collections can't be told apart

**Seen.**

**What happens:**

- Every saved window is named "Window Group". Text imports are named "Imported Tabs" then "Imported Group 2, 3…". Unnamed collections read "Saved Collection".
- Dates older than a week show "Mar 5" with no year.
- With years of OneTab history, the cards, the popup and the delete dialog ('delete "Window Group"?') can't be told apart.
- "Window Group" and "Imported Group" also use the term the v1.18.1 review retired.

**Fix:**

- Name a saved window after its time or its top sites. If the default name changes, update `AUTOMATIC_NAME` in `src/lib/semantic/scope.ts` in the same change.
- Show the year when it isn't the current one.
- Put the tab count and date in the delete dialog.

#### Accessibility

##### O15. The Restore button and section labels fail contrast

**Seen, measured from computed colours.**

The Restore button's 10.5 px label, the main action on every card:

| Theme | Contrast |
|---|---|
| `midnight` (the default dark theme) | 2.85:1 |
| `obsidian` | 3.17:1 |
| `frost` | 3.67:1 |
| `rose` | 3.82:1 |
| `paper` | 3.82:1 |

WCAG AA needs 4.5:1 for small text. The sidebar's "PREFERENCES" label measures 2.3–3.5:1 in every theme. Body text passes everywhere; `frost` is closest to the limit (about 4.9:1).

**Fix:** derive the Restore text from a token pair that passes in every theme (for example `text-primary` on a stronger `bg-primary/…` mix), and use `text-muted-foreground` without extra opacity for section labels. Add a contrast check per theme to the e2e suite.

##### O16. Text is small, and the Interface Size setting doesn't reach most of it

**Seen, Code.**

**Sizes at Standard:**

- tab titles: 10.5 px (`text-xs` at a 14 px root);
- card meta: 10.5 px;
- stats labels: 9 px.

**Fixed pixel sizes:** about 215 lines across the dashboard, popup, Tools, AI dialogs and Help use `text-[8px]` to `text-[11px]`. Large (15.5 px root) leaves them unchanged.

**Fix:**

- Raise the smallest steps: tab titles at least about 12–13 px.
- Replace pixel sizes with rem steps so Interface Size works everywhere.

##### O17. Several controls can't be used from the keyboard

**Seen, Code.**

**Seen:**

- **Colour filter menu:** arrow keys reach nothing. The items are `<div onClick>` with no menu role.
- **Domain Sorter, Consolidate / Move / Delete:** Enter folds the card instead of acting. The header's `role="button"` key handler catches keys from the buttons inside it.

**Code:**

- **Colour tags in the Inspector and the Review:** plain buttons inside a Radix menu, which blocks Tab and only arrows between menu items. Keyboard users can't tag at all.
- **Hover-only buttons:** the Inspector row actions, the title pencil and the Review's exclude ✕ stay invisible when focused. v1.18.1 fixed this on cards only.
- **Inspector focus and shortcuts:** the Inspector's focus trap includes controls behind its delete confirmation, and ⌘K moves focus to the dashboard search behind the open Inspector.

**Fix:**

- Use shadcn `DropdownMenuCheckboxItem` and `DropdownMenuRadioItem`.
- Return early in the Domain Sorter handler when `e.target !== e.currentTarget`.
- Add `group-focus-within` opacity.
- Use AlertDialog for the Inspector confirmation.

##### O18. Backspace right after opening the Inspector deletes the first tab

**Seen.**

**What happens:**

- Focus lands on the dialog, and the "focused" row defaults to the first one.
- Typing a letter to filter does nothing; the user then presses Backspace to correct it.
- Row 1 is removed: "Removed 1 tab", with Undo for 6 s.
- In a one-tab collection this becomes R3.

**Fix:**

- Send printable keys to the filter field.
- Don't treat Backspace as delete unless a row is visibly focused.

##### O19. Screen-reader names and structure

**Seen, Code.**

**Seen:**

- The Save ▾ button that opens Save All Windows has no name in the popup or on the dashboard. It is announced as "button".
- Card buttons repeat "Delete collection", "Archive collection", "Open collection" and "Restore" on every card. The popup repeats "Delete" and "Restore".

**Code:**

- Collection names aren't headings.
- Sidebar items lack `aria-current`.
- Settings choice buttons (density, After Restoring, Restore Destination, export format, Merge/Replace) don't expose which is selected.
- Inspector rows are never announced as they get focus, so Delete and Alt+↑/↓ act on a row the user never heard.
- Search-by-meaning progress announces every tab ("n of N").

**Fix:**

- Add `aria-label="More save options"` and names like "Restore Kyoto in April, 7 tabs".
- Render the collection name as `h3`.
- Use a RadioGroup or ToggleGroup for the choices.
- Make the Inspector list a listbox with `aria-activedescendant`.
- Announce progress in steps of 10%.

#### On-device AI

##### O20. Esc while renaming in the Review closes the whole Review

**Seen.**

**Steps:** untick one group, click a group's pencil, press Esc.

**What happens:** the Review closes, and every skip, rename, exclusion and move is lost. Radix closes the dialog before the input's own Escape handler runs.

**Fix:**

- In `onEscapeKeyDown`, cancel the rename instead.
- When there are edits, ask "Discard your changes?" before closing.

##### O21. Long AI runs are easy to lose, and Cancel doesn't always cancel

**Code.**

- **Grouping progress:** a click outside the progress dialog cancels it, and work done so far isn't kept. Embeddings are stored only after every tab is analysed, so cancelling at "1,800 of 2,000" starts again from 1.
- **Search by meaning:** "Cancel" doesn't stop the download or the analysis. The 23 MB model still lands in the cache, and the Sort banner starts appearing.
- **Group Intelligently** is greyed out without explanation while search by meaning prepares.

**Fix:**

- Ignore outside clicks during runs.
- Embed and store in chunks.
- Terminate the provider on Cancel.
- Explain the disabled button.

##### O22. AI messages misstate what is happening

**Code, Seen.**

- **Code:**
  - When the model is already on the device, the dialogs still say "Downloading model files from Hugging Face". The library sends download events on cache hits too. This contradicts "one-time download, works offline".
  - A failed download shows "Analysis Failed" with the raw error and only Close: no Retry, no "nothing was changed".
- **Seen:** the consent dialog still says "compact (8-bit) ONNX model (Xenova/all-MiniLM-L6-v2)", "inference" and "telemetry services". The v1.18.1 notes list the consent dialog as free of model jargon.

**Fix:**

- Decide "downloading" from `isModelCached()` taken before loading.
- Map network failures to "Couldn't download the AI model (~23 MB). Check your connection and try again. Nothing was changed." with Retry.
- Plain consent text, with the model name in a "Details" line if wanted.

#### Privacy

##### O23. With "Allow in Incognito", incognito tabs are recorded and swept into the library

**Code.**

- Closed incognito tabs are written to Recently Closed in `chrome.storage.local`.
- Save All Windows saves and closes incognito windows with no mention.
- Nothing checks `tab.incognito`, and the manifest uses Chrome's default spanning mode.

**Why it matters:** this is opt-in, but it contradicts a privacy-first product.

**Fix:**

- Skip incognito tabs in the recorder.
- Leave incognito windows out of Save All Windows.

##### O24. Link Health goes online without saying so where you click

**Seen, Code.**

**At the button:**

- "Scan Library (7)" sits under "Finds saved links that are broken or now lead somewhere else…".
- Nothing says it requests every saved address from the user's IP address and probes `google.com/generate_204` and `1.1.1.1`.
- These are documented in [privacy_and_network.md](privacy_and_network.md), but not on the screen.

**Help Center:** it says "Your tabs never leave your device."

**Fix:**

- One line under the button.
- A one-time confirmation before the first scan.
- Align the Help Center text with privacy_and_network.md.

#### Tools

##### O25. Link Health results can't be reviewed one by one, and Purge may delete pages that only need a sign-in

**Seen, Likely.**

**Seen:**

- Rows show only the raw URL, not the tab's title or collection.
- Unreachable sites read "Failed to fetch".
- The only actions are all-or-nothing ("Quarantine 1 Dead", "Purge 1 Dead") or Wayback.

**Likely:** requests carry no cookies, so private GitHub repositories and issues answer 404 and land in "Broken 404". Purge then deletes them with every other broken link, and there is no Undo. Check this by saving a private repo URL and scanning.

**Fix:**

- Title first, URL second, collection chip.
- Per-row Remove with Undo.
- Purge acts on ticked rows.
- Re-check 404s with GET, and label code-host 404s "Not found (may need sign-in)", leaving them out of Purge.

##### O26. Duplicates treats different video positions and page anchors as the same page

**Code.**

**What happens:**

- The URL normaliser strips YouTube `t`, in-page anchors, and parameters such as `ref`, `source` and `session_id`.
- "Clean All" includes these by default, so one of two saved lecture timestamps, or one of two documentation sections, is deleted with no Undo.
- The differing part is cut off in the row (the "Full URL" line has no tooltip).

**Fix:**

- Keep timestamps and non-route anchors in the comparison key, or put them in a "Same page, different position" filter that Clean skips.
- Add a `title` with the full URL.

---

### 🟡 Polish

| # | Finding | Check | Fix |
|---|---|---|---|
| M1 | "Est. RAM Saved" reads **~229.5 GB** for a 6,714-tab library. It counts every saved tab as if it were open, which a skeptical user sees through | Seen | Count only tabs saved in the last day or so, or show "tabs closed this week" |
| M2 | Settings copy is marketing-flavoured: "Appearance & Curated Themes… dynamically harmonizes surfaces", "Import & Migration Hub", "Tab Workflow & Restoration Rules". Theme titles use other companies' names ("macOS Midnight", "Raycast Obsidian", "Apple system indigo") | Seen | Plain section names; theme names that don't borrow brands |
| M3 | Leftover "group" for collections: "Window Group", "Imported Group 2", the Replace and Clear All dialogs ("8 active and 0 archived groups"), Markdown/CSV export headings, Domain Sorter ("across all N groups"), Stale Tabs ("the new group"), the grouping Undo message | Seen, Code | Say "collection"; keep the importer accepting old export headings |
| M4 | After a finished scan, Link Health's main button reads "Resume / Check Unscanned" with nothing left to scan. "All 7 links evaluated & verified" shows in success green while links are broken. An empty library offers "Scan Library (0)" | Seen | "Scan complete: 1 broken, 4 unreachable" in a neutral tone; hide the button when it does nothing |
| M5 | Link Health wording: "Quarantine", "Purge", "Dead", "[Title Mirror]", "mirror links". Quarantine (a recoverable move to the Archive) is styled destructive | Seen, Code | "Move to Archive", "Delete"; archive styling for the move |
| M6 | The dashboard's Save menu offers "Save Active Tab Only", whose active tab is the dashboard itself: it always fails with "System pages cannot be saved" | Seen | Remove it from the dashboard menu |
| M7 | A shortcut set at `chrome://extensions/shortcuts` does nothing while TwoTab's Keyboard Shortcuts setting is off, with no feedback | Code | Badge plus a one-time pointer to the setting; add "(turn on in TwoTab Settings)" to the command descriptions |
| M8 | Chrome tab groups are flattened on save: names and colours are lost without notice | Code | Save each Chrome group as its own collection with its title and colour |
| M9 | Save All Windows leaves a New Tab in every window and also takes popup and app windows | Code | `windowType: 'normal'`; keep one window open |
| M10 | A failure after the save succeeded (tab being dragged, second window) is reported as a failed save, which invites a duplicate save | Code | Report a partial success |
| M11 | "Save Selected Tabs" saves the highlighted tabs even when you right-clicked a different tab, and appears in the text-selection menu | Code, needs a check | Save the right-clicked tab when it isn't selected; remove from the selection menu |
| M12 | "Selected Tabs (N)" collections count as user-named, so they're offered as sort destinations and left out of grouping's default scope | Code | Add the pattern to `AUTOMATIC_NAME` |
| M13 | The popup and dashboard show "No saved collections yet" while still loading, after a read error, or when everything is archived | Code | Loading and error states; mention the Archive |
| M14 | The popup opens a new dashboard tab every time instead of switching to the open one | Code | Reuse the background's find-or-focus |
| M15 | The popup's error screen shows a trash-can icon above "Something went wrong" | Code | Alert icon |
| M16 | The placeholder page's error text fails contrast on a light system (about 2.3:1), and the page follows the OS theme rather than TwoTab's | Code | Use its own variables; load `theme-init.js` |
| M17 | Help Center "Launch Domain Sorter / Duplicate Cleaner / Stale Tabs Purifier" all open Link Health | Seen | Pass the target tool |
| M18 | Help content is wrong in places: Remove Model is said to be in Diagnostics (it's in On-device AI); "ages are kept" by Auto-Organize (they're reset to the newest tab's date); Stale Tabs has three names | Code | Update with the code |
| M19 | Auto-Organize gives each new collection the newest date of its tabs, so old tabs stop counting as stale | Code | Keep the oldest date, or say so |
| M20 | Stale Tabs measures age from the save date but says "collections you have not opened in a while"; its preview ignores the selection | Code | Fix the description and the preview |
| M21 | Domain Sorter merges unrelated sites under suffixes it doesn't know (`ac.ir`, `co.kr`, `com.cn`…), so every Iranian university becomes "Ac (ac.ir)" | Code | Extend the suffix list |
| M22 | The "Sort new tabs" banner returns after every save; "Not now" never becomes "Don't offer again" | Code | Offer to turn it off after the second "Not now" |
| M23 | The Review's "Dissolve Group" is styled as a delete; its Broad/Balanced/Focused control disappears under 768 px while the empty state points to it | Code | Neutral styling; let the control wrap |
| M24 | Toasts raised while a dialog is open render under its backdrop, and are hidden from screen readers by the modal | Code | Portal the toast above dialogs, or show failures inline |
| M25 | Lowering the Recently Closed limit says "Setting updated" and trims the history only at the next closed tab | Code | Confirm and trim at once |
| M26 | Dragging an Inspector row downward drops it one row below the drop line | Code, needs a check | Insert at target − 1 when dragging down |
| M27 | ⌘ shortcuts ("⌘F", "Undo (⌘Z)", "⌘K") are shown on Windows and Linux too | Code | Show Ctrl off macOS |
| M28 | Right-to-left titles can be cut from their start in cards, the popup, the Inspector and Tools (only the Review sets `dir="auto"`) | Code, needs a check | `dir="auto"` on title elements |
| M29 | Infinite pulse animations in Link Health and Domain Sorter ignore reduced motion | Code | `motion-safe:` variants |
| M30 | The Inspector, Tools lists and List view aren't virtualized (the dashboard grid is). A 187-tab collection opened in about 0.5 s; thousands in one collection, common after OneTab imports, weren't tested | Likely | Reuse `useVirtualizer` |

---

## Part 3 — Context

### What works well, and must not be broken

- **Saving is safe by construction.** The save is written before any tab closes. Only saved tabs close, pinned tabs are protected by default, and one background path serves the popup, dashboard, menu and shortcuts.
- **Large libraries are fast on the dashboard.**
  - 6,714 tabs in 400 collections: the first card appears in about 0.25 s.
  - A search settles in about 0.6 s (virtualized grid).
- **Replace import and Clear All** confirm with counts and take a snapshot first ("Replace your whole library? … removes all 8 active and 0 archived…").
- **Intelligent Grouping respects the user's work:**
  - Named collections are left alone unless chosen.
  - Nothing changes before Apply.
  - Apply refuses if the library changed.
  - Cancel stops the workers.
  - Consent appears only when the model really isn't on the device.
- **The Inspector** traps focus and returns it to "Open collection" on Esc (seen).
- **Narrow windows** work: at 860 px the sidebar folds and the toolbar turns to icons with names kept.
- **Card actions during a search** act on the full stored collection, never the filtered copy.
- **Link Health's classification:**
  - sign-in redirects and 401/403/429 count as Protected, never Broken;
  - transient failures expire after 6 h;
  - Re-scan keeps old results.
- **The save shortcuts are opt-in,** with live key hints, so nothing that closes tabs is bound by surprise.

### Verified after the fixes

On 2026-12-22, in the built extension on new Chromium profiles, with no console errors on the dashboard:

- **Saving and restoring:** Save Window from the popup page saves, closes and reports 3 tabs. Restoring 15 tabs opens the 14 web pages; with **Remove**, only the `chrome://` page stays saved (R1, O1, O2). The 6-hour alarm is set (O6).
- **Dashboard and Inspector:** Undo with the keyboard, search by words in any order, arrows, Space and Esc, dragging a row down and up (M26), right-to-left titles (M28).
- **Tools:** Duplicates with Undo, sites under `ac.ir`, the Stale Tabs preview, and moving a reviewed broken link to the Archive.
- **Intelligent Grouping:** download, review, apply and Undo, and the review at 700 px wide.
- **Text contrast:** every solid-background text on the Dashboard and in Settings reaches 4.5:1 in all nine themes. Only the TwoTab wordmark is lower, at 3.3:1 in Midnight and 3.6:1 in Obsidian; WCAG exempts logotypes.

### Not verified, and how to check

| Item | Check in a real Chrome |
|---|---|
| R6 placeholders lost on update | Restore 20 tabs with Remove, visit 2, reload TwoTab at `chrome://extensions`, look for the other 18. The test browser treats every tab as visible, so placeholders load at once there |
| O1, O2 from the toolbar | The popup was tested as a page in a tab. From the real toolbar popup, restore a collection of 11+ tabs and count them, then save a window and open the popup again to read the result |
| O25 sign-in-only 404s | Save a private GitHub issue URL, scan, see where it lands |
| M11 right-click menu | Select two tabs, right-click a third, choose **Save Selected Tabs**: only the third is saved |

Some things couldn't be tested here at all: real screen readers (VoiceOver/NVDA), Chrome's own keyboard-shortcut binding, an actual extension update, and real users. A heuristic review by one evaluator finds a share of the problems, not all of them. A short usability test with three or four OneTab users on the first-run and migration path would be the most useful next step.

### How the analysis was run

- **Live runs:** `npm run build`, then the built extension loaded into Playwright's Chromium, with every web address answered by a local stub so nothing left the machine.
- **Libraries tested:**
  - empty;
  - 7 tabs;
  - the README demo library (79 tabs);
  - a generated library of 6,714 tabs in 400 collections, with long titles, Persian and Arabic titles, missing titles and 40–200-tab collections.
- **Journeys covered:**
  - first run;
  - saving from the popup and the dashboard, with pinned and browser pages;
  - search;
  - card actions and Restore All;
  - text import and Replace;
  - the Inspector;
  - Link Health against stub sites answering 404, 500, 403, redirects and DNS failure;
  - Intelligent Grouping from scope through consent to Review;
  - Domain Sorter;
  - Help Center search and links;
  - an extension reload.
- **Measurements:**
  - contrast computed from the rendered colours in all nine themes;
  - a keyboard-only pass through the dashboard;
  - layout at 1280 and 860 px.
- **Code review:** four read-only passes, one per area (save/restore loop, dashboard and Settings, Inspector and AI, Tools and Help). Every finding they raised was then checked: by reproducing it, by reading the code, or by marking it Likely above. Findings that couldn't be confirmed were left out.

---

## Part 4 — Fix log

Fixes started on 2026-12-21, on this branch. Each fix is one commit, and this table is updated after it.

- **Fixed**: done, with tests where the behaviour can be tested.
- **Partly**: the safe part is done; the last column says what is left and why.
- **Needs a decision**: it changes how TwoTab behaves in a way only the maintainer should choose.

<!-- fix-log:start -->
| # | Finding | Status | What changed | Commit |
|---|---|---|---|---|
| R1 | Restore with Remove deletes tabs it could not open | Fixed | Remove takes out only the tabs that were opened; the rest stay and the message says so. Nothing to open is now an error | `3ac7afd` |
| R2 | Text import drops lines silently | Fixed | Local files, browser and extension pages are imported, suspended tabs become the page they stand for, and the result counts and lists every line left out | `dfa16ad` |
| R3 | Inspector: removing the last tab deletes the collection | Fixed | The Inspector closes, the message says the collection went too, and Undo (or ⌘/Ctrl+Z) brings it back. Focus goes to the search box when the card is gone | `41ce218` |
| R4 | Shift-click selects hidden tabs | Fixed | A Shift-click range follows the visible rows, and changing the filter drops hidden tabs from the selection | `695cf7e` |
| R5 | Update Redirects overwrites saved URLs | Fixed | Every old and new address is listed with a checkbox; links that lead to another site or a homepage start unticked. The saved #anchor is kept, consent pages count as Protected, and Undo brings the old addresses back | `5b58dc8` |
| R6 | Placeholder tabs disappear on update | Fixed | TwoTab keeps a list of its open placeholders. After an update, those that are neither open nor saved go into a new collection. Covered by unit tests; a real update still needs a check in Chrome | `40844a0` |
| O1 | Popup restore opens only part of a collection | Fixed | The background worker restores, so the popup closing no longer stops it. The button shows "Restoring…" and a double click restores once. Still worth a check from the real toolbar popup | `afb1624` |
| O2 | Saves report almost nothing | Fixed | "Saved 10 tabs. 4 left open (2 pinned, 2 browser pages)", on the dashboard and in the popup the next time it opens, for popup, menu and shortcut saves | `3743fdf` |
| O3 | Restore buttons don't say how much | Fixed | Restore All follows the filter ("Restore N Shown"), and one dialog says how much opens, how it loads and whether collections are removed. It also covers single collections over 100 tabs. Removing after a restore can be undone | `04d48c2` |
| O4 | Popup hides the third collection's buttons | Fixed | The list scrolls between the header and an opaque footer, so no buttons are covered | `ef04ce4` |
| O5 | First run | Fixed | Empty states say what Save Window does (and that it closes tabs) and offer Import from OneTab, which opens the import box. With everything archived they point to the Archive. Tooltips say what stays open | `2a7d5e0` |
| O6 | The 6-hour snapshot keeps being postponed | Fixed | The backup alarm is created only when it is missing, so its 6-hour countdown is no longer restarted | `447c523` |
| O7 | Undo is easy to lose | Fixed | One toast host for the dashboard, Inspector and Tools: Undos stack, merge, pause on hover and focus, survive closing the Inspector or switching tools, and answer to ⌘/Ctrl+Z. Inspector Undo no longer wipes later changes | `229aeaa` |
| O8 | Bulk actions offer no Undo | Fixed | Undo after deleting or archiving a collection and after every bulk action in the four tools | `c9ab0a2`, `b5110b5` |
| O9 | Grouping Undo restores the whole library | Fixed | Undo reverses only the collections the grouping or sort changed, so a window saved meanwhile stays. If one of them was edited since, nothing changes and the message says why | `3335d38` |
| O10 | Snapshots are hard to use | Fixed | Each snapshot shows why it was taken. Trying them out loses none, a restore can be undone, and the dialog says it replaces the library. A failed Undo offers Open Backups | `476b6c7` |
| O11 | JSON import: duplicates and all-or-nothing | Fixed | Merge skips what is already in the library, damaged entries are skipped instead of rejecting the file, a cut-off file is called incomplete, and every import has counts, a snapshot and Undo | `e18e7cd` |
| O12 | Search needs the exact phrase | Fixed | Every word must appear, in any order; quotes keep words together. Accents and Persian/Arabic letter forms don't matter, and each word is highlighted. All search boxes and the Help Center use the same rule | `21655a7` |
| O13 | Search results are hard to scan | Fixed | A line counts matches and links to those in the Archive, cards shrink to their matches, long titles start near the match, and the address shows when only it matches. I kept cards rather than a flat list, so every card action stays available | `0dd4975` |
| O14 | Collections can't be told apart | Fixed | Unnamed collections, old ones included, are shown by their websites ("GitHub, YouTube & 3 more") or their single tab. Old dates show the year, and the delete dialog shows the tab count and date | `56c2521` |
| O15 | Contrast of Restore and section labels | Fixed | All text, including status colors and Delete buttons, has at least 4.5:1 in all nine themes. A unit test computes it for each theme | `cba314f` |
| O16 | Small text; Interface Size misses most of it | Fixed | Tab titles are 12 px and nothing is below 11 px at Standard; every size is a rem step, so UI Scale reaches all text. Checked in screenshots | `2be544d` |
| O17 | Controls unusable from the keyboard | Fixed | The color filter and color pickers are real menus, header buttons in Domain Sorter and Duplicates take their own keys, hover-only buttons appear on focus, and dialogs keep the keyboard | `6307fc4` |
| O18 | Backspace deletes the first Inspector tab | Fixed | Nothing is deleted until a tab is selected or focused. Typing goes to the filter box, and arrow keys move real, announced focus between rows | `9926761` |
| O19 | Screen-reader names and structure | Fixed | Buttons name their collection, collection names are headings, Settings choices say which is selected, Inspector rows are announced (with O18), and AI progress is announced in tenths. Not yet tried with a real screen reader | `e95c5ac` |
| O20 | Esc while renaming closes the Review | Fixed | Escape cancels only the rename, and closing the Review with edits asks before discarding them | `0f6857d` |
| O21 | AI runs are easy to lose; Cancel doesn't cancel | Fixed | Analysis is saved every 128 tabs, so a stopped run continues later. Clicks outside do nothing, Cancel also stops the download for search by meaning, and Group Intelligently says what it waits for | `044b73a` |
| O22 | AI messages misstate what is happening | Fixed | "Downloading" appears only for a real download, a failure says so in plain words with Try Again, and the consent dialog has no jargon | `044b73a` |
| O23 | Incognito tabs are recorded | Fixed | Incognito tabs are never recorded, and Save All Windows leaves incognito windows alone. A save started inside one still works | `20430f8` |
| O24 | Link Health goes online without saying so | Fixed | A line by the scan button says it goes online, the first scan explains what it contacts and asks, and the Help Center text matches the privacy docs | `74abca9` |
| O25 | Link Health results can't be reviewed one by one | Fixed | Rows show title, address, collections and a plain reason, with a Remove button. Broken links are reviewed with checkboxes, 404s are confirmed with GET, and pages that may only need a sign-in start unticked. Every action has Undo | `b5110b5` |
| O26 | Duplicates ignores timestamps and anchors | Fixed | Timestamps, sections, source= and session_id= now count as differences, so Clean All leaves such tabs alone. The full address is visible in each row | `905ff7a` |
| M1 | RAM estimate | Fixed | The RAM guess is replaced by "This Week", a plain count of saved tabs | `c83b01b`, `815739e` |
| M2 | Marketing copy and brand names | Fixed | Sections are Appearance, Saving & Restoring, and Import, Export & Backups. Themes lost their brand names (their ids are unchanged). Help, README and docs follow | `4eb86ed` |
| M3 | Leftover "group" wording | Fixed | Exports, Clear All and Stale Tabs say "collection". Files exported by earlier versions still import | `4e2d310` |
| M4 | Link Health after a finished scan | Fixed | "Scan complete: 1 broken, 4 unreachable of 7 links" in a neutral tone; the scan button reads "Check N Remaining" and is hidden when nothing is left or the library is empty | `b5110b5` |
| M5 | Link Health wording | Fixed | Link Health says Move to Archive and Delete, with archive styling for the move; Duplicates no longer says "mirror" | `b5110b5`, `905ff7a` |
| M6 | Save Active Tab Only on the dashboard | Fixed | The item is gone from the dashboard, where it always failed; Save Tab in the popup and the shortcut still do it | `6e849cd` |
| M7 | Shortcut with the setting off does nothing | Fixed | The toolbar icon shows "off", the popup says where to turn shortcuts on, and Chrome's shortcuts page mentions the setting | `59cd31e` |
| M8 | Chrome tab groups are flattened | Needs a decision | It changes what a save creates: a window with three Chrome groups would become four collections | |
| M9 | Save All Windows leaves New Tabs | Partly | Pop-up and app windows are left alone. **Your call:** should Save All Windows let the other windows close instead of leaving a New Tab page in each? It would close windows, so I left it | `30c1d8c` |
| M10 | Partial failure reported as a failed save | Fixed | The save counts as done once the tabs are written; the message says if some could not be closed or a window failed | `3743fdf` |
| M11 | Save Selected Tabs and the right-clicked tab | Fixed | Right-clicking a tab outside the selection saves that tab; the item is gone from the text-selection menu. Worth a quick check in Chrome | `32ffa0a` |
| M12 | "Selected Tabs (N)" counts as user-named | Fixed | Selected-tab saves have no stored name any more, and old "Selected Tabs (N)" names count as automatic | `56c2521` |
| M13 | Empty state shown while loading or on error | Fixed | Loading, error and "everything is archived" each have their own state; an error says nothing is deleted and offers Try Again | `fe5c04c` |
| M14 | Popup opens a new dashboard every time | Fixed | The popup switches to the open dashboard, as the context menu already did | `afb1624` |
| M15 | Trash icon on the error screen | Fixed | Alert icon instead of a trash can | `5e66c83` |
| M16 | Placeholder page contrast and theme | Fixed | The page uses TwoTab's own theme, with readable error text in all nine themes | `5b0c101` |
| M17 | Help "Launch" links | Fixed | Each guide opens its own tool, and Tools reopens on the last one used | `cae51e3` |
| M18 | Wrong Help content | Fixed | Remove Model is described where it is, and Stale Tabs and Archive have one name each | `d686bac` |
| M19 | Auto-Organize resets dates | Fixed | The rule stays (the date of the newest tab), but the dialog, the Help Center and the docs now say so | `53ebee0` |
| M20 | Stale Tabs description and preview | Fixed | The tooltip speaks of when a collection was saved, and the before/after preview follows the ticked collections | `e483a5b` |
| M21 | Domain Sorter merges unrelated sites | Fixed | Any country code with a generic second level (ac.ir, co.kr, com.cn) counts as a suffix, so each university or company is its own site | `2a7b298` |
| M22 | Sort banner keeps returning | Fixed | After one "Not now", the next offer also has "Don't offer again" | `17fc05d` |
| M23 | Review: Dissolve and narrow control | Fixed | Dissolve looks neutral and says nothing is deleted, the group-size control wraps in narrow windows, and each tab's ✕ is always visible | `4fa2ad9` |
| M24 | Toasts under dialogs | Fixed | Messages are drawn above dialogs, stay readable for screen readers, and using one no longer closes the dialog | `f2b7612` |
| M25 | Recently Closed limit | Fixed | Older entries go at once, the message says how many, and Undo brings them back | `0a54c99` |
| M26 | Inspector drag drops one row low | Fixed | The line is drawn where the tab lands: below the row on the way down, above it on the way up. The last place can be reached too | `77ce2e3` |
| M27 | ⌘ shown on Windows and Linux | Fixed | Shortcut labels follow the computer: ⌘K on a Mac, Ctrl+K elsewhere | `b11e1df` |
| M28 | Right-to-left titles | Fixed | Titles and collection names use their own direction everywhere, and the hover scroll follows it | `5faa983` |
| M29 | Animations ignore reduced motion | Fixed | Pulsing badges and icons stand still when the system asks for reduced motion | `794985e` |
| M30 | Lists without virtualization | Fixed | Measured with two 3,000-tab collections: List view 7.8 s → about 0.3 s, the Inspector 1.2 → 0.55 s. Long lists draw more rows as you scroll | `6de1d95` |
| X1 | Local files restored as placeholders never open (found while fixing) | Fixed | Only web pages open as placeholders; local files open directly | `96aa9eb` |
| X2 | Duplicates froze for about 30 s when two large collections overlap (found while measuring M30) | Fixed | Two 3,000-tab imports open in about 0.1 s instead of 30 s | `ba432a4` |
| X3 | With unreadable storage, the snapshot list failed with an unhandled error (found while testing) | Fixed | The error is handled; the dashboard's error screen covers the case | `41333f0` |
| X4 | White text on the warning colour in the AI Review's two confirm buttons, 2.0 to 2.8:1 (found in the last check) | Fixed | They use the warning text colour (6.2:1 or more), a test keeps white off it, and both warnings are in plain words | `9bf82f2`, `3c72b63` |
| X5 | The Inspector's selection bar wrapped "1 tab selected" onto two lines (found in the last check) | Fixed | The bar can use the dialog's full width | `cf0b4f5` |
<!-- fix-log:end -->
