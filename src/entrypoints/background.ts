import {
  getGroups,
  getArchivedGroups,
  restoreTabGroup,
  describeRestore,
  migrateIfNeeded,
  runHealthCheck,
  createRollingBackup,
  TIMED_SNAPSHOT_REASON,
  getUserPreferences,
  unwrapDormantUrl,
  unwrapDormantTitle,
  appendTabGroups,
  addRecentlyClosedItem,
  type Tab,
  type TabGroup,
} from '@/lib/storage';
import { getTabGroupColorOption } from '@/lib/colors';
import { placeholdersAmong, readOpenPlaceholders, recoverLostPlaceholders, saveOpenPlaceholders } from '@/lib/placeholders';
import { openDashboard } from '@/lib/dashboardTab';
import { leaveNotice } from '@/lib/notices';
import { describeSave, emptyReport, type SaveReport } from '@/lib/saveReport';
import {
  HealthScanController,
  saveLinkHealthScanState,
  getLinkHealthScanState,
  isCheckableUrl,
  checkInternetConnectivity,
  type LinkHealthScanState,
} from '@/lib/linkHealth';

/** Keyboard command ids declared in wxt.config.ts (manifest `commands`). */
export const SAVE_COMMANDS = {
  saveWindow: 'save-window',
  saveAllWindows: 'save-all-windows',
  saveActiveTab: 'save-active-tab',
} as const;

const BACKUP_ALARM = 'autoBackup';

const INTERNAL_URL_PREFIXES = ['chrome-extension://', 'chrome://', 'about:', 'edge:', 'data:'];

function isInternalUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return INTERNAL_URL_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

/** `tab.groupId` of a tab outside any Chrome tab group (chrome.tabGroups.TAB_GROUP_ID_NONE). */
const NOT_IN_A_GROUP = -1;

/** A collection before it gets its id and date. */
type CollectionDraft = Pick<TabGroup, 'name' | 'color' | 'tabs'>;

/** An open tab that can be saved, and what is saved of it. */
interface EligibleTab {
  tab: chrome.tabs.Tab;
  saved: Tab;
}

/** Pages with nothing on them. They stay open, and a save doesn't mention them. */
const BLANK_PAGES = /^(?:about:blank|(?:chrome|edge):\/\/(?:newtab|new-tab-page)\/?)$/i;

export default defineBackground(() => {
  const getStorageSession = () => chrome.storage.session || chrome.storage.local;
  let activeHealthScanController: HealthScanController | null = null;

  /**
   * Tabs that TwoTab itself closes after saving them. Their removal must not
   * be recorded in "Recently Closed" (they are already in the saved group).
   */
  const tabsClosedBySave = new Set<number>();

  async function closeSavedTabs(tabIds: number[]): Promise<void> {
    const ids = tabIds.filter((id) => id !== undefined && id !== chrome.tabs.TAB_ID_NONE);
    if (ids.length === 0) return;
    ids.forEach((id) => tabsClosedBySave.add(id));
    try {
      await chrome.tabs.remove(ids);
    } catch (e) {
      ids.forEach((id) => tabsClosedBySave.delete(id));
      throw e;
    }
  }

  function showActionBadge(text: string, color: string, durationMs = 2500) {
    if (typeof chrome === 'undefined' || !chrome.action) return;
    try {
      chrome.action.setBadgeText({ text });
      chrome.action.setBadgeBackgroundColor({ color });
      setTimeout(() => {
        try {
          chrome.action.setBadgeText({ text: '' });
        } catch (_) {}
      }, durationMs);
    } catch (_) {}
  }

  /**
   * Shows a save's result where there is no page to show it: a badge on the
   * toolbar icon, and the details in the popup the next time it opens.
   */
  async function announceSave(save: () => Promise<SaveReport>): Promise<SaveReport> {
    try {
      const report = await save();
      const { text, type } = describeSave(report);
      if (report.status === 'success') showActionBadge(report.count === 1 ? '✓' : `${report.count}`, '#10b981');
      else showActionBadge('!', '#f59e0b');
      await leaveNotice(text, type);
      return report;
    } catch (e: any) {
      showActionBadge('!', '#f59e0b');
      await leaveNotice(`Could not save: ${e?.message || 'unknown error'}`, 'error');
      throw e;
    }
  }

  // ==========================================================================
  // Service Worker Startup: Schema Migration + Health Check + Tab Cache Init
  // ==========================================================================

  // Read before anything updates it: after an update this is the only record of
  // the placeholders Chrome just closed.
  const placeholdersAtStart = readOpenPlaceholders().catch(() => []);

  const onStartup = async () => {
    // 1. Run schema migrations
    await migrateIfNeeded();

    // 2. Run health check
    const health = await runHealthCheck();
    if (!health.valid) {
      console.warn('[TwoTab] Startup health check found issues:', health.errors);
    }
    console.log(`[TwoTab] Storage usage: ${(health.bytesUsed / 1024).toFixed(1)} KB`);

    // 3. Initialize tab cache in session storage
    await initializeTabCache();
    await placeholdersAtStart;
    await syncOpenPlaceholders();

    // 4. Set up context menus
    setupContextMenus();

    // 5. Set up rolling backup alarm (every 6 hours)
    ensureBackupAlarm();

    // 6. A fresh service worker has no running scan: clear a stale "scanning"
    //    flag left behind if the previous worker was terminated mid-scan.
    await recoverInterruptedLinkHealthScan();
  };

  /**
   * Creates the 6-hourly backup alarm if there is none. Creating it again would
   * restart its countdown, and this worker starts many times an hour, so the
   * alarm would almost never fire.
   */
  async function ensureBackupAlarm() {
    try {
      if (await chrome.alarms.get(BACKUP_ALARM)) return;
      await chrome.alarms.create(BACKUP_ALARM, { periodInMinutes: 360 });
    } catch (e) {
      console.error('[TwoTab] Could not schedule backups:', e);
    }
  }

  async function recoverInterruptedLinkHealthScan() {
    try {
      const state = await getLinkHealthScanState();
      if (!activeHealthScanController && (state.isScanning || state.isWaitingForNetwork)) {
        await saveLinkHealthScanState({
          ...state,
          isScanning: false,
          isPaused: false,
          isWaitingForNetwork: false,
          velocity: 0,
          lastUpdated: new Date().toISOString(),
        });
      }
    } catch (e) {
      console.warn('[TwoTab] Could not recover link health scan state:', e);
    }
  }

  onStartup();

  /** Whether any placeholder was open at the last sync (then every tab change can matter). */
  let placeholdersOpen = false;
  let placeholderSync: ReturnType<typeof setTimeout> | null = null;

  /** Writes the list of open placeholders (see lib/placeholders.ts). */
  async function syncOpenPlaceholders() {
    try {
      const open = placeholdersAmong((await chrome.tabs.query({})).filter((t) => !t.incognito));
      if (open.length === 0 && !placeholdersOpen && (await readOpenPlaceholders()).length === 0) return;
      placeholdersOpen = open.length > 0;
      await saveOpenPlaceholders(open);
    } catch (e) {
      console.warn('[TwoTab] Could not record the open placeholders:', e);
    }
  }

  /** One sync for a burst of tab changes, such as a restore opening 100 tabs. */
  function schedulePlaceholderSync() {
    if (placeholderSync) clearTimeout(placeholderSync);
    placeholderSync = setTimeout(syncOpenPlaceholders, 300);
  }

  async function recoverPlaceholdersAfterUpdate() {
    const before = await placeholdersAtStart;
    if (before.length === 0) return;
    // After a browser restart Chrome may still be reopening them.
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const recovered = await recoverLostPlaceholders(before, await chrome.tabs.query({}));
    if (recovered > 0) console.log(`[TwoTab] Recovered ${recovered} placeholder tabs closed by an update`);
  }

  chrome.runtime.onInstalled.addListener((details) => {
    if (details?.reason === 'update') {
      recoverPlaceholdersAfterUpdate().catch((e) => console.error('[TwoTab] Could not recover placeholders:', e));
    }
    setupContextMenus();
    ensureBackupAlarm();
    createRollingBackup('TwoTab was installed or updated').catch((e) => console.error('[TwoTab] Initial backup failed:', e));
  });

  // ==========================================================================
  // Context Menu Integration (chrome.contextMenus)
  // ==========================================================================

  function setupContextMenus() {
    if (typeof chrome === 'undefined' || !chrome.contextMenus) return;
    try {
      chrome.contextMenus.removeAll(() => {
        if (chrome.runtime.lastError) {
          console.warn('[TwoTab] Error clearing context menus:', chrome.runtime.lastError.message);
        }
        // Parent Root Menu — Active across tab bar, web page, selection, link, and toolbar icon
        chrome.contextMenus.create({
          id: 'twotab_root',
          title: 'TwoTab',
          contexts: ['tab', 'page', 'link', 'selection', 'action'],
        });

        // 1. Save Active / Clicked Tab
        chrome.contextMenus.create({
          id: 'twotab_save_active',
          parentId: 'twotab_root',
          title: 'Save Tab',
          contexts: ['tab', 'page', 'selection', 'action'],
        });

        // 2. Save Highlighted / Selected Tabs
        chrome.contextMenus.create({
          id: 'twotab_save_selected',
          parentId: 'twotab_root',
          title: 'Save Selected Tabs',
          // Not on selected text, where "selected" would mean the text.
          contexts: ['tab', 'page', 'action'],
        });

        // 3. Save Link
        chrome.contextMenus.create({
          id: 'twotab_save_link',
          parentId: 'twotab_root',
          title: 'Save Link to TwoTab',
          contexts: ['link'],
        });

        // 4. Save Window
        chrome.contextMenus.create({
          id: 'twotab_save_window',
          parentId: 'twotab_root',
          title: 'Save Current Window',
          contexts: ['tab', 'page', 'selection', 'action'],
        });

        // 5. Open Dashboard
        chrome.contextMenus.create({
          id: 'twotab_open_dashboard',
          parentId: 'twotab_root',
          title: 'Open Dashboard',
          contexts: ['tab', 'page', 'selection', 'link', 'action'],
        });
      });
    } catch (e) {
      console.error('[TwoTab] Error initializing context menus:', e);
    }
  }

  chrome.contextMenus?.onClicked.addListener(async (info, tab) => {
    try {
      if (info.menuItemId === 'twotab_save_active') {
        if (tab) await announceSave(() => saveSpecificTabs([tab], true));
      } else if (info.menuItemId === 'twotab_save_selected') {
        const highlighted = await chrome.tabs.query({ currentWindow: true, highlighted: true });
        // Right-clicking a tab outside the selection means that tab, as in Chrome's own menu.
        const targets = tab && !highlighted.some((t) => t.id === tab.id) ? [tab] : highlighted;
        if (targets.length > 0) await announceSave(() => saveSpecificTabs(targets, true));
      } else if (info.menuItemId === 'twotab_save_link') {
        const { linkUrl } = info;
        if (linkUrl) {
          const title = info.selectionText || linkUrl;
          await announceSave(() => saveSpecificTabs([{ url: linkUrl, title } as chrome.tabs.Tab], false));
        }
      } else if (info.menuItemId === 'twotab_save_window') {
        await announceSave(saveCurrentWindowTabs);
      } else if (info.menuItemId === 'twotab_open_dashboard') {
        await openDashboard();
      }
    } catch (e) {
      console.error('[TwoTab ContextMenu] Error handling click:', e);
    }
  });

  // ==========================================================================
  // Keyboard Commands (chrome.commands) — rebindable at chrome://extensions/shortcuts
  // ==========================================================================

  chrome.commands?.onCommand.addListener(async (command) => {
    try {
      // The save shortcuts close tabs, so they do nothing until the user turns
      // them on in Settings. Chrome still delivers the key press to us; we just
      // ignore it.
      const prefs = await getUserPreferences();
      if (!prefs.keyboardShortcutsEnabled) {
        // The user chose this key in Chrome, so say why nothing happened.
        showActionBadge('off', '#f59e0b');
        await leaveNotice('Keyboard shortcuts are off in TwoTab, so nothing was saved. Turn them on in Settings.', 'error');
        return;
      }

      if (command === SAVE_COMMANDS.saveWindow) await announceSave(saveCurrentWindowTabs);
      else if (command === SAVE_COMMANDS.saveAllWindows) await announceSave(saveAllWindowsTabs);
      else if (command === SAVE_COMMANDS.saveActiveTab) await announceSave(saveActiveTab);
    } catch (e) {
      console.error('[TwoTab] Error handling keyboard command:', e);
    }
  });

  // ==========================================================================
  // Rolling Backup Alarm Handler
  // ==========================================================================

  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === BACKUP_ALARM) {
      try {
        await createRollingBackup(TIMED_SNAPSHOT_REASON);
      } catch (e) {
        console.error('[TwoTab] Rolling backup failed:', e);
      }
    }
  });

  // ==========================================================================
  // Persistent Tab Metadata Cache (chrome.storage.session)
  // Incognito tabs are never cached, so closing one leaves no trace in
  // Recently Closed even when the user allows TwoTab in incognito windows.
  // ==========================================================================

  const initializeTabCache = async () => {
    try {
      const tabs = await chrome.tabs.query({});
      const cacheUpdate: Record<string, { title: string; url: string }> = {};
      tabs.forEach(tab => {
        if (tab.id !== undefined && tab.url && tab.title && !tab.incognito) {
          const realUrl = unwrapDormantUrl(tab.url);
          const realTitle = unwrapDormantTitle(tab.title, tab.url) || tab.title;
          cacheUpdate[`tab_${tab.id}`] = { title: realTitle, url: realUrl };
        }
      });
      if (Object.keys(cacheUpdate).length > 0) {
        await getStorageSession().set(cacheUpdate);
      }
    } catch (e) {
      console.error('[TwoTab] Error initializing tab cache:', e);
    }
  };

  // Track tab updates and persist metadata to storage.session (filtered to actual title/url changes only)
  chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
    if (changeInfo.url && (placeholdersOpen || unwrapDormantUrl(changeInfo.url) !== changeInfo.url)) schedulePlaceholderSync();
    if ((changeInfo.title || changeInfo.url) && tab.url && tab.title && !tab.incognito) {
      try {
        const realUrl = unwrapDormantUrl(tab.url);
        const realTitle = unwrapDormantTitle(tab.title, tab.url) || tab.title;
        await getStorageSession().set({
          [`tab_${tabId}`]: { title: realTitle, url: realUrl }
        });
      } catch (e) {
        console.error('[TwoTab] Error updating tab cache:', e);
      }
    }
  });

  // Track tab creation
  chrome.tabs.onCreated.addListener(async (tab) => {
    if (tab.id !== undefined && tab.url && tab.title && !tab.incognito) {
      try {
        const realUrl = unwrapDormantUrl(tab.url);
        const realTitle = unwrapDormantTitle(tab.title, tab.url) || tab.title;
        await getStorageSession().set({
          [`tab_${tab.id}`]: { title: realTitle, url: realUrl }
        });
      } catch (e) {
        console.error('[TwoTab] Error caching created tab:', e);
      }
    }
  });

  /**
   * Splits tabs into the ones to save and the ones that stay open, counting the
   * reasons in `report`. Blank pages and TwoTab's own pages are not counted:
   * nobody wonders why those stayed.
   */
  function sortOutTabs(tabs: chrome.tabs.Tab[], protectPinned: boolean, report: SaveReport): EligibleTab[] {
    const eligible: EligibleTab[] = [];
    for (const tab of tabs) {
      if (!tab?.url) continue;
      const url = unwrapDormantUrl(tab.url);
      if (BLANK_PAGES.test(url) || url.startsWith(chrome.runtime.getURL('/'))) continue;
      if (tab.pinned && protectPinned) report.pinned++;
      else if (isInternalUrl(url)) report.browserPages++;
      else eligible.push({ tab, saved: { url, title: unwrapDormantTitle(tab.title, tab.url) || url } });
    }
    return eligible;
  }

  // ==========================================================================
  // Recently Closed Tab Lifecycle Monitor (chrome.tabs.onRemoved)
  // ==========================================================================

  chrome.tabs.onRemoved.addListener(async (tabId) => {
    if (placeholdersOpen) schedulePlaceholderSync();
    const key = `tab_${tabId}`;
    try {
      const sessionData = await getStorageSession().get(key);
      const cached = sessionData[key] as { url?: string; title?: string } | undefined;
      await getStorageSession().remove(key);

      // Closed by TwoTab after saving: already preserved in a saved group.
      if (tabsClosedBySave.delete(tabId)) return;

      if (!cached || !cached.url) return;

      const realUrl = unwrapDormantUrl(cached.url);
      // Protocol filter: exclude internal system pages ONLY
      if (isInternalUrl(realUrl)) return;

      const newItem = {
        id: `closed_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        title: unwrapDormantTitle(cached.title, cached.url) || realUrl,
        url: realUrl,
        timestamp: new Date().toISOString(),
      };

      await addRecentlyClosedItem(newItem);
    } catch (e) {
      console.error('[TwoTab] Error saving recently closed tab:', e);
    }
  });

  // ==========================================================================
  // Message Handler: Save Tabs Actions with Detailed Return Status
  // ==========================================================================

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    const save = {
      saveTabs: saveCurrentWindowTabs,
      saveAllWindows: saveAllWindowsTabs,
      saveActiveTab,
    }[request.action as string];
    if (save) {
      // The dashboard stays open and shows the result itself. The popup usually
      // doesn't: Chrome closes it when the active tab goes.
      (sender?.tab ? save() : announceSave(save))
        .then(sendResponse)
        .catch((error: any) => sendResponse({ status: 'error', message: error?.message || String(error) }));
      return true;
    }

    if (request.action === 'restoreGroup') {
      restoreSavedGroup(request.groupId)
        .then(sendResponse)
        .catch((error: any) => sendResponse({ status: 'error', message: error?.message || String(error) }));
      return true;
    }

    // ========================================================================
    // Background Link Health Inspection Actions
    // ========================================================================

    if (request.action === 'startLinkHealthScan') {
      (async () => {
        try {
          // Pre-flight internet connectivity check
          const isOnline = await checkInternetConnectivity(2500);
          if (!isOnline) {
            sendResponse({
              status: 'offline',
              message: 'No internet connection detected. Please check your network connection.',
            });
            return;
          }

          if (activeHealthScanController) {
            activeHealthScanController.cancel();
            activeHealthScanController = null;
          }

          const forceRefresh = Boolean(request.forceRefresh);
          const groups = await getGroups();
          const checkableTabs: Array<{ url: string; title: string }> = [];
          const seen = new Set<string>();

          for (const g of groups) {
            for (const t of g.tabs || []) {
              if (t && t.url && isCheckableUrl(t.url) && !seen.has(t.url)) {
                seen.add(t.url);
                checkableTabs.push({ url: t.url, title: t.title || t.url });
              }
            }
          }

          const controller = new HealthScanController({
            maxGlobalConcurrency: 6,
            maxPerDomainConcurrency: 2,
          });
          activeHealthScanController = controller;

          // Broadcast progress and persist state asynchronously
          controller.scan(
            checkableTabs,
            (progress, currentRes) => {
              if (activeHealthScanController !== controller) return;
              const scanState: LinkHealthScanState = {
                isScanning: progress.isScanning,
                isPaused: progress.isPaused,
                isWaitingForNetwork: progress.isWaitingForNetwork,
                total: progress.total,
                checked: progress.checked,
                healthy: progress.healthy,
                redirected: progress.redirected,
                protected: progress.protected,
                broken: progress.broken,
                unreachable: progress.unreachable,
                velocity: progress.velocity,
                lastUpdated: new Date().toISOString(),
              };

              saveLinkHealthScanState(scanState).catch(() => {});

              try {
                chrome.runtime.sendMessage(
                  {
                    action: 'linkHealthProgress',
                    progress: scanState,
                    // Only the newest result: the page merges it into what it
                    // shows. The full map is sent once, on completion, so each
                    // update stays small however large the library is.
                    currentResult: currentRes,
                  },
                  () => {
                    if (chrome.runtime.lastError) {
                      // Safely ignore if no UI listeners are active
                    }
                  }
                );
              } catch (_) {}
            },
            { forceRefresh }
          ).catch((e) => {
            console.error('[TwoTab] Link health scan failed:', e);
            return {} as Awaited<ReturnType<HealthScanController['scan']>>;
          }).then(async (finalResults) => {
            // A newer scan replaced this one: it owns the state and broadcasts.
            if (activeHealthScanController !== controller) return;
            const finalState: LinkHealthScanState = {
              isScanning: false,
              isPaused: false,
              isWaitingForNetwork: false,
              total: checkableTabs.length,
              checked: Object.keys(finalResults).length,
              healthy: Object.values(finalResults).filter((r) => r.status === 'healthy').length,
              redirected: Object.values(finalResults).filter((r) => r.status === 'redirected').length,
              protected: Object.values(finalResults).filter((r) => r.status === 'protected').length,
              broken: Object.values(finalResults).filter((r) => r.status === 'broken').length,
              unreachable: Object.values(finalResults).filter((r) => r.status === 'unreachable').length,
              velocity: 0,
              lastUpdated: new Date().toISOString(),
            };
            await saveLinkHealthScanState(finalState);
            if (activeHealthScanController === controller) activeHealthScanController = null;

            try {
              chrome.runtime.sendMessage(
                {
                  action: 'linkHealthCompleted',
                  progress: finalState,
                  results: finalResults,
                },
                () => {
                  if (chrome.runtime.lastError) {}
                }
              );
            } catch (_) {}
          });

          sendResponse({ status: 'started', total: checkableTabs.length });
        } catch (e: any) {
          sendResponse({ status: 'error', message: e.message || String(e) });
        }
      })();
      return true;
    }

    /** Saves a scan-state patch and always answers, with an error status if storage fails. */
    function updateLinkHealthScanState(
      patch: Partial<Awaited<ReturnType<typeof getLinkHealthScanState>>>,
      status: 'paused' | 'resumed' | 'stopped',
      respond: (response: unknown) => void
    ) {
      (async () => {
        try {
          const currentState = await getLinkHealthScanState();
          const nextState = { ...currentState, ...patch };
          await saveLinkHealthScanState(nextState);
          respond({ status, state: nextState });
        } catch (e: any) {
          console.error(`[TwoTab] Could not save the ${status} scan state:`, e);
          respond({ status: 'error', message: e?.message || String(e) });
        }
      })();
    }

    if (request.action === 'pauseLinkHealthScan') {
      if (activeHealthScanController) {
        activeHealthScanController.pause();
      }
      updateLinkHealthScanState({ isPaused: true }, 'paused', sendResponse);
      return true;
    }

    if (request.action === 'resumeLinkHealthScan') {
      if (activeHealthScanController) {
        activeHealthScanController.resume();
      }
      updateLinkHealthScanState({ isPaused: false }, 'resumed', sendResponse);
      return true;
    }

    if (request.action === 'stopLinkHealthScan') {
      if (activeHealthScanController) {
        activeHealthScanController.cancel();
        activeHealthScanController = null;
      }
      updateLinkHealthScanState({ isScanning: false, isPaused: false }, 'stopped', sendResponse);
      return true;
    }

  });

  // ==========================================================================
  // Restoring for the popup
  // ==========================================================================

  /** Collections being restored now, so a double click opens them once. */
  const restoring = new Set<number>();

  /**
   * Restores a collection for the popup. It runs here because Chrome closes the
   * popup as soon as the new window takes focus, which would stop the restore
   * part-way. A result worth knowing waits for the popup as a notice.
   */
  async function restoreSavedGroup(groupId: number) {
    if (restoring.has(groupId)) return { status: 'busy' };
    restoring.add(groupId);
    try {
      const group = [...(await getGroups()), ...(await getArchivedGroups())].find((g) => g.id === groupId);
      if (!group) return { status: 'error', message: 'this collection no longer exists' };
      const result = await restoreTabGroup(group);
      const { text, type } = describeRestore(result);
      if (type === 'error' || result.skipped > 0) await leaveNotice(text, type);
      const { undo: _undo, ...summary } = result; // large, and the popup has no use for it
      return { status: 'success', result: summary };
    } catch (e: any) {
      await leaveNotice(`Could not restore: ${e?.message || 'unknown error'}`, 'error');
      throw e;
    } finally {
      restoring.delete(groupId);
    }
  }

  // ==========================================================================
  // Tab Saving Logic (Race-Safe with Mutex Queued Writes & Explicit Statuses)
  // ==========================================================================

  async function saveCurrentWindowTabs(): Promise<SaveReport> {
    return saveWindow(await chrome.tabs.query({ currentWindow: true }));
  }

  async function saveActiveTab(): Promise<SaveReport> {
    return saveSpecificTabs(await chrome.tabs.query({ active: true, currentWindow: true }), true);
  }

  /**
   * Saves every window on its own. One window failing doesn't stop the others,
   * and is reported instead of hiding what was saved.
   */
  async function saveAllWindowsTabs(): Promise<SaveReport> {
    const byWindow = new Map<number, chrome.tabs.Tab[]>();
    // Only browser windows: a site's pop-up or an installed app is not a set of tabs.
    for (const tab of await chrome.tabs.query({ windowType: 'normal' })) {
      // An incognito window is saved only when the user saves that window itself.
      if (tab.windowId === undefined || tab.incognito) continue;
      byWindow.set(tab.windowId, [...(byWindow.get(tab.windowId) ?? []), tab]);
    }

    const total = emptyReport();
    let failure: unknown;
    let failedWindows = 0;
    for (const tabs of byWindow.values()) {
      try {
        const report = await saveWindow(tabs);
        total.count += report.count;
        total.collections += report.collections;
        total.pinned += report.pinned;
        total.browserPages += report.browserPages;
        if (report.stillOpen) total.stillOpen = true;
      } catch (e) {
        console.error('[TwoTab] Could not save a window:', e);
        failure = e;
        failedWindows++;
      }
    }
    if (total.count === 0 && failedWindows > 0) throw failure;
    if (failedWindows > 0) total.failedWindows = failedWindows;
    if (total.count > 0) total.status = 'success';
    return total;
  }

  /**
   * Saves the eligible tabs of one window and closes exactly those tabs. Each
   * Chrome tab group becomes its own collection. Protected pinned tabs and
   * internal pages (chrome://, the TwoTab dashboard, ...) are neither saved nor
   * closed.
   */
  async function saveWindow(tabs: chrome.tabs.Tab[]): Promise<SaveReport> {
    return saveSpecificTabs(tabs, true, splitByChromeGroup);
  }

  /**
   * One collection per Chrome tab group, with its title and colour, and one for
   * the tabs outside any group, in the order of the window.
   */
  async function splitByChromeGroup(eligible: EligibleTab[]): Promise<CollectionDraft[]> {
    const parts = new Map<number, Tab[]>();
    for (const { tab, saved } of eligible) {
      const groupId = tab.groupId ?? NOT_IN_A_GROUP;
      parts.set(groupId, [...(parts.get(groupId) ?? []), saved]);
    }
    const windowId = eligible[0].tab.windowId;
    const inGroups = [...parts.keys()].some((id) => id !== NOT_IN_A_GROUP);
    // The titles are worth having, but not worth failing a save for.
    const chromeGroups = inGroups
      ? await chrome.tabGroups.query({ windowId }).catch((e) => {
          console.warn('[TwoTab] Could not read the tab groups:', e);
          return [];
        })
      : [];
    return [...parts].map(([groupId, saved]) => {
      const group = chromeGroups.find((g) => g.id === groupId);
      const name = group?.title?.trim();
      const color = getTabGroupColorOption(group?.color)?.id;
      return { ...(name && { name }), ...(color && { color }), tabs: saved };
    });
  }

  /**
   * Saves the given tabs, as one collection unless `split` says otherwise, and
   * closes them when `closeTabs` is set. A collection without a name is
   * described by its tabs (collectionName()) until the user names it.
   */
  async function saveSpecificTabs(
    tabs: chrome.tabs.Tab[],
    closeTabs: boolean,
    split: (eligible: EligibleTab[]) => CollectionDraft[] | Promise<CollectionDraft[]> = (eligible) => [{ tabs: eligible.map((e) => e.saved) }]
  ): Promise<SaveReport> {
    const prefs = await getUserPreferences();
    const report = emptyReport();
    const eligible = sortOutTabs(tabs, prefs.protectPinnedTabs, report);
    if (eligible.length === 0) return report;

    const drafts = await split(eligible);
    const id = Date.now() + Math.floor(Math.random() * 1000);
    const date = new Date().toISOString();
    await appendTabGroups(drafts.map((draft, i) => ({ id: id + i, date, ...draft })));
    report.status = 'success';
    report.count = eligible.length;
    report.collections = drafts.length;

    if (closeTabs) {
      // The tabs are saved from here on. A tab that can't be closed (it is being
      // dragged, say) must not turn into "not saved" and a second save.
      try {
        const ids = eligible.map((e) => e.tab.id).filter((id): id is number => id !== undefined);
        await keepWindowOpen(eligible[0].tab.windowId, ids);
        await closeSavedTabs(ids);
      } catch (e) {
        console.error('[TwoTab] Saved, but could not close every tab:', e);
        report.stillOpen = true;
      }
    }
    return report;
  }

  /** Opens a New Tab page first when closing `ids` would close the window. */
  async function keepWindowOpen(windowId: number | undefined, ids: number[]) {
    if (windowId === undefined || ids.length === 0) return;
    const inWindow = await chrome.tabs.query({ windowId });
    if (inWindow.every((t) => t.id !== undefined && ids.includes(t.id))) {
      await chrome.tabs.create({ url: 'chrome://newtab', windowId });
    }
  }
});
