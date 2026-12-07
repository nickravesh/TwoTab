import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  saveGroups,
  getGroups,
  deleteGroup,
  deleteTabFromGroup,
  renameGroup,
  archiveGroup,
  unarchiveGroup,
  deleteArchivedGroup,
  migrateIfNeeded,
  importData,
  importOneTabOrPlainText,
  exportAsMarkdown,
  exportAsPlainText,
  exportAsHtmlBookmarks,
  exportAsCsv,
  clearAllData,
  runHealthCheck,
  appendTabGroup,
  addRecentlyClosedItem,
  getUserPreferences,
  setUserPreferences,
  saveRecentlyClosedItems,
  getRecentlyClosedItems,
  removeRecentlyClosedItem,
  clearRecentlyClosedItems,
  restoreTabGroup,
  restoreAllTabGroups,
  getSafeDomain,
  formatDisplayUrl,
  getRelativeTime,
  createRollingBackup,
  getRollingBackupSnapshots,
  restoreFromRollingBackup,
  safeStorageSet,
  copyToClipboardSafe,
  reorderTabsInGroup,
  deleteMultipleTabsFromGroup,
  addTabToGroup,
  setGroupColor,
  extractTabsToNewGroup,
  exportSingleGroupAsMarkdown,
  exportSingleGroupAsPlainText,
  restoreTabsAsChromeGroup,
  unwrapDormantUrl,
  unwrapDormantTitle,
  getDormantUrl,
  DEFAULT_USER_PREFERENCES,
  CURRENT_SCHEMA_VERSION,
  MAX_BACKUP_SNAPSHOTS,
  DERIVED_DATA_KEYS,
  deleteGroupFromAnyList,
  setGroupTabs,
  generateUniqueGroupId,
  updateGroups,
  getFaviconUrl,
  type TabGroup,
} from './storage';

// In-memory store to simulate chrome.storage.local
let mockStorageStore: Record<string, any> = {};
let mockLastError: { message: string } | null = null;

// Mock global chrome object before tests run
const mockChrome = {
  runtime: {
    get lastError() {
      return mockLastError;
    },
    getURL: vi.fn((path: string) => `chrome-extension://twotab/${path}`),
  },
  tabs: {
    create: vi.fn((props: { url: string; active?: boolean }) => Promise.resolve({ id: 100, ...props })),
    discard: vi.fn((tabId: number) => Promise.resolve({ id: tabId, discarded: true })),
    group: vi.fn((props: { tabIds: number[] }) => Promise.resolve(777)),
    onUpdated: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  },
  tabGroups: {
    update: vi.fn((groupId: number, props: { title?: string; color?: string }) => Promise.resolve({ id: groupId, ...props })),
  },
  windows: {
    create: vi.fn((props: { url?: string | string[]; focused?: boolean }) => Promise.resolve({ id: 200, tabs: [{ id: 101, url: props.url }], ...props })),
  },
  storage: {
    local: {
      get: vi.fn((keys: string | string[] | null, callback?: (result: Record<string, any>) => void) => {
        let result: Record<string, any> = {};
        if (keys === null) {
          result = JSON.parse(JSON.stringify(mockStorageStore));
        } else if (typeof keys === 'string') {
          if (mockStorageStore[keys] !== undefined) {
            result[keys] = JSON.parse(JSON.stringify(mockStorageStore[keys]));
          }
        } else if (Array.isArray(keys)) {
          keys.forEach((k) => {
            if (mockStorageStore[k] !== undefined) {
              result[k] = JSON.parse(JSON.stringify(mockStorageStore[k]));
            }
          });
        }
        if (callback) callback(result);
        return Promise.resolve(result);
      }),
      set: vi.fn((data: Record<string, any>, callback?: () => void) => {
        if (!mockLastError) {
          Object.assign(mockStorageStore, JSON.parse(JSON.stringify(data)));
        }
        if (callback) callback();
        return Promise.resolve();
      }),
      remove: vi.fn((keys: string | string[], callback?: () => void) => {
        const keyList = Array.isArray(keys) ? keys : [keys];
        keyList.forEach((k) => delete mockStorageStore[k]);
        if (callback) callback();
        return Promise.resolve();
      }),
      clear: vi.fn((callback?: () => void) => {
        mockStorageStore = {};
        if (callback) callback();
        return Promise.resolve();
      }),
      getBytesInUse: vi.fn(() => Promise.resolve(1024)),
    },
  },
};

(globalThis as any).chrome = mockChrome;

describe('TwoTab Storage Engine Reliability Unit Tests', () => {
  beforeEach(() => {
    mockStorageStore = {};
    mockLastError = null;
    vi.clearAllMocks();
  });

  // ---------------------------------------------------------------------------
  // 1. StorageQueue Mutex & Concurrent Write Safety
  // ---------------------------------------------------------------------------
  it('StorageQueue Mutex: executes concurrent writes sequentially without state loss', async () => {
    const group1: TabGroup = { id: 101, date: '2026-08-11T00:00:00Z', name: 'Group 1', tabs: [{ title: 'Tab 1', url: 'https://example.com/1' }] };
    const group2: TabGroup = { id: 102, date: '2026-08-11T00:00:00Z', name: 'Group 2', tabs: [{ title: 'Tab 2', url: 'https://example.com/2' }] };
    const group3: TabGroup = { id: 103, date: '2026-08-11T00:00:00Z', name: 'Group 3', tabs: [{ title: 'Tab 3', url: 'https://example.com/3' }] };

    // Fire 3 save operations concurrently without awaiting individually
    const p1 = saveGroups([group1]);
    const p2 = saveGroups([group1, group2]);
    const p3 = saveGroups([group1, group2, group3]);

    await Promise.all([p1, p2, p3]);

    const finalGroups = await getGroups();
    expect(finalGroups).toHaveLength(3);
    expect(finalGroups.map(g => g.id)).toEqual([101, 102, 103]);
  });

  // ---------------------------------------------------------------------------
  // 2. safeStorageSet Error Detection
  // ---------------------------------------------------------------------------
  it('safeStorageSet Error Handling: throws error when chrome.runtime.lastError occurs', async () => {
    mockLastError = { message: 'QuotaExceededError: Storage quota exceeded' };

    const group: TabGroup = { id: 201, date: '2026-08-11T00:00:00Z', name: 'Test', tabs: [] };

    await expect(saveGroups([group])).rejects.toThrow('Storage write failed: QuotaExceededError: Storage quota exceeded');
  });

  // ---------------------------------------------------------------------------
  // 3. Schema Migration (migrateIfNeeded)
  // ---------------------------------------------------------------------------
  it('Schema Migration: migrates v0 storage state to CURRENT_SCHEMA_VERSION preserving tab data', async () => {
    const legacyGroup: TabGroup = { id: 301, date: '2026-08-10T00:00:00Z', name: 'Legacy Group', tabs: [{ title: 'Tab', url: 'https://legacy.com' }] };
    mockStorageStore = {
      tabGroups: [legacyGroup],
      // missing _schemaVersion
    };

    await migrateIfNeeded();

    expect(mockStorageStore._schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(mockStorageStore.tabGroups).toHaveLength(1);
    expect(mockStorageStore.tabGroups[0].name).toBe('Legacy Group');
  });

  // ---------------------------------------------------------------------------
  // 4. Import Hardening: File Size Limit & Duplicate ID Rejection
  // ---------------------------------------------------------------------------
  it('Import Hardening: rejects payloads larger than 50 MB', async () => {
    // Generate string larger than 50 MB
    const hugePayload = 'a'.repeat(50 * 1024 * 1024 + 1);

    const result = await importData(hugePayload);
    expect(result).toBe(false);
  });

  it('Import Hardening: rejects files containing duplicate group IDs', async () => {
    const duplicateIdImport = JSON.stringify({
      tabGroups: [
        { id: 401, date: '2026-08-11T00:00:00Z', name: 'Group A', tabs: [{ title: 'T1', url: 'https://a.com' }] },
        { id: 401, date: '2026-08-11T00:00:00Z', name: 'Group B (Duplicate ID)', tabs: [{ title: 'T2', url: 'https://b.com' }] }
      ]
    });

    const result = await importData(duplicateIdImport);
    expect(result).toBe(false);
  });

  it('Import Hardening: imports valid payload correctly', async () => {
    const validImport = JSON.stringify({
      tabGroups: [
        { id: 501, date: '2026-08-11T00:00:00Z', name: 'Group 501', tabs: [{ title: 'T1', url: 'https://a.com' }] }
      ],
      archivedGroups: [
        { id: 502, date: '2026-08-11T00:00:00Z', name: 'Group 502', tabs: [{ title: 'T2', url: 'https://b.com' }] }
      ]
    });

    const result = await importData(validImport);
    expect(result).toBe(true);
    expect(mockStorageStore.tabGroups).toHaveLength(1);
    expect(mockStorageStore.archivedGroups).toHaveLength(1);
  });

  // ---------------------------------------------------------------------------
  // 5. Emergency Backups (clearAllData)
  // ---------------------------------------------------------------------------
  it('Clear All Data: snapshots the library into the rolling ring, then removes data keys and caches', async () => {
    const activeGroup: TabGroup = { id: 601, date: '2026-08-11T00:00:00Z', name: 'Active', tabs: [{ title: 'T1', url: 'https://active.com' }] };
    mockStorageStore = {
      tabGroups: [activeGroup],
      archivedGroups: [],
      recentlyClosed: [{ id: 'c1', title: 'Closed', url: 'https://closed.com', timestamp: '2026-08-11' }],
      twotab_user_preferences: { ...DEFAULT_USER_PREFERENCES, cardDensity: 'list' },
      twotab_semantic_scan_cache: { version: 1 },
      twotab_link_health_cache: { 'https://active.com': { status: 'healthy' } },
      twotab_link_health_scan_state: { isScanning: false },
      _emergencyBackup: { timestamp: 1, data: {} },
    };

    await clearAllData();

    // Data keys and derived caches are removed
    expect(mockStorageStore.tabGroups).toBeUndefined();
    expect(mockStorageStore.archivedGroups).toBeUndefined();
    expect(mockStorageStore.recentlyClosed).toBeUndefined();
    expect(mockStorageStore.twotab_semantic_scan_cache).toBeUndefined();
    expect(mockStorageStore.twotab_link_health_cache).toBeUndefined();
    expect(mockStorageStore.twotab_link_health_scan_state).toBeUndefined();
    expect(mockStorageStore._emergencyBackup).toBeUndefined();

    // Preferences survive
    expect(mockStorageStore.twotab_user_preferences.cardDensity).toBe('list');

    // The pre-clear library is restorable from the rolling ring
    const snapshots = await getRollingBackupSnapshots();
    expect(snapshots[0].data.tabGroups?.[0].id).toBe(601);
    expect(await restoreFromRollingBackup(snapshots[0].timestamp)).toBe(true);
    expect(mockStorageStore.tabGroups[0].id).toBe(601);
  });

  it('Clear All Data: DERIVED_DATA_KEYS stay in sync with the modules that own those caches', async () => {
    const { LINK_HEALTH_CACHE_KEY, LINK_HEALTH_SCAN_STATE_KEY } = await import('./linkHealth');
    const { SCAN_CACHE_STORAGE_KEY } = await import('./semantic/scanCache');
    expect([...DERIVED_DATA_KEYS].sort()).toEqual(
      [LINK_HEALTH_CACHE_KEY, LINK_HEALTH_SCAN_STATE_KEY, SCAN_CACHE_STORAGE_KEY].sort()
    );
  });

  // ---------------------------------------------------------------------------
  // 6. Startup Health Check
  // ---------------------------------------------------------------------------
  it('Startup Health Check: verifies intact storage structure', async () => {
    mockStorageStore = {
      tabGroups: [{ id: 701, date: '2026-08-11', tabs: [{ title: 'A', url: 'https://a.com' }] }]
    };

    const health = await runHealthCheck();
    expect(health.valid).toBe(true);
    expect(health.errors).toHaveLength(0);
  });

  // ---------------------------------------------------------------------------
  // 7. User Workflow Preferences
  // ---------------------------------------------------------------------------
  it('User Preferences: returns defaults when unconfigured', async () => {
    const prefs = await getUserPreferences();
    expect(prefs).toEqual(DEFAULT_USER_PREFERENCES);
    expect(prefs.protectPinnedTabs).toBe(true);
    expect(prefs.restoreDestination).toBe('new_window');
    expect(prefs.restoreBehavior).toBe('keep');
    expect(prefs.enableFilmGrain).toBe(true);
    expect(prefs.cardDensity).toBe('comfortable');
    expect(prefs.ambientGlow).toBe('subtle');
    expect(prefs.faviconStyle).toBe('color');
    expect(prefs.uiScale).toBe('standard');
    expect(prefs.oledBlack).toBe(false);
  });

  it('User Preferences: updates and persists partial preferences', async () => {
    await setUserPreferences({ restoreDestination: 'current_window', restoreBehavior: 'remove' });
    const prefs = await getUserPreferences();
    expect(prefs.restoreDestination).toBe('current_window');
    expect(prefs.restoreBehavior).toBe('remove');
    expect(prefs.protectPinnedTabs).toBe(true); // Retains default for untouched fields
  });

  // ---------------------------------------------------------------------------
  // 8. Tab Group Restoration Engine
  // ---------------------------------------------------------------------------
  it('Restoration Engine: opens in new window when configured for new_window', async () => {
    const group: TabGroup = {
      id: 801,
      date: '2026-08-11',
      name: 'Work',
      tabs: [
        { title: 'A', url: 'https://a.com' },
        { title: 'B', url: 'https://b.com' },
      ],
    };

    const result = await restoreTabGroup(group, {
      protectPinnedTabs: true,
      restoreDestination: 'new_window',
      restoreBehavior: 'keep',
      recentlyClosedLimit: 50,
    });

    expect(result.count).toBe(2);
    expect(result.removed).toBe(false);
    expect(mockChrome.windows.create).toHaveBeenCalledWith({
      url: ['https://a.com', 'https://b.com'],
      focused: true,
    });
  });

  it('Restoration Engine: opens individual tabs when configured for current_window', async () => {
    const group: TabGroup = {
      id: 802,
      date: '2026-08-11',
      name: 'Docs',
      tabs: [{ title: 'Docs', url: 'https://docs.com' }],
    };

    const result = await restoreTabGroup(group, {
      protectPinnedTabs: true,
      restoreDestination: 'current_window',
      restoreBehavior: 'keep',
      recentlyClosedLimit: 50,
    });

    expect(result.count).toBe(1);
    expect(result.removed).toBe(false);
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({
      url: 'https://docs.com',
      active: false,
    });
  });

  it('Restoration Engine: removes group from storage when restoreBehavior is "remove"', async () => {
    const group: TabGroup = {
      id: 803,
      date: '2026-08-11',
      name: 'Temporary',
      tabs: [{ title: 'Temp', url: 'https://temp.com' }],
    };
    mockStorageStore = {
      tabGroups: [group],
    };

    const result = await restoreTabGroup(group, {
      protectPinnedTabs: true,
      restoreDestination: 'new_window',
      restoreBehavior: 'remove',
      recentlyClosedLimit: 50,
    });

    expect(result.count).toBe(1);
    expect(result.removed).toBe(true);
    expect(mockStorageStore.tabGroups).toEqual([]);
  });

  // ---------------------------------------------------------------------------
  // 9. Configurable Recently Closed Retention Limits
  // ---------------------------------------------------------------------------
  it('Retention Limit: trims recently closed items dynamically based on user preferences', async () => {
    // Set custom limit to 3
    await setUserPreferences({ recentlyClosedLimit: 3 });

    const items = [
      { id: 'c1', title: 'T1', url: 'https://1.com', timestamp: '2026-08-11' },
      { id: 'c2', title: 'T2', url: 'https://2.com', timestamp: '2026-08-11' },
      { id: 'c3', title: 'T3', url: 'https://3.com', timestamp: '2026-08-11' },
      { id: 'c4', title: 'T4', url: 'https://4.com', timestamp: '2026-08-11' },
      { id: 'c5', title: 'T5', url: 'https://5.com', timestamp: '2026-08-11' },
    ];

    await saveRecentlyClosedItems(items);
    const stored = await getRecentlyClosedItems();

    expect(stored.length).toBe(3);
    expect(stored.map(i => i.id)).toEqual(['c1', 'c2', 'c3']);
  });

  // ---------------------------------------------------------------------------
  // 10. Multi-Format Exporters
  // ---------------------------------------------------------------------------
  it('Multi-Format Export: generates valid Markdown outline with links', async () => {
    mockStorageStore = {
      tabGroups: [
        {
          id: 1,
          date: '2026-08-11T12:00:00Z',
          name: 'Research',
          tabs: [
            { title: 'Google', url: 'https://google.com' },
            { title: 'GitHub', url: 'https://github.com' },
          ],
        },
      ],
      archivedGroups: [],
    };

    const md = await exportAsMarkdown();
    expect(md).toContain('# TwoTab Saved Collections');
    expect(md).toContain('### Research');
    expect(md).toContain('- [Google](https://google.com)');
    expect(md).toContain('- [GitHub](https://github.com)');
  });

  it('Multi-Format Export: generates OneTab-compatible plain text list', async () => {
    mockStorageStore = {
      tabGroups: [
        {
          id: 1,
          date: '2026-08-11T12:00:00Z',
          name: 'Group 1',
          tabs: [
            { title: 'A', url: 'https://a.com' },
            { title: 'B', url: 'https://b.com' },
          ],
        },
        {
          id: 2,
          date: '2026-08-11T12:00:00Z',
          name: 'Group 2',
          tabs: [
            { title: 'C', url: 'https://c.com' },
          ],
        },
      ],
    };

    const txt = await exportAsPlainText();
    expect(txt).toContain('https://a.com | A');
    expect(txt).toContain('https://b.com | B');
    expect(txt).toContain('https://c.com | C');
  });

  it('Multi-Format Export: generates valid Netscape HTML Bookmarks and CSV', async () => {
    mockStorageStore = {
      tabGroups: [
        {
          id: 1,
          date: '2026-08-11T12:00:00Z',
          name: 'Dev & Design',
          tabs: [{ title: 'Figma', url: 'https://figma.com' }],
        },
      ],
    };

    const html = await exportAsHtmlBookmarks();
    expect(html).toContain('<!DOCTYPE NETSCAPE-Bookmark-file-1>');
    expect(html).toContain('Dev &amp; Design</H3>');
    expect(html).toContain('<A HREF="https://figma.com"');

    const csv = await exportAsCsv();
    expect(csv).toContain('"Section","Group Name","Tab Title","URL","Saved Date"');
    expect(csv).toContain('"Active","Dev & Design","Figma","https://figma.com"');
  });

  // ---------------------------------------------------------------------------
  // 11. Multi-Source Importers (Merge vs Replace)
  // ---------------------------------------------------------------------------
  it('Import Engine: merges JSON backup without duplicate ID collisions', async () => {
    mockStorageStore = {
      tabGroups: [
        { id: 100, date: '2026-08-11', name: 'Existing Group', tabs: [{ title: 'E', url: 'https://e.com' }] },
      ],
      archivedGroups: [],
    };

    const importPayload = JSON.stringify({
      tabGroups: [
        { id: 100, date: '2026-08-11', name: 'Imported Group (Colliding ID)', tabs: [{ title: 'I', url: 'https://i.com' }] },
      ],
    });

    const success = await importData(importPayload, 'merge');
    expect(success).toBe(true);
    expect(mockStorageStore.tabGroups.length).toBe(2);
    // IDs should be unique
    const ids = mockStorageStore.tabGroups.map((g: TabGroup) => g.id);
    expect(new Set(ids).size).toBe(2);
  });

  it('Import Engine: parses OneTab plain text and multi-group blocks', async () => {
    mockStorageStore = { tabGroups: [] };

    const oneTabText = `
https://site1.com | Site One
https://site2.com | Site Two

https://site3.com | Site Three
`;

    const res = await importOneTabOrPlainText(oneTabText, 'replace');
    expect(res.success).toBe(true);
    expect(res.importedGroupsCount).toBe(2);
    expect(res.importedTabsCount).toBe(3);
    expect(mockStorageStore.tabGroups.length).toBe(2);
    expect(mockStorageStore.tabGroups[0].tabs.length).toBe(2);
    expect(mockStorageStore.tabGroups[1].tabs.length).toBe(1);
  });

  // ---------------------------------------------------------------------------
  // 12. Tab Group Operations & Mutations
  // ---------------------------------------------------------------------------
  it('Group Operations: deleteGroup removes matching group from storage', async () => {
    mockStorageStore = {
      tabGroups: [
        { id: 1, date: '2026-08-11', name: 'Group 1', tabs: [{ title: 'A', url: 'https://a.com' }] },
        { id: 2, date: '2026-08-11', name: 'Group 2', tabs: [{ title: 'B', url: 'https://b.com' }] },
      ],
    };

    await deleteGroup(1);
    expect(mockStorageStore.tabGroups.length).toBe(1);
    expect(mockStorageStore.tabGroups[0].id).toBe(2);
  });

  it('Group Operations: deleteTabFromGroup removes specific tab and auto-deletes group when empty', async () => {
    mockStorageStore = {
      tabGroups: [
        {
          id: 1,
          date: '2026-08-11',
          name: 'Group 1',
          tabs: [
            { title: 'A', url: 'https://a.com' },
            { title: 'B', url: 'https://b.com' },
          ],
        },
      ],
    };

    // Remove first tab -> group still has 1 tab
    await deleteTabFromGroup(1, 'https://a.com');
    expect(mockStorageStore.tabGroups.length).toBe(1);
    expect(mockStorageStore.tabGroups[0].tabs.length).toBe(1);
    expect(mockStorageStore.tabGroups[0].tabs[0].url).toBe('https://b.com');

    // Remove last tab -> group itself is removed from storage
    await deleteTabFromGroup(1, 'https://b.com');
    expect(mockStorageStore.tabGroups.length).toBe(0);
  });

  it('Group Operations: renameGroup updates group name with trimmed whitespace', async () => {
    mockStorageStore = {
      tabGroups: [
        { id: 1, date: '2026-08-11', name: 'Original Name', tabs: [{ title: 'A', url: 'https://a.com' }] },
      ],
    };

    await renameGroup(1, '   New Renamed Group   ');
    expect(mockStorageStore.tabGroups[0].name).toBe('New Renamed Group');
  });

  // ---------------------------------------------------------------------------
  // 13. Archiving & Lifecycle Engine
  // ---------------------------------------------------------------------------
  it('Archiving Engine: archiveGroup transfers group from active to archive', async () => {
    mockStorageStore = {
      tabGroups: [
        { id: 501, date: '2026-08-11', name: 'To Archive', tabs: [{ title: 'A', url: 'https://a.com' }] },
      ],
      archivedGroups: [],
    };

    await archiveGroup(501);
    expect(mockStorageStore.tabGroups.length).toBe(0);
    expect(mockStorageStore.archivedGroups.length).toBe(1);
    expect(mockStorageStore.archivedGroups[0].id).toBe(501);
  });

  it('Archiving Engine: unarchiveGroup transfers group from archive back to active', async () => {
    mockStorageStore = {
      tabGroups: [],
      archivedGroups: [
        { id: 502, date: '2026-08-11', name: 'Archived Group', tabs: [{ title: 'A', url: 'https://a.com' }] },
      ],
    };

    await unarchiveGroup(502);
    expect(mockStorageStore.archivedGroups.length).toBe(0);
    expect(mockStorageStore.tabGroups.length).toBe(1);
    expect(mockStorageStore.tabGroups[0].id).toBe(502);
  });

  it('Archiving Engine: deleteArchivedGroup permanently removes group from archive', async () => {
    mockStorageStore = {
      archivedGroups: [
        { id: 503, date: '2026-08-11', name: 'Archive 1', tabs: [{ title: 'A', url: 'https://a.com' }] },
        { id: 504, date: '2026-08-11', name: 'Archive 2', tabs: [{ title: 'B', url: 'https://b.com' }] },
      ],
    };

    await deleteArchivedGroup(503);
    expect(mockStorageStore.archivedGroups.length).toBe(1);
    expect(mockStorageStore.archivedGroups[0].id).toBe(504);
  });

  // ---------------------------------------------------------------------------
  // 14. Batch Restoration Engine (restoreAllTabGroups)
  // ---------------------------------------------------------------------------
  it('Batch Restoration: restores multiple groups in dedicated windows and removes from storage', async () => {
    const groups: TabGroup[] = [
      { id: 601, date: '2026-08-11', name: 'Group 1', tabs: [{ title: '1', url: 'https://1.com' }] },
      { id: 602, date: '2026-08-11', name: 'Group 2', tabs: [{ title: '2', url: 'https://2.com' }] },
    ];
    mockStorageStore = { tabGroups: [...groups] };

    const result = await restoreAllTabGroups(groups, {
      protectPinnedTabs: true,
      restoreDestination: 'new_window',
      restoreBehavior: 'remove',
      recentlyClosedLimit: 50,
    });

    expect(result.groupsCount).toBe(2);
    expect(result.count).toBe(2);
    expect(result.removed).toBe(true);
    expect(mockStorageStore.tabGroups).toEqual([]);
    expect(mockChrome.windows.create).toHaveBeenCalledWith({
      url: ['https://1.com', 'https://2.com'],
      focused: true,
    });
  });

  it('Batch Restoration: restores tabs into current window when configured', async () => {
    const groups: TabGroup[] = [
      { id: 603, date: '2026-08-11', name: 'Group 3', tabs: [{ title: '3', url: 'https://3.com' }] },
    ];
    mockStorageStore = { tabGroups: [...groups] };

    const result = await restoreAllTabGroups(groups, {
      protectPinnedTabs: true,
      restoreDestination: 'current_window',
      restoreBehavior: 'keep',
      recentlyClosedLimit: 50,
    });

    expect(result.groupsCount).toBe(1);
    expect(result.count).toBe(1);
    expect(result.removed).toBe(false);
    expect(mockStorageStore.tabGroups.length).toBe(1);
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: 'https://3.com', active: false });
  });

  // ---------------------------------------------------------------------------
  // 15. URL Sanitization & Domain Formatting Utilities
  // ---------------------------------------------------------------------------
  it('URL Utilities: getSafeDomain extracts clean domains and rejects invalid protocols', () => {
    expect(getSafeDomain('https://github.com/nickravesh/TwoTab')).toBe('github.com');
    expect(getSafeDomain('http://localhost:3000/dashboard')).toBe('localhost');
    expect(getSafeDomain('https://sub.domain.example.co.uk/page?id=1')).toBe('sub.domain.example.co.uk');

    // Should return null for non-http protocols or malformed inputs
    expect(getSafeDomain('javascript:alert(1)')).toBeNull();
    expect(getSafeDomain('data:text/html,<h1>Hello</h1>')).toBeNull();
    expect(getSafeDomain('chrome-extension://xyz/popup.html')).toBeNull();
    expect(getSafeDomain('')).toBeNull();
  });

  it('URL Utilities: formatDisplayUrl handles URI decoding and fallbacks cleanly', () => {
    expect(formatDisplayUrl('https://example.com/search%20query')).toBe('https://example.com/search query');
    expect(formatDisplayUrl('https://github.com/nickravesh')).toBe('https://github.com/nickravesh');
    expect(formatDisplayUrl('')).toBe('');
  });

  it('URL Utilities: getRelativeTime formats elapsed time human-readably', () => {
    const now = Date.now();
    const tenSecAgo = new Date(now - 10 * 1000).toISOString();
    const fiveMinAgo = new Date(now - 5 * 60 * 1000).toISOString();
    const threeHoursAgo = new Date(now - 3 * 3600 * 1000).toISOString();
    const yesterday = new Date(now - 25 * 3600 * 1000).toISOString();
    const fiveDaysAgo = new Date(now - 5 * 24 * 3600 * 1000).toISOString();

    expect(getRelativeTime(tenSecAgo)).toBe('just now');
    expect(getRelativeTime(fiveMinAgo)).toBe('5m ago');
    expect(getRelativeTime(threeHoursAgo)).toBe('3h ago');
    expect(getRelativeTime(yesterday)).toBe('yesterday');
    expect(getRelativeTime(fiveDaysAgo)).toBe('5d ago');
    expect(getRelativeTime('')).toBe('N/A');
  });

  // ---------------------------------------------------------------------------
  // 16. Rolling Backups & Snapshots
  // ---------------------------------------------------------------------------
  it('Rolling Backups: creates snapshots, deduplicates unchanged data, trims to MAX_BACKUP_SNAPSHOTS, and restores successfully', async () => {
    mockStorageStore = {
      tabGroups: [{ id: 101, date: '2026-08-11', name: 'Snapshot Tab', tabs: [{ title: 'A', url: 'https://a.com' }] }],
      archivedGroups: [{ id: 201, date: '2026-08-11', name: 'Archived Tab', tabs: [] }],
      _backupSnapshots: Array.from({ length: MAX_BACKUP_SNAPSHOTS }, (_, i) => ({
        timestamp: (i + 1) * 1000,
        data: { tabGroups: [] },
      })),
    };

    // 1. First backup with new data should succeed
    const createdFirst = await createRollingBackup();
    expect(createdFirst).toBe(true);

    const snapshots = await getRollingBackupSnapshots();
    expect(snapshots.length).toBe(MAX_BACKUP_SNAPSHOTS);
    // Most recent snapshot should be first (sorted desc), oldest evicted
    expect(snapshots[0].data.tabGroups?.length).toBe(1);
    expect(snapshots[0].data.tabGroups?.[0].id).toBe(101);
    expect(snapshots.some((s) => s.timestamp === 1000)).toBe(false);

    // 2. Identical data is never duplicated — not even when forced
    expect(await createRollingBackup()).toBe(false);
    expect(await createRollingBackup(true)).toBe(false);
    expect((await getRollingBackupSnapshots()).length).toBe(MAX_BACKUP_SNAPSHOTS);

    // 3. Restoring snapshots the current state first, so the restore is undoable
    mockStorageStore.tabGroups = [{ id: 999, date: '2026-08-12', name: 'Newer', tabs: [{ title: 'B', url: 'https://b.com' }] }];
    const restored = await restoreFromRollingBackup(snapshots[0].timestamp);
    expect(restored).toBe(true);
    expect(mockStorageStore.tabGroups.length).toBe(1);
    expect(mockStorageStore.tabGroups[0].id).toBe(101);
    const after = await getRollingBackupSnapshots();
    expect(after[0].data.tabGroups?.[0].id).toBe(999);
  });

  it('Rolling Backups: force bypasses only the empty-library check', async () => {
    mockStorageStore = { tabGroups: [], archivedGroups: [] };
    expect(await createRollingBackup(false)).toBe(false);
    expect(await createRollingBackup(true)).toBe(true);
    expect((await getRollingBackupSnapshots()).length).toBe(1);
  });

  // ---------------------------------------------------------------------------
  // 17. Recently Closed History Management
  // ---------------------------------------------------------------------------
  it('Recently Closed: removeRecentlyClosedItem and clearRecentlyClosedItems manage history', async () => {
    mockStorageStore = {
      recentlyClosed: [
        { id: 'close_1', title: 'T1', url: 'https://1.com', timestamp: '2026-08-11' },
        { id: 'close_2', title: 'T2', url: 'https://2.com', timestamp: '2026-08-11' },
      ],
    };

    // Remove single closed item
    await removeRecentlyClosedItem('close_1');
    expect(mockStorageStore.recentlyClosed.length).toBe(1);
    expect(mockStorageStore.recentlyClosed[0].id).toBe('close_2');

    // Clear all closed history
    await clearRecentlyClosedItems();
    const remaining = await getRecentlyClosedItems();
    expect(remaining).toEqual([]);
  });

  // ---------------------------------------------------------------------------
  // 18. Import Edge Cases (Markdown links & Replace mode)
  // ---------------------------------------------------------------------------
  it('Import Engine: parses markdown links format [Title](URL) in text import', async () => {
    mockStorageStore = { tabGroups: [] };

    const mdText = `
- [GitHub](https://github.com)
- [Google Search](https://google.com)
`;

    const res = await importOneTabOrPlainText(mdText, 'merge');
    expect(res.success).toBe(true);
    expect(res.importedTabsCount).toBe(2);
    expect(mockStorageStore.tabGroups[0].tabs[0].title).toBe('GitHub');
    expect(mockStorageStore.tabGroups[0].tabs[0].url).toBe('https://github.com');
  });

  it('Import Engine: replace mode wipes existing data and installs imported state', async () => {
    mockStorageStore = {
      tabGroups: [{ id: 99, date: '2026-08-11', name: 'Old Group', tabs: [{ title: 'Old', url: 'https://old.com' }] }],
      archivedGroups: [{ id: 98, date: '2026-08-11', name: 'Old Archive', tabs: [] }],
    };

    const payload = JSON.stringify({
      tabGroups: [{ id: 1, date: '2026-08-11', name: 'New Group', tabs: [{ title: 'New', url: 'https://new.com' }] }],
      archivedGroups: [],
    });

    const success = await importData(payload, 'replace');
    expect(success).toBe(true);
    expect(mockStorageStore.tabGroups.length).toBe(1);
    expect(mockStorageStore.tabGroups[0].id).toBe(1);
    expect(mockStorageStore.archivedGroups.length).toBe(0);
  });

  // ---------------------------------------------------------------------------
  // 19. safeStorageSet Serialization
  // ---------------------------------------------------------------------------
  it('safeStorageSet: writes data safely into storage engine', async () => {
    await safeStorageSet({ customKey: 'hello_twotab' });
    expect(mockStorageStore.customKey).toBe('hello_twotab');
  });

  // ---------------------------------------------------------------------------
  // 20. Clipboard Safe Engine
  // ---------------------------------------------------------------------------
  it('copyToClipboardSafe: handles empty text and copies with navigator.clipboard or fallback', async () => {
    const emptyResult = await copyToClipboardSafe('');
    expect(emptyResult).toBe(false);

    // Mock navigator.clipboard
    const mockWriteText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: mockWriteText,
      },
      configurable: true,
      writable: true,
    });

    const success = await copyToClipboardSafe('https://example.com');
    expect(success).toBe(true);
    expect(mockWriteText).toHaveBeenCalledWith('https://example.com');
  });

  // ---------------------------------------------------------------------------
  // 21. Inspector Tab Group Operations (Reorder, Batch Delete, Add, Color, Extract)
  // ---------------------------------------------------------------------------
  it('reorderTabsInGroup: reorders tabs within a group accurately', async () => {
    mockStorageStore = {
      tabGroups: [
        {
          id: 801,
          date: '2026-08-11',
          name: 'Reorder Test',
          tabs: [
            { title: 'Tab 0', url: 'https://0.com' },
            { title: 'Tab 1', url: 'https://1.com' },
            { title: 'Tab 2', url: 'https://2.com' },
          ],
        },
      ],
    };

    await reorderTabsInGroup(801, 0, 2);
    expect(mockStorageStore.tabGroups[0].tabs.map((t: any) => t.title)).toEqual(['Tab 1', 'Tab 2', 'Tab 0']);
  });

  it('deleteMultipleTabsFromGroup: deletes selected tabs by index and cleans empty groups', async () => {
    mockStorageStore = {
      tabGroups: [
        {
          id: 802,
          date: '2026-08-11',
          name: 'Batch Delete Test',
          tabs: [
            { title: 'Tab A', url: 'https://a.com' },
            { title: 'Tab B', url: 'https://b.com' },
            { title: 'Tab C', url: 'https://c.com' },
          ],
        },
      ],
    };

    await deleteMultipleTabsFromGroup(802, [0, 2]);
    expect(mockStorageStore.tabGroups[0].tabs.length).toBe(1);
    expect(mockStorageStore.tabGroups[0].tabs[0].title).toBe('Tab B');

    // Deleting the last tab removes the group
    await deleteMultipleTabsFromGroup(802, [0]);
    expect(mockStorageStore.tabGroups.length).toBe(0);
  });

  it('addTabToGroup: appends new tab safely', async () => {
    mockStorageStore = {
      tabGroups: [
        {
          id: 803,
          date: '2026-08-11',
          name: 'Add Tab Test',
          tabs: [{ title: 'Existing', url: 'https://existing.com' }],
        },
      ],
    };

    await addTabToGroup(803, { title: 'New Tab', url: 'https://newtab.com' });
    expect(mockStorageStore.tabGroups[0].tabs.length).toBe(2);
    expect(mockStorageStore.tabGroups[0].tabs[1].url).toBe('https://newtab.com');
  });

  it('setGroupColor: updates group color accent', async () => {
    mockStorageStore = {
      tabGroups: [
        {
          id: 804,
          date: '2026-08-11',
          name: 'Color Test',
          tabs: [{ title: 'Tab', url: 'https://tab.com' }],
        },
      ],
    };

    await setGroupColor(804, 'purple');
    expect(mockStorageStore.tabGroups[0].color).toBe('purple');
  });

  it('extractTabsToNewGroup: splits selected tabs into a new group atomically', async () => {
    mockStorageStore = {
      tabGroups: [
        {
          id: 805,
          date: '2026-08-11',
          name: 'Source Group',
          color: 'cyan',
          tabs: [
            { title: 'Tab 1', url: 'https://1.com' },
            { title: 'Tab 2', url: 'https://2.com' },
            { title: 'Tab 3', url: 'https://3.com' },
          ],
        },
      ],
    };

    const newId = await extractTabsToNewGroup(805, [0, 2], 'Extracted Project');
    expect(newId).toBeTruthy();
    expect(mockStorageStore.tabGroups.length).toBe(2);
    expect(mockStorageStore.tabGroups[0].name).toBe('Extracted Project');
    expect(mockStorageStore.tabGroups[0].tabs.length).toBe(2);
    expect(mockStorageStore.tabGroups[0].color).toBe('cyan');
    // Source group has 1 tab left
    expect(mockStorageStore.tabGroups[1].tabs.length).toBe(1);
    expect(mockStorageStore.tabGroups[1].tabs[0].title).toBe('Tab 2');
  });

  it('exportSingleGroup formats markdown and plaintext correctly', () => {
    const group: TabGroup = {
      id: 806,
      date: '2026-08-11T12:00:00Z',
      name: 'Single Export Test',
      tabs: [
        { title: 'Alpha [Special]', url: 'https://alpha.com' },
        { title: 'Beta', url: 'https://beta.com' },
      ],
    };

    const md = exportSingleGroupAsMarkdown(group);
    expect(md).toContain('## Single Export Test (2 tabs)');
    expect(md).toContain('- [Alpha Special](https://alpha.com)');
    expect(md).toContain('- [Beta](https://beta.com)');

    const txt = exportSingleGroupAsPlainText(group);
    expect(txt).toBe('https://alpha.com | Alpha [Special]\nhttps://beta.com | Beta');
  });

  describe('URL Parsing & Formatting Helpers', () => {
    it('getSafeDomain: correctly extracts hostnames and handles edge cases', () => {
      expect(getSafeDomain('https://www.google.com/search?q=test')).toBe('www.google.com');
      expect(getSafeDomain('http://sub.domain.example.co.uk:8080/path')).toBe('sub.domain.example.co.uk');
      expect(getSafeDomain('https://192.168.1.1/dashboard')).toBe('192.168.1.1');
      expect(getSafeDomain('https://localhost:3000')).toBe('localhost');

      // Invalid or non-web protocols return null
      expect(getSafeDomain('about:blank')).toBeNull();
      expect(getSafeDomain('javascript:void(0)')).toBeNull();
      expect(getSafeDomain('')).toBeNull();
      expect(getSafeDomain('invalid-url-string')).toBeNull();
    });

    it('formatDisplayUrl: handles URI decoding and fallbacks cleanly', () => {
      expect(formatDisplayUrl('https://example.com/hello%20world')).toBe('https://example.com/hello world');
      expect(formatDisplayUrl('https://example.com/path?q=1')).toBe('https://example.com/path?q=1');
      expect(formatDisplayUrl('')).toBe('');
    });

    it('getRelativeTime: formats relative intervals accurately', () => {
      const now = new Date();
      expect(getRelativeTime(now.toISOString())).toBe('just now');

      const fiveMinutesAgo = new Date(now.getTime() - 5 * 60 * 1000);
      expect(getRelativeTime(fiveMinutesAgo.toISOString())).toBe('5m ago');

      const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);
      expect(getRelativeTime(twoHoursAgo.toISOString())).toBe('2h ago');

      const yesterday = new Date(now.getTime() - 26 * 60 * 60 * 1000);
      expect(getRelativeTime(yesterday.toISOString())).toBe('yesterday');

      const fourDaysAgo = new Date(now.getTime() - 4 * 24 * 60 * 60 * 1000);
      expect(getRelativeTime(fourDaysAgo.toISOString())).toBe('4d ago');
    });
  });

  describe('Native Chrome Tab Group Restoration', () => {
    it('restoreTabsAsChromeGroup: creates tabs and groups them via chrome.tabs.group and tabGroups.update', async () => {
      const tabs = [
        { title: 'GitHub', url: 'https://github.com' },
        { title: 'Google', url: 'https://google.com' },
      ];

      await restoreTabsAsChromeGroup('Dev Project', tabs, 'cyan', 'current_window');

      expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: 'https://github.com', active: false });
      expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: 'https://google.com', active: false });
      expect(mockChrome.tabs.group).toHaveBeenCalled();
      expect(mockChrome.tabGroups.update).toHaveBeenCalledWith(777, {
        title: 'Dev Project',
        color: 'cyan',
      });
    });

    it('restoreTabsAsChromeGroup: handles new_window mode and window creation', async () => {
      const tabs = [{ title: 'Single Tab', url: 'https://single.com' }];
      await restoreTabsAsChromeGroup('New Window Group', tabs, 'purple', 'new_window');

      expect(mockChrome.windows.create).toHaveBeenCalled();
      expect(mockChrome.tabGroups.update).toHaveBeenCalledWith(777, {
        title: 'New Window Group',
        color: 'purple',
      });
    });
  });

  describe('Inspector Storage Operations Edge Cases', () => {
    it('reorderTabsInGroup: ignores invalid or out-of-bound indices safely', async () => {
      mockStorageStore = {
        tabGroups: [
          {
            id: 880,
            date: '2026-08-11',
            tabs: [
              { title: 'T1', url: 'https://1.com' },
              { title: 'T2', url: 'https://2.com' },
            ],
          },
        ],
      };

      await reorderTabsInGroup(880, -1, 5);
      expect(mockStorageStore.tabGroups[0].tabs.map((t: any) => t.title)).toEqual(['T1', 'T2']);
    });

    it('addTabToGroup: rejects empty or whitespace-only URLs without throwing', async () => {
      mockStorageStore = {
        tabGroups: [
          {
            id: 881,
            date: '2026-08-11',
            tabs: [{ title: 'T1', url: 'https://1.com' }],
          },
        ],
      };

      await addTabToGroup(881, { title: 'Empty', url: '   ' });
      expect(mockStorageStore.tabGroups[0].tabs.length).toBe(1);
    });

    it('setGroupColor: clears group color when undefined is passed', async () => {
      mockStorageStore = {
        tabGroups: [
          {
            id: 882,
            date: '2026-08-11',
            color: 'orange',
            tabs: [{ title: 'T1', url: 'https://1.com' }],
          },
        ],
      };

      await setGroupColor(882, undefined);
      expect(mockStorageStore.tabGroups[0].color).toBeUndefined();
    });

    it('extractTabsToNewGroup: returns null when passed empty indices or non-existent group', async () => {
      mockStorageStore = {
        tabGroups: [
          {
            id: 883,
            date: '2026-08-11',
            tabs: [{ title: 'T1', url: 'https://1.com' }],
          },
        ],
      };

      const result1 = await extractTabsToNewGroup(883, []);
      expect(result1).toBeNull();
      expect(mockStorageStore.tabGroups.length).toBe(1);

      const result2 = await extractTabsToNewGroup(99999, [0]);
      expect(result2).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // 17. Tab Restoration Engine & Dormant Tab Auto-Wake Pipeline
  // ---------------------------------------------------------------------------
  describe('Tab Restoration Engine & Dormant Tab Auto-Wake Pipeline', () => {
    beforeEach(() => {
      vi.clearAllMocks();
    });

    it('Dormant URL Helpers: correctly encodes and unwraps dormant tab URLs and titles', () => {
      const rawUrl = 'https://github.com/nickravesh/TwoTab?ref=search';
      const title = 'TwoTab: GitHub Repository';

      const dormant = getDormantUrl(rawUrl, title);
      expect(dormant).toContain('chrome-extension://twotab/dormant.html?url=');

      const unwrappedUrl = unwrapDormantUrl(dormant);
      expect(unwrappedUrl).toBe(rawUrl);

      const unwrappedTitle = unwrapDormantTitle('Opening...', dormant);
      expect(unwrappedTitle).toBe(title);

      // Non-dormant URL passthrough
      expect(unwrapDormantUrl('https://example.com')).toBe('https://example.com');
      expect(unwrapDormantTitle('Example Title', 'https://example.com')).toBe('Example Title');
    });

    it('Restoration (Direct Mode): opens dedicated window with all URLs when lazy loading is disabled', async () => {
      const tabList = Array.from({ length: 12 }, (_, i) => ({
        title: `Tab ${i + 1}`,
        url: `https://example.com/page-${i + 1}`,
      }));

      const group: TabGroup = {
        id: 901,
        date: '2026-08-18',
        name: 'Large 12-Tab Collection',
        tabs: tabList,
      };

      const result = await restoreTabGroup(group, {
        protectPinnedTabs: true,
        restoreDestination: 'new_window',
        restoreBehavior: 'keep',
        recentlyClosedLimit: 50,
        lazyLoadRestoration: 'never',
      });

      expect(result.count).toBe(12);
      expect(mockChrome.windows.create).toHaveBeenCalledWith({
        url: tabList.map((t) => t.url),
        focused: true,
      });
    });

    it('Restoration (Lazy-Load Threshold): opens first tab active and background tabs dormant when > threshold', async () => {
      const tabList = Array.from({ length: 12 }, (_, i) => ({
        title: `Tab ${i + 1}`,
        url: `https://example.com/page-${i + 1}`,
      }));

      const group: TabGroup = {
        id: 902,
        date: '2026-08-18',
        name: 'Large 12-Tab Collection',
        tabs: tabList,
      };

      const result = await restoreTabGroup(group, {
        protectPinnedTabs: true,
        restoreDestination: 'new_window',
        restoreBehavior: 'keep',
        recentlyClosedLimit: 50,
        lazyLoadRestoration: 'threshold',
        lazyLoadThreshold: 10,
      });

      expect(result.count).toBe(12);
      // First tab opens live
      expect(mockChrome.windows.create).toHaveBeenCalledWith({
        url: 'https://example.com/page-1',
        focused: true,
      });
      // 11 background tabs created as dormant zero-bandwidth tabs
      expect(mockChrome.tabs.create).toHaveBeenCalledTimes(11);
      expect(mockChrome.tabs.create).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          url: expect.stringContaining('dormant.html?url='),
          active: false,
        })
      );
    });

    it('Restoration: opens individual background tabs when destination is current_window', async () => {
      const tabs = [
        { title: 'T1', url: 'https://1.com' },
        { title: 'T2', url: 'https://2.com' },
      ];

      const group: TabGroup = {
        id: 905,
        date: '2026-08-18',
        name: 'Current Window Test',
        tabs,
      };

      const result = await restoreTabGroup(group, {
        protectPinnedTabs: true,
        restoreDestination: 'current_window',
        restoreBehavior: 'keep',
        recentlyClosedLimit: 50,
      });

      expect(result.count).toBe(2);
      expect(mockChrome.tabs.create).toHaveBeenCalledTimes(2);
    });

    it('Restoration: restoreTabsAsChromeGroup creates, groups, and auto-collapses large groups', async () => {
      const tabs = Array.from({ length: 22 }, (_, i) => ({
        title: `Tab ${i + 1}`,
        url: `https://test.com/tab-${i + 1}`,
      }));

      const result = await restoreTabsAsChromeGroup(
        'Large Chrome Group',
        tabs,
        'blue',
        'current_window'
      );

      expect(result.count).toBe(22);
      expect(mockChrome.tabs.create).toHaveBeenCalledTimes(22);
      expect(mockChrome.tabs.group).toHaveBeenCalled();
      expect(mockChrome.tabGroups.update).toHaveBeenCalledWith(777, {
        title: 'Large Chrome Group',
        color: 'blue',
        collapsed: true,
      });
    });

    it('Restoration: filters out system and internal protocol URLs safely', async () => {
      const tabs = [
        { title: 'Valid', url: 'https://valid.com' },
        { title: 'Chrome Internal', url: 'chrome://settings' },
        { title: 'About Blank', url: 'about:blank' },
        { title: 'Extension Page', url: 'chrome-extension://twotab/tabs.html' },
        { title: 'Edge Page', url: 'edge://flags' },
        { title: 'Data URI', url: 'data:text/html,<h1>Hello</h1>' },
      ];

      const group: TabGroup = {
        id: 991,
        date: '2026-08-18',
        name: 'Protocol Filter Test',
        tabs,
      };

      const result = await restoreTabGroup(group, {
        protectPinnedTabs: true,
        restoreDestination: 'current_window',
        restoreBehavior: 'keep',
        recentlyClosedLimit: 50,
        lazyLoadRestoration: 'never',
      });

      expect(result.count).toBe(1);
      expect(mockChrome.tabs.create).toHaveBeenCalledTimes(1);
      expect(mockChrome.tabs.create).toHaveBeenCalledWith({
        url: 'https://valid.com',
        active: false,
      });
    });

    it('Restoration: restoreAllTabGroups restores multiple groups and cleans storage when remove is configured', async () => {
      mockStorageStore.tabGroups = [
        { id: 1, date: '2026-08-18', name: 'G1', tabs: [{ title: 'T1', url: 'https://1.com' }] },
        { id: 2, date: '2026-08-18', name: 'G2', tabs: [{ title: 'T2', url: 'https://2.com' }] },
      ];

      const groups: TabGroup[] = mockStorageStore.tabGroups;

      const result = await restoreAllTabGroups(groups, {
        protectPinnedTabs: true,
        restoreDestination: 'new_window',
        restoreBehavior: 'remove',
        recentlyClosedLimit: 50,
        lazyLoadRestoration: 'never',
      });

      expect(result.count).toBe(2);
      expect(result.groupsCount).toBe(2);
      expect(result.removed).toBe(true);
      expect(mockChrome.windows.create).toHaveBeenCalledWith({
        url: ['https://1.com', 'https://2.com'],
        focused: true,
      });
      expect(mockStorageStore.tabGroups).toEqual([]);
    });

    it('Restoration: restoreAllTabGroups preserves non-restored groups when restoring a subset with remove behavior', async () => {
      mockStorageStore.tabGroups = [
        { id: 101, date: '2026-08-18', name: 'Group 1', tabs: [{ title: 'T1', url: 'https://site1.com' }] },
        { id: 102, date: '2026-08-18', name: 'Group 2', tabs: [{ title: 'T2', url: 'https://site2.com' }] },
        { id: 103, date: '2026-08-18', name: 'Group 3', tabs: [{ title: 'T3', url: 'https://site3.com' }] },
      ];

      // Restore only Group 1 and Group 3
      const toRestore: TabGroup[] = [mockStorageStore.tabGroups[0], mockStorageStore.tabGroups[2]];

      const result = await restoreAllTabGroups(toRestore, {
        protectPinnedTabs: true,
        restoreDestination: 'new_window',
        restoreBehavior: 'remove',
        recentlyClosedLimit: 50,
        lazyLoadRestoration: 'never',
      });

      expect(result.count).toBe(2);
      expect(result.groupsCount).toBe(2);
      expect(result.removed).toBe(true);
      // Group 2 MUST still exist and not be wiped!
      expect(mockStorageStore.tabGroups).toHaveLength(1);
      expect(mockStorageStore.tabGroups[0].id).toBe(102);
    });

    it('appendTabGroup: prepends group safely via mutex queue', async () => {
      mockStorageStore.tabGroups = [
        { id: 1, date: '2026-08-18', name: 'Old Group', tabs: [{ title: 'T1', url: 'https://old.com' }] },
      ];

      const newGroup: TabGroup = {
        id: 2,
        date: '2026-08-19',
        name: 'New Group',
        tabs: [{ title: 'T2', url: 'https://new.com' }],
      };

      await appendTabGroup(newGroup);
      expect(mockStorageStore.tabGroups).toHaveLength(2);
      expect(mockStorageStore.tabGroups[0].id).toBe(2);
      expect(mockStorageStore.tabGroups[1].id).toBe(1);
    });

    it('addRecentlyClosedItem: adds item to recentlyClosed and respects limit', async () => {
      mockStorageStore.recentlyClosed = [
        { id: 'c1', title: 'Site 1', url: 'https://site1.com', timestamp: '2026-08-18' },
      ];

      await addRecentlyClosedItem({
        id: 'c2',
        title: 'Site 2',
        url: 'https://site2.com',
        timestamp: '2026-08-19',
      });

      expect(mockStorageStore.recentlyClosed).toHaveLength(2);
      expect(mockStorageStore.recentlyClosed[0].id).toBe('c2');
      expect(mockStorageStore.recentlyClosed[1].id).toBe('c1');
    });

    it('unwrapDormantUrl: preserves encoded query parameters without double decoding', () => {
      const complexUrl = 'https://example.com/search?q=foo%2Bbar&page=1';
      const dormantUrl = `chrome-extension://twotab/dormant.html?url=${encodeURIComponent(complexUrl)}&title=Search`;

      const unwrapped = unwrapDormantUrl(dormantUrl);
      expect(unwrapped).toBe(complexUrl);

      // Title unwrap
      const unwrappedTitle = unwrapDormantTitle('Search', dormantUrl);
      expect(unwrappedTitle).toBe('Search');
    });

    it('runHealthCheck: detects invalid tab structures and corrupted recentlyClosed items', async () => {
      mockStorageStore.tabGroups = [
        { id: 1, tabs: [{ title: 'Bad Tab', url: 12345 }] }, // invalid URL type
      ];
      mockStorageStore.recentlyClosed = [
        { id: 999, url: null }, // invalid item
      ];

      const health = await runHealthCheck();
      expect(health.valid).toBe(false);
      expect(health.errors.some((e) => e.includes('missing or invalid url'))).toBe(true);
      expect(health.errors.some((e) => e.includes('recentlyClosed[0]'))).toBe(true);
    });

    it('copyToClipboardSafe: handles empty text and invalid inputs safely', async () => {
      expect(await copyToClipboardSafe('')).toBe(false);
      expect(await copyToClipboardSafe(null as any)).toBe(false);
      expect(await copyToClipboardSafe(undefined as any)).toBe(false);
    });

    it('getRelativeTime: handles timestamps, unix numbers, distant dates, and returns Unknown for invalid dates', () => {
      const now = Date.now();
      // Seconds
      expect(getRelativeTime(now)).toBe('just now');
      // Minutes
      expect(getRelativeTime(now - 5 * 60 * 1000)).toBe('5m ago');
      // Hours
      expect(getRelativeTime(now - 3 * 3600 * 1000)).toBe('3h ago');
      // Yesterday
      expect(getRelativeTime(now - 25 * 3600 * 1000)).toBe('yesterday');
      // Days (3 days ago)
      expect(getRelativeTime(now - 3 * 86400 * 1000)).toBe('3d ago');
      // Distant date (> 10 days ago)
      const distant = new Date(now - 15 * 86400 * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      expect(getRelativeTime(now - 15 * 86400 * 1000)).toBe(distant);
      // Unix timestamp in seconds (10 digits)
      expect(getRelativeTime(Math.floor(now / 1000))).toBe('just now');
      // Number as string
      expect(getRelativeTime(String(now))).toBe('just now');
      // Invalid date string
      expect(getRelativeTime('not-a-valid-date')).toBe('Unknown');
    });
  });
});

// =============================================================================
// Audit remediation: integrity guarantees
// =============================================================================
describe('Storage integrity guarantees', () => {
  const active = (): TabGroup => ({
    id: 1,
    date: '2026-08-11T00:00:00Z',
    name: 'Active',
    tabs: [
      { title: 'A', url: 'https://a.com' },
      { title: 'A again', url: 'https://a.com' },
      { title: 'B', url: 'https://b.com' },
    ],
  });
  const archived = (): TabGroup => ({
    id: 2,
    date: '2026-08-10T00:00:00Z',
    name: 'Archived',
    tabs: [
      { title: 'C', url: 'https://c.com' },
      { title: 'D', url: 'https://d.com' },
    ],
  });

  beforeEach(() => {
    mockStorageStore = { tabGroups: [active()], archivedGroups: [archived()] };
    mockLastError = null;
    vi.clearAllMocks();
  });

  describe('edits apply to archived groups too', () => {
    it('renameGroup and setGroupColor update an archived group', async () => {
      await renameGroup(2, '  Renamed  ');
      await setGroupColor(2, 'red');
      expect(mockStorageStore.archivedGroups[0]).toMatchObject({ name: 'Renamed', color: 'red' });
      expect(mockStorageStore.tabGroups[0].name).toBe('Active');
    });

    it('renameGroup ignores blank names', async () => {
      await renameGroup(1, '   ');
      expect(mockStorageStore.tabGroups[0].name).toBe('Active');
    });

    it('reorder, add, batch delete and setGroupTabs work on archived groups', async () => {
      await reorderTabsInGroup(2, 0, 1);
      expect(mockStorageStore.archivedGroups[0].tabs.map((t: any) => t.title)).toEqual(['D', 'C']);
      await addTabToGroup(2, { title: '', url: ' https://e.com ' });
      expect(mockStorageStore.archivedGroups[0].tabs[2]).toEqual({ title: 'https://e.com', url: 'https://e.com' });
      await deleteMultipleTabsFromGroup(2, [0]);
      expect(mockStorageStore.archivedGroups[0].tabs.map((t: any) => t.title)).toEqual(['C', 'https://e.com']);
      await setGroupTabs(2, [{ title: 'Z', url: 'https://z.com' }]);
      expect(mockStorageStore.archivedGroups[0].tabs).toEqual([{ title: 'Z', url: 'https://z.com' }]);
    });

    it('extractTabsToNewGroup keeps the new group in the archive', async () => {
      const newId = await extractTabsToNewGroup(2, [1]);
      expect(newId).not.toBeNull();
      expect(mockStorageStore.archivedGroups.map((g: any) => g.id)).toEqual([newId, 2]);
      expect(mockStorageStore.archivedGroups[0].tabs).toEqual([{ title: 'D', url: 'https://d.com' }]);
      expect(mockStorageStore.tabGroups).toHaveLength(1);
    });

    it('deleting the last tab of an archived group removes the group', async () => {
      await deleteMultipleTabsFromGroup(2, [0, 1]);
      expect(mockStorageStore.archivedGroups).toEqual([]);
    });
  });

  describe('deleteTabFromGroup', () => {
    it('removes only one tab when several share a URL', async () => {
      await deleteTabFromGroup(1, 'https://a.com');
      expect(mockStorageStore.tabGroups[0].tabs.map((t: any) => t.title)).toEqual(['A again', 'B']);
    });

    it('prefers the exact index when it matches the URL', async () => {
      await deleteTabFromGroup(1, 'https://a.com', 1);
      expect(mockStorageStore.tabGroups[0].tabs.map((t: any) => t.title)).toEqual(['A', 'B']);
    });

    it('falls back to the first match when the index is stale', async () => {
      await deleteTabFromGroup(1, 'https://b.com', 0);
      expect(mockStorageStore.tabGroups[0].tabs.map((t: any) => t.title)).toEqual(['A', 'A again']);
    });
  });

  describe('group removal and ids', () => {
    it('deleteGroupFromAnyList removes archived groups', async () => {
      expect(await deleteGroupFromAnyList(2)).toBe(true);
      expect(mockStorageStore.archivedGroups).toEqual([]);
      expect(await deleteGroupFromAnyList(42)).toBe(false);
    });

    it('restoreTabGroup with "remove" deletes an archived group', async () => {
      const res = await restoreTabGroup(archived(), { ...DEFAULT_USER_PREFERENCES, restoreBehavior: 'remove' });
      expect(res).toEqual({ count: 2, removed: true });
      expect(mockStorageStore.archivedGroups).toEqual([]);
    });

    it('restoreTabGroup honours per-call overrides', async () => {
      const res = await restoreTabGroup(active(), { ...DEFAULT_USER_PREFERENCES, restoreBehavior: 'remove' }, {
        destination: 'current_window',
        behavior: 'keep',
      });
      expect(res.removed).toBe(false);
      expect(mockChrome.windows.create).not.toHaveBeenCalled();
      expect(mockChrome.tabs.create).toHaveBeenCalledTimes(3);
    });

    it('appendTabGroup re-keys a colliding id', async () => {
      const stored = await appendTabGroup({ id: 2, date: '2026-08-12', tabs: [{ title: 'N', url: 'https://n.com' }] });
      expect(stored.id).toBe(3);
      expect(mockStorageStore.tabGroups[0].id).toBe(3);
    });

    it('generateUniqueGroupId skips taken ids', () => {
      expect(generateUniqueGroupId([5, 6, 7], 5)).toBe(8);
      expect(generateUniqueGroupId(new Set<number>(), 10)).toBe(10);
    });

    it('updateGroups reads inside the queue and skips writes when the transform returns null', async () => {
      await updateGroups((current) => [...current, { id: 9, date: '2026-08-12', tabs: [] }]);
      expect(mockStorageStore.tabGroups.map((g: any) => g.id)).toEqual([1, 9]);
      mockChrome.storage.local.set.mockClear();
      await updateGroups(() => null);
      expect(mockChrome.storage.local.set).not.toHaveBeenCalled();
    });
  });

  describe('cross-context locking', () => {
    it('runs queued operations under the shared Web Lock when navigator.locks exists', async () => {
      const request = vi.fn((_name: string, cb: () => Promise<unknown>) => cb());
      const nav = globalThis.navigator as any;
      const original = nav.locks;
      Object.defineProperty(nav, 'locks', { value: { request }, configurable: true });
      try {
        await renameGroup(1, 'Locked');
        expect(request).toHaveBeenCalledWith('twotab-storage-write', expect.any(Function));
        expect(mockStorageStore.tabGroups[0].name).toBe('Locked');
      } finally {
        Object.defineProperty(nav, 'locks', { value: original, configurable: true });
      }
    });

    it('a failed operation does not block later ones', async () => {
      mockLastError = { message: 'boom' };
      await expect(renameGroup(1, 'X')).rejects.toThrow('boom');
      mockLastError = null;
      await renameGroup(1, 'Y');
      expect(mockStorageStore.tabGroups[0].name).toBe('Y');
    });
  });

  describe('JSON import validation', () => {
    it('rejects objects without tabGroups/archivedGroups instead of wiping data', async () => {
      expect(await importData('{}', 'replace')).toBe(false);
      expect(await importData('{"foo": []}', 'replace')).toBe(false);
      expect(mockStorageStore.tabGroups).toHaveLength(1);
      expect(mockStorageStore.archivedGroups).toHaveLength(1);
    });

    it('rejects backups that contain no groups', async () => {
      expect(await importData('{"tabGroups": [], "archivedGroups": []}', 'replace')).toBe(false);
      expect(await importData('[]', 'merge')).toBe(false);
      expect(mockStorageStore.tabGroups).toHaveLength(1);
    });

    it('rejects invalid JSON', async () => {
      expect(await importData('{not json', 'merge')).toBe(false);
    });

    it('imports a legacy bare array of groups as active groups', async () => {
      const ok = await importData(JSON.stringify([{ id: 50, date: '2026-01-01T00:00:00Z', tabs: [{ url: 'https://x.com' }] }]), 'merge');
      expect(ok).toBe(true);
      expect(mockStorageStore.tabGroups.map((g: any) => g.id)).toEqual([1, 50]);
      expect(mockStorageStore.tabGroups[1].tabs[0]).toEqual({ title: 'https://x.com', url: 'https://x.com' });
    });

    it('sanitises imported groups (unknown fields, invalid colors, missing dates)', async () => {
      const ok = await importData(JSON.stringify({
        tabGroups: [{ id: 60, tabs: [{ url: 'https://y.com', title: 'Y', extra: 1 }], color: 'magenta', locked: true }],
      }), 'merge');
      expect(ok).toBe(true);
      const g = mockStorageStore.tabGroups[1];
      expect(g.color).toBeUndefined();
      expect(g.locked).toBeUndefined();
      expect(typeof g.date).toBe('string');
      expect(g.tabs[0]).toEqual({ title: 'Y', url: 'https://y.com' });
    });

    it('replace snapshots the previous library first', async () => {
      const ok = await importData(JSON.stringify({ tabGroups: [{ id: 70, date: '2026-01-01T00:00:00Z', tabs: [{ url: 'https://z.com' }] }] }), 'replace');
      expect(ok).toBe(true);
      expect(mockStorageStore.tabGroups.map((g: any) => g.id)).toEqual([70]);
      expect(mockStorageStore.archivedGroups).toEqual([]);
      const snapshots = await getRollingBackupSnapshots();
      expect(snapshots[0].data.tabGroups?.[0].id).toBe(1);
    });

    it('merge re-keys ids that collide within the payload itself', async () => {
      const ok = await importData(JSON.stringify({
        tabGroups: [
          { id: 80, date: '2026-01-01T00:00:00Z', tabs: [{ url: 'https://p.com' }] },
          { id: 80, date: '2026-01-01T00:00:00Z', tabs: [{ url: 'https://q.com' }] },
        ],
      }), 'merge');
      expect(ok).toBe(true);
      const ids = mockStorageStore.tabGroups.map((g: any) => g.id);
      expect(new Set(ids).size).toBe(ids.length);
    });
  });

  describe('text import round-trips TwoTab exports', () => {
    const library = (): Record<string, any> => ({
      tabGroups: [
        { id: 1, date: '2026-08-11T00:00:00.000Z', name: 'Research, "quoted"', tabs: [
          { title: 'Doc <one>', url: 'https://docs.example.com/a?x=1&y=2' },
          { title: 'Two', url: 'https://example.org/b' },
        ] },
      ],
      archivedGroups: [
        { id: 2, date: '2026-08-10T00:00:00.000Z', name: 'Old Stuff', tabs: [{ title: 'Three', url: 'https://example.net/c' }] },
      ],
    });

    const roundTrip = async (exporter: () => Promise<string>) => {
      mockStorageStore = library();
      const text = await exporter();
      mockStorageStore = {};
      const res = await importOneTabOrPlainText(text, 'merge');
      return { res, store: mockStorageStore };
    };

    it('HTML bookmarks', async () => {
      const { res, store } = await roundTrip(exportAsHtmlBookmarks);
      expect(res).toMatchObject({ success: true, importedGroupsCount: 2, importedTabsCount: 3, format: 'html-bookmarks' });
      expect(store.tabGroups[0].name).toBe('Research, "quoted"');
      expect(store.tabGroups[0].tabs).toEqual(library().tabGroups[0].tabs);
      expect(store.archivedGroups[0].name).toBe('Old Stuff');
      expect(store.archivedGroups[0].tabs).toEqual(library().archivedGroups[0].tabs);
    });

    it('CSV', async () => {
      const { res, store } = await roundTrip(exportAsCsv);
      expect(res).toMatchObject({ success: true, importedGroupsCount: 2, importedTabsCount: 3, format: 'csv' });
      expect(store.tabGroups[0]).toMatchObject({ name: 'Research, "quoted"', date: '2026-08-11T00:00:00.000Z' });
      expect(store.tabGroups[0].tabs).toEqual(library().tabGroups[0].tabs);
      expect(store.archivedGroups[0].name).toBe('Old Stuff');
    });

    it('Markdown', async () => {
      const { res, store } = await roundTrip(exportAsMarkdown);
      expect(res).toMatchObject({ success: true, importedGroupsCount: 2, importedTabsCount: 3, format: 'markdown' });
      expect(store.tabGroups[0].name).toBe('Research, "quoted"');
      expect(store.tabGroups[0].tabs.map((t: any) => t.url)).toEqual(library().tabGroups[0].tabs.map((t: any) => t.url));
      expect(store.archivedGroups[0].name).toBe('Old Stuff');
    });

    it('OneTab text', async () => {
      const { res, store } = await roundTrip(exportAsPlainText);
      expect(res).toMatchObject({ success: true, importedGroupsCount: 2, importedTabsCount: 3, format: 'plain' });
      expect(store.tabGroups[0].tabs).toEqual(library().tabGroups[0].tabs);
    });

    it('text replace snapshots first and replaces both lists', async () => {
      const res = await importOneTabOrPlainText('https://only.com | Only', 'replace');
      expect(res.success).toBe(true);
      expect(mockStorageStore.tabGroups).toHaveLength(1);
      expect(mockStorageStore.archivedGroups).toEqual([]);
      const snapshots = await getRollingBackupSnapshots();
      expect(snapshots[0].data.archivedGroups?.[0].id).toBe(2);
    });

    it('ignores prose lines that merely contain a dot', async () => {
      const res = await importOneTabOrPlainText('Read this. Then that.\nexample.com/page', 'merge');
      expect(res.importedTabsCount).toBe(1);
      expect(mockStorageStore.tabGroups[1].tabs[0].url).toBe('https://example.com/page');
    });
  });
});

describe('getFaviconUrl', () => {
  it('builds Chrome\'s local _favicon URL for page URLs and bare domains', () => {
    expect(getFaviconUrl('https://a.com/x?y=1', 16)).toBe(
      'chrome-extension://twotab//_favicon/?pageUrl=https%3A%2F%2Fa.com%2Fx%3Fy%3D1&size=16'
    );
    expect(getFaviconUrl('github.com')).toContain('pageUrl=https%3A%2F%2Fgithub.com%2F&size=32');
    expect(getFaviconUrl('')).toBe('');
  });
});
