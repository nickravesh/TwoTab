# Tools Hub: Technical Reference

> Describes v1.19.0.
>
> Code:
> - UI: `src/components/tools/`
> - Engines: `src/lib/{linkHealth,deduplication,domainOrganizer,staleTabs}.ts`
> - Background scan handler: `src/entrypoints/background.ts`

The **Tools** view (`ToolsView.tsx`) is a `tablist` with four tools. It reopens on the last one used, and each Help guide opens the tool it describes:

- **Link Health** (the default)
- **Duplicates**
- **Domain Sorter**
- **Stale Tabs**

`App.tsx` always passes the **current active library**: `<ToolsView tabGroups={allDashboardGroups} …/>`.

## Shared guarantees

- **Fresh data, one lock.** Every mutation uses `updateLibrary(transform, { snapshot: reason })`. It reads the current active and archived lists inside the cross-context storage lock, writes a rolling snapshot, and writes the result atomically. The UI's copy of the library is used only for display and analysis, never as the basis of a write.
- **Verified removals.** Tabs are removed through `removeTabsByRef()`. A reference carries `groupId`, `tabIndex` and `url`; the index is honoured only if it still holds that URL. Otherwise the first matching tab is used, and references that match nothing are skipped. A stale view therefore cannot delete a different tab.
- **Empty groups** are pruned after removals.
- **Feedback.**
  - Bulk actions use the shadcn `<Dialog>` confirmation.
  - Failures are reported with `role="alert"` messages; successes with `role="status"`.
  - Every bulk action (clean, merge, consolidate, delete a site, Auto-Organize, archive, bundle, delete links) offers **Undo** too. It reverses only what the action changed, so anything saved meanwhile stays; if one of those collections was edited since, nothing changes and the message points to the snapshot.
  - Single-item deletes run immediately and show a toast with **Undo** for 10 s (paused while the toast is hovered or focused). The toast belongs to the dashboard, so it stays when you switch tools; ⌘/Ctrl+Z also undoes the newest step. Undo (`restoreRemovedTabs`) puts the removed tabs back at their positions, recreates a collection that was pruned, follows a collection into the Archive if it moved there, and keeps every other change made meanwhile. They are also snapshot-backed.
- **Recovery.** Settings → Backups keeps the 10 most recent unique snapshots.

---

## 1. Link Health

`LinkHealthTool.tsx` + `linkHealth.ts` + `background.ts`

### Architecture

- **Messages:** the tool sends `start/pause/resume/stopLinkHealthScan`.
- **Starting a scan:** the background runs a connectivity pre-flight, cancels any previous scan, collects the unique checkable URLs of **active** groups, and starts `HealthScanController({ maxGlobalConcurrency: 6, maxPerDomainConcurrency: 2 })`.
- **Progress:** broadcast as `linkHealthProgress` (the counts plus only the newest result, so each message stays small) and `linkHealthCompleted` (the full results, once), and persisted to `twotab_link_health_scan_state`. Callbacks from a superseded controller are ignored.
- **Recovery:** on service-worker startup, a stale "scanning" flag is cleared.
- **No scheduling:** there are no scheduled scans.

### Per-URL check (`checkSingleUrl`)

1. Sends `HEAD` with `redirect: 'follow'` and an 8 s timeout.
2. Falls back to `GET` if HEAD returns 405, 501, 404 or 410 (some servers answer HEAD wrongly, so "missing" is always confirmed with a GET), or fails for any other reason. A HEAD timeout is retried once with GET (some servers never answer HEAD); only if GET also times out is the link reported as "Connection timed out".

### Classification

1. **protected:** the request redirected to a sign-in or cookie-consent page (`isAuthRedirect`: hosts such as `login.` / `accounts.` / `auth.` / `consent.`, or `/login`, `/signin`, `/oauth`… paths). These are alive but gated, so they are never offered as a redirect to adopt.
2. **redirected:** the final URL differs and the status is below 400. A response's address never carries the `#fragment`, so the saved one is added back (`withOriginalFragment`).
3. **healthy:** 2xx.
4. **protected:** 401, 403 or 429.
5. **broken:** 404 or 410. Checks carry no cookies, and GitHub, GitLab, Bitbucket and Codeberg answer 404 for private pages, so their links are labelled "may only need a sign-in" (`mayNeedSignIn`) and start unticked in the review.
6. **unreachable:** everything else (5xx, DNS failures, timeouts).

### Pause and offline handling

**Pause:**
- In-flight requests are aborted and re-queued.
- A request that was still waiting for per-host capacity gets a fresh abort signal when it starts.
- Scan-initiated aborts are never recorded as failures.

**Offline:**
- When a probe confirms the device is offline, the scan waits for the network, probing `google.com/generate_204`, then `1.1.1.1`, every 2 s.
- After 10 minutes it converts to a normal pause.
- `resume()` and `cancel()` wake workers blocked on **either** gate, so a scan always settles.

### Cache

- 7 days in general; 6 hours for `unreachable` and 429 results (`getCacheTtlForResult`).
- **Re-scan All** re-checks every link but keeps the previous results visible and cached until each one is replaced, so stopping a re-scan midway loses nothing. It appears only once there are results, so before the first scan **Scan Library** is the only scan button. When some links are unchecked the main button reads **Check N Remaining**; when all are checked it is hidden.
- Results of links that are no longer saved are not shown.

### Results and actions

Each row shows the tab's title, its address, what went wrong in plain words, and the collections that hold it. Batch actions open a review with a checkbox per link (`LinkReviewDialog`), and every action can be undone.

| Action | Effect |
|---|---|
| Review N Redirects (`applyBatchRedirects`) | Lists every old → new pair with a checkbox and replaces the ticked URLs in active groups. Redirects to a different site or to a homepage start unticked with the reason (`redirectConcern`), because the page may be gone. If a group already contains the destination, the old tab is dropped instead of creating a duplicate. The result is copied to the new URL, and Undo brings the old addresses back |
| Review N Broken Links → **Move to Archive** (`quarantineBrokenLinks`) | Moves the ticked links into a red `Broken Links Archive (<Mon D>)` group **in the Archive** |
| Review N Broken Links → **Delete** (`purgeBrokenLinks`) | Deletes the ticked links |
| ✕ on a row | Removes that link from every active collection |
| Single "Update" | The same for one URL, from its row |

---

## 2. Duplicates

`DuplicateCleanerTool.tsx` + `deduplication.ts`

### URL normalisation (`normalizeUrl`)

1. Non-http(s) URLs are left unchanged.
2. The scheme is forced to `https:`; default ports are dropped by the URL parser.
3. The host is lowercased and `www.` is stripped.
4. Known mobile mirrors are collapsed:
   - `m.youtube.com`, `m.facebook.com`, `m.reddit.com`, `m.imdb.com`, `m.twitch.tv`, `m.ebay.com`, `*.m.wikipedia.org`;
   - `mobile.twitter.com` and `twitter.com` → `x.com`;
   - `youtu.be/ID` → `youtube.com/watch?v=ID`;
   - Amazon `/dp/<ASIN>`.

   There is no generic `m.` rule, because it could merge unrelated services.
5. Tracking parameters are removed: `utm_*` plus about 50 named keys. On YouTube `/watch`, `feature` and `si` are also removed, and `t=45s` is written `t=45`.
6. The remaining parameters are sorted.
7. **A place inside a page is kept:** a video timestamp (`t`) or a `#section`. Two timestamps of one lecture were saved separately on purpose, so they are not duplicates; they can still appear under **Similar Titles**, which Clean leaves alone. Only text highlights (`#:~:text=…`) are removed.
8. Trailing slashes are removed from the **path**, so `/a/?q=1` equals `/a?q=1`.

### Detection

**Tiers 1–3** group tabs by normalised URL:

| Match type | Meaning |
|---|---|
| `exact` | Every raw URL in the cluster is identical |
| `canonical` | The raw URLs differ but normalise to the same value |

**Tier 4 (`fuzzy_title`)** groups the remaining tabs that have the same normalised title on the same host.

### Strategies

`pickInstanceToKeep()` is shared by the KEEP badge and the cleaner:

| Strategy | Keeps |
|---|---|
| First Saved | The oldest copy |
| Most Recently Saved | The newest copy |
| In Largest Collection | The copy in the largest collection (ties: the oldest) |

### Clean

**Clean** acts on the clusters **currently shown** (filter and search). It excludes same-title clusters unless the **Similar Titles** filter is selected; the dialog says how many were left out.

### Similar collections and the summary

**Similar collections:**
- Two collections are shown when the Jaccard similarity of their normalised URLs is at least 0.7.
- **Merge** adds the source's new URLs to the target and deletes the source. **Swap direction** is available.

**Summary tiles:**
- Redundant Tabs
- Duplicated Pages
- Collections Affected
- Similar Collections

---

## 3. Domain Sorter

`DomainOrganizerTool.tsx` + `domainOrganizer.ts`

### Domain extraction

`getRootDomain(hostname)` returns the last two labels, with two exceptions:

- the last three labels when names are registered under the last two (`isMultiPartSuffix`): a generic second level (`ac`, `co`, `com`, `edu`, `gob`, `gov`, `mil`, `net`, `org`) under any two-letter country code, or an entry of `MULTI_PART_TLDS` (such as `or.jp` or `govt.nz`). So `ut.ac.ir` and `sharif.ac.ir` are two sites;
- the last three labels for a **hosting platform** where each subdomain is a separate site (`HOSTING_PLATFORM_SUFFIXES`: `github.io`, `gitlab.io`, `vercel.app`, `netlify.app`, `pages.dev`, `web.app`, `firebaseapp.com`, `herokuapp.com`, `blogspot.com`, `wordpress.com`, `substack.com`, `readthedocs.io`, …).

`www.`, `m.` and `mobile.` are stripped first. Branded display names come from `BRANDED_DOMAINS`. Favicons come from Chrome's local `_favicon` endpoint.

### Actions

| Action | Function | Behaviour |
|---|---|---|
| Consolidate | `consolidateDomain(domain, instances, options)` | **Move** or **Copy** the site's tabs into a new or existing collection. Duplicate URLs are added once. If the chosen existing collection was deleted meanwhile, nothing changes |
| Delete domain | `deleteDomainTabs(instances)` | Removes the site's tabs (verified by URL), after confirmation |
| Delete one tab | `deleteSingleTabInstance(groupId, index, url)` | Runs immediately; Undo for 10 s |
| Auto-Organize | `planAutoOrganize()` + `autoOrganizeLibraryByDomain(options)` | Details below |

**Auto-Organize:**
- The preview and the write use the same pure planner.
- Each domain with at least the threshold of unique tabs (3, 5 or 10) gets `<Display> (<root>)`. Everything else goes into `Miscellaneous & Single Links`.
- Exact duplicate URLs are merged, and the number merged is reported.
- **All active group names and colors are replaced**; the dialog warns about this, and the button is styled as destructive.
- Each new group gets the newest save date of its tabs, so Stale Tabs counts its age from there. The dialog says so.

---

## 4. Stale Tabs

`StaleTabsTool.tsx` + `staleTabs.ts`

### Criteria

- **Age** is the number of whole days since `group.date`, the save time. A missing, invalid or future date counts as 0.
- A group is stale when its age is greater than or equal to the horizon: 30, **90 (the default)**, 180 or 365 days.

### Selection

- Selection is opt-out: every matching group starts selected.
- Counts, the before/after preview and actions apply only to selected groups that are **visible** under the current search.

### Actions

| Action | Function | Behaviour |
|---|---|---|
| Move to Archive | `archiveStaleGroups` | Moves the groups to the Archive in one write |
| Bundle Small Collections | `consolidateStaleFragments` | Merges the **selected** collections that have 2 tabs or fewer into one purple `Cold Storage Archive (<Mon YYYY>)` collection **in the Archive**. It keeps the newest source date, and de-duplicates by URL (host case-insensitive, path case-sensitive) |
| Delete | `deleteStaleGroups` | Permanent; snapshot first |
| Delete one tab | `deleteSingleStaleTab(groupId, index, url)` | Verified by URL; Undo for 10 s |
| Export | `exportStaleTabsToMarkdown` | Copies Markdown to the clipboard, falling back to a download. URLs are escaped (`escapeMarkdownUrl`) |

The header badge reads "Snapshot before every change". Tab hostnames come from `getSafeDomain`, so a malformed URL cannot crash the view.

---

## 5. Tests

**Engine unit tests** (`src/lib/*.test.ts`) cover:

- the shared guarantees: fresh reads, stale-reference safety, snapshots;
- the classification rules, the cache TTLs and the controller's pause, offline, resume and cancel paths;
- duplicate normalisation (including page sections, video timestamps and trailing slashes);
- the hosting-platform domains;
- the Auto-Organize planner;
- the Markdown escaping.

**Mounted DOM tests** (`src/components/tools/*.test.tsx`) cover the dialogs, the filters, error banners, and the "clean only what is shown" rule.
