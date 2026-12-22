// =============================================================================
// TwoTab Knowledge Center Data Model & Content
// =============================================================================

export type HelpCategoryKey = 
  | 'all'
  | 'getting-started'
  | 'organization'
  | 'power-tools'
  | 'performance'
  | 'privacy-backups'
  | 'faq';

export interface HelpCategory {
  id: HelpCategoryKey;
  label: string;
  shortDescription: string;
  iconName: string;
}

export interface HelpGuide {
  id: string;
  category: HelpCategoryKey;
  title: string;
  badge?: string;
  summary: string;
  whatItDoes: string;
  howItWorks: string;
  whatToExpect: string;
  steps?: string[];
  proTip?: string;
  actionLabel?: string;
  actionTarget?: 'dashboard' | 'archive' | 'closed' | 'tools' | 'settings' | 'help';
  keywords: string[];
}

export interface ShortcutItem {
  id: string;
  category: 'Capture' | 'Navigation' | 'Inspector & Modals';
  action: string;
  macKey: string;
  winKey: string;
  description: string;
}

export interface ContextMenuGuide {
  id: string;
  title: string;
  trigger: string;
  behavior: string;
  benefit: string;
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
  steps?: string[];
  category: HelpCategoryKey;
  keywords: string[];
}

// -----------------------------------------------------------------------------
// Category Definitions
// -----------------------------------------------------------------------------

export const HELP_CATEGORIES: HelpCategory[] = [
  {
    id: 'all',
    label: 'All Topics',
    shortDescription: 'Browse the complete TwoTab knowledge directory',
    iconName: 'BookOpen',
  },
  {
    id: 'getting-started',
    label: 'Getting Started',
    shortDescription: 'Save tabs and windows in one click, and restore them later',
    iconName: 'Zap',
  },
  {
    id: 'organization',
    label: 'Tab Organization',
    shortDescription: 'Inspector workspace, 9 color tags, 7-mode sorting, and search',
    iconName: 'Sparkles',
  },
  {
    id: 'power-tools',
    label: 'Power Tools Hub',
    shortDescription: 'Link health audit, duplicate cleaner, domain sorter, and stale tabs',
    iconName: 'SlidersHorizontal',
  },
  {
    id: 'performance',
    label: 'Performance & Dormant Tabs',
    shortDescription: 'Zero-bandwidth dormant tabs restoration and memory savings',
    iconName: 'Cpu',
  },
  {
    id: 'privacy-backups',
    label: 'Backups & 100% Privacy',
    shortDescription: 'Local-first offline storage, rolling 6h snapshots, and multi-format exports',
    iconName: 'Lock',
  },
  {
    id: 'faq',
    label: 'Troubleshooting & FAQ',
    shortDescription: 'Common questions, migration guides, and emergency recovery',
    iconName: 'HelpCircle',
  },
];

// -----------------------------------------------------------------------------
// Core Guides & Topic Modules
// -----------------------------------------------------------------------------
// Keep this content in step with the product: when behaviour changes, update
// the guide here and the docs in /docs in the same change.

export const HELP_GUIDES: HelpGuide[] = [
  // Getting Started
  {
    id: 'window-capture-modes',
    category: 'getting-started',
    title: '1-Click Window Capture & Save Modes',
    badge: 'Foundational',
    summary: 'Save the tabs of your window into a dated collection with one click, a right-click menu or, once you set one up, a keyboard shortcut.',
    whatItDoes: 'Moves open tabs into TwoTab and closes them, freeing the memory they used while keeping every title and URL.',
    howItWorks: 'Click "Save Window" in the popup or dashboard, use the right-click TwoTab menu, or press your save shortcut if you have set keyboard shortcuts up. TwoTab saves the eligible tabs and closes exactly those tabs. Internal pages (chrome://, the TwoTab dashboard) and protected pinned tabs are neither saved nor closed.',
    whatToExpect: 'The saved tabs close and a new collection appears at the top of your dashboard with its tab count and save time. If nothing would remain in the window, a New Tab page is opened so the window stays open.',
    steps: [
      'Click the TwoTab icon in the toolbar, or open the dashboard.',
      'Click "Save Window", or open the split arrow for more options:',
      '"Save All Windows": saves every window into its own collection.',
      '"Save Active Tab Only": saves just the tab you are looking at.',
      'Keyboard shortcuts are off by default and TwoTab reserves no keys, because they close tabs. Turn them on in Settings → Tab Workflow & Restoration Rules → Keyboard Shortcuts.',
      'Then choose your keys with "Choose keys…" there, or at chrome://extensions/shortcuts. Chrome only lets you pick extension keys on that page.',
    ],
    proTip: 'Pinned tabs (email, music, chat) are protected by default. Turn this off in Settings → Tab Workflow & Restoration Rules.',
    actionLabel: 'Go to Dashboard',
    actionTarget: 'dashboard',
    keywords: ['save', 'window', 'capture', 'stash', 'shortcut', 'hotkey', 'keyboard', 'popup', 'all windows', 'active tab'],
  },
  {
    id: 'quick-restoration',
    category: 'getting-started',
    title: 'Restoring Saved Tab Collections',
    badge: 'Core Workflow',
    summary: 'Reopen a collection with one click; large collections open as lightweight dormant tabs.',
    whatItDoes: 'Recreates your saved tabs in the browser when you are ready to continue.',
    howItWorks: 'Every card has a "Restore" button. It follows Settings → Tab Workflow & Restoration Rules: open in a new window (default) or the current window, and keep the collection (default) or remove it after restoring. The Inspector also offers "Restore in Current Window", "Restore in New Window" and "Restore as Chrome Tab Group".',
    whatToExpect: 'Your tabs reopen. Collections with more than 10 tabs (configurable) open as dormant placeholders that load only when you switch to them.',
    steps: [
      'Find the collection on your dashboard.',
      'Click "Restore" to reopen all of its tabs.',
      'For more options, open the collection (click its title) and use the Restore menu in the Inspector footer.',
      'Click any tab title inside a card to open just that page.',
      'To remove one tab, hover it (or Tab to it) and click ×. It goes at once; click "Undo" in the message to put it back.',
    ],
    proTip: 'Use middle-click or ⌘+Click (Ctrl+Click) on a tab title to open it in the background without leaving TwoTab.',
    actionLabel: 'View Dashboard',
    actionTarget: 'dashboard',
    keywords: ['restore', 'reopen', 'tabs', 'chrome tab groups', 'open collection', 'middle click', 'new window', 'remove tab', 'undo'],
  },
  {
    id: 'cold-storage-archive',
    category: 'getting-started',
    title: 'Cold Storage Archive',
    badge: 'Declutter',
    summary: 'Move collections you want to keep, but not see every day, out of your dashboard without deleting them.',
    whatItDoes: 'Gives you a second list for reference collections so your daily dashboard stays focused.',
    howItWorks: 'Archiving moves a collection from the dashboard to the Archive in one atomic write. Archived collections can be searched, renamed, edited in the Inspector, restored and unarchived.',
    whatToExpect: 'The collection disappears from the dashboard and appears under "Archive" in the sidebar.',
    steps: [
      'On a dashboard card, click "Archive".',
      'Click "Archive" in the sidebar to see archived collections.',
      'Click "Unarchive" on a card to move it back to the dashboard.',
    ],
    proTip: 'Tools → Stale Tabs can move every collection older than a chosen age to the Archive in one step.',
    actionLabel: 'Explore Cold Archive',
    actionTarget: 'archive',
    keywords: ['archive', 'cold storage', 'unarchive', 'declutter', 'hide', 'vault', 'old tabs'],
  },

  // Tab Organization & Inspector
  {
    id: 'tab-group-inspector',
    category: 'organization',
    title: 'Collection Inspector',
    badge: 'Pro Workspace',
    summary: 'A focused workspace to filter, reorder, select, extract and restore the tabs of one collection.',
    whatItDoes: 'Opens a collection in a large dialog where you can filter by domain, reorder tabs, act on several tabs at once and add links.',
    howItWorks: 'Click a card\'s title, double-click the card, or use its expand button. The Inspector always shows the whole collection, even when the dashboard is filtered by a search.',
    whatToExpect: 'A dialog listing every tab with its favicon and address, domain filter pills, a search box and the restore options.',
    steps: [
      'Domain pills: click a website to show only its tabs; click again to show all.',
      'Select: tick tabs (Shift+click selects a range of the tabs shown), then Open, Extract, Copy or Delete them.',
      'Extract: moves the selected tabs into a new collection named "<collection> (Extract)".',
      'Reorder: drag a tab by its handle, or focus a row and press Alt+↑ / Alt+↓.',
      'Add Link: type or paste an address in the header to add it to the collection.',
      'Export: copy the collection as Markdown or as a "URL | Title" text list.',
      'Undo: deletes and extracts can be undone for 10 seconds (⌘Z / Ctrl+Z), even after closing the Inspector.',
    ],
    proTip: 'Keyboard: ⌘F filters, ↑/↓ move, Space selects, Enter opens, Delete removes, Esc closes.',
    actionLabel: 'Open Dashboard',
    actionTarget: 'dashboard',
    keywords: ['inspector', 'tab group inspector', 'modal', 'reorder', 'drag', 'batch', 'extract', 'domain chips', 'add link', 'undo', 'export'],
  },
  {
    id: 'color-tags-and-sorting',
    category: 'organization',
    title: 'Color Tags & 7-Mode Sorting Suite',
    badge: 'Organization',
    summary: 'Tag collections with one of 9 colors, filter by tags and sort your library 7 ways.',
    whatItDoes: 'Adds visual structure to your library and helps you find collections quickly.',
    howItWorks: 'Open a collection in the Inspector and click the color dot next to its name to choose Slate, Blue, Purple, Pink, Red, Orange, Amber, Emerald or Cyan (click the current color to clear it). Use the color filter in the top bar to show one or more tags, and the sort menu to order collections.',
    whatToExpect: 'Cards show a color dot; filtering hides collections without the selected tags.',
    steps: [
      'Assign a color: open the Inspector and click the color dot beside the title.',
      'Rename: click the pencil on a card (Enter saves, Esc cancels), or click the title in the Inspector.',
      'Filter: open the color filter in the top bar and tick one or more colors ("Clear all" resets).',
      'Sort: Newest First, Oldest First, Most Tabs, Fewest Tabs, Name (A → Z), Name (Z → A) or Color Tag.',
      'Search: matches tab titles, addresses and collection names.',
    ],
    proTip: 'Color tags carry over when you restore a collection as a native Chrome tab group.',
    actionLabel: 'Go to Dashboard',
    actionTarget: 'dashboard',
    keywords: ['tags', 'colors', 'sorting', 'filter', 'rename', 'slate', 'emerald', 'blue', 'search'],
  },
  {
    id: 'intelligent-tab-grouping',
    category: 'organization',
    title: 'Intelligent Tab Grouping (Local AI)',
    badge: 'Local AI',
    summary: 'Group related tabs from the collections you choose by topic, with an AI model that runs on your device.',
    whatItDoes: 'Groups related tabs together by meaning (titles, sites and paths), even across different websites.',
    howItWorks: 'A small AI model reads each tab\'s title and address on your device and works out what it is about. Tabs on the same topic (at least 3 per topic) are put together. This runs in the background, so the page stays responsive. The model (~23 MB) is downloaded once from huggingface.co after you agree; your tab titles and URLs are never sent anywhere.',
    whatToExpect: 'A preview of the proposed groups. Each group has a checkbox: untick the ones you do not want, and rename, recolor or adjust the rest. "Needs a look" lists tabs that might belong to a group, each with "Add to" that group. Nothing changes until you click Apply. Applying adds the groups you kept; every other tab stays in the collection it was in, and every new group keeps the date of the collections its tabs came from. Collections you did not choose, and the Archive, are not touched. Large selections can take several minutes: progress and an estimate of the time left are shown, and you can cancel at any time.',
    steps: [
      'Click "Group Intelligently" in the dashboard toolbar.',
      'Choose the collections to organize. Unnamed collections (saved windows and imports) are selected; collections you named are left alone unless you select them.',
      'On first use, agree to the one-time model download.',
      'Review the proposal: untick groups you do not want, rename or recolor groups, exclude tabs, and add the tabs under "Needs a look" that fit. Choose Broad for fewer, wider groups or Focused for more, narrower ones.',
      'Click "Apply Grouping", or Cancel to discard. Use "Undo" in the confirmation toast to go back.',
    ],
    proTip: 'A snapshot is saved before applying. If your tabs changed since the scan, TwoTab asks you to re-scan instead of overwriting them. Each tab is analysed once and the result kept on this device, so later runs are faster. You can remove the downloaded model, and the stored analysis, in Settings → System & Storage Diagnostics.',
    actionLabel: 'Go to Dashboard',
    actionTarget: 'dashboard',
    keywords: ['ai', 'group', 'intelligent', 'group intelligently', 'semantic', 'embedding', 'minilm', 'clustering', 'local', 'private', 'topics', 'needs a look', 'broad', 'focused', 'skip'],
  },
  {
    id: 'sort-new-tabs',
    category: 'organization',
    title: 'Sorting New Tabs (Local AI)',
    badge: 'Local AI',
    summary: 'After you save windows, TwoTab suggests which of your named collections their tabs belong in.',
    whatItDoes: 'Finds tabs in newly saved windows that fit one of the collections you named, and offers to move them there.',
    howItWorks: 'Each new tab is compared with the tabs already in each named collection, using the same on-device model as Intelligent Grouping. A tab is suggested only for a collection it clearly fits. The offer appears only once the model is on your device; it is never downloaded for this.',
    whatToExpect: 'A note above your collections: "You saved N tabs since you last sorted." "Sort new tabs" lists the suggested moves by collection, with where each tab is now. Every move is ticked; untick the ones you do not want. Tabs that fit nowhere stay where they are.',
    steps: [
      'Save one or more windows.',
      'On the dashboard, click "Sort new tabs".',
      'Review the moves and untick any you do not want.',
      'Click "Move", or "Not now" to hide the offer until you save again.',
    ],
    proTip: 'A snapshot is saved before moving, and the confirmation toast offers "Undo". Turn the offer off in Settings → On-device AI → "Offer to sort new tabs".',
    actionLabel: 'Go to Dashboard',
    actionTarget: 'dashboard',
    keywords: ['ai', 'sort', 'sort new tabs', 'new tabs', 'suggest', 'move', 'named collections', 'not now'],
  },
  {
    id: 'search-by-meaning',
    category: 'organization',
    title: 'Search by Meaning (Local AI)',
    badge: 'Local AI',
    summary: 'Find saved tabs related to what you type, even when they use other words.',
    whatItDoes: 'Adds tabs that match the meaning of your search to the usual word matches: "stargazing" also finds a telescope buying guide.',
    howItWorks: 'Your search and every saved tab are compared with the same on-device model as Intelligent Grouping. Your tabs and searches are never sent anywhere. The first time, your saved tabs are analysed once; after that only new tabs are.',
    whatToExpect: 'Collections with the closest matches come first. Word matches are always included. While your tabs are being analysed, a status line shows progress and word search keeps working.',
    steps: [
      'Click the sparkles button in the search box (dashboard or Archive).',
      'On first use, agree to the one-time model download.',
      'Type what you are looking for.',
      'Click the sparkles button again to turn it off.',
    ],
    proTip: 'Describe the subject rather than exact words: "saving for retirement" finds pension and index-fund pages.',
    actionLabel: 'Go to Dashboard',
    actionTarget: 'dashboard',
    keywords: ['ai', 'search', 'search by meaning', 'semantic search', 'related', 'similar', 'find', 'sparkles'],
  },
  {
    id: 'recently-closed-tracker',
    category: 'organization',
    title: 'Live "Recently Closed" Tab Tracker',
    badge: 'Safety Net',
    summary: 'A history of tabs you closed in the browser, so an accidental close is one click away from undo.',
    whatItDoes: 'Records every tab you close in Chrome (except internal pages and tabs TwoTab closes when saving them).',
    howItWorks: 'TwoTab listens for closed tabs and keeps the newest entries up to your limit (10 to 500, default 50).',
    whatToExpect: 'Under "Recently Closed" in the sidebar you see closed tabs with their time and a search box.',
    steps: [
      'Click "Recently Closed" in the sidebar.',
      'Search by title or address.',
      'Click "Reopen Tab" to open it again (it is removed from the list).',
      'Click "Clear History" to empty the list (you are asked to confirm).',
    ],
    proTip: 'Change how many closed tabs are remembered in Settings → Tab Workflow & Restoration Rules → Recently Closed Retention Limit.',
    actionLabel: 'View Recently Closed',
    actionTarget: 'closed',
    keywords: ['recently closed', 'undo', 'closed tabs', 'history', 'reopen', 'accidental close'],
  },

  // Power Tools Hub
  {
    id: 'link-health-inspector',
    category: 'power-tools',
    title: 'Link Health',
    badge: 'Power Tool',
    summary: 'Checks the links in your active collections for dead pages (404/410), redirects, sign-in walls and unreachable sites.',
    whatItDoes: 'Finds broken links before you need them and helps you update or remove them.',
    howItWorks: 'Click "Scan Library". The first time, TwoTab explains what it contacts and asks before going online. It then asks each saved website whether the page still exists, at most 2 requests at a time per site, without cookies or sign-ins. Those sites see your IP address, and google.com or 1.1.1.1 is contacted to test your connection. Results are Healthy, Redirected, Protected (sign-in required or rate limited), Broken (404/410) or Unreachable. This is the one feature that contacts the saved websites.',
    whatToExpect: 'Live progress and a filterable list of results. Results are cached for 7 days (timeouts and rate limits for 6 hours). Scanning pauses automatically while you are offline.',
    steps: [
      'Open Tools → Link Health and click "Scan Library". After a scan, "Re-scan All" checks every link again; current results stay visible until each link is rechecked.',
      '"Review N Redirects": lists each old and new address. Untick any you want to keep, then update the rest. Links that now lead to another site or to a homepage start unticked.',
      '"Wayback": opens the Internet Archive for a broken link.',
      '"Review N Broken Links": tick the ones to move to a collection in your Archive, or to delete. Pages that may only need a sign-in, such as private GitHub pages, start unticked.',
      'To remove a single link, click × on its row.',
    ],
    proTip: 'Every action offers "Undo" for 10 seconds, and batch actions save a snapshot first.',
    actionLabel: 'Launch Link Health Tool',
    actionTarget: 'tools',
    keywords: ['link health', 'dead links', '404', 'broken links', 'redirects', 'wayback machine', 'audit', 'scanner'],
  },
  {
    id: 'duplicate-cleaner',
    category: 'power-tools',
    title: 'Duplicates',
    badge: 'Power Tool',
    summary: 'Finds tabs you saved more than once, including copies that differ only by tracking parameters, and collections that overlap.',
    whatItDoes: 'Removes redundant copies while keeping the one you prefer.',
    howItWorks: 'Matches exact URLs, then "cleaned" URLs (tracking parameters such as utm_source or fbclid, in-page anchors and trailing slashes removed), then pages with the same title on the same site. "Similar Collections" lists collections that share 70% or more of their pages.',
    whatToExpect: 'Each duplicated page shows its copies marked KEEP or WILL REMOVE according to the rule you choose.',
    steps: [
      'Open Tools → Duplicates.',
      'Pick a keep rule: First Saved, Most Recently Saved, or In Largest Collection.',
      'Use the filters (Exact URLs, Cleaned Links, Similar Titles) or search to narrow the list.',
      'Click "Clean" to remove the shown copies, or act on single copies (each single removal can be undone from the message that appears). Same-title matches are only cleaned when "Similar Titles" is selected.',
      'In "Similar Collections", merge overlapping collections (you can swap the direction).',
    ],
    proTip: 'App routes such as Gmail threads ("#inbox/...") are kept apart, so different pages are not treated as duplicates.',
    actionLabel: 'Launch Duplicate Cleaner',
    actionTarget: 'tools',
    keywords: ['duplicates', 'duplicate cleaner', 'mirror', 'tracking parameters', 'utm', 'clean urls', 'deduplication', 'merge'],
  },
  {
    id: 'domain-sorter',
    category: 'power-tools',
    title: 'Domain Sorter',
    badge: 'Power Tool',
    summary: 'Shows which websites your tabs come from and gathers a site\'s tabs into one collection.',
    whatItDoes: 'Solves the "scattered tabs" problem, where pages from one site are spread across many collections.',
    howItWorks: 'Groups tabs by root domain (or by full hostname in Subdomains mode). Hosting platforms such as github.io or vercel.app are treated per site.',
    whatToExpect: 'A list of websites sorted by tab count; expand one to see its tabs and the collections they are in.',
    steps: [
      'Open Tools → Domain Sorter.',
      'Filter (Scattered, Already Organized, High Volume), search, or switch between Root Domains and Subdomains.',
      'Consolidate: move or copy a site\'s tabs into a new or existing collection.',
      'Delete a site\'s tabs, or remove single tabs (click "Undo" in the message to bring one back).',
      'Auto-Organize Library rebuilds all active collections by website (names and colors are replaced; ages are kept).',
    ],
    proTip: 'Moving tabs removes collections that end up empty. Every action saves a snapshot first.',
    actionLabel: 'Launch Domain Sorter',
    actionTarget: 'tools',
    keywords: ['domain sorter', 'organizer', 'cluster', 'group by domain', 'hostnames', 'consolidate', 'auto-organize'],
  },
  {
    id: 'stale-tabs-purifier',
    category: 'power-tools',
    title: 'Stale Tabs & Aging Purifier',
    badge: 'Power Tool',
    summary: 'Reviews collections saved more than 30, 90, 180 or 365 days ago so you can archive, bundle or delete them.',
    whatItDoes: 'Helps you declutter a large library without losing reference material.',
    howItWorks: 'A collection\'s age is the time since it was saved. Pick an age; matching collections are listed and selected so you can act on them together.',
    whatToExpect: 'A list of older collections with their age and top websites, plus a before/after summary.',
    steps: [
      'Open Tools → Stale Tabs and choose an age (90 days is recommended).',
      'Untick collections you want to keep, or search to narrow the list.',
      '"Move to Archive" archives the selected collections.',
      '"Bundle Small Collections" merges the selected 1–2 tab collections into one "Cold Storage Archive" collection in your Archive.',
      '"Export" copies the selected collections as Markdown (or downloads a file).',
      'Expand a collection to remove single tabs; click "Undo" in the message to bring one back.',
    ],
    proTip: 'Archiving never deletes anything; you can unarchive at any time from the Archive view.',
    actionLabel: 'Launch Stale Tabs Purifier',
    actionTarget: 'tools',
    keywords: ['stale tabs', 'aging', 'purifier', 'cold storage', 'old', 'dormant', 'bundle', 'archive'],
  },

  // Performance & Dormant Tabs
  {
    id: 'zero-bandwidth-dormant-tabs',
    category: 'performance',
    title: 'Zero-Bandwidth Dormant Tab Restoration',
    badge: 'Performance Engine',
    summary: 'Restore large collections without freezing the browser: tabs load only when you open them.',
    whatItDoes: 'Instead of loading dozens of pages at once, TwoTab opens lightweight placeholder tabs that use almost no memory or bandwidth.',
    howItWorks: 'When a restore has more tabs than your threshold (default 10), tabs open through a small placeholder page that loads the real page as soon as you switch to the tab, click it or type in it. In a new window the first tab loads immediately.',
    whatToExpect: 'Placeholder tabs show the real title and favicon and wake up the moment you use them.',
    steps: [
      'Restore a collection with more than 10 tabs.',
      'Switch to a placeholder tab; it loads its page immediately.',
      'Change the behaviour in Settings → Tab Workflow & Restoration Rules → Dormant Tab Restoration: Large Collections Only (threshold 5, 10, 15 or 20), Always, or Never.',
    ],
    proTip: 'Dormant restore also applies to "Restore as Chrome Tab Group" in the Inspector.',
    actionLabel: 'Configure in Settings',
    actionTarget: 'settings',
    keywords: ['dormant', 'zero-bandwidth', 'lazy load', 'memory', 'ram', 'performance', 'battery', 'threshold'],
  },
  {
    id: 'chrome-tab-groups-integration',
    category: 'performance',
    title: 'Native Chrome Tab Groups Integration',
    badge: 'Native Chrome',
    summary: 'Restore a collection as a titled, colored Chrome tab group in your tab strip.',
    whatItDoes: 'Connects TwoTab collections with Chrome\'s own tab groups.',
    howItWorks: 'TwoTab opens the tabs, groups them with the Chrome tab groups API, and applies the collection\'s name and color. Groups with 20 or more tabs start collapsed.',
    whatToExpect: 'A labeled, colored group appears in your tab strip.',
    steps: [
      'Open a collection in the Inspector (click its title).',
      'Open the Restore menu in the footer.',
      'Choose "Restore as Chrome Tab Group".',
    ],
    proTip: 'Collapse the group in Chrome to keep your tab strip tidy.',
    actionLabel: 'Go to Dashboard',
    actionTarget: 'dashboard',
    keywords: ['chrome tab groups', 'tab groups', 'tab strip', 'native', 'collapse', 'color accent'],
  },

  // Backups, Privacy & Data Portability
  {
    id: 'local-first-privacy',
    category: 'privacy-backups',
    title: 'Local-First Privacy',
    badge: 'Security',
    summary: 'Your library stays in your browser. No accounts, no cloud, no analytics or telemetry.',
    whatItDoes: 'Keeps your saved tabs private to you.',
    howItWorks: 'All data is stored in Chrome\'s local extension storage. Favicons come from Chrome itself. TwoTab only goes online when you ask it to: Link Health scans contact the saved websites, and the first use of Intelligent Grouping downloads the AI model from huggingface.co (no tab data is sent).',
    whatToExpect: 'Fast, offline-capable use with nothing uploaded.',
    steps: [
      'No sign-up or login is needed.',
      'Collections, tags, settings and history stay on this computer.',
      'Export your data at any time from Settings → Multi-Format Data Hub.',
    ],
    proTip: 'Uninstalling the extension removes all of its data from the browser.',
    actionLabel: 'View Privacy Settings',
    actionTarget: 'settings',
    keywords: ['privacy', 'local-first', 'offline', 'security', 'no tracking', 'no cloud', 'chrome.storage.local'],
  },
  {
    id: 'automatic-rolling-backups',
    category: 'privacy-backups',
    title: 'Automatic Rolling Backups & Snapshots',
    badge: 'Data Protection',
    summary: 'Snapshots every 6 hours and before every bulk change let you roll your library back.',
    whatItDoes: 'Protects your collections from mistakes, crashes and unwanted bulk changes.',
    howItWorks: 'A background alarm saves a snapshot of active and archived collections every 6 hours. A snapshot is also saved before imports in Replace mode, Clear All, every Tools action and Intelligent Grouping. The 10 most recent unique snapshots are kept.',
    whatToExpect: 'Silent protection. If something goes wrong, restore an earlier state in one click (the current state is snapshotted first, so a restore can itself be undone).',
    steps: [
      'Go to Settings → Multi-Format Data Hub & Backup → Automated Rolling Backups.',
      'Review the snapshots with their time, collection count and tab count.',
      'Click "Restore" on a snapshot and confirm.',
      'Click "Backup Now" to take a snapshot manually.',
    ],
    proTip: 'Snapshots are skipped when nothing changed, so repeated safety snapshots do not push older history out.',
    actionLabel: 'Manage Backups',
    actionTarget: 'settings',
    keywords: ['backups', 'rolling backups', 'snapshots', 'restore', 'recovery', 'data safety', 'undo'],
  },
  {
    id: 'multi-format-data-hub',
    category: 'privacy-backups',
    title: 'Multi-Format Export & OneTab Migration',
    badge: 'Data Portability',
    summary: 'Export to JSON, Markdown, HTML bookmarks, CSV or OneTab text, and import from any of them.',
    whatItDoes: 'Keeps you in control of your data: move it to other tools, or bring it in from OneTab or a browser.',
    howItWorks: 'Go to Settings → Multi-Format Data Hub & Backup. Choose a format, then download a file or copy it to the clipboard. Exports include active and archived collections.',
    whatToExpect: 'Files that open in note apps, spreadsheets or browsers, and imports that keep collection names where the format has them.',
    steps: [
      'JSON (.json): full-fidelity TwoTab backup (collections, names, colors, dates, archive).',
      'Markdown (.md): headings per collection with clickable links, for Obsidian or Notion.',
      'HTML Bookmarks (.html): import into Chrome, Firefox, Safari or Edge.',
      'CSV (.csv): columns Section, Group Name, Tab Title, URL, Saved Date.',
      'OneTab (.txt): "URL | Title" lines, one blank line between collections.',
      'Import: choose a file or paste text. Merge (default) adds to your library; Replace All asks first, snapshots, then replaces everything.',
    ],
    proTip: 'All five export formats can be imported back, including TwoTab\'s own HTML, CSV and Markdown files.',
    actionLabel: 'Open Data Hub',
    actionTarget: 'settings',
    keywords: ['export', 'import', 'onetab', 'markdown', 'obsidian', 'notion', 'html bookmarks', 'csv', 'json', 'migration'],
  },
];

// -----------------------------------------------------------------------------
// Interactive Keyboard Shortcuts Reference
// -----------------------------------------------------------------------------
// Capture shortcuts are Chrome extension commands with NO default keys: the
// user turns them on in Settings and chooses keys at
// chrome://extensions/shortcuts. Their macKey/winKey are empty; the Help
// Center shows the live binding instead.

export const KEYBOARD_SHORTCUTS: ShortcutItem[] = [
  // Capture (global, work in any tab)
  {
    id: 'save-window',
    category: 'Capture',
    action: 'Save Current Window',
    macKey: '',
    winKey: '',
    description: 'Saves and closes the eligible tabs of the current window. Turn keyboard shortcuts on in Settings, then choose a key.',
  },
  {
    id: 'save-all-windows',
    category: 'Capture',
    action: 'Save All Windows',
    macKey: '',
    winKey: '',
    description: 'Saves every window into its own collection. Turn keyboard shortcuts on in Settings, then choose a key.',
  },
  {
    id: 'save-active-tab',
    category: 'Capture',
    action: 'Save Active Tab Only',
    macKey: '',
    winKey: '',
    description: 'Saves and closes only the tab you are viewing. Turn keyboard shortcuts on in Settings, then choose a key.',
  },

  // Navigation & Search (dashboard)
  {
    id: 'toggle-sidebar',
    category: 'Navigation',
    action: 'Toggle Sidebar Menu',
    macKey: '⌘B / ⌘\\',
    winKey: 'Ctrl+B / Ctrl+\\',
    description: 'Expands or collapses the dashboard sidebar. In windows narrower than 900 px it starts collapsed, and opening it there does not change your saved choice.',
  },
  {
    id: 'global-search',
    category: 'Navigation',
    action: 'Focus Search',
    macKey: '⌘K',
    winKey: 'Ctrl+K',
    description: 'Focuses the search box on the Dashboard, Archive and Recently Closed views (searches titles, addresses and collection names). Cards then show counts like "1 of 3 tabs" and highlight the matching text.',
  },
  {
    id: 'dismiss-modal',
    category: 'Navigation',
    action: 'Close Dialog',
    macKey: 'Esc',
    winKey: 'Esc',
    description: 'Closes the Inspector or the current dialog; inside a search box it clears the search.',
  },

  // Inspector & Card Editing
  {
    id: 'inspect-card',
    category: 'Inspector & Modals',
    action: 'Open Collection Inspector',
    macKey: 'Click title / Double-click card',
    winKey: 'Click title / Double-click card',
    description: 'Opens the full collection in the Collection Inspector.',
  },
  {
    id: 'inspector-search',
    category: 'Inspector & Modals',
    action: 'Filter Tabs in Inspector',
    macKey: '⌘F',
    winKey: 'Ctrl+F',
    description: 'Focuses the Inspector\'s filter box.',
  },
  {
    id: 'inspector-navigate',
    category: 'Inspector & Modals',
    action: 'Move / Select / Open',
    macKey: '↑ ↓ · Space · Enter',
    winKey: '↑ ↓ · Space · Enter',
    description: 'Moves between tabs, toggles the selection and opens the focused tab.',
  },
  {
    id: 'inspector-reorder',
    category: 'Inspector & Modals',
    action: 'Reorder Focused Tab',
    macKey: '⌥↑ / ⌥↓',
    winKey: 'Alt+↑ / Alt+↓',
    description: 'Moves the focused tab up or down without dragging.',
  },
  {
    id: 'inspector-delete',
    category: 'Inspector & Modals',
    action: 'Delete Tabs',
    macKey: 'Delete',
    winKey: 'Delete',
    description: 'Deletes the selected tabs (or the focused tab). Undo is available for 10 seconds.',
  },
  {
    id: 'inspector-undo',
    category: 'Inspector & Modals',
    action: 'Undo Delete / Extract',
    macKey: '⌘Z',
    winKey: 'Ctrl+Z',
    description: 'Reverts the last delete or extract in the Inspector.',
  },
  {
    id: 'commit-rename',
    category: 'Inspector & Modals',
    action: 'Save Rename',
    macKey: 'Enter',
    winKey: 'Enter',
    description: 'Saves the new collection name.',
  },
  {
    id: 'cancel-rename',
    category: 'Inspector & Modals',
    action: 'Cancel Rename',
    macKey: 'Esc',
    winKey: 'Esc',
    description: 'Cancels renaming and keeps the old name.',
  },
];

// -----------------------------------------------------------------------------
// Right-Click Context Menu Guide
// -----------------------------------------------------------------------------

export const CONTEXT_MENU_GUIDES: ContextMenuGuide[] = [
  {
    id: 'ctx-save-window',
    title: 'Save Current Window',
    trigger: 'Right-click a page, a tab or the TwoTab icon → TwoTab → Save Current Window',
    behavior: 'Saves the eligible tabs of the window into a new collection and closes them.',
    benefit: 'Clear your workspace without opening TwoTab.',
  },
  {
    id: 'ctx-save-selected',
    title: 'Save Selected Tabs',
    trigger: 'Shift- or ⌘/Ctrl-click tabs in the tab strip → right-click → TwoTab → Save Selected Tabs',
    behavior: 'Saves and closes only the highlighted tabs.',
    benefit: 'Put away specific research tabs while keeping the rest open.',
  },
  {
    id: 'ctx-save-active',
    title: 'Save Tab',
    trigger: 'Right-click a page or tab → TwoTab → Save Tab',
    behavior: 'Saves the tab into a new single-tab collection named after the page, and closes it.',
    benefit: 'Keep a long read for later.',
  },
  {
    id: 'ctx-save-link',
    title: 'Save Link to TwoTab',
    trigger: 'Right-click a link → TwoTab → Save Link to TwoTab',
    behavior: 'Saves the link as a new single-tab collection (named after the selected text or the address) without opening it.',
    benefit: 'Save links while reading without opening extra tabs.',
  },
  {
    id: 'ctx-open-dashboard',
    title: 'Open Dashboard',
    trigger: 'Right-click a page, tab, link or the TwoTab icon → TwoTab → Open Dashboard',
    behavior: 'Opens the TwoTab dashboard, or switches to it if it is already open.',
    benefit: 'Jump to your library from anywhere.',
  },
];

// -----------------------------------------------------------------------------
// Comprehensive Task-Oriented FAQs
// -----------------------------------------------------------------------------

export const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'faq-ai-privacy',
    category: 'privacy-backups',
    question: 'How does Intelligent Tab Grouping protect my privacy?',
    answer: 'The AI model runs inside your browser, on your device, for grouping, sorting new tabs and search by meaning. Your tab titles, URLs and searches are never sent to any server. The only network request is the one-time download of the model files from huggingface.co. The analysis of each tab is kept on this device so it is done only once; Clear All Data and Remove Model delete it.',
    keywords: ['ai', 'privacy', 'local', 'server', 'offline', 'telemetry', 'embeddings', 'stored analysis'],
  },
  {
    id: 'faq-ai-model-download',
    category: 'organization',
    question: 'Why does Intelligent Tab Grouping require a one-time ~23 MB download?',
    answer: 'The model is not bundled with the extension, to keep the install small. On first use of an AI feature (after you agree) TwoTab downloads the Xenova/all-MiniLM-L6-v2 model from huggingface.co into the browser cache. After that, grouping, sorting new tabs and search by meaning work offline.',
    steps: [
      'The model files are kept in your browser cache.',
      'Later runs start from the cache without downloading again.',
      'Remove the model any time in Settings → On-device AI → Remove Model.',
    ],
    keywords: ['ai', 'download', 'model size', '23mb', 'offline', 'cache', 'weights', 'remove'],
  },
  {
    id: 'faq-ai-tabs-not-grouped',
    category: 'organization',
    question: 'Why did Intelligent Tab Grouping leave some tabs out?',
    answer: 'A group needs at least 3 tabs that share a topic, and pages with no real subject (error pages, bare home pages) are never grouped. Tabs left out stay in the collections they are in. Those that might belong to a group are listed under "Needs a look" in the preview, where one click adds them.',
    steps: [
      'Check "Needs a look" and click "Add to" for the tabs that fit.',
      'Choose Broad to get fewer, wider groups that take in more tabs.',
      'Use "Move to" to put any other tab into a group yourself.',
    ],
    keywords: ['ai', 'ungrouped', 'not grouped', 'left out', 'needs a look', 'broad', 'missing'],
  },
  {
    id: 'faq-difference-onetab',
    category: 'getting-started',
    question: 'How is TwoTab different from OneTab?',
    answer: 'TwoTab adds dormant tab restoration, the Collection Inspector, 9 color tags with filtering, 7 sort modes, native Chrome tab groups, a Tools hub (Link Health, Duplicates, Domain Sorter, Stale Tabs), on-device AI grouping, rolling backups, five import/export formats, and 9 curated themes. It imports OneTab exports directly.',
    keywords: ['onetab', 'difference', 'compare', 'features', 'manifest v3', 'upgrade'],
  },
  {
    id: 'faq-restore-as-groups',
    category: 'getting-started',
    question: 'Can I restore tabs directly as native Chrome Tab Groups?',
    answer: 'Yes. Open the collection in the Inspector (click its title), open the Restore menu in the footer and choose "Restore as Chrome Tab Group". The tabs reopen in a Chrome tab group with the collection\'s name and color.',
    steps: [
      'Click the collection\'s title to open the Inspector.',
      'Click the arrow next to "Restore" in the footer.',
      'Choose "Restore as Chrome Tab Group".',
    ],
    keywords: ['chrome tab groups', 'native', 'restore', 'grouping', 'colored tabs'],
  },
  {
    id: 'faq-dormant-tabs-explanation',
    category: 'performance',
    question: 'Why do some restored tabs show a loading screen first?',
    answer: 'Those are dormant tabs. When you restore more tabs than your threshold (default 10), TwoTab opens lightweight placeholders so Chrome does not load every page at once. A placeholder loads its real page as soon as you switch to it, click it or type in it.',
    steps: [
      'Placeholders use almost no memory or bandwidth until you use them.',
      'Change or turn off this behaviour in Settings → Tab Workflow & Restoration Rules → Dormant Tab Restoration.',
      'Updating or reloading TwoTab closes placeholders you have not opened. Any that are not in a collection are put into a new one, "Unopened tabs from before the update".',
    ],
    keywords: ['dormant', 'loading', 'placeholder', 'update', 'lost tabs', 'memory', 'performance', 'bandwidth', 'ram'],
  },
  {
    id: 'faq-keyboard-shortcuts-off',
    category: 'getting-started',
    question: 'Why don\'t the keyboard shortcuts work?',
    answer: 'They are off by default, and TwoTab reserves no keys until you choose them, so websites, Chrome and other extensions keep every key. The shortcuts save and close tabs, so a stray key press should never trigger them.',
    steps: [
      'Open Settings → Tab Workflow & Restoration Rules.',
      'Turn on "Keyboard Shortcuts".',
      'Choose "Choose keys…" and pick a key for each save action at chrome://extensions/shortcuts.',
      'To free the keys again, turn the setting off and clear them on the same page.',
    ],
    keywords: ['shortcut', 'keyboard', 'hotkey', 'alt+shift+w', 'not working', 'disabled', 'settings', 'reserved', 'conflict'],
  },
  {
    id: 'faq-protect-pinned-tabs',
    category: 'getting-started',
    question: 'Are my pinned tabs protected when I save a window?',
    answer: 'Yes. "Protect Pinned Tabs" is on by default: pinned tabs (like email or chat) are neither saved nor closed when you save a window, whichever way you save.',
    steps: [
      'Open Settings → Tab Workflow & Restoration Rules.',
      'Toggle "Protect Pinned Tabs".',
    ],
    keywords: ['pinned tabs', 'protect', 'keep open', 'slack', 'gmail', 'settings'],
  },
  {
    id: 'faq-move-to-cold-archive',
    category: 'organization',
    question: 'How do I move old collections out of my main dashboard without deleting them?',
    answer: 'Click "Archive" on the collection\'s card. It moves to the Archive in the sidebar, where you can still search, edit and restore it, or unarchive it to move it back.',
    steps: [
      'Click "Archive" on a dashboard card.',
      'Open "Archive" in the sidebar to see archived collections.',
      'Click "Unarchive" to move one back.',
    ],
    keywords: ['archive', 'cold storage', 'unarchive', 'declutter', 'hide old tabs'],
  },
  {
    id: 'faq-migrate-from-onetab',
    category: 'privacy-backups',
    question: 'How do I migrate my existing library from OneTab into TwoTab?',
    answer: 'Use the importer in Settings:',
    steps: [
      'In OneTab, open "Export / Import URLs" and copy the text under "Export URLs".',
      'In TwoTab, open Settings → Multi-Format Data Hub & Backup.',
      'Keep "Merge (Safe)" selected so your current collections are kept.',
      'Paste the text into the import box and click "Parse & Import".',
      'If the message says some lines were not imported, click "Show" and check them before you delete anything in OneTab.',
    ],
    keywords: ['onetab', 'migration', 'import', 'transfer', 'copy paste', 'data hub'],
  },
  {
    id: 'faq-export-single-collection',
    category: 'organization',
    question: 'Can I export just a single collection rather than my entire library?',
    answer: 'Yes. Open the collection in the Inspector and use "Export" in the footer to copy it as Markdown or as a "URL | Title" text list. Paste it wherever you need it.',
    steps: [
      'Click the collection\'s title to open the Inspector.',
      'Click "Export" in the footer.',
      'Choose "Copy as Markdown" or "Copy as Text (URL | Title)".',
    ],
    keywords: ['export single group', 'export single collection', 'markdown', 'inspector', 'share', 'copy'],
  },
  {
    id: 'faq-accidental-deletion-recovery',
    category: 'privacy-backups',
    question: 'What happens if I accidentally delete a collection or clear my data?',
    answer: 'Click "Undo" in the message, or press ⌘Z / Ctrl+Z, within 10 seconds. It is offered after removing tabs, deleting or archiving a collection, and after every Tools action and Intelligent Grouping. Later than that, use a snapshot: bulk changes (imports in Replace mode, Clear All, Tools actions, Intelligent Grouping) save a snapshot before they run, and snapshots are also saved every 6 hours. Restore one from Settings.',
    steps: [
      'Go to Settings → Multi-Format Data Hub & Backup → Automated Rolling Backups.',
      'Find a snapshot from before the change.',
      'Click "Restore" and confirm.',
    ],
    keywords: ['undo', 'accidental delete', 'recovery', 'rolling backups', 'snapshot', 'revert', 'clear all'],
  },
  {
    id: 'faq-sync-across-devices',
    category: 'privacy-backups',
    question: 'Does TwoTab sync across my computers or devices?',
    answer: 'No. TwoTab keeps your data in this browser, on this computer, with no size limit. To move your library, export it as JSON from Settings and import the file on the other computer.',
    keywords: ['sync', 'cloud', 'multiple computers', 'devices', 'export import', 'local storage'],
  },
  {
    id: 'faq-offline-privacy-telemetry',
    category: 'privacy-backups',
    question: 'Does TwoTab collect telemetry or send my URLs to the cloud?',
    answer: 'No. TwoTab has no analytics, telemetry or servers, and never uploads your collections. It only goes online when you ask: Link Health contacts the saved websites to check them, and Intelligent Grouping downloads its model once. You can verify this in the open-source code on GitHub.',
    keywords: ['privacy', 'telemetry', 'tracking', 'security', 'open source', 'local-first'],
  },
];

// -----------------------------------------------------------------------------
// Search & Filter Helper
// -----------------------------------------------------------------------------

export interface SearchResult {
  guides: HelpGuide[];
  shortcuts: ShortcutItem[];
  faqs: FaqItem[];
  contextMenus: ContextMenuGuide[];
  totalMatches: number;
}

export function searchHelpContent(query: string, category: HelpCategoryKey): SearchResult {
  const cleanQuery = query.trim().toLowerCase();

  // Filter guides
  const guides = HELP_GUIDES.filter((guide) => {
    const matchesCategory = category === 'all' || guide.category === category;
    if (!matchesCategory) return false;

    if (!cleanQuery) return true;

    return (
      guide.title.toLowerCase().includes(cleanQuery) ||
      guide.summary.toLowerCase().includes(cleanQuery) ||
      guide.whatItDoes.toLowerCase().includes(cleanQuery) ||
      guide.howItWorks.toLowerCase().includes(cleanQuery) ||
      guide.whatToExpect.toLowerCase().includes(cleanQuery) ||
      (guide.steps || []).some((step) => step.toLowerCase().includes(cleanQuery)) ||
      (guide.proTip || '').toLowerCase().includes(cleanQuery) ||
      guide.keywords.some((k) => k.toLowerCase().includes(cleanQuery))
    );
  });

  // Filter shortcuts
  const shortcuts = KEYBOARD_SHORTCUTS.filter((shortcut) => {
    const matchesCategory = category === 'all' || category === 'getting-started';
    if (!matchesCategory) return false;

    if (!cleanQuery) return true;

    return (
      shortcut.action.toLowerCase().includes(cleanQuery) ||
      shortcut.macKey.toLowerCase().includes(cleanQuery) ||
      shortcut.winKey.toLowerCase().includes(cleanQuery) ||
      shortcut.description.toLowerCase().includes(cleanQuery)
    );
  });

  // Filter context menus
  const contextMenus = CONTEXT_MENU_GUIDES.filter((ctx) => {
    const matchesCategory = category === 'all' || category === 'getting-started';
    if (!matchesCategory) return false;

    if (!cleanQuery) return true;

    return (
      ctx.title.toLowerCase().includes(cleanQuery) ||
      ctx.trigger.toLowerCase().includes(cleanQuery) ||
      ctx.behavior.toLowerCase().includes(cleanQuery) ||
      ctx.benefit.toLowerCase().includes(cleanQuery)
    );
  });

  // Filter FAQs
  const faqs = FAQ_ITEMS.filter((faq) => {
    const matchesCategory = category === 'all' || category === 'faq' || faq.category === category;
    if (!matchesCategory) return false;

    if (!cleanQuery) return true;

    return (
      faq.question.toLowerCase().includes(cleanQuery) ||
      faq.answer.toLowerCase().includes(cleanQuery) ||
      faq.keywords.some((k) => k.toLowerCase().includes(cleanQuery))
    );
  });

  const totalMatches = guides.length + shortcuts.length + contextMenus.length + faqs.length;

  return {
    guides,
    shortcuts,
    faqs,
    contextMenus,
    totalMatches,
  };
}
