import {
  getGroups,
  getArchivedGroups,
  restoreTabGroup,
  describeRestore,
  migrateIfNeeded,
  runHealthCheck,
  createRollingBackup,
  getUserPreferences,
  unwrapDormantUrl,
  unwrapDormantTitle,
  appendTabGroup,
  addRecentlyClosedItem,
} from '@/lib/storage';
import { placeholdersAmong, readOpenPlaceholders, recoverLostPlaceholders, saveOpenPlaceholders } from '@/lib/placeholders';
import { openDashboard } from '@/lib/dashboardTab';
import { leaveNotice } from '@/lib/notices';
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

function truncateGroupName(title: string | undefined, fallback: string): string {
  if (!title) return fallback;
  return title.length > 35 ? `${title.slice(0, 35)}...` : title;
}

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
      const open = placeholdersAmong(await chrome.tabs.query({}));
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
    createRollingBackup().catch((e) => console.error('[TwoTab] Initial backup failed:', e));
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
          contexts: ['tab', 'page', 'selection', 'action'],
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
        if (tab) {
          const res = await saveSpecificTabs([tab], true);
          if (res.status === 'success') {
            showActionBadge('✓', '#10b981');
          } else {
            showActionBadge('!', '#f59e0b');
          }
        }
      } else if (info.menuItemId === 'twotab_save_selected') {
        const highlighted = await chrome.tabs.query({ currentWindow: true, highlighted: true });
        const targets = highlighted && highlighted.length > 0 ? highlighted : (tab ? [tab] : []);
        if (targets.length > 0) {
          const res = await saveSpecificTabs(targets, true);
          if (res.status === 'success') {
            showActionBadge(`${res.count}`, '#10b981');
          } else {
            showActionBadge('!', '#f59e0b');
          }
        }
      } else if (info.menuItemId === 'twotab_save_link') {
        if (info.linkUrl) {
          const title = info.selectionText || info.linkUrl;
          const res = await saveSpecificTabs([{ url: info.linkUrl, title } as any], false);
          if (res.status === 'success') {
            showActionBadge('✓', '#10b981');
          } else {
            showActionBadge('!', '#f59e0b');
          }
        }
      } else if (info.menuItemId === 'twotab_save_window') {
        const res = await saveCurrentWindowTabs();
        if (res && res.status === 'success') {
          showActionBadge(`${res.count}`, '#10b981');
        } else {
          showActionBadge('!', '#f59e0b');
        }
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
      if (!prefs.keyboardShortcutsEnabled) return;

      let res: { status: string; count?: number } | undefined;
      if (command === SAVE_COMMANDS.saveWindow) res = await saveCurrentWindowTabs();
      else if (command === SAVE_COMMANDS.saveAllWindows) res = await saveAllWindowsTabs();
      else if (command === SAVE_COMMANDS.saveActiveTab) res = await saveActiveTab();
      else return;

      if (res.status === 'success') {
        showActionBadge(res.count === 1 ? '✓' : `${res.count}`, '#10b981');
      } else {
        showActionBadge('!', '#f59e0b');
      }
    } catch (e) {
      console.error('[TwoTab] Error handling keyboard command:', e);
      showActionBadge('!', '#f59e0b');
    }
  });

  // ==========================================================================
  // Rolling Backup Alarm Handler
  // ==========================================================================

  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === BACKUP_ALARM) {
      try {
        await createRollingBackup();
      } catch (e) {
        console.error('[TwoTab] Rolling backup failed:', e);
      }
    }
  });

  // ==========================================================================
  // Persistent Tab Metadata Cache (chrome.storage.session)
  // ==========================================================================

  const initializeTabCache = async () => {
    try {
      const tabs = await chrome.tabs.query({});
      const cacheUpdate: Record<string, { title: string; url: string }> = {};
      tabs.forEach(tab => {
        if (tab.id !== undefined && tab.url && tab.title) {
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
    if ((changeInfo.title || changeInfo.url) && tab.url && tab.title) {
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
    if (tab.id !== undefined && tab.url && tab.title) {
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

  function extractEligibleTab(tab: chrome.tabs.Tab, protectPinned: boolean): { url: string; title: string } | null {
    if (!tab || !tab.url) return null;
    if (tab.pinned && protectPinned) return null;

    const realUrl = unwrapDormantUrl(tab.url);
    if (isInternalUrl(realUrl)) return null;

    const realTitle = unwrapDormantTitle(tab.title, tab.url) || realUrl;
    return { url: realUrl, title: realTitle };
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
    if (request.action === 'saveTabs') {
      (async () => {
        try {
          const result = await saveCurrentWindowTabs();
          sendResponse(result);
        } catch (error: any) {
          sendResponse({ status: 'error', message: error.message || error });
        }
      })();
      return true;
    }

    if (request.action === 'saveAllWindows') {
      (async () => {
        try {
          const result = await saveAllWindowsTabs();
          sendResponse(result);
        } catch (error: any) {
          sendResponse({ status: 'error', message: error.message || error });
        }
      })();
      return true;
    }

    if (request.action === 'saveActiveTab') {
      (async () => {
        try {
          const result = await saveActiveTab();
          sendResponse(result);
        } catch (error: any) {
          sendResponse({ status: 'error', message: error.message || error });
        }
      })();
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
      return { status: 'success', result };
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

  async function saveCurrentWindowTabs() {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    return await processTabsForWindow(tabs);
  }

  async function saveActiveTab() {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab || !activeTab.url) {
      return { status: 'no_tabs', reason: 'No active tab found' };
    }
    const prefs = await getUserPreferences();
    if (!extractEligibleTab(activeTab, prefs.protectPinnedTabs)) {
      return {
        status: 'no_tabs',
        reason: activeTab.pinned && prefs.protectPinnedTabs ? 'Active tab is pinned and protected' : 'System pages cannot be saved',
      };
    }
    return saveSpecificTabs([activeTab], true);
  }

  async function saveAllWindowsTabs() {
    const tabs = await chrome.tabs.query({});

    const tabsByWindow: Record<number, chrome.tabs.Tab[]> = {};
    tabs.forEach(tab => {
      if (tab.windowId !== undefined) {
        if (!tabsByWindow[tab.windowId]) tabsByWindow[tab.windowId] = [];
        tabsByWindow[tab.windowId].push(tab);
      }
    });

    let totalSaved = 0;
    for (const windowId of Object.keys(tabsByWindow)) {
      const res = await processTabsForWindow(tabsByWindow[Number(windowId)]);
      if (res && res.status === 'success') {
        totalSaved += res.count || 0;
      }
    }

    if (totalSaved === 0) {
      return { status: 'no_tabs', reason: 'No eligible tabs to save across all windows (pinned or system tabs are protected)' };
    }

    return { status: 'success', count: totalSaved };
  }

  /**
   * Saves the eligible tabs of one window as a "Window Group" and closes
   * exactly those tabs. Protected pinned tabs and internal pages (chrome://,
   * the TwoTab dashboard, ...) are neither saved nor closed. A New Tab page is
   * opened first when nothing would remain in the window.
   */
  async function processTabsForWindow(tabs: chrome.tabs.Tab[]) {
    const prefs = await getUserPreferences();
    const savedTabs: chrome.tabs.Tab[] = [];
    const tabData: { title: string; url: string }[] = [];

    tabs.forEach((tab) => {
      const eligible = extractEligibleTab(tab, prefs.protectPinnedTabs);
      if (eligible) {
        savedTabs.push(tab);
        tabData.push(eligible);
      }
    });

    if (tabData.length === 0) {
      return { status: 'no_tabs', reason: 'No eligible tabs in this window (all tabs are pinned or system pages)' };
    }

    await appendTabGroup({
      id: Date.now() + Math.floor(Math.random() * 1000),
      date: new Date().toISOString(),
      name: 'Window Group',
      tabs: tabData,
    });

    const idsToClose = savedTabs.map((t) => t.id).filter((id): id is number => id !== undefined);
    const remaining = tabs.filter((t) => t.id === undefined || !idsToClose.includes(t.id));
    if (remaining.length === 0) {
      await chrome.tabs.create({ url: 'chrome://newtab', windowId: tabs[0].windowId });
    }
    await closeSavedTabs(idsToClose);

    return { status: 'success', count: tabData.length };
  }

  /**
   * Saves the given tabs as one group. When `closeTabs` is set, closes the
   * tabs that were saved (never protected pinned tabs or internal pages) and
   * keeps the window open with a New Tab page if it would otherwise close.
   */
  async function saveSpecificTabs(tabsToSave: chrome.tabs.Tab[], closeTabs: boolean = true) {
    const prefs = await getUserPreferences();
    const savedTabs: chrome.tabs.Tab[] = [];
    const validTabs: { title: string; url: string }[] = [];

    tabsToSave.forEach((tab) => {
      const eligible = extractEligibleTab(tab, prefs.protectPinnedTabs);
      if (eligible) {
        savedTabs.push(tab);
        validTabs.push(eligible);
      }
    });

    if (validTabs.length === 0) {
      return { status: 'no_tabs', reason: 'Tabs are protected or system pages' };
    }

    const groupName = validTabs.length === 1
      ? truncateGroupName(validTabs[0].title, 'Saved Tab')
      : `Selected Tabs (${validTabs.length})`;

    await appendTabGroup({
      id: Date.now() + Math.floor(Math.random() * 1000),
      date: new Date().toISOString(),
      name: groupName,
      tabs: validTabs,
    });

    if (closeTabs) {
      const tabIds = savedTabs.map((t) => t.id).filter((id): id is number => id !== undefined);
      if (tabIds.length > 0) {
        const windowId = savedTabs[0]?.windowId;
        if (windowId !== undefined) {
          const windowTabs = await chrome.tabs.query({ windowId });
          const remaining = windowTabs.filter(t => t.id !== undefined && !tabIds.includes(t.id));
          if (remaining.length === 0) {
            await chrome.tabs.create({ url: 'chrome://newtab', windowId });
          }
        }
        await closeSavedTabs(tabIds);
      }
    }

    return { status: 'success', count: validTabs.length };
  }
});
