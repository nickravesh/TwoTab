# Tools Hub: Technical Reference

> Verified against **v1.17.0** (commit `e9a416c`).
>
> **Code locations**
> - UI: `src/components/tools/`
> - Engines: `src/lib/{linkHealth,deduplication,domainOrganizer,staleTabs}.ts`
> - Background scan handler: `src/entrypoints/background.ts`

The **Tools** view (`ToolsView.tsx`) hosts four sub-tools in a pill bar:

- **Link Health** (the default)
- **Duplicates**
- **Domain Sorter**
- **Stale Tabs**

The selected tool is not persisted.

`App.tsx` mounts it as `<ToolsView tabGroups={groups} onDataMutated={loadData} />`.

> ⚠️ **Data-source caveat.** `groups` is only refreshed while the Dashboard or Archive view is active. This has two consequences:
> - Inside Tools, the prop goes stale after any change.
> - Entering Tools from the Archive view passes **archived** groups as if they were the active library.
>
> Duplicates and Domain Sorter build their writes from this prop, so they can resurrect deleted tabs, or write the archive into `tabGroups`. Link Health and the Stale Tabs group actions re-read storage. See [known_issues.md](known_issues.md).

## Shared conventions

- **Safety snapshot before mutating.** Every mutation calls `createRollingBackup()` first, then `saveGroups()`. Duplicates, Domain Sorter and Stale Tabs force the snapshot (`true`); Link Health does not. Recovery is via Settings → Rolling Backups, which keeps only 5 snapshots in total. There is no in-tool undo.
- **Empty groups are pruned** after a deletion.
- **Confirmation.** Bulk actions use the shadcn `<Dialog>` confirmation. Single-item deletes inside the tools happen immediately.
- **Preferences.** No tool preference (strategy, horizon, filters, sort) is persisted.

---

## 1. Link Health

`LinkHealthTool.tsx` + `linkHealth.ts` + `background.ts`

### Architecture

Scans run in the **service worker**. The tool sends:

- `startLinkHealthScan {forceRefresh}`
- `pauseLinkHealthScan`
- `resumeLinkHealthScan`
- `stopLinkHealthScan`

The background:

1. Runs a connectivity pre-flight (`checkInternetConnectivity(2500)`) and replies `offline` if it fails.
2. Cancels any previous controller.
3. Collects unique (by exact string) checkable URLs from **active** groups.
4. Starts `HealthScanController({ maxGlobalConcurrency: 6, maxPerDomainConcurrency: 2 })`.

Progress is broadcast as `linkHealthProgress` and `linkHealthCompleted`, and persisted to `twotab_link_health_scan_state`. Results go to `twotab_link_health_cache`, written every 20 results and at the end. The tool also listens to `storage.onChanged` for both keys, so it resumes its display when reopened.

There is no scheduled or periodic scanning. The only alarm in the extension is `autoBackup`.

### Per-URL check (`checkSingleUrl`)

- Only `http(s)` URLs are checked.
- `HEAD` first: `redirect: 'follow'`, 8 s timeout, wired to the pause/cancel abort signal.
- Falls back to `GET` when HEAD returns 405 or 501, or throws a non-timeout error. A HEAD timeout is **not** retried.
- No other retries or backoff. Response bodies are never read.

### Classification

1. **redirected**: the final URL differs from the original and the status is below 400. The comparison covers protocol, host, path without trailing slash, and query; the hash is ignored. This includes http→https, login redirects and locale redirects.
2. **healthy**: 2xx.
3. **protected**: 401, 403, 429.
4. **broken**: 404, 410.
5. **unreachable**: everything else (5xx, other 4xx, DNS failures, timeouts).

### Offline handling

- `navigator.onLine === false`, or a network-like error confirmed by a failed probe, triggers `NetworkOfflineError`.
- The scan then requeues the URL, aborts in-flight requests, and waits, probing every 2 s.
- After 10 minutes of waiting it converts to a normal pause.
- Probes go to `https://www.google.com/generate_204`, then `https://1.1.1.1/cdn-cgi/trace`.

### Rate limiting

`DomainRateLimiter`:

- 6 requests in flight globally.
- 2 per exact hostname.
- 35 ms between request starts on the same host.

### Cache

- Keyed by raw URL, with a 7-day TTL on read.
- Every status is cached, including transient `unreachable` and `429`.
- **Re-scan All** clears the cache and sets `forceRefresh`.

### UI

**Header and progress**
- Header buttons: **Scan Library (N)** / **Resume / Check Unscanned**, and **Re-scan All**.
- Progress states: scanning (with links/sec), paused, waiting for network, complete, partial, idle.
- Pause / Resume / Stop controls.

**Metric cards and results**
- Five metric cards double as filters: Healthy, Redirects, Protected, Broken, Unreachable. "Broken 404" also counts 410.
- The results list uses the three-tier card layout, with search, sorted broken → redirected → unreachable → protected → healthy.
- Per-row actions:
  - **Wayback**, for broken links: opens `https://web.archive.org/web/*/<url>` in a new tab.
  - **Update**, for redirects: no confirmation.

**Batch actions** (each behind a confirmation dialog)

| Action | Function | Effect |
|---|---|---|
| Update N Redirects | `applyBatchRedirects` | Replaces every exactly matching URL in active groups with its final URL, and marks the cache entry healthy/200 **without re-checking** |
| Quarantine N Dead | `quarantineBrokenLinks` | Moves broken tabs into a new **active** red group, `Broken Links Archive (<Mon D>)` |
| Purge N Dead | `purgeBrokenLinks` | Deletes broken tabs |

After a batch action or a single Update, the tool starts a new scan automatically.

---

## 2. Duplicates

`DuplicateCleanerTool.tsx` + `deduplication.ts`

### URL normalisation (`normalizeUrl`)

All options are on by default. Steps, in order:

1. Non-http(s) URLs are returned unchanged.
2. The protocol is forced to `https:`.
3. The host is lowercased and `www.` is stripped.
4. Mirror rules:
   - `*.m.wikipedia.org` → `*.wikipedia.org`
   - `mobile.twitter.com` / `mobile.x.com` / `twitter.com` → `x.com`
   - `youtu.be/ID` → `youtube.com/watch?v=ID`
   - Amazon `/dp/<ASIN>` is canonicalised and `keywords` is dropped
5. Tracking parameters are removed: any `utm_*`, plus 50 named keys. These include `gclid`, `fbclid`, `msclkid`, `_ga`, `mc_cid`, `ref`, `source`, `si`, `feature`, `session_id`, and Amazon's `qid`/`sr`/`th`/`psc`. On `youtube.com/watch`, `t`, `feature` and `si` are also removed.
6. Remaining parameters are sorted.
7. The fragment is dropped.
8. A trailing slash is stripped, but only when the full URL ends with `/`.

### Detection tiers (`findDuplicateClusters`)

**Tiers 1–3** group tabs by normalised URL. Copies inside the same group count. Each cluster gets a `matchType`:

| `matchType` | Meaning |
|---|---|
| `exact` | Every raw URL in the cluster is identical |
| `canonical` | The URLs differ but normalise to the same value |

**Tier 4 (`fuzzy_title`)** looks at tabs still left over after tiers 1–3. Tabs on the same host whose normalised titles are equal are clustered.

- A normalised title is lowercased, with site suffixes such as " - YouTube" stripped.
- Titles under 5 characters are ignored.
- Generic titles such as "Home" or "Login" are ignored.
- ⚠️ These tabs have *different URLs*, and **Clean All** removes them.

### Strategies

| Strategy | Keeps |
|---|---|
| First Saved (default) | The copy in the oldest group (by `group.date`) |
| Most Recently Saved | The copy in the newest group |
| In Largest Group | The copy in the group with the most tabs; ties go to the oldest |

**Clean All** applies the chosen strategy to **all** clusters, regardless of the active filter or search. Per-instance **Keep this instead** and trash actions run immediately.

### Similar Groups

`findDuplicateGroups(groups, 0.7)` compares every pair of groups by the Jaccard similarity of their normalised URLs. A pair is shown when it scores 0.7 or higher and shares at least one URL.

**Merge Groups** appends the source's new URLs to the target, then deletes the source. The direction is fixed: the newer group is merged into the older one.

### Statistics

The header tiles show:

- **Redundant tabs**
- **Clusters**, labelled "Distinct Web Pages"
- **"Est. Memory Saved"**: redundant tabs × 35 MB. This is illustrative only; saved tabs use no memory.
- **Similar groups**

---

## 3. Domain Sorter

`DomainOrganizerTool.tsx` + `domainOrganizer.ts`

### Domain extraction (`extractDomainInfo`)

1. Only http(s) URLs are considered; a scheme is added if it is missing.
2. `localhost`, IPv4 and IPv6 hosts are kept as they are.
3. One leading prefix is stripped: `www.`, `m.` or `mobile.`.
4. The root domain is the last 2 labels, or the last 3 when the last two form a known multi-part TLD.
   - The known multi-part TLDs are a hand-maintained list of 49 suffixes (e.g. `co.uk`, `com.au`, `co.jp`).
   - There is **no Public Suffix List**, so `*.github.io`, `*.vercel.app` and similar each collapse into one domain.
5. Display name and color come from a 23-entry `BRANDED_DOMAINS` table. Otherwise the display name is the capitalised first label and the color is blue.

### Clustering

- The cluster key is the root domain, or the full hostname in **Subdomains** mode.
- "Scattered" means the domain's tabs sit in 2 or more groups.
- Favicons come from Google's S2 service (see [privacy_and_network.md](privacy_and_network.md)).

### Actions

| Action | Function | Behaviour |
|---|---|---|
| Consolidate / Move | `consolidateDomain` | **Move** or **Copy** the domain's tabs into a new collection (name and color selectable) or an existing one. Exact-URL duplicates are removed. Move prunes empty groups |
| Delete domain | `deleteDomainTabs` | Removes every tab for the domain, after confirmation |
| Delete one tab | `deleteSingleTabInstance` | Immediate |
| Auto-Organize Library | `autoOrganizeLibraryByDomain(threshold = 3 \| 5 \| 10)` | ⚠️ **Rebuilds the entire `tabGroups` array** (details below) |

What **Auto-Organize Library** does:

- Each domain with at least the threshold number of unique tabs becomes `<Display> (<root>)`.
- Everything else goes into `Miscellaneous & Single Links` (grey).
- All existing group names, colors and dates are lost, and every group is re-dated "now".
- Exact duplicates are dropped.
- The preview counts raw tabs, so its numbers can differ from the result.

---

## 4. Stale Tabs

`StaleTabsTool.tsx` + `staleTabs.ts`

### Criteria

- **Age** is the number of whole days since `group.date`, the save time. TwoTab does not track last access.
- A missing, invalid or future date counts as age 0.
- A group is stale if its age is greater than or equal to the horizon: 30, **90 (default)**, 180 or 365 days.
- "Small" means 2 tabs or fewer.

### UI

- Every matching group starts selected; the selection is opt-out.
- **Toolbar:** search, sort (Oldest / Newest / Most Tabs / Fewest Tabs), Expand, Export, and **Move N to Archive**.
- **Per-group actions:**
  - Keep Active / Mark to Archive
  - Archive, after a dialog
  - Delete, after a dialog
- **Per-tab actions:** copy, open, and delete. Delete happens immediately.

### Actions

| Action | Function | Behaviour |
|---|---|---|
| Move to Archive | `archiveStaleGroups` → `archiveMultipleGroups` | Atomic move to `archivedGroups`. This is the only fully reversible action |
| Bundle Small Groups | `consolidateStaleFragments` | Merges **every** matching small group into a new **active** purple group, `Cold Storage Archive (<Mon YYYY>)`. It ignores selection and search, and de-duplicates by lowercased URL |
| Delete | `deleteStaleGroups` → `deleteMultipleGroups` | Permanent |
| Export | Markdown | Copies the selected groups, or all visible ones if none are selected, to the clipboard. Falls back to downloading `twotab-inactive-archive-YYYY-MM-DD.md` |

`analyzeStaleLibrary`, `categorizeAge` and the fragment rule in `staleTabs.ts` are used only by tests. The UI computes its own values inline.

---

## 5. Tests

Each engine has unit tests in `src/lib/*.test.ts`, and each tool has a mounted DOM test in `src/components/tools/*.test.tsx`. Between them they cover:

- the filters
- the dialogs
- the main mutations

Link Health tests mock `fetch`. The tests do **not** cover the stale-`groups` interaction described above.
