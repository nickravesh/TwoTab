# Privacy & Network Behaviour

> Verified against **v1.17.0** (commit `e9a416c`) by searching the source for every network call and remote URL.

TwoTab stores all user data locally:

- `chrome.storage.local` and `chrome.storage.session`
- `localStorage`
- CacheStorage

It has **no accounts, no sync, no analytics, and no telemetry code**.

It is **not** true, however, that TwoTab makes zero network requests. The README, the Help Center and some UI copy have said so. This page lists every outbound request so the privacy story can be stated accurately.

---

## 1. Outbound requests

| # | Request | When | What the remote party learns | Code |
|---|---|---|---|---|
| 1 | **Google Fonts**: `https://fonts.googleapis.com/css2?family=Inter…` and the font files | Every time the popup or dashboard opens, until the browser caches it | Your IP and user agent, and that TwoTab is in use. **No tab data** | `src/assets/tailwind.css` line 1 |
| 2 | **Google S2 favicon service**: `https://www.google.com/s2/favicons?domain=<domain>&sz=16\|32` | Whenever a card, an Inspector row, the Domain Sorter or a popup preview renders a saved tab, unless Favicon Style is set to *Hidden* | **The domain of every saved tab you view**, linked to your IP | `tabs/App.tsx`, `TabGroupInspectorModal.tsx`, `popup/App.tsx`, `domainOrganizer.ts`. `dormant/main.ts` uses it only as a fallback |
| 3 | **Link Health checks**: `HEAD`/`GET` to each saved http(s) URL | Only when you start a scan in Tools → Link Health | Each site sees a request from your browser, with your cookies under normal extension-fetch rules | `src/lib/linkHealth.ts`, `background.ts` |
| 4 | **Connectivity probes**: `https://www.google.com/generate_204`, then `https://1.1.1.1/cdn-cgi/trace` | Before each scan, after network-like failures, and every 2 s while waiting for the network | That a check is happening, plus your IP | `linkHealth.ts` (`checkInternetConnectivity`) |
| 5 | **Hugging Face model download**: `https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/…` (~90 MB) | The first Intelligent Grouping run, after the consent dialog, and any time the model files are missing from CacheStorage | IP and user agent. **No tab titles, URLs or embeddings are sent** | Transformers.js inside `src/workers/embedding.worker.ts` |
| 6 | **Wayback Machine**: `https://web.archive.org/web/*/<url>` | Only when you click "Wayback" on a broken link; opens a normal tab | The URL you asked about | `LinkHealthTool.tsx` |
| 7 | GitHub link | Only when you click the GitHub card or icon | — | `tabs/App.tsx` |

Saved pages themselves are loaded only when you open or restore them. Dormant placeholders load nothing until you activate them.

---

## 2. Data at rest

The full key list is in [data_schema.md](data_schema.md). Items that are privacy-relevant:

- **Semantic scan cache** (`twotab_semantic_scan_cache`) stores every tab's title, URL and **384-dimensional embedding**.
  - It is kept after its 24 h TTL expires, and after "Clear All Data".
  - It is only removed after a successful "Apply".
- **Link Health cache** stores the status of every checked URL for 7 days.
- **Recently Closed** records *every* tab you close in the browser, not only TwoTab tabs, up to the configured limit.
- **`chrome.storage.session` tab cache** holds the title and URL of every open tab while the browser runs.
- **"Clear All Data"** removes only active groups, archived groups and Recently Closed.
  - These survive it: preferences, theme, rolling snapshots (which contain your library), `_emergencyBackup`, the Link Health cache and the semantic scan cache.
  - To remove everything, uninstall the extension.

---

## 3. Permissions and their reach

**`host_permissions: <all_urls>`**
- Needed so Link Health can `fetch()` arbitrary sites from the service worker.
- It also means any future code could reach any site. Keep network calls auditable.

**`web_accessible_resources: ort/*` for `<all_urls>`**
- Exposes the bundled ONNX runtime to every website.
- Any page can probe for it, which makes TwoTab detectable (fingerprinting).
- It is not required for the dashboard's Web Worker.

---

## 4. How to state the privacy promise accurately

Suggested wording for README, Help and store listings:

> TwoTab keeps your saved tabs on your device. It has no accounts, servers, analytics or telemetry. Network requests happen only for:
>
> - favicons, loaded from Google's favicon service (turn off with Favicon Style → Hidden);
> - the Inter web font;
> - Link Health scans that you start;
> - the one-time download of the local AI model from Hugging Face when you first use Intelligent Grouping.
>
> Your tab titles, URLs and AI embeddings are never uploaded.

### Possible hardening

These are not implemented:

- Bundle the Inter font locally.
- Use Chrome's built-in `_favicon` endpoint everywhere (the `favicon` permission is already granted).
- Narrow `web_accessible_resources`.
- Make "Clear All Data" also remove the caches and snapshots, or document clearly that it does not.
