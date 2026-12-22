<div align="center">

<img src="public/icons/logo.svg" width="76" height="76" alt="">

# TwoTab

**Close every tab. Lose nothing.**<br>
A free, open-source tab manager for Chrome that keeps everything on your computer.

<br>

<a href="https://github.com/nickravesh/TwoTab/releases/latest"><picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/download-dark.png"><img src=".github/assets/download-light.png" width="230" alt="Download for Chrome"></picture></a>

[How to install](#install) &nbsp;&nbsp;&nbsp; [Moving from OneTab](#coming-from-onetab) &nbsp;&nbsp;&nbsp; [Privacy](#private-by-design)

</div>

<br>

<p>
<picture>
  <source media="(prefers-color-scheme: dark) and (prefers-reduced-motion: reduce)" srcset=".github/assets/hero-dark.png">
  <source media="(prefers-reduced-motion: reduce)" srcset=".github/assets/hero-light.png">
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/hero-dark.webp">
  <img src=".github/assets/hero-light.webp" alt="A browser window with 32 tabs squeezed into slivers. The TwoTab popup opens, Save Window is clicked, and the tabs fold into a new collection on the TwoTab dashboard. Restore then sends them back to the tab strip.">
</picture>
</p>

When you have more tabs open than you will ever read, click **Save Window**. TwoTab files them into a collection, closes them and gives your browser its memory back. They wait, searchable and in order, until you want them again: one tab, a few, or the whole window.

## Open any collection

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/inspector-dark.png">
  <img src=".github/assets/inspector-light.png" alt="The Inspector open on a collection called Kyoto in April: a filter box, one button per website, and the seven saved tabs with their titles and addresses.">
</picture>
</p>

Every collection opens into a full view of its tabs. Filter them by site or title, drag them into a new order, or select a few to open, copy or move. Removed one by mistake? Undo stays on screen for six seconds. When you are ready, restore the collection in a window or as a Chrome tab group.

## Let it sort itself

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/grouping-dark.png">
  <img src=".github/assets/grouping-light.png" alt="Intelligent Grouping reviewing 32 tabs from two windows. It proposes five groups, including Japan Travel, Rust and Async, and Sourdough, each listing the tabs it would hold.">
</picture>
</p>

A long afternoon of browsing leaves a mess. **Group Intelligently** reads your tabs' titles and addresses and suggests groups by topic. Above, 32 tabs from two windows became *Japan Travel*, *Rust & Async*, *Sourdough*, *Typography & Font* and *Audio Production*. You keep or skip each group, rename it, and place the stragglers yourself. Nothing changes until you apply, and Undo is offered afterwards.

The AI model is small (about 23 MB), downloads once when you agree, and runs inside your browser, so your tabs are never sent anywhere to be analysed. The same model lets search find related tabs that share none of the words you typed.

## Make it yours

<p>
<picture>
  <source media="(prefers-color-scheme: dark) and (prefers-reduced-motion: reduce)" srcset=".github/assets/themes-dark.png">
  <source media="(prefers-reduced-motion: reduce)" srcset=".github/assets/themes-light.png">
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/themes-dark.webp">
  <img src=".github/assets/themes-light.webp" alt="The TwoTab dashboard changing theme several times. Each new theme spreads across the screen as a circle that grows from the theme button.">
</picture>
</p>

Nine themes, five dark and four light, or let TwoTab follow your system. A new theme grows out of the button you clicked as a circle; if your system asks for less motion, it switches at once instead. Settings also has pure black for OLED screens, three interface sizes, a soft background glow and film grain.

## Keep your library healthy

The **Tools** page looks after a library that has grown for years:

- **Link Health** finds saved pages that have moved, need a sign-in or are gone, and can look them up in the Wayback Machine.
- **Duplicates** finds the same page saved twice, even when tracking codes make the addresses differ.
- **Domain Sorter** gathers tabs by site, so you can tidy a whole site at once.
- **Stale Tabs** shows the collections you saved months ago, ready to archive, bundle or export.

Every tool takes a snapshot before it changes anything, and you can restore any of the ten most recent snapshots from Settings.

## Private by design

<img src=".github/assets/privacy.png" align="right" width="300" alt="A food-label style panel titled Privacy Facts. Tab data uploaded: 0 bytes. Accounts, servers, analytics and telemetry, ads and trackers, web fonts and CDNs: 0 each. Stored in this browser, on your device. Online only when you ask.">

TwoTab keeps your saved tabs on your device, in your browser's own storage. It has no accounts, servers, analytics or telemetry, and it never uploads your collections.

It goes online only when you ask it to: Link Health contacts the saved websites to check them, and the first use of Intelligent Grouping downloads its AI model from Hugging Face. No tab data is sent in either case. Site icons come from Chrome itself, and no web fonts are loaded.

Every request TwoTab can make is listed, with the code that makes it, in [Privacy & Network](docs/privacy_and_network.md).

<br clear="right">

## Install

TwoTab is not in the Chrome Web Store yet. Installing it from GitHub takes about a minute:

1. Download **twotab-…-chrome.zip** from the [latest release](https://github.com/nickravesh/TwoTab/releases/latest) and unzip it into a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the unzipped folder.

Then pin TwoTab from the puzzle-piece menu, so Save Window is one click away. It works the same way in other Chromium browsers, such as Edge, Brave, Opera and Vivaldi.

> [!TIP]
> **To update**, unzip the new release over the same folder, then click the reload icon on TwoTab's card in `chrome://extensions`. Your collections stay where they are. Reloading closes TwoTab's own pages, and that includes restored tabs you haven't opened yet; if they are not in a collection any more, TwoTab puts them in a new one. Loading a new version from a different folder installs a second, empty copy instead, and removing an extension deletes its saved tabs, so export a backup from Settings before you ever remove TwoTab.

## Coming from OneTab?

Bring your whole library across. Each OneTab group becomes a TwoTab collection, titles included.

1. In OneTab, open **Export / Import URLs** and copy the text under **Export URLs**.
2. In TwoTab, open **Settings**, then **Import, Export & Backups**.
3. Keep **Merge (Safe)** selected, paste the text into **Paste OneTab / URL List** and click **Parse & Import**.

## Everything else

<details>
<summary><b>Every feature</b></summary>

### Saving and restoring
- **Save Window**, **Save All Windows** and **Save Tab** from the popup, the dashboard, the right-click **TwoTab** menu (which also saves selected tabs or a link), or keyboard shortcuts you choose.
- Chrome tab groups stay together: saving a window makes each one its own collection, with its name and color.
- Only the tabs that were saved are closed. Pinned tabs stay open by default, and browser pages such as `chrome://` are left alone.
- Collections with more than 10 tabs (you can change this) reopen as lightweight placeholders that load each page only when you switch to it.

### Dashboard and Inspector
- A sidebar that folds to an icon rail; Comfortable, Compact and List layouts.
- Search, a color filter (nine tags plus Untagged) and seven sort orders.
- The Inspector filters by site, reorders by drag or <kbd>Alt</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd>, opens, extracts, copies or deletes selected tabs with Undo, adds links, copies as Markdown and restores as a Chrome tab group.
- **Archive** for collections you want out of the way, and **Recently Closed** for tabs you closed in the browser.

### Tools
- **Link Health:** a background scan you start, which sorts saved links into Healthy, Redirected, Protected, Broken and Unreachable. It is polite to each site and pauses while you are offline. Review the list, then update, archive or delete the ones you choose.
- **Duplicates:** exact, tracking-stripped and same-title matches. Keep the first-saved, most recent or largest-collection copy, and merge collections that overlap by 70% or more.
- **Domain Sorter:** tabs clustered by site (hosting platforms such as github.io stay separate). Move, copy or delete by site, or organize the whole library.
- **Stale Tabs:** collections saved more than 30, 90, 180 or 365 days ago, to archive, delete, bundle or export.

### Intelligent Grouping
- Groups by topic with `Xenova/all-MiniLM-L6-v2`, computed in a Web Worker with WebAssembly. Each tab is analysed once and the result kept on your device.
- You choose which collections to organize; named collections are left alone unless you select them, and tabs that fit no group stay where they are.
- An editable preview with Broad, Balanced and Focused grouping, and a **Needs a look** list for tabs that might belong to a group.
- **Sort new tabs** suggests where the tabs of a newly saved window belong among your named collections.
- **Search by meaning** finds related tabs that share no words with your search.

### Import, export and backups
- Export as JSON, Markdown, HTML bookmarks, CSV or OneTab text, to a file or the clipboard.
- Import all five, plus plain URL lists. **Merge** adds to your library; **Replace** asks first and takes a snapshot.
- Snapshots every 6 hours and before every bulk change. The ten most recent are kept.

</details>

<details>
<summary><b>Keyboard shortcuts</b></summary>

| Mac | Windows / Linux | Where | Action |
| :--- | :--- | :--- | :--- |
| Your choice | Your choice | Anywhere in Chrome | Save the current window, all windows or the active tab |
| <kbd>⌘</kbd> <kbd>K</kbd> | <kbd>Ctrl</kbd> <kbd>K</kbd> | Dashboard | Search |
| <kbd>⌘</kbd> <kbd>B</kbd> or <kbd>⌘</kbd> <kbd>\\</kbd> | <kbd>Ctrl</kbd> <kbd>B</kbd> or <kbd>Ctrl</kbd> <kbd>\\</kbd> | Dashboard | Show or hide the sidebar |
| <kbd>⌘</kbd> <kbd>F</kbd> | <kbd>Ctrl</kbd> <kbd>F</kbd> | Inspector | Filter the collection's tabs |
| <kbd>⌘</kbd> <kbd>Z</kbd> | <kbd>Ctrl</kbd> <kbd>Z</kbd> | Dashboard, Tools, Inspector | Undo the last change while its message is shown (10 seconds) |
| <kbd>⌥</kbd> <kbd>↑</kbd> / <kbd>↓</kbd> | <kbd>Alt</kbd> <kbd>↑</kbd> / <kbd>↓</kbd> | Inspector | Move the focused tab |
| <kbd>↑</kbd> <kbd>↓</kbd> <kbd>Space</kbd> <kbd>Enter</kbd> <kbd>Delete</kbd> <kbd>Esc</kbd> | same | Inspector | Move focus, select, open, delete, close |

The save shortcuts close tabs, so they are off until you turn them on in **Settings → Saving & Restoring → Keyboard Shortcuts**. They come with no keys: TwoTab reserves nothing until you pick keys with **Choose keys…**, so websites, Chrome and your other extensions keep every key.

</details>

## Build from source

You need Node.js 18 or later (20 recommended).

```bash
git clone https://github.com/nickravesh/TwoTab.git
cd TwoTab
npm install
npm run build
```

Load the `.output/chrome-mv3` folder with **Load unpacked**, not the repository itself. `npm run dev` rebuilds as you edit, and `npm test` runs the type check and the full test suite. The [documentation](docs/README.md) covers the architecture, storage schema, tools, the grouping pipeline and the design system, and [Development](docs/development.md) covers testing, CI, releases and how the pictures in this README are made.

## License

TwoTab is free software under the [GNU General Public License v3.0](LICENSE).
