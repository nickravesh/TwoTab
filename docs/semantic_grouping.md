# Intelligent Tab Grouping (On-Device Semantic Subsystem)

> Describes the `feat/grouping-phase1` branch: v1.17.0 plus the audit fixes and Phase 1 of the grouping redesign (choose collections, keep dates and leftovers, quantised model).
>
> **Code locations:**
> - `src/lib/semantic/`
> - `src/workers/embedding.worker.ts`
> - `src/components/semantic/`
> - the integration in `src/entrypoints/tabs/App.tsx` (`handleOpenIntelligentGrouping`, `executeIntelligentGrouping`, `handleApplySemanticGrouping`)

Intelligent Grouping groups related tabs from the collections the user chooses into topic-based groups. Tabs that fit no group stay where they were. It uses a sentence-embedding model running locally in a Web Worker, deterministic clustering, and lexical group naming. No tab data is sent anywhere. The only network activity is the one-time model download from huggingface.co (see [privacy_and_network.md](privacy_and_network.md)).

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
      EMB --> CL["clusterTabs()<br/>complete-linkage HAC 0.70"]
      CL --> NM["generateGroupName()"]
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
   - A score below 0.35 marks the tab `isLowInformation`, which sends it straight to "Ungrouped".

---

## 4. Clustering (`clustering.ts`)

`clusterTabs(items, { similarityThreshold: 0.70, minimumGroupSize: 2 })` runs **synchronously on the dashboard's main thread**.

1. **Tiering.** Low-information tabs are set aside as ungrouped.
2. **Deduplication.** Tabs are collapsed by `hash`. Duplicates follow their primary into its cluster.
3. **Complete-linkage agglomerative clustering.**
   - Builds the full cosine matrix. Vectors are already unit-normalised, so the dot product is used.
   - Repeatedly merges the best pair of clusters while their *minimum* pairwise similarity is at least the threshold. Requiring the minimum, not the average, is the anti-chaining guarantee.
4. **Per-cluster checks**, for clusters of at least the minimum size:
   - **Centroid:** compute it.
   - **Name:** generate one.
   - **Purity:** measure mean/min pairwise similarity and domain diversity.
   - **Grab-bag quarantine:** disband the cluster when there is no shared phrase and either it sits on one multi-topic host, spans 2 or more hosts, or has a mean similarity below 0.85. A phrase made only of boilerplate or generic container nouns (such as "model" or "مدل") does not count as shared.
   - **Multi-topic platform pruning:** on a single multi-topic host (YouTube, Reddit, a shop, …), only tabs that contain the phrase the group is named after stay. The others are ungrouped, and the group is disbanded if fewer than the minimum size remain.
   - **Cross-domain cleanup:** prune cross-domain outliers, then split by root domain when the minimum similarity is below 0.85 and there is no cross-domain phrase support.
5. **Second-stage merge** of fragmented clusters whose names match or are compatible. It uses these centroid / cross-mean / cross-min thresholds:

   | Case | Centroid | Cross-mean | Cross-min |
   |---|---|---|---|
   | Identical specific (multi-word, non-generic) names | 0.65 | 0.58 | 0.44 |
   | Different names that share an entity (compatible topics) | 0.68 | 0.58 | 0.44 |
   | Otherwise, including identical single-word or generic names | 0.80 | threshold | 0.60 |

   The 0.44 cross-min was 0.45 with the fp32 model. The 8-bit weights move pairwise similarities by about ±0.015, which pushed one real-world merge just under 0.45; 0.44 restores it and changed no other group in the real-world eval.

6. **Ordering.** Clusters are sorted by size and get IDs of the form `semantic-group-<rank>-<index>`. `coherenceScore` is the mean pairwise similarity.

Cluster similarities are maintained with the **Lance-Williams update for complete linkage**: `sim(a∪b, k) = min(sim(a,k), sim(b,k))`. This gives the same merges, in the same tie order, as recomputing over all member pairs, at O(1) per comparison. On the 1,679-tab real-world corpus it produced identical clusters, and clustering time dropped from 7.3 s to 3.1 s.

The worst case is still O(N³), it runs on the main thread, and there is no cap on the number of tabs (see [known_issues.md](known_issues.md)).

---

## 5. Naming (`naming.ts`)

Naming is deterministic and purely lexical: there is no LLM and no extra embedding calls.

1. **Color.** From the branded-domain table, otherwise `blue`.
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

**Editing proposals**
- Rename a group.
- Pick one of 9 colors.
- Exclude a tab. A group left with fewer than 2 tabs is dissolved.
- Dissolve a group.
- **Move to** another group, for an ungrouped tab.
- **New Group** from an ungrouped tab, which creates a 1-tab group.
- Search.

**Re-clustering**
- **Granularity** offers Broad (0.64), Balanced (0.70) and Focused (0.76). It re-clusters in memory from the stored embeddings and does not update the cache.
- **Re-scan** forces a fresh run.
- Both ask for confirmation if you have made edits.
- Each group shows a "% Cohesion" badge, the coherence score.

**Tabs that fit no group** are listed under **Not grouped**, with the note that they stay in the collections they are in now. That is what happens on apply.

**Applying:** `onApply(editedClusters)` receives only the groups and resolves to a boolean; the dialog closes only when the apply succeeded. Apply is disabled while there is no group.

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
- The ungrouped tabs.
- Every tab together with its **384-float embedding**, as a JSON number array.

**When it is reused**
- For 24 h, while the fingerprint of all `url:::title` strings is unchanged.
- Only while `version` equals `SCAN_CACHE_VERSION` (2). The version was bumped when the model switched to quantised weights, so embeddings from the fp32 model are never mixed with new ones.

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

Every semantic suite exercises production code. Clustering and naming tests use deterministic synthetic vectors from `tests/helpers/vectors.ts`, so they run without the real model.

| Suite | What it covers |
|---|---|
| `src/lib/semantic/*.test.ts` | Unit tests per module, including normalisation boundaries (empty, special schemes, long paths, ports, unicode), the second-stage merge and outlier pruning, the provider's error and retry paths, reorganiser conflicts and write failures, and scan-cache expiry |
| `src/workers/embedding.worker.test.ts` | The worker's INIT / EMBED / DISPOSE protocol, with `@huggingface/transformers` mocked |
| `src/components/semantic/semanticComponents.test.tsx` | The Consent, Progress and Preview dialogs: rename, colour, exclude, granularity, apply payload, double-apply guard |
| `src/lib/semantic/scope.test.ts`, `reorganizer.test.ts` | Which names count as automatic; dates, leftovers and duplicate handling of `planReorganization` |
| `src/entrypoints/tabs/App.test.tsx` | The dashboard flow end to end with a fake provider: choosing collections, consent, preview, apply (named collections untouched, leftovers and dates kept), Undo, conflicts and failures |
| `tests/integration/semantic/clustering_quality.test.ts` | Production `clusterTabs` on hand-built real-world cases: what must group, what must stay apart, and the expected names |
| `tests/integration/semantic/corpus_runner.test.ts` | Production `clusterTabs` on an inline ~40-tab corpus. Set `TWOTAB_TEST_VERBOSE=1` to print the grouping |
| `tests/integration/semantic/privacy_and_ux_guards.test.tsx` | The background never imports semantic code, no model file is committed, and the consent and progress copy stays honest |
| `tests/eval/real_world_export_eval.test.ts` | Opt-in evaluation with **real** embeddings on a real export (`npm run eval`) |

See [development.md](development.md#real-world-semantic-evaluation) for how to run it.
