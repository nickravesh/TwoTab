# Intelligent Tab Grouping (On-Device Semantic Subsystem)

> Describes the `feat/grouping-phase2` branch: v1.17.0 plus the audit fixes, Phase 1 of the grouping redesign (choose collections, keep dates and leftovers, quantised model) and Phase 2 (broad topics, "Needs a look", keep or skip each group, clustering in a worker).
>
> **Code locations:**
> - `src/lib/semantic/`
> - `src/workers/embedding.worker.ts`, `src/workers/clustering.worker.ts`
> - `src/components/semantic/`
> - the integration in `src/entrypoints/tabs/App.tsx` (`handleOpenIntelligentGrouping`, `executeIntelligentGrouping`, `handleApplySemanticGrouping`)

Intelligent Grouping groups related tabs from the collections the user chooses into broad topics, each of which becomes a group. Tabs that fit no topic stay where they were; those that probably belong to one are offered under "Needs a look". It uses a sentence-embedding model running locally in a Web Worker, deterministic clustering in a second worker, and keyword-based group naming. No tab data is sent anywhere. The only network activity is the one-time model download from huggingface.co (see [privacy_and_network.md](privacy_and_network.md)).

---

## 1. Pipeline overview

```mermaid
graph LR
    BTN["Group Intelligently<br/>(Dashboard header)"] --> SCOPE["GroupingScopeDialog<br/>choose collections"]
    SCOPE --> SC{"24 h scan cache<br/>hit?"}
    SC -- yes --> PV
    SC -- no --> MC{"Model in<br/>CacheStorage?"}
    MC -- no --> CD[ConsentDialog]
    CD --> RUN
    MC -- yes --> RUN
    subgraph RUN [executeIntelligentGrouping]
      INIT["provider.initialize()<br/>worker INIT"] --> NORM["normalizeTab()<br/>semantic prompt"]
      NORM --> EMB["worker EMBED<br/>384-d vectors"]
      EMB --> CL["clusterTabsInBackground()<br/>clustering worker: centred<br/>average linkage, 0.20"]
      CL --> NM["nameTopicsByKeywords()"]
      NM --> SAVE["saveSemanticScanCache()"]
    end
    SAVE --> PV[GroupingPreviewDialog]
    PV -- Apply --> RE["applyReorganization()<br/>snapshot → new groups; leftovers stay"]
```

**Scope** (`GroupingScopeDialog.tsx`, `scope.ts`)
- The first step lists every active collection in two sections:
  - **Unsorted collections**: no name, or an automatic one (`hasAutomaticName`: "Window Group", "Window 1", "Untitled…", "Imported Tabs", "Ungrouped Tabs" from earlier versions). These are selected by default.
  - **Your named collections**: left as they are unless the user selects them. A name the user chose is a sign they already organised that collection.
- Only the selected collections are scanned and changed. The current search or filter does not matter.
- Archived groups are never touched.

**Guards**
- With no groups the flow stops with a toast. **Organize** stays disabled until the selection holds at least 2 tabs.
- There is no upper limit. From `LARGE_GROUPING_SELECTION` (1,000) tabs the picker adds: "This can take several minutes; you will see progress and can cancel."

**Progress** (`ProgressDialog.tsx`)
- Embedding shows "x of y tabs" and a bar; clustering shows its percentage and a bar (`role="progressbar"`).
- For both, once 5 s have passed and at least 3% is done, an estimate from the pace so far is shown ("About 4 minutes left"), with a reminder to keep the TwoTab tab open when it is a minute or more.
- **Cancel** stops the embedding worker and the clustering worker at once.

**Re-entrancy**
- The button is disabled while a run is in progress (`aiBusy`).

---

## 2. Model and runtime

| Item | Value |
|---|---|
| Library | `@huggingface/transformers` 4.3 (bundles `onnxruntime-web`) |
| Model | `Xenova/all-MiniLM-L6-v2`, task `feature-extraction`, `pooling: 'mean'`, `normalize: true` |
| Precision | `dtype: 'q8'`, 8-bit quantised weights (`onnx/model_quantized.onnx`, about 23 MB). Versions before this one used fp32 (`onnx/model.onnx`, about 90 MB). On the 1,679-tab real-world export the same text gets a q8 vector with cosine 0.995 on average (minimum 0.976) to its fp32 vector, pairwise similarities correlate at 0.996, and 92% of the tab pairs q8 groups together were also grouped together by fp32 (89% the other way) |
| Output | 384-dimensional unit vectors |
| Download source | `https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/…` (library default host) |
| Model cache | Browser CacheStorage `transformers-cache` (`env.useBrowserCache = true`, `env.allowLocalModels = false`) |
| ORT runtime | Bundled at `public/ort/ort-wasm-simd-threaded.asyncify.{mjs,wasm}` and loaded through `wasmPaths` from `chrome.runtime.getURL('ort/')` |
| Threads | `numThreads = 1`, `proxy = false` |
| WASM cache | `env.useWasmCache = false`, because MV3's CSP blocks `blob:` module imports |
| Context | Dedicated module Worker created by the dashboard page (not the service worker, and not an offscreen document) |

### Worker protocol

Requests take the form `{ id, type, payload }`.

| Request | Payload | Reply |
|---|---|---|
| `INIT` | `{ wasmBaseUrl }` | `INIT_SUCCESS` |
| `EMBED` | `{ texts }` | `EMBED_SUCCESS { embeddings: Float32Array[] }` |
| `DISPOSE` | — | `DISPOSE_SUCCESS` |
| (any failure) | — | `ERROR { error }` |

The worker also sends unsolicited `PROGRESS` events with no `id`. These carry Transformers.js download events, plus `{status:'embedding', loaded, total}` after each text.

### How EMBED processes texts

- Texts are embedded **one at a time**. This avoids an ORT `SafeIntOnOverflow` crash seen with batching.
- An empty text is replaced with `'Untitled'`.
- A failing item is retried once, truncated to 120 characters. If the retry also fails, the whole request fails.
- Output tensors are disposed after each item.

### Page-side provider

`SemanticEmbeddingProvider` (`embeddingProvider.ts`) is a lazy singleton.

**Initialisation**
- `initialize()` is idempotent and can be retried after an error.

**In-memory cache**
- Embeddings are cached in memory, keyed by the **full prompt text**, so no hash collision can return the wrong vector.

**Fallbacks**
- With no `Worker` available, `initialize()` fails and the provider goes to the `error` state, so grouping shows an error instead of running on empty vectors.
- A test engine can be injected with `setTestInferenceEngine`.

**Watchdog**
- While a request is pending, any message from the worker (including progress events) resets a **2-minute inactivity timer** (`WORKER_INACTIVITY_TIMEOUT_MS`).
- If the worker stays silent, the request fails with a clear error and the worker is terminated.

**Cancellation**
- `terminate()` rejects every pending request with `EmbeddingCancelledError`.
- It gives `DISPOSE` 1.5 s and then always terminates the worker.

**Model-cached check**
- `isModelCached()` / `checkBrowserModelCache()` return true only when the weights the extension uses (**`onnx/model_quantized.onnx`**) are in a `transformers`/`huggingface` CacheStorage cache.
- Config or tokenizer files alone (for example after an interrupted download) do not count, and neither do the fp32 weights of earlier versions, so consent is asked again before any new download.

**Old weights**
- After the quantised model loads, `deleteLegacyModelWeights()` removes the fp32 `onnx/model.onnx` that earlier versions downloaded (about 90 MB).

**Removing the model**
- `deleteCachedModel()` removes every cached file of the model.
- Settings → System & Storage Diagnostics → **Remove Model** calls it, after terminating the worker and clearing the scan cache.

---

## 3. Normalisation (`normalization.ts`)

`normalizeTab(tab)` produces `NormalizedTabMetadata` in these steps:

1. **Dormant unwrap.** Up to 5 levels of `dormant.html?url=…&title=…`, handling double-encoded URLs. Placeholder titles such as "Loading dormant…" are ignored.
2. **URL sanitising.**
   - The hash is dropped.
   - Query keys are removed when they are tracking parameters: 106 exact keys in `EXTENDED_TRACKING_PARAMS`, plus the prefixes `utm_ hsa_ pk_ mtm_ matomo_ piwik_ at_ aff_ _hs _ga`.
   - A 29-key `FUNCTIONAL_PARAMS_SAFELIST` (`q`, `page`, `v`, `t`, `id`, `lang`, …) always wins.
   - Remaining keys are sorted, and default ports are stripped.
3. **Domain.**
   - The host is lowercased, and `www.`/`m.` are stripped.
   - The root domain comes from the same multi-part TLD list used by the Domain Sorter.
   - Special schemes (`chrome://`, `about:`, `file:`, …) get labels.
4. **Title cleaning.**
   - Strips bidi marks, HTML entities, notification badges like `(3)`, brand suffixes and prefixes, and e-commerce/tutorial prefixes in English and Persian.
   - Turns URL-like titles into their last path slug.
5. **Path segments.**
   - Decoded and stripped of extensions, routing tokens (`watch`, `dp`, `p`, …), IDs, UUIDs, hex strings and language codes.
   - At most 6 segments are kept.
   - Semantic query values (`q`, `search`, `tag`, …) are appended.
6. **Prompt.**
   - Format: `Title: <title>. Domain: <host>. Path: <segments>.`
   - The Domain part is omitted for multi-topic platforms (YouTube, Google, Reddit, ChatGPT, Amazon, Medium, …).
   - The prompt is truncated to 512 characters.
7. **`hash`.** `cyrb53(cleanUrl::cleanTitle)`, used for exact-duplicate collapsing.
8. **Informativeness score (SIQ, 0–1).**
   - Error pages, homepages and generic titles score low.
   - A score below 0.35 marks the tab `isLowInformation`: it is never placed in a group or suggested for one.

---

## 4. Clustering (`clustering.ts`, `clusteringClient.ts`)

The dashboard calls `clusterTabsInBackground(items, options, { onProgress, signal })`. It runs `clusterTabs` in a dedicated module worker (`src/workers/clustering.worker.ts`), so a large library does not freeze the page:

- Only titles, URLs and embeddings are posted to the worker, never favicons or other tab data.
- The worker answers with tab **positions**; the client puts the caller's own tab objects back.
- A new worker is started for each run and terminated afterwards. It posts progress (at most once per percent) before its result.
- Aborting the `signal` terminates the worker at once and rejects with `ClusteringCancelledError`.
- Where no worker can run (tests, or a worker that fails to start), `clusterTabs` runs on the page instead, with the same result. The failure is logged. An error inside clustering is reported, not retried on the page.

`clusterTabs(items, { similarityThreshold = 0.20, minimumGroupSize = 3 })` is deterministic. It aims for **broad topics** of roughly 3–50 tabs, which suit a library of hundreds of tabs better than many small, tight groups.

1. **Tiering.** Low-information tabs are left where they are, and never suggested.
2. **Deduplication.** Tabs are collapsed by `hash` and clustered once. Copies follow their first copy into its topic, but count once towards the minimum size.
3. **Centring per writing system.**
   - `detectWritingSystem(title)` returns Arabic script, Cyrillic or CJK when at least 30% of the title's letters are in that script, otherwise Latin. A Persian title with an English brand name is Arabic script.
   - The model rates any two texts in the same non-Latin script as similar, whatever they are about: on the real-world export, Persian titles were about twice as similar to each other as to anything else. Subtracting each script's mean embedding removes that shared part (the median Persian–Persian similarity fell from 0.42 to −0.02), so Persian tabs group by topic, not by script.
   - The mean is shrunk towards a **reference mean** with `CENTRING_PRIOR_WEIGHT` = 80 tabs' worth of weight. A large selection is centred mostly on its own mean; a small one (one window about one trip) mostly on the reference, so its single topic is not centred away.
   - The references (`referenceVectors.ts`, generated) are the mean embeddings of the informative tabs of the invented sample library in `tests/eval/fixtures/labelled_library.json`: 185 Latin-script tabs and 18 Arabic-script tabs. Cyrillic and CJK titles have no sample yet and use the Latin reference. The labelled eval checks that the references still match the model.
4. **Average-linkage agglomerative clustering** on cosine similarity of the centred vectors.
   - Two groups merge while the *average* similarity of all their pairs is at least the threshold. Average linkage tolerates the variety inside a broad topic, which complete linkage (all pairs above the threshold) did not; it chains far less than single linkage.
   - Implemented with the **nearest-neighbour chain**, O(n²) time. A unit test checks it against brute-force average linkage.
   - Up to `PAIR_MATRIX_MAX_TABS` (5,000) different tabs it keeps a condensed `Float32Array` of pair similarities (about 50 MB at 5,000) with the Lance–Williams update, and cuts the dendrogram top-down at the threshold.
   - Above that, it keeps **one summed vector per group** instead: with unit vectors, the average similarity of two groups is the dot product of their sums divided by both sizes, so memory grows only with the tab count. A group whose nearest neighbour is below the threshold is set aside at once (merging only averages similarities, so it can never reach the threshold again, and no merge above the threshold changes). A unit test checks that both give the same groups.
   - Measured in Node on synthetic libraries: 1,700 tabs 0.4 s, 5,000 tabs 3.3 s (pair matrix); 10,000 tabs 26 s, 20,000 tabs 108 s (summed vectors). Embedding that many tabs takes longer than clustering them.
   - Groups with fewer than `minimumGroupSize` different tabs are dissolved.
5. **Suggestions ("Needs a look").** For each informative tab left out, the closest topic centre (centred vectors) is found. When its similarity is at least the threshold, the topic is suggested for that tab and its copies. Suggestions are sorted by score; nothing is moved.
6. **Naming.** See §5.
7. **Color.** When one branded domain (`BRANDED_DOMAINS`) holds more than half a topic's tabs, its brand color; otherwise the palette blue, purple, green, orange, pink, cyan, red, yellow, in turn by rank.
8. **Ordering.** Topics are sorted by tab count, then by first position, and get IDs of the form `semantic-group-<rank>-<index>`. `coherenceScore` and `metrics` are computed on the raw (not centred) similarities; the preview no longer shows them.

**Granularity** (`GRANULARITY_LEVELS`): Broad 0.15, Balanced 0.20 (the default), Focused 0.25, on centred similarity.

### Measured quality

On the invented, labelled sample library (221 tabs: 16 topics and 24 unrelated tabs, in English, Persian, Spanish and German), with real q8 embeddings (`npm run eval`):

| Level | Topics | Precision | Coverage | Completeness | Unrelated tabs placed | Suggestions | Suggestion accuracy |
|---|---|---|---|---|---|---|---|
| Broad | 27 | 86% | 86% | 65% | 42% | 19 | 74% |
| Balanced | 26 | 90% | 74% | 57% | 21% | 31 | 71% |
| Focused | 23 | 93% | 60% | 50% | 17% | 37 | 86% |

*Precision*: of the tab pairs placed in one topic, the share that belong together. *Coverage*: the share of topic tabs placed in some group. *Completeness*: of the pairs that belong together, the share placed together. One window about one subject (Python, a Japan trip, piano and gardening) still forms its topics.

On the author's real export (1,679 tabs), Balanced forms 137 topics holding 1,153 tabs, against 449 tabs in groups with the earlier engine, with 90 suggestions. Clustering takes about 1.6–1.8 s.

### What changed from the earlier engine

The earlier engine used complete linkage at 0.70 with a minimum of 2 tabs, followed by a grab-bag quarantine, multi-topic-platform and cross-domain pruning, and a second-stage merge of fragments with compatible names. It produced precise but small groups and placed only 4% of the labelled library. All of that has been removed: centring and average linkage make the pruning and merging unnecessary, and the worst-case O(N³) work on the main thread is gone.

---

## 5. Naming (`topicNaming.ts`, `naming.ts`)

Naming is deterministic and purely lexical: there is no LLM and no extra embedding calls.

### Topic keywords (`topicNaming.ts`)

A broad topic rarely has one phrase all its tabs share, so it is named after the words most typical of it compared with the rest of the selection (class-based TF-IDF):

- Words are lower-cased and lightly stemmed ("funds" and "fund" count once). Stop words in English, Spanish, German and French, generic web words, and generic Persian shop words are ignored.
- A word counts when at least 2 tabs and 20% of the topic use it, and at least one tab uses it outside its own host name. So a site's own name ("Bertina" on `search.bertina.ir`) is ignored, but not "Python" when other sites mention it too.
- Score: share of the topic's tabs that use it × log(1 + selection size / tabs in the selection that use it).
- A two-word phrase containing the best word replaces it when nearly as frequent ("Board Game", "Language Models").
- A second word is added ("Tokyo & Japan") when at least 30% of the topic uses it and it scores at least 0.6 of the first.
- The most common original spelling is shown ("macOS", "CSS"); lower-case words are capitalised.

When no word qualifies, the phrase-based namer below is used. It is slow on large topics (about 7 s in total on the real export), so it runs only as this fallback. Names of small or mixed topics can still be weak ("Online", "Map"); better naming is planned separately.

### Phrase-based namer (`naming.ts`)

1. **Color.** From the branded-domain table, otherwise `blue` (topic colors are set by `clusterTabs`, §4).
2. **Special names.** Clusters whose titles are all block or error pages are named `Domain Blocked` or `Error 403` and colored grey.
3. **Candidate phrases.**
   - 1–4-grams drawn from title chunks, split on `| • · — – :`.
   - Prepositional inversion (e.g. "X for Y" becomes "Y X").
   - Cross-tab phrase frequency.
   - Synthesised concepts from hard-coded heuristics (music/ambience, Mac software, AI models, shopping categories, …).
4. **Scoring.** Candidates are scored on coverage, document frequency, centroid alignment and a medoid bonus. Boilerplate and platform-only phrases are penalised.
5. **Fallbacks** when no phrase is shared: the medoid tab's best phrase, then the brand name, then the host label, then `Saved Collection`.
6. **Post-processing.** Brand prefixes for boilerplate words, and a ` Research` suffix for academic clusters.

> Several heuristics were tuned against the author's own browsing export. Naming quality on other libraries is not separately validated.

---

## 6. Preview dialog (`GroupingPreviewDialog.tsx`)

**Keeping or skipping groups**
- Every group has a **Keep** checkbox, ticked by default. An unticked group stays on screen, dimmed, with "Skipped: these tabs stay where they are", and can be ticked again.
- **Apply Grouping (N groups)** applies only the kept groups, and is disabled when none is kept.

**Editing proposals**
- Rename a group.
- Pick one of 9 colors, or **Dissolve Group**, from the group's menu.
- Exclude a tab. A group left with fewer than 2 tabs is dissolved.
- **Move to** another group, for an ungrouped tab.
- **New Group** from an ungrouped tab, which creates a 1-tab group.
- Search.

**Needs a look**
- Ungrouped tabs with a suggested group (§4, step 5) are listed first, each with **Add to** *group name* and **Move to**. The list updates as groups are edited: a tab whose suggested group was dissolved moves to **Not grouped**.

**Not grouped**
- The other ungrouped tabs, with the note that they stay in the collections they are in now. That is what happens on apply.

**Regrouping**
- **Groups: Broad / Balanced / Focused** regroups the same tabs from the stored embeddings, in the clustering worker. The chosen level is marked with `aria-pressed`; the buttons are disabled while it runs, with a spinner and "Regrouping 45%". Choosing again or closing the dialog stops the run. It does not update the cache.
- **Not grouped** starts collapsed when it holds more than 100 tabs, so the groups stay in view.
- **Re-scan** forces a fresh run.
- Both ask for confirmation if you have made edits (renaming, recolouring, moving or excluding tabs, skipping groups).

**Applying:** `onApply(keptClusters)` receives only the kept groups and resolves to a boolean; the dialog closes only when the apply succeeded.

---

## 7. Applying (`reorganizer.ts`)

`applyReorganization({ originalGroups, proposedGroups })` runs as **one storage-queue operation**, through `updateLibrary(…, { snapshot: true })`:

1. **Conflict check.** Every scanned group must still exist with the same tabs (same URLs and titles, in the same order). If anything changed since the scan, nothing is written and the function returns `{ success: false, conflict: true }`. The dashboard then offers **Re-scan**, which starts again from the scope step.
2. **Plan** (`planReorganization`, pure). Each tab of a proposed group claims one occurrence in the scanned collections: same URL and title, first unclaimed occurrence in library order, so duplicates move one copy at a time.
   - **Dates:** each new group gets the **newest date** of the collections its tabs came from (the same rule as Bundle Small Groups), so Stale Tabs and date sorting keep working.
   - **Leftovers:** every unclaimed tab stays in its collection, which keeps its id, name, date, color and position. A collection left empty is removed.
3. **Snapshot.** A rolling snapshot of the current library is written. With no proposed group nothing is written at all.
4. **New ids.** Every proposed group gets a new id from `generateUniqueGroupId`. Ids supplied by the caller are ignored.
5. **Layout.** The new groups are inserted where the first scanned collection was; the scanned collections that still hold tabs follow in their places. Collections that were not part of the scan are untouched.

**After a successful apply**
- The scan cache is cleared and the dashboard reloads.
- A toast offers **Undo**, which calls `rollbackReorganization(snapshotTimestamp)` (a restore of the pre-apply snapshot).
- The pre-apply library also stays available in Settings → Rolling Backups.

Only the collections chosen in the scope step are passed as `originalGroups`. Nothing else in the library changes, and the archive is never touched.

---

## 8. Scan cache (`scanCache.ts`)

Results are cached in `chrome.storage.local` under `twotab_semantic_scan_cache`.

**What is stored**
- The clusters.
- The ungrouped tabs, and the suggested groups for some of them (`suggestions`).
- Every tab together with its **384-float embedding**, as a JSON number array.

**When it is reused**
- For 24 h, while the fingerprint of all `url:::title` strings is unchanged.
- Only while `version` equals `SCAN_CACHE_VERSION` (3). Version 2 came with the quantised model, so embeddings from the fp32 model are never mixed with new ones; version 3 came with topic grouping, so proposals of the earlier engine are not shown.

**When it is removed**
- When it is read after it has expired.
- After a successful Apply.
- By Clear All Data.
- When the model is removed in Settings.

The code comments describe this persistence accurately.

---

## 9. Consent and revocation

**No consent flag is stored.**
- The ConsentDialog appears whenever the quantised weights (`onnx/model_quantized.onnx`) are not cached, including for users who only have the fp32 weights of an earlier version.

**The dialog**
- States: "~23 MB One-Time Download" from **huggingface.co**, "100% Local & Private", "Works Offline".
- Explains that the model can be removed later.

**Revoking**
- Settings → System & Storage Diagnostics → **Remove Model** deletes the cached model files.
- The next run asks for consent again.

---

## 10. Unused but shipped code

One function is implemented and tested but **not called** in production:

- `computeSimilarityMatrix` (`similarity.ts`)

The unused visualisations (`SemanticConstellation`, `VectorSpectrum`, `CohesionRing`) and their 2-D projection helpers (`projection.ts`) have been removed.

(`rollbackReorganization` is now used by the Undo action.)

---

## 11. Tests

Every semantic suite exercises production code. Clustering and naming tests use deterministic synthetic vectors from `tests/helpers/vectors.ts`, so they run without the real model. `topicEmbedding` adds the shared component real embeddings have (the Latin reference mean), so centring behaves as it does on real data.

| Suite | What it covers |
|---|---|
| `src/lib/semantic/clustering.test.ts` | The topic engine: separation, minimum size, duplicates, low-information tabs, suggestions, threshold, determinism, colors, centring per writing system (with the shipped Arabic reference), `detectWritingSystem`, and the nearest-neighbour chain against brute-force average linkage |
| `src/lib/semantic/topicNaming.test.ts` | Keyword extraction, stemming, phrases, site names, second words, spelling |
| `src/lib/semantic/clusteringClient.test.ts` | The worker round trip (the real worker module, with cloning), that only titles and URLs are sent, that the caller's tab objects come back, and the fallback when the worker fails |
| Other `src/lib/semantic/*.test.ts` | Normalisation boundaries (empty, special schemes, long paths, ports, unicode), the phrase-based namer, the provider's error and retry paths, reorganiser conflicts and write failures, scan-cache expiry and suggestions |
| `src/workers/embedding.worker.test.ts` | The embedding worker's INIT / EMBED / DISPOSE protocol, with `@huggingface/transformers` mocked |
| `src/components/semantic/semanticComponents.test.tsx` | The Consent, Progress and Preview dialogs: rename, colour, exclude, dissolve, keep or skip, Needs a look, Broad / Balanced / Focused, apply payload, double-apply guard |
| `src/components/semantic/GroupingScopeDialog.test.tsx` | No upper limit, and the note for large selections |
| `src/lib/semantic/scope.test.ts`, `reorganizer.test.ts` | Which names count as automatic; dates, leftovers and duplicate handling of `planReorganization` |
| `src/entrypoints/tabs/App.test.tsx` | The dashboard flow end to end with a fake provider: choosing collections, consent, preview, apply (named collections untouched, leftovers and dates kept), Undo, conflicts and failures |
| `tests/integration/semantic/topic_quality.test.ts` | Production `clusterTabs` on an invented mixed library: unrelated tabs on one site stay apart, low-information pages are never placed, distinct subjects stay apart, topics across sites group, and the expected names |
| `tests/integration/semantic/privacy_and_ux_guards.test.tsx` | The background never imports semantic code, no model file is committed, and the consent and progress copy stays honest |
| `tests/e2e/extension.e2e.ts` | In real Chrome: the built clustering worker starts from the extension origin and groups tabs |
| `tests/eval/labelled_library_eval.test.ts` | Opt-in: precision, coverage and suggestion accuracy on the labelled sample library with **real** embeddings, at every level (`npm run eval`) |
| `tests/eval/real_world_export_eval.test.ts` | Opt-in: sanity checks and timing on a real export (`npm run eval`) |

See [development.md](development.md#real-world-semantic-evaluation) for how to run them.
