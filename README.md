<div align="center">

  <img src="public/icons/logo.svg" alt="TwoTab Logo" width="96" height="96" />

  # TwoTab

  **A privacy-first, ultra-lightweight tab manager and OneTab alternative for modern Chromium browsers.**

  [![Version](https://img.shields.io/badge/version-1.18.0-blue.svg)](package.json)
  [![Manifest V3](https://img.shields.io/badge/manifest-v3-success.svg)](wxt.config.ts)
  [![WXT + React](https://img.shields.io/badge/built%20with-WXT%20%2B%20React%2019-61dafb.svg)](https://wxt.dev)
  [![TypeScript](https://img.shields.io/badge/TypeScript-7.0-blue.svg)](tsconfig.json)
  [![Tests](https://img.shields.io/badge/tests-1044%20passed-brightgreen.svg)](vitest.config.ts)
  [![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
  [![Privacy](https://img.shields.io/badge/privacy-local--first-orange.svg)](#-privacy--offline-guarantee)

</div>

---

## 📖 Overview

**TwoTab** is a high-performance, open-source Google Chrome extension designed to replace legacy tab hoarders. It turns sprawling windows of open tabs into structured, searchable collections, freeing the memory those tabs used. It also gives you tools to inspect, organize, verify and export your tabs.

TwoTab is built on modern web standards with **Manifest V3**, **WXT**, **React 19**, **TypeScript**, **Tailwind CSS**, and **shadcn/ui (Radix primitives)**.

---

## ✨ Key Features

### ⚡ Capture & Dormant Restoration
- **Save Window / Save All Windows / Save Active Tab** from the popup, the dashboard, global keyboard shortcuts (**off by default**, with keys you choose; no key is reserved until then), or the right-click **TwoTab** menu (Save Tab, Save Selected Tabs, Save Link, Save Current Window, Open Dashboard).
- Only the tabs that were saved are closed. **Protect Pinned Tabs** (on by default) keeps pinned tabs open, and internal pages are left alone.
- **Dormant restores:** collections with more than 10 tabs (configurable) reopen as lightweight placeholder pages. Each one loads its real URL only when you switch to it.

### 🗂️ Dashboard & Inspector Workspace
- Collapsible sidebar with a compact icon rail.
- Comfortable, Compact and List densities, with a virtualized grid.
- Search, a multi-select color filter (9 tags + Untagged) and 7 sort modes.
- **Inspector** (an accessible dialog with a FLIP morph from the card):
  - domain filter pills;
  - drag-and-drop or <kbd>Alt</kbd>+<kbd>↑/↓</kbd> reordering;
  - multi-select with Open / Extract / Copy / Delete, and a 6-second undo;
  - add link and Markdown copy;
  - **Restore as native Chrome Tab Group**.
- Everything works the same on archived groups.
- **Archive** and **Recently Closed** views. Recently Closed tracks tabs you close in the browser, up to a configurable limit.

### 🧰 Tools Hub
- **Link Health:** a background scan, started by you, sorts every saved URL into Healthy, Redirected, Protected (sign-in or rate-limited), Broken or Unreachable.
  - Rate-limited per host, and pauses automatically while you are offline.
  - Batch actions: Update, Quarantine (to the Archive) and Purge, plus a Wayback lookup.
- **Duplicates:** detects exact, tracking-stripped and same-title duplicates.
  - Keep the first-saved, most-recent or largest-group copy. Clean acts only on what is shown.
  - Merge groups that overlap by 70% or more.
- **Domain Sorter:** clusters tabs by site (hosting platforms such as github.io are kept separate).
  - Consolidate (move or copy), delete by site, or auto-organize the whole library.
- **Stale Tabs:** review groups older than 30 / 90 / 180 / 365 days, then archive, delete, bundle or export them.
- Every tool action works on fresh data and takes a rolling snapshot first.

### 🧠 Intelligent Grouping (on-device AI)
- Groups saved tabs by topic using `Xenova/all-MiniLM-L6-v2` embeddings, computed locally in a Web Worker with WebAssembly.
- Finds broad topics with deterministic clustering (in a second worker) and names them after their distinctive keywords, or after a general topic when no keyword stands out.
- You choose which collections to organise; named collections are left alone by default, and tabs that fit no group stay where they are.
- An editable preview comes before anything is applied: keep or skip each group, choose Broad, Balanced or Focused groups, and review the tabs that **need a look** (those that might belong to a group).
- A snapshot is taken first, and Undo is offered afterwards. TwoTab refuses to apply if your tabs changed since the scan.
- **Sort new tabs:** after you save windows, suggests which of your named collections their tabs belong in. You review every move, and can undo it.
- **Search by meaning:** the search box can also find related tabs that share no words with your search.
- The ~23 MB model (8-bit) is downloaded once from Hugging Face after you consent. Each tab is analysed once and the result kept on your device. Tab data never leaves the device.

### 📦 Import, Export & Backups
- **Export:** JSON (full fidelity), Markdown, HTML bookmarks, CSV and OneTab text. Download a file or copy to the clipboard.
- **Import:** all five formats round-trip (including TwoTab's own HTML and CSV), as well as OneTab and plain URL lists.
  - **Merge** adds to your library.
  - **Replace** asks first and takes a snapshot.
- **Rolling snapshots:** taken every 6 hours and before every bulk change. The 10 most recent are kept, and you can restore any of them from Settings.

### 🎨 Themes & Appearance
- **9 themes:**
  - *Dark:* macOS Midnight, Raycast Obsidian, Nordic Aurora, Cyber Ocean, Sunset Charcoal
  - *Light:* macOS Studio, Warm Linen, Glacial Mist, Porcelain Rosé
  - Plus a System option
- Circular view-transition ripple when switching themes. It respects reduced motion.
- Also available: OLED black, UI scale, ambient glow, favicon style and film grain.

### 🛡️ Privacy
- Your library is stored only in your browser (`chrome.storage.local`). There are no accounts, servers, analytics or telemetry.
- TwoTab goes online only when you ask it to:
  - Link Health contacts the saved websites;
  - the first use of an AI feature downloads the AI model from Hugging Face.

  No tab data is sent in either case. Favicons come from Chrome itself, and no web fonts are loaded.
- Details: [docs/privacy_and_network.md](docs/privacy_and_network.md).

---

## ⌨️ Keyboard Shortcuts

| Shortcut (Mac) | Shortcut (Windows/Linux) | Where | Action |
| :--- | :--- | :--- | :--- |
| Your choice | Your choice | Anywhere in Chrome | Save the current window (off by default) |
| Your choice | Your choice | Anywhere in Chrome | Save all windows (off by default) |
| Your choice | Your choice | Anywhere in Chrome | Save the active tab (off by default) |
| <kbd>⌘</kbd> + <kbd>B</kbd> or <kbd>⌘</kbd> + <kbd>\\</kbd> | <kbd>Ctrl</kbd> + <kbd>B</kbd> or <kbd>Ctrl</kbd> + <kbd>\\</kbd> | Dashboard | Toggle sidebar |
| <kbd>⌘</kbd> + <kbd>K</kbd> | <kbd>Ctrl</kbd> + <kbd>K</kbd> | Dashboard | Focus search |
| <kbd>⌘</kbd> + <kbd>F</kbd> | <kbd>Ctrl</kbd> + <kbd>F</kbd> | Inspector | Filter tabs in the group |
| <kbd>⌘</kbd> + <kbd>Z</kbd> | <kbd>Ctrl</kbd> + <kbd>Z</kbd> | Inspector | Undo the last delete / extract (6 s window) |
| <kbd>⌥</kbd> + <kbd>↑</kbd>/<kbd>↓</kbd> | <kbd>Alt</kbd> + <kbd>↑</kbd>/<kbd>↓</kbd> | Inspector | Move the focused tab |
| <kbd>↑</kbd> <kbd>↓</kbd> · <kbd>Space</kbd> · <kbd>Enter</kbd> · <kbd>Delete</kbd> · <kbd>Esc</kbd> | same | Inspector | Move focus · select · open · delete · close |

The three save shortcuts are Chrome extension commands with **no default keys**, so TwoTab reserves nothing and websites, Chrome and other extensions keep every key. They close tabs, so they are also **off by default**. To use them, turn on **Settings → Tab Workflow & Restoration Rules → Keyboard Shortcuts**, then choose keys with **Choose keys…** (Chrome only lets you set extension keys at `chrome://extensions/shortcuts`).

---

## 🏗️ Project Architecture

```text
TwoTab/
├── docs/                       # Verified technical documentation (start at docs/README.md)
├── public/
│   ├── icons/                  # Extension icons and logo
│   ├── ort/                    # Bundled ONNX Runtime Web (WASM) for on-device AI
│   └── theme-init.js           # Pre-paint theme bootstrap (external: MV3 CSP)
├── src/
│   ├── assets/tailwind.css     # Design tokens (9 themes), utilities, view-transition CSS
│   ├── components/
│   │   ├── ui/                 # shadcn/ui primitives (Radix)
│   │   ├── TabGroupInspectorModal.tsx
│   │   ├── tools/              # Tools hub: Link Health, Duplicates, Domain Sorter, Stale Tabs
│   │   ├── semantic/           # Intelligent Grouping dialogs
│   │   └── help/               # Help Center view and content
│   ├── entrypoints/
│   │   ├── background.ts       # Service worker: saving, context menus, backups, link scanner
│   │   ├── popup/              # Toolbar popup (React 19)
│   │   ├── tabs/               # Full-page dashboard (tabs.html)
│   │   └── dormant/            # Lazy-restore placeholder page
│   ├── hooks/useTheme.ts       # Theme state + circular ripple transition
│   ├── lib/                    # Storage engine, tool engines, theme registry
│   │   └── semantic/           # Normalisation, embeddings, clustering, naming, reorganiser
│   └── workers/                # Transformers.js embedding worker
├── tests/                      # Helpers, setup, semantic integration, Playwright e2e, opt-in eval
├── package.json
├── vitest.config.ts            # Vitest + happy-dom (40 files / 1044 tests)
├── playwright.config.ts        # Browser tests of the built extension (npm run test:e2e)
└── wxt.config.ts               # WXT config and Manifest V3 definition
```

---

## 🚀 Getting Started

### Prerequisites
- **Node.js**: v18.0.0 or higher (v20+ recommended)
- **npm**: v9.0.0 or higher

### Installation & Development

1. **Clone the repository:**
   ```bash
   git clone https://github.com/nickravesh/TwoTab.git
   cd TwoTab
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Start the development server with live reload:**
   ```bash
   npm run dev
   ```
   WXT will compile the extension in development mode with Hot Module Replacement (HMR).

4. **Build for production:**
   ```bash
   npm run build
   ```
   This generates the optimized, production-ready extension in `.output/chrome-mv3`.

---

## 🔌 Loading in Google Chrome / Chromium

1. Open Google Chrome (or any Chromium browser: Brave, Edge, Opera, Vivaldi).
2. Navigate to `chrome://extensions/`.
3. Enable **Developer mode** via the toggle switch in the top-right corner.
4. Click **Load unpacked** in the top-left corner.
5. Select the **`.output/chrome-mv3`** directory generated inside the `TwoTab` folder.

> [!NOTE]
> Do not select the repository root folder. Chrome requires the compiled directory containing the generated `manifest.json` located at `.output/chrome-mv3`.

---

## 🧪 Testing & Quality Assurance

TwoTab maintains a comprehensive testing and static verification pipeline:

```bash
# Run TypeScript semantic typecheck + all Vitest unit and DOM smoke tests
npm test

# Run TypeScript semantic check only
npm run typecheck

# Test suite with a coverage summary (HTML report in coverage/)
npm run test:coverage

# Browser tests: build, then load the extension in Playwright's Chromium
# (first time: npx playwright install chromium)
npm run test:e2e

# Opt-in real-data evaluation of Intelligent Grouping (needs a local export)
npm run eval

# Package the extension into a zip archive for distribution
npm run zip
```

---

## 📚 Detailed Documentation

Start at the [documentation index](docs/README.md):
- 🏛️ [Architecture](docs/architecture.md): runtime contexts, messaging, storage engine, build output.
- 💾 [Data Schema](docs/data_schema.md): every storage key, type, default, and import/export format.
- 🌟 [Features & User Guide](docs/features.md): what every screen and button does.
- 🧰 [Tools Hub](docs/tools.md): Link Health, Duplicates, Domain Sorter, Stale Tabs internals.
- 🧠 [Intelligent Grouping](docs/semantic_grouping.md): the on-device AI pipeline.
- 🎨 [Design System](docs/design_system.md): themes, tokens, ripple transition, UI primitives.
- 🛡️ [Privacy & Network](docs/privacy_and_network.md): every outbound request and sensitive stored data.
- 🛠️ [Development](docs/development.md): setup, testing, CI and releases.
- 📋 [Known Issues](docs/known_issues.md): verified bugs and code/doc discrepancies.

---

## 📄 License

This project is licensed under the terms of the **GNU General Public License v3.0** ([GPL-3.0](LICENSE)).
