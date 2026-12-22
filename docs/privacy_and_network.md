# Privacy & Network Behaviour

> Describes v1.19.0. Every network call and remote URL in the source was audited.

## Where your data lives

TwoTab stores all user data locally:

- `chrome.storage.local` and `chrome.storage.session`
- `localStorage`
- IndexedDB (the stored AI analysis)
- CacheStorage (the AI model)

It has **no accounts, no sync, no analytics and no telemetry**. It makes **no network requests on its own**: every request listed below starts with an action you take.

---

## 1. Outbound requests

| # | Request | When | What the remote party learns | Code |
|---|---|---|---|---|
| 1 | **Link Health checks**: `HEAD`/`GET` to each saved http(s) URL | Only when you start a scan in Tools → Link Health. The first scan explains what it contacts and asks first (`linkHealthOnlineConfirmed`) | Each site sees a request from your browser, under normal extension `fetch` rules | `src/lib/linkHealth.ts`, `background.ts` |
| 2 | **Connectivity probes**: `https://www.google.com/generate_204`, then `https://1.1.1.1/cdn-cgi/trace` | Only during a Link Health scan (pre-flight, after network-like failures, and every 2 s while offline) | That a check happened, plus your IP address | `linkHealth.ts` (`checkInternetConnectivity`) |
| 3 | **Hugging Face model download**: `https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/…` (~23 MB) | The first use of Intelligent Grouping or Search by meaning, after the consent dialog, which names the host. Repeated only if the model files are missing | Your IP address and user agent. **No tab titles, URLs or embeddings** | Transformers.js inside `src/workers/embedding.worker.ts` |
| 4 | **Wayback Machine**: `https://web.archive.org/web/*/<url>` | Only when you click "Wayback" on a broken link; it opens a normal tab | The URL you asked about | `LinkHealthTool.tsx` |
| 5 | **GitHub** | Only when you click the GitHub card or icon | — | `tabs/App.tsx` |

Saved pages load only when you open or restore them. Dormant placeholders load nothing until you activate them.

### Removed in the audit remediation

These requests no longer happen:

- **Google Fonts**, which was requested on every page open. The UI now uses Inter when it is installed locally, otherwise the system font.
- **Google's S2 favicon service**, which received the domain of every saved tab you viewed. Favicons now come from Chrome's own `chrome-extension://<id>/_favicon/` endpoint (the `favicon` permission). That request never leaves the browser.

---

## 2. Data at rest

The full list of storage keys is in [data_schema.md](data_schema.md).

- **Semantic scan cache** (`twotab_semantic_scan_cache`): every tab's title, URL and **384-dimensional embedding**, kept for at most 24 h.
  - It is deleted when read after expiry, after Apply, by Clear All Data, and when you remove the model.
- **Stored AI analysis** (IndexedDB `twotab-embeddings`): each analysed tab's normalised title and URL text, with its 384-dimensional embedding, so tabs are analysed only once. Embeddings of tabs you no longer have are pruned after each Intelligent Grouping run. It is emptied by Clear All Data and by Remove Model, and deleted on uninstall.
- **Link Health cache**: the status of each checked URL, for 7 days (6 h for transient failures).
- **Recently Closed**: tabs you close in the browser, except internal pages, tabs TwoTab closes after saving them, and incognito tabs. It holds up to your configured limit.
- **Open placeholders** (`twotab_open_placeholders`): the title and URL of each placeholder tab open now, so they can be recovered after an update.
- **`chrome.storage.session` tab cache**: the title and URL of each open tab, while the browser is running. Incognito tabs are left out.
- **Incognito windows** are only reachable if you turn on "Allow in Incognito" for TwoTab in Chrome. Even then, their tabs are never recorded, and Save All Windows leaves them alone. A save you start inside an incognito window does save its tabs.
- **Rolling snapshots**: up to 10 copies of your library.
- **"Clear All Data"** removes:
  - active groups, archived groups and Recently Closed;
  - the Link Health and semantic caches, and the stored AI analysis.

  It keeps preferences, the theme and the snapshots, so the deletion can be undone. To remove everything, uninstall the extension.
- **AI model files** stay in CacheStorage until you click Settings → On-device AI → **Remove Model**, or uninstall.

---

## 3. Permissions and their reach

- **`host_permissions: <all_urls>`** is needed only so Link Health can `fetch()` arbitrary sites from the service worker.
- **No `web_accessible_resources`.** The ONNX Runtime used to be exposed to every website, which let pages detect the extension. It no longer is.
- **No unused permissions.** `sessions` was removed.

---

## 4. Privacy statement (for README, Help and store listings)

> TwoTab keeps your saved tabs on your device. It has no accounts, servers, analytics or telemetry, and never uploads your collections. It only goes online when you ask it to: Link Health contacts the saved websites to check them, and the first use of Intelligent Grouping downloads its AI model from Hugging Face. No tab data is sent in either case.
