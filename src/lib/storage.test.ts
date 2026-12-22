import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  saveGroups,
  removeTabsWithUndo,
  restoreRemovedTabs,
  renameGroup,
  archiveGroup,
  unarchiveGroup,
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
  appendTabGroups,
  getGroups,
  addRecentlyClosedItem,
  getUserPreferences,
  setUserPreferences,
  saveRecentlyClosedItems,
  getRecentlyClosedItems,
  removeRecentlyClosedItem,
  clearRecentlyClosedItems,
  restoreTabGroup,
  restoreAllTabGroups,
  describeRestore,
  getSafeDomain,
  formatDisplayUrl,
  getRelativeTime,
  createRollingBackup,
  SINGLE_REMOVAL_REASON,
  getRollingBackupSnapshots,
  restoreFromRollingBackup,
  safeStorageSet,
  copyToClipboardSafe,
  reorderTabsInGroup,
  addTabToGroup,
  setGroupColor,
  extractTabsToNewGroup,
  undoExtract,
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
  generateUniqueGroupId,
  updateGroups,
  getFaviconUrl,
  updateLibrary,
  undoLibraryChange,
  type LibraryState,
  type LibraryUndo,
  exportAsJson,
  describeJsonImport,
  MAX_JSON_IMPORT_BYTES,
  MAX_TEXT_IMPORT_BYTES,
  type TabGroup,
} from './storage';
import { installChromeMock, type ChromeMock } from '../../tests/helpers/chromeMock';
import { storeEmbeddings, countStoredEmbeddings } from './semantic/embeddingStore';

let mock: ChromeMock;
const importOk = async (...args: Parameters<typeof importData>) => (await importData(...args)).success;
/** The chrome global for this test, including the tabs/windows/tabGroups stubs. */
let mockChrome: any;

/** Replaces the whole local storage area with `values`. */
const seed = (values: Record<string, unknown>) => {
  mock.local.reset();
  mock.local.seed(values);
};
/** A deep copy of everything in local storage. */
const db = (): Record<string, any> => mock.local.data;

beforeEach(() => {
  mock = installChromeMock({ extensionId: 'twotab' });
  mockChrome = mock.chrome;
  Object.assign(mockChrome, {
    tabs: {
      create: vi.fn((props: { url: string; active?: boolean }) => Promise.resolve({ id: 100, ...props })),
      discard: vi.fn((tabId: number) => Promise.resolve({ id: tabId, discarded: true })),
      group: vi.fn((_props: { tabIds: number[] }) => Promise.resolve(777)),
      onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    tabGroups: {
      update: vi.fn((groupId: number, props: { title?: string; color?: string }) => Promise.resolve({ id: groupId, ...props })),
    },
    windows: {
      create: vi.fn((props: { url?: string | string[]; focused?: boolean }) =>
        Promise.resolve({ id: 200, tabs: [{ id: 101, url: props.url }], ...props })
      ),
    },
  });
});

describe('TwoTab Storage Engine Reliability Unit Tests', () => {
  // ---------------------------------------------------------------------------
  // 1. StorageQueue Mutex & Concurrent Write Safety
  // ---------------------------------------------------------------------------
  it('StorageQueue Mutex: concurrent read-modify-write calls all survive', async () => {
    seed({ tabGroups: [{ id: 100, date: '2026-08-11T00:00:00Z', name: 'Existing', tabs: [] }] });
    const make = (id: number): TabGroup => ({ id, date: '2026-08-11T00:00:00Z', name: `Group ${id}`, tabs: [{ title: 'T', url: `https://example.com/${id}` }] });

    // Fired without awaiting in between: without the queue every transform
    // would read the same initial list and only the last write would survive.
    await Promise.all([
      updateGroups((cur) => [...cur, make(101)]),
      updateGroups((cur) => [...cur, make(102)]),
      appendTabGroup(make(103)),
      updateGroups((cur) => [...cur, make(104)]),
      appendTabGroup(make(105)),
    ]);

    expect(mock.local.tabGroups.map((g) => g.id)).toEqual([105, 103, 100, 101, 102, 104]);
  });

  // ---------------------------------------------------------------------------
  // 2. safeStorageSet Error Detection
  // ---------------------------------------------------------------------------
  it('safeStorageSet Error Handling: throws error when chrome.runtime.lastError occurs', async () => {
    mock.local.failWritesWith = 'QuotaExceededError: Storage quota exceeded';

    const group: TabGroup = { id: 201, date: '2026-08-11T00:00:00Z', name: 'Test', tabs: [] };

    await expect(saveGroups([group])).rejects.toThrow('Storage write failed: QuotaExceededError: Storage quota exceeded');
  });

  // ---------------------------------------------------------------------------
  // 3. Schema Migration (migrateIfNeeded)
  // ---------------------------------------------------------------------------
  it('Schema Migration: migrates v0 storage state to CURRENT_SCHEMA_VERSION preserving tab data', async () => {
    const legacyGroup: TabGroup = { id: 301, date: '2026-08-10T00:00:00Z', name: 'Legacy Group', tabs: [{ title: 'Tab', url: 'https://legacy.com' }] };
    seed({
      tabGroups: [legacyGroup],
      // missing _schemaVersion
    });

    await migrateIfNeeded();

    expect(db()._schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(db().tabGroups).toHaveLength(1);
    expect(db().tabGroups[0].name).toBe('Legacy Group');
  });

  // ---------------------------------------------------------------------------
  // 4. Import Hardening: File Size Limit & Duplicate ID Rejection
  // ---------------------------------------------------------------------------
  it('Import Hardening: rejects payloads larger than 50 MB', async () => {
    // Generate string larger than 50 MB
    seed({ tabGroups: [{ id: 1, date: '2026-08-11T00:00:00Z', tabs: [] }] });
    const hugePayload = 'a'.repeat(MAX_JSON_IMPORT_BYTES + 1);

    const result = await importOk(hugePayload);
    expect(result).toBe(false);
    expect(mock.local.writeCount).toBe(0);
    expect(mock.local.tabGroups.map((g) => g.id)).toEqual([1]);
  });

  it('Import Hardening: replace mode (the default) gives repeated group ids a new one', async () => {
    const duplicateIdImport = JSON.stringify({
      tabGroups: [
        { id: 401, date: '2026-08-11T00:00:00Z', name: 'Group A', tabs: [{ title: 'T1', url: 'https://a.com' }] },
        { id: 401, date: '2026-08-11T00:00:00Z', name: 'Group B (Duplicate ID)', tabs: [{ title: 'T2', url: 'https://b.com' }] }
      ]
    });

    expect(await importOk(duplicateIdImport)).toBe(true);
    expect(db().tabGroups.map((g: TabGroup) => g.name)).toEqual(['Group A', 'Group B (Duplicate ID)']);
    expect(new Set(db().tabGroups.map((g: TabGroup) => g.id)).size).toBe(2);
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

    const result = await importOk(validImport);
    expect(result).toBe(true);
    expect(db().tabGroups).toHaveLength(1);
    expect(db().archivedGroups).toHaveLength(1);
  });

  // ---------------------------------------------------------------------------
  // 5. Emergency Backups (clearAllData)
  // ---------------------------------------------------------------------------
  it('Clear All Data: snapshots the library into the rolling ring, then removes data keys and caches', async () => {
    const activeGroup: TabGroup = { id: 601, date: '2026-08-11T00:00:00Z', name: 'Active', tabs: [{ title: 'T1', url: 'https://active.com' }] };
    seed({
      tabGroups: [activeGroup],
      archivedGroups: [],
      recentlyClosed: [{ id: 'c1', title: 'Closed', url: 'https://closed.com', timestamp: '2026-08-11' }],
      twotab_user_preferences: { ...DEFAULT_USER_PREFERENCES, cardDensity: 'list' },
      twotab_semantic_scan_cache: { version: 1 },
      twotab_link_health_cache: { 'https://active.com': { status: 'healthy' } },
      twotab_link_health_scan_state: { isScanning: false },
      _emergencyBackup: { timestamp: 1, data: {} },
    });
    await storeEmbeddings([['Active tab', Float32Array.from({ length: 384 }, () => 0.05)]]);
    expect(await countStoredEmbeddings()).toBe(1);

    await clearAllData();
    expect(await countStoredEmbeddings()).toBe(0);

    // Data keys and derived caches are removed
    expect(db().tabGroups).toBeUndefined();
    expect(db().archivedGroups).toBeUndefined();
    expect(db().recentlyClosed).toBeUndefined();
    expect(db().twotab_semantic_scan_cache).toBeUndefined();
    expect(db().twotab_link_health_cache).toBeUndefined();
    expect(db().twotab_link_health_scan_state).toBeUndefined();
    expect(db()._emergencyBackup).toBeUndefined();

    // Preferences survive
    expect(db().twotab_user_preferences.cardDensity).toBe('list');

    // The pre-clear library is restorable from the rolling ring
    const snapshots = await getRollingBackupSnapshots();
    expect(snapshots[0].data.tabGroups?.[0].id).toBe(601);
    expect(await restoreFromRollingBackup(snapshots[0].timestamp)).not.toBeNull();
    expect(db().tabGroups[0].id).toBe(601);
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
    seed({
      tabGroups: [{ id: 701, date: '2026-08-11', tabs: [{ title: 'A', url: 'https://a.com' }] }]
    });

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
    seed({
      tabGroups: [group],
    });

    const result = await restoreTabGroup(group, {
      protectPinnedTabs: true,
      restoreDestination: 'new_window',
      restoreBehavior: 'remove',
      recentlyClosedLimit: 50,
    });

    expect(result.count).toBe(1);
    expect(result.removed).toBe(true);
    expect(db().tabGroups).toEqual([]);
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
    seed({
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
    });

    const md = await exportAsMarkdown();
    expect(md).toContain('# TwoTab Saved Collections');
    expect(md).toContain('### Research');
    expect(md).toContain('- [Google](https://google.com)');
    expect(md).toContain('- [GitHub](https://github.com)');
  });

  it('Multi-Format Export: generates OneTab-compatible plain text list', async () => {
    seed({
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
    });

    const txt = await exportAsPlainText();
    expect(txt).toContain('https://a.com | A');
    expect(txt).toContain('https://b.com | B');
    expect(txt).toContain('https://c.com | C');
  });

  it('Multi-Format Export: generates valid Netscape HTML Bookmarks and CSV', async () => {
    seed({
      tabGroups: [
        {
          id: 1,
          date: '2026-08-11T12:00:00Z',
          name: 'Dev & Design',
          tabs: [{ title: 'Figma', url: 'https://figma.com' }],
        },
      ],
    });

    const html = await exportAsHtmlBookmarks();
    expect(html).toContain('<!DOCTYPE NETSCAPE-Bookmark-file-1>');
    expect(html).toContain('Dev &amp; Design</H3>');
    expect(html).toContain('<A HREF="https://figma.com"');

    const csv = await exportAsCsv();
    expect(csv).toContain('"Section","Collection","Tab Title","URL","Saved Date"');
    expect(csv).toContain('"Active","Dev & Design","Figma","https://figma.com"');
  });

  // ---------------------------------------------------------------------------
  // 11. Multi-Source Importers (Merge vs Replace)
  // ---------------------------------------------------------------------------
  it('Import Engine: merges JSON backup without duplicate ID collisions', async () => {
    seed({
      tabGroups: [
        { id: 100, date: '2026-08-11', name: 'Existing Group', tabs: [{ title: 'E', url: 'https://e.com' }] },
      ],
      archivedGroups: [],
    });

    const importPayload = JSON.stringify({
      tabGroups: [
        { id: 100, date: '2026-08-11', name: 'Imported Group (Colliding ID)', tabs: [{ title: 'I', url: 'https://i.com' }] },
      ],
    });

    const success = await importOk(importPayload, 'merge');
    expect(success).toBe(true);
    expect(db().tabGroups.length).toBe(2);
    // IDs should be unique
    const ids = db().tabGroups.map((g: TabGroup) => g.id);
    expect(new Set(ids).size).toBe(2);
  });

  it('Import Engine: parses OneTab plain text and multi-group blocks', async () => {
    seed({ tabGroups: [] });

    const oneTabText = `
https://site1.com | Site One
https://site2.com | Site Two

https://site3.com | Site Three
`;

    const res = await importOneTabOrPlainText(oneTabText, 'replace');
    expect(res.success).toBe(true);
    expect(res.importedGroupsCount).toBe(2);
    expect(res.importedTabsCount).toBe(3);
    expect(db().tabGroups.length).toBe(2);
    expect(db().tabGroups[0].tabs.length).toBe(2);
    expect(db().tabGroups[1].tabs.length).toBe(1);
  });

  // ---------------------------------------------------------------------------
  // 12. Tab Group Operations & Mutations
  // ---------------------------------------------------------------------------
  it('Group Operations: deleteGroupFromAnyList removes matching group from storage', async () => {
    seed({
      tabGroups: [
        { id: 1, date: '2026-08-11', name: 'Group 1', tabs: [{ title: 'A', url: 'https://a.com' }] },
        { id: 2, date: '2026-08-11', name: 'Group 2', tabs: [{ title: 'B', url: 'https://b.com' }] },
      ],
    });

    await deleteGroupFromAnyList(1);
    expect(db().tabGroups.length).toBe(1);
    expect(db().tabGroups[0].id).toBe(2);
  });

  it('Group Operations: removeTabsWithUndo removes specific tab and auto-deletes group when empty', async () => {
    seed({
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
    });

    // Remove first tab -> group still has 1 tab
    await removeTabsWithUndo([{ groupId: 1, url: 'https://a.com' }]);
    expect(db().tabGroups.length).toBe(1);
    expect(db().tabGroups[0].tabs.length).toBe(1);
    expect(db().tabGroups[0].tabs[0].url).toBe('https://b.com');

    // Remove last tab -> group itself is removed from storage
    await removeTabsWithUndo([{ groupId: 1, url: 'https://b.com' }]);
    expect(db().tabGroups.length).toBe(0);
  });

  it('Group Operations: renameGroup updates group name with trimmed whitespace', async () => {
    seed({
      tabGroups: [
        { id: 1, date: '2026-08-11', name: 'Original Name', tabs: [{ title: 'A', url: 'https://a.com' }] },
      ],
    });

    await renameGroup(1, '   New Renamed Group   ');
    expect(db().tabGroups[0].name).toBe('New Renamed Group');
  });

  // ---------------------------------------------------------------------------
  // 13. Archiving & Lifecycle Engine
  // ---------------------------------------------------------------------------
  it('Archiving Engine: archiveGroup transfers group from active to archive', async () => {
    seed({
      tabGroups: [
        { id: 501, date: '2026-08-11', name: 'To Archive', tabs: [{ title: 'A', url: 'https://a.com' }] },
      ],
      archivedGroups: [],
    });

    await archiveGroup(501);
    expect(db().tabGroups.length).toBe(0);
    expect(db().archivedGroups.length).toBe(1);
    expect(db().archivedGroups[0].id).toBe(501);
  });

  it('Archiving Engine: unarchiveGroup transfers group from archive back to active', async () => {
    seed({
      tabGroups: [],
      archivedGroups: [
        { id: 502, date: '2026-08-11', name: 'Archived Group', tabs: [{ title: 'A', url: 'https://a.com' }] },
      ],
    });

    await unarchiveGroup(502);
    expect(db().archivedGroups.length).toBe(0);
    expect(db().tabGroups.length).toBe(1);
    expect(db().tabGroups[0].id).toBe(502);
  });

  it('Archiving Engine: deleteGroupFromAnyList removes group from archive', async () => {
    seed({
      archivedGroups: [
        { id: 503, date: '2026-08-11', name: 'Archive 1', tabs: [{ title: 'A', url: 'https://a.com' }] },
        { id: 504, date: '2026-08-11', name: 'Archive 2', tabs: [{ title: 'B', url: 'https://b.com' }] },
      ],
    });

    await deleteGroupFromAnyList(503);
    expect(db().archivedGroups.length).toBe(1);
    expect(db().archivedGroups[0].id).toBe(504);
  });

  // ---------------------------------------------------------------------------
  // 14. Batch Restoration Engine (restoreAllTabGroups)
  // ---------------------------------------------------------------------------
  it('Batch Restoration: restores multiple groups in dedicated windows and removes from storage', async () => {
    const groups: TabGroup[] = [
      { id: 601, date: '2026-08-11', name: 'Group 1', tabs: [{ title: '1', url: 'https://1.com' }] },
      { id: 602, date: '2026-08-11', name: 'Group 2', tabs: [{ title: '2', url: 'https://2.com' }] },
    ];
    seed({ tabGroups: [...groups] });

    const result = await restoreAllTabGroups(groups, {
      protectPinnedTabs: true,
      restoreDestination: 'new_window',
      restoreBehavior: 'remove',
      recentlyClosedLimit: 50,
    });

    expect(result.groupsCount).toBe(2);
    expect(result.count).toBe(2);
    expect(result.removed).toBe(true);
    expect(db().tabGroups).toEqual([]);
    expect(mockChrome.windows.create).toHaveBeenCalledWith({
      url: ['https://1.com', 'https://2.com'],
      focused: true,
    });
  });

  it('Batch Restoration: restores tabs into current window when configured', async () => {
    const groups: TabGroup[] = [
      { id: 603, date: '2026-08-11', name: 'Group 3', tabs: [{ title: '3', url: 'https://3.com' }] },
    ];
    seed({ tabGroups: [...groups] });

    const result = await restoreAllTabGroups(groups, {
      protectPinnedTabs: true,
      restoreDestination: 'current_window',
      restoreBehavior: 'keep',
      recentlyClosedLimit: 50,
    });

    expect(result.groupsCount).toBe(1);
    expect(result.count).toBe(1);
    expect(result.removed).toBe(false);
    expect(db().tabGroups.length).toBe(1);
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: 'https://3.com', active: false });
  });

  // ---------------------------------------------------------------------------
  // 16. Rolling Backups & Snapshots
  // ---------------------------------------------------------------------------
  it('Rolling Backups: creates snapshots, deduplicates unchanged data, trims to MAX_BACKUP_SNAPSHOTS, and restores successfully', async () => {
    seed({
      tabGroups: [{ id: 101, date: '2026-08-11', name: 'Snapshot Tab', tabs: [{ title: 'A', url: 'https://a.com' }] }],
      archivedGroups: [{ id: 201, date: '2026-08-11', name: 'Archived Tab', tabs: [] }],
      _backupSnapshots: Array.from({ length: MAX_BACKUP_SNAPSHOTS }, (_, i) => ({
        timestamp: (i + 1) * 1000,
        data: { tabGroups: [] },
      })),
    });

    // 1. First backup with new data should succeed
    const createdFirst = await createRollingBackup('Test');
    expect(createdFirst).toBe(true);

    const snapshots = await getRollingBackupSnapshots();
    expect(snapshots.length).toBe(MAX_BACKUP_SNAPSHOTS);
    // Most recent snapshot should be first (sorted desc), oldest evicted
    expect(snapshots[0].data.tabGroups?.length).toBe(1);
    expect(snapshots[0].data.tabGroups?.[0].id).toBe(101);
    expect(snapshots.some((s) => s.timestamp === 1000)).toBe(false);

    // 2. Identical data is never duplicated
    expect(await createRollingBackup('Test')).toBe(false);
    expect((await getRollingBackupSnapshots()).length).toBe(MAX_BACKUP_SNAPSHOTS);

    // 3. Restoring snapshots the current state first, so the restore is undoable
    mock.local.seed({ tabGroups: [{ id: 999, date: '2026-08-12', name: 'Newer', tabs: [{ title: 'B', url: 'https://b.com' }] }] });
    const restored = await restoreFromRollingBackup(snapshots[0].timestamp);
    expect(restored).not.toBeNull();
    expect(db().tabGroups.length).toBe(1);
    expect(db().tabGroups[0].id).toBe(101);
    const after = await getRollingBackupSnapshots();
    expect(after[0].data.tabGroups?.[0].id).toBe(999);
  });

  describe('Rolling Backups: which snapshots are kept', () => {
    const lib = (n: number): TabGroup[] => [{ id: n, date: '2026-08-11', tabs: [{ title: `T${n}`, url: `https://${n}.com` }] }];
    const timestamps = async () => (await getRollingBackupSnapshots()).map((s) => s.timestamp).sort((a, b) => a - b);

    it('skips an empty library, except before a bulk change', async () => {
      seed({ tabGroups: [], archivedGroups: [] });
      expect(await createRollingBackup('Test')).toBe(false);
      await updateLibrary(() => ({ next: { tabGroups: lib(1) }, result: 1 }), { snapshot: 'Before a test' });
      expect((await getRollingBackupSnapshots()).map((s) => s.reason)).toEqual(['Before a test']);
    });

    it('trying out every snapshot loses none of them', async () => {
      const all = Array.from({ length: MAX_BACKUP_SNAPSHOTS }, (_, i) => ({
        timestamp: (i + 1) * 1000,
        reason: i === 4 ? 'Every 6 hours' : 'Before cleaning duplicates',
        data: { tabGroups: lib(i + 1), archivedGroups: [] },
      }));
      seed({ tabGroups: lib(99), archivedGroups: [], _backupSnapshots: all });

      for (const snapshot of [...all].reverse().filter((s) => s.timestamp !== 5000)) {
        await restoreFromRollingBackup(snapshot.timestamp);
        expect(db().tabGroups).toEqual(snapshot.data.tabGroups);
      }
      // Only the timed one made room, for the state before the first restore.
      const kept = await getRollingBackupSnapshots();
      expect(kept).toHaveLength(MAX_BACKUP_SNAPSHOTS);
      expect(kept.map((s) => s.timestamp)).not.toContain(5000);
      expect(kept[0]).toMatchObject({ reason: 'Before restoring a snapshot', data: { tabGroups: lib(99) } });
    });

    it('a restore can be undone', async () => {
      seed({ tabGroups: lib(2), archivedGroups: lib(3), _backupSnapshots: [{ timestamp: 1000, data: { tabGroups: lib(1) } }] });
      const undo = await restoreFromRollingBackup(1000);
      expect(db().archivedGroups).toEqual([]);
      await undoLibraryChange(undo!);
      expect([db().tabGroups, db().archivedGroups]).toEqual([lib(2), lib(3)]);
      expect(await restoreFromRollingBackup(12345)).toBeNull();
    });

    it('removing tabs one by one takes one snapshot for the series', async () => {
      seed({ tabGroups: lib(1), archivedGroups: [], _backupSnapshots: [] });
      for (const n of [2, 3, 4]) {
        await updateLibrary(() => ({ next: { tabGroups: lib(n) }, result: 1 }), { snapshot: SINGLE_REMOVAL_REASON });
      }
      expect(await timestamps()).toHaveLength(1);
      expect((await getRollingBackupSnapshots())[0].data.tabGroups).toEqual(lib(1)); // before the first
    });
  });

  // ---------------------------------------------------------------------------
  // 17. Recently Closed History Management
  // ---------------------------------------------------------------------------
  it('Recently Closed: removeRecentlyClosedItem and clearRecentlyClosedItems manage history', async () => {
    seed({
      recentlyClosed: [
        { id: 'close_1', title: 'T1', url: 'https://1.com', timestamp: '2026-08-11' },
        { id: 'close_2', title: 'T2', url: 'https://2.com', timestamp: '2026-08-11' },
      ],
    });

    // Remove single closed item
    await removeRecentlyClosedItem('close_1');
    expect(db().recentlyClosed.length).toBe(1);
    expect(db().recentlyClosed[0].id).toBe('close_2');

    // Clear all closed history
    await clearRecentlyClosedItems();
    const remaining = await getRecentlyClosedItems();
    expect(remaining).toEqual([]);
  });

  // ---------------------------------------------------------------------------
  // 18. Import Edge Cases (Markdown links & Replace mode)
  // ---------------------------------------------------------------------------
  it('Import Engine: parses markdown links format [Title](URL) in text import', async () => {
    seed({ tabGroups: [] });

    const mdText = `
- [GitHub](https://github.com)
- [Google Search](https://google.com)
`;

    const res = await importOneTabOrPlainText(mdText, 'merge');
    expect(res.success).toBe(true);
    expect(res.importedTabsCount).toBe(2);
    expect(db().tabGroups[0].tabs[0].title).toBe('GitHub');
    expect(db().tabGroups[0].tabs[0].url).toBe('https://github.com');
  });

  it('Import Engine: replace mode wipes existing data and installs imported state', async () => {
    seed({
      tabGroups: [{ id: 99, date: '2026-08-11', name: 'Old Group', tabs: [{ title: 'Old', url: 'https://old.com' }] }],
      archivedGroups: [{ id: 98, date: '2026-08-11', name: 'Old Archive', tabs: [] }],
    });

    const payload = JSON.stringify({
      tabGroups: [{ id: 1, date: '2026-08-11', name: 'New Group', tabs: [{ title: 'New', url: 'https://new.com' }] }],
      archivedGroups: [],
    });

    const success = await importOk(payload, 'replace');
    expect(success).toBe(true);
    expect(db().tabGroups.length).toBe(1);
    expect(db().tabGroups[0].id).toBe(1);
    expect(db().archivedGroups.length).toBe(0);
  });

  // ---------------------------------------------------------------------------
  // 19. safeStorageSet Serialization
  // ---------------------------------------------------------------------------
  it('safeStorageSet: writes data safely into storage engine', async () => {
    await safeStorageSet({ customKey: 'hello_twotab' });
    expect(db().customKey).toBe('hello_twotab');
  });

  // ---------------------------------------------------------------------------
  // 20. Clipboard Safe Engine
  // ---------------------------------------------------------------------------
  describe('copyToClipboardSafe', () => {
    afterEach(() => {
      vi.restoreAllMocks();
      delete (document as any).execCommand;
    });

    it('returns false for empty or missing text', async () => {
      expect(await copyToClipboardSafe('')).toBe(false);
      expect(await copyToClipboardSafe(null as any)).toBe(false);
      expect(await copyToClipboardSafe(undefined as any)).toBe(false);
    });

    it('copies with navigator.clipboard when available', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText } as unknown as Clipboard);

      expect(await copyToClipboardSafe('https://example.com')).toBe(true);
      expect(writeText).toHaveBeenCalledWith('https://example.com');
    });

    it('falls back to a hidden textarea and execCommand when navigator.clipboard rejects', async () => {
      const writeText = vi.fn().mockRejectedValue(new Error('denied'));
      vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText } as unknown as Clipboard);
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      let copied: string | null = null;
      (document as any).execCommand = vi.fn((command: string) => {
        copied = command === 'copy' ? (document.activeElement as HTMLTextAreaElement | null)?.value ?? null : null;
        return true;
      });

      expect(await copyToClipboardSafe('fallback text')).toBe(true);
      expect(copied).toBe('fallback text');
      // The temporary textarea is removed again
      expect(document.querySelectorAll('textarea')).toHaveLength(0);
    });

    it('reports failure when the execCommand fallback fails', async () => {
      vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue(undefined as unknown as Clipboard);
      (document as any).execCommand = vi.fn(() => false);

      expect(await copyToClipboardSafe('text')).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // 21. Inspector Tab Group Operations (Reorder, Batch Delete, Add, Color, Extract)
  // ---------------------------------------------------------------------------
  it('reorderTabsInGroup: reorders tabs within a group accurately', async () => {
    seed({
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
    });

    await reorderTabsInGroup(801, 0, 2);
    expect(db().tabGroups[0].tabs.map((t: any) => t.title)).toEqual(['Tab 1', 'Tab 2', 'Tab 0']);
  });

  it('removeTabsWithUndo: deletes selected tabs by index and cleans empty groups', async () => {
    seed({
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
    });

    await removeTabsWithUndo([
      { groupId: 802, tabIndex: 0, url: 'https://a.com' },
      { groupId: 802, tabIndex: 2, url: 'https://c.com' },
    ]);
    expect(db().tabGroups[0].tabs.length).toBe(1);
    expect(db().tabGroups[0].tabs[0].title).toBe('Tab B');

    // Deleting the last tab removes the group
    await removeTabsWithUndo([{ groupId: 802, tabIndex: 0, url: 'https://b.com' }]);
    expect(db().tabGroups.length).toBe(0);
  });

  it('addTabToGroup: appends new tab safely', async () => {
    seed({
      tabGroups: [
        {
          id: 803,
          date: '2026-08-11',
          name: 'Add Tab Test',
          tabs: [{ title: 'Existing', url: 'https://existing.com' }],
        },
      ],
    });

    await addTabToGroup(803, { title: 'New Tab', url: 'https://newtab.com' });
    expect(db().tabGroups[0].tabs.length).toBe(2);
    expect(db().tabGroups[0].tabs[1].url).toBe('https://newtab.com');
  });

  it('setGroupColor: updates group color accent', async () => {
    seed({
      tabGroups: [
        {
          id: 804,
          date: '2026-08-11',
          name: 'Color Test',
          tabs: [{ title: 'Tab', url: 'https://tab.com' }],
        },
      ],
    });

    await setGroupColor(804, 'purple');
    expect(db().tabGroups[0].color).toBe('purple');
  });

  it('extractTabsToNewGroup: splits selected tabs into a new group atomically', async () => {
    seed({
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
    });

    const refs = [
      { tabIndex: 0, url: 'https://1.com' },
      { tabIndex: 2, url: 'https://3.com' },
    ];
    const before = db().tabGroups;
    const extracted = await extractTabsToNewGroup(805, refs, 'Extracted Project');
    expect(extracted).not.toBeNull();
    expect(db().tabGroups.length).toBe(2);
    expect(db().tabGroups[0].name).toBe('Extracted Project');
    expect(db().tabGroups[0].tabs.length).toBe(2);
    expect(db().tabGroups[0].color).toBe('cyan');
    // Source group has 1 tab left
    expect(db().tabGroups[1].tabs.length).toBe(1);
    expect(db().tabGroups[1].tabs[0].title).toBe('Tab 2');

    expect(await undoExtract(extracted!)).toEqual({ restoredCount: 2 });
    expect(db().tabGroups).toEqual(before);
  });

  it('undoExtract keeps tabs added to the extracted group, and refuses when its tabs moved on', async () => {
    const source = { id: 806, date: '2026-08-11', tabs: [{ title: 'A', url: 'https://a.com' }, { title: 'B', url: 'https://b.com' }] };
    seed({ tabGroups: [source] });
    const extracted = (await extractTabsToNewGroup(806, [{ tabIndex: 0, url: 'https://a.com' }]))!;
    await addTabToGroup(extracted.newGroupId, { title: 'Added', url: 'https://added.com' });

    await undoExtract(extracted);
    expect(db().tabGroups.map((g: TabGroup) => g.tabs.map((t) => t.title))).toEqual([['Added'], ['A', 'B']]);

    // The extracted tab is back already: undoing again would duplicate it.
    await expect(undoExtract(extracted)).rejects.toThrow('changed since');
    expect(db().tabGroups.map((g: TabGroup) => g.tabs.map((t) => t.title))).toEqual([['Added'], ['A', 'B']]);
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
      expect(getSafeDomain('https://github.com/nickravesh/TwoTab')).toBe('github.com');

      // Invalid or non-web protocols return null
      expect(getSafeDomain('about:blank')).toBeNull();
      expect(getSafeDomain('javascript:alert(1)')).toBeNull();
      expect(getSafeDomain('data:text/html,<h1>Hello</h1>')).toBeNull();
      expect(getSafeDomain('chrome-extension://xyz/popup.html')).toBeNull();
      expect(getSafeDomain('chrome://settings')).toBeNull();
      expect(getSafeDomain('edge://flags')).toBeNull();
      expect(getSafeDomain('javascript:void(0)')).toBeNull();
      expect(getSafeDomain('')).toBeNull();
      expect(getSafeDomain('invalid-url-string')).toBeNull();
    });

    it('formatDisplayUrl: handles URI decoding and fallbacks cleanly', () => {
      expect(formatDisplayUrl('https://example.com/hello%20world')).toBe('https://example.com/hello world');
      expect(formatDisplayUrl('https://example.com/path?q=1')).toBe('https://example.com/path?q=1');
      // Malformed escapes are returned unchanged
      expect(formatDisplayUrl('https://example.com/100%')).toBe('https://example.com/100%');
      expect(formatDisplayUrl('')).toBe('');
    });

    describe('getRelativeTime', () => {
      // Pinned "now": 2026-08-20T12:00:00Z
      const NOW = Date.UTC(2026, 7, 20, 12, 0, 0);
      const SEC = 1000;
      const MIN = 60 * SEC;
      const HOUR = 60 * MIN;
      const DAY = 24 * HOUR;

      beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
      });
      afterEach(() => {
        vi.useRealTimers();
      });

      it('formats ISO strings relative to now', () => {
        expect(getRelativeTime(new Date(NOW).toISOString())).toBe('just now');
        expect(getRelativeTime(new Date(NOW - 10 * SEC).toISOString())).toBe('just now');
        expect(getRelativeTime(new Date(NOW - 59 * SEC).toISOString())).toBe('just now');
        expect(getRelativeTime(new Date(NOW - 60 * SEC).toISOString())).toBe('1m ago');
        expect(getRelativeTime(new Date(NOW - 5 * MIN).toISOString())).toBe('5m ago');
        expect(getRelativeTime(new Date(NOW - 2 * HOUR).toISOString())).toBe('2h ago');
        expect(getRelativeTime(new Date(NOW - 23 * HOUR).toISOString())).toBe('23h ago');
        expect(getRelativeTime(new Date(NOW - 25 * HOUR).toISOString())).toBe('yesterday');
        expect(getRelativeTime(new Date(NOW - 4 * DAY).toISOString())).toBe('4d ago');
        expect(getRelativeTime(new Date(NOW - 6 * DAY).toISOString())).toBe('6d ago');
      });

      it('formats dates a week or more ago as a short calendar date', () => {
        const distant = NOW - 15 * DAY;
        const expected = new Date(distant).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        expect(getRelativeTime(distant)).toBe(expected);
        expect(getRelativeTime(NOW - 7 * DAY)).not.toMatch(/ago$/);
      });

      it('accepts millisecond and second timestamps, as numbers or strings', () => {
        expect(getRelativeTime(NOW - 3 * HOUR)).toBe('3h ago');
        expect(getRelativeTime(Math.floor((NOW - 3 * HOUR) / 1000))).toBe('3h ago');
        expect(getRelativeTime(String(NOW - 5 * MIN))).toBe('5m ago');
        expect(getRelativeTime(String(Math.floor((NOW - 5 * MIN) / 1000)))).toBe('5m ago');
      });

      it('treats future dates as just now and handles missing or invalid input', () => {
        expect(getRelativeTime(NOW + 5 * MIN)).toBe('just now');
        expect(getRelativeTime('')).toBe('N/A');
        expect(getRelativeTime('not-a-valid-date')).toBe('Unknown');
      });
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
      seed({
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
      });

      await reorderTabsInGroup(880, -1, 5);
      expect(db().tabGroups[0].tabs.map((t: any) => t.title)).toEqual(['T1', 'T2']);
    });

    it('addTabToGroup: rejects empty or whitespace-only URLs without throwing', async () => {
      seed({
        tabGroups: [
          {
            id: 881,
            date: '2026-08-11',
            tabs: [{ title: 'T1', url: 'https://1.com' }],
          },
        ],
      });

      await addTabToGroup(881, { title: 'Empty', url: '   ' });
      expect(db().tabGroups[0].tabs.length).toBe(1);
    });

    it('setGroupColor: clears group color when undefined is passed', async () => {
      seed({
        tabGroups: [
          {
            id: 882,
            date: '2026-08-11',
            color: 'orange',
            tabs: [{ title: 'T1', url: 'https://1.com' }],
          },
        ],
      });

      await setGroupColor(882, undefined);
      expect(db().tabGroups[0].color).toBeUndefined();
    });

    it('extractTabsToNewGroup: returns null when passed empty indices or non-existent group', async () => {
      seed({
        tabGroups: [
          {
            id: 883,
            date: '2026-08-11',
            tabs: [{ title: 'T1', url: 'https://1.com' }],
          },
        ],
      });

      const result1 = await extractTabsToNewGroup(883, []);
      expect(result1).toBeNull();
      expect(db().tabGroups.length).toBe(1);

      const result2 = await extractTabsToNewGroup(99999, [{ tabIndex: 0, url: 'https://1.com' }]);
      expect(result2).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // 17. Tab Restoration Engine & Dormant Tab Auto-Wake Pipeline
  // ---------------------------------------------------------------------------
  describe('Tab Restoration Engine & Dormant Tab Auto-Wake Pipeline', () => {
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
      mock.local.seed({ tabGroups: [
        { id: 1, date: '2026-08-18', name: 'G1', tabs: [{ title: 'T1', url: 'https://1.com' }] },
        { id: 2, date: '2026-08-18', name: 'G2', tabs: [{ title: 'T2', url: 'https://2.com' }] },
      ] });

      const groups: TabGroup[] = mock.local.tabGroups;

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
      expect(db().tabGroups).toEqual([]);
    });

    it('Restoration: restoreAllTabGroups preserves non-restored groups when restoring a subset with remove behavior', async () => {
      mock.local.seed({ tabGroups: [
        { id: 101, date: '2026-08-18', name: 'Group 1', tabs: [{ title: 'T1', url: 'https://site1.com' }] },
        { id: 102, date: '2026-08-18', name: 'Group 2', tabs: [{ title: 'T2', url: 'https://site2.com' }] },
        { id: 103, date: '2026-08-18', name: 'Group 3', tabs: [{ title: 'T3', url: 'https://site3.com' }] },
      ] });

      // Restore only Group 1 and Group 3
      const toRestore: TabGroup[] = [db().tabGroups[0], db().tabGroups[2]];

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
      expect(db().tabGroups).toHaveLength(1);
      expect(db().tabGroups[0].id).toBe(102);
    });

    it('appendTabGroup: prepends group safely via mutex queue', async () => {
      mock.local.seed({ tabGroups: [
        { id: 1, date: '2026-08-18', name: 'Old Group', tabs: [{ title: 'T1', url: 'https://old.com' }] },
      ] });

      const newGroup: TabGroup = {
        id: 2,
        date: '2026-08-19',
        name: 'New Group',
        tabs: [{ title: 'T2', url: 'https://new.com' }],
      };

      await appendTabGroup(newGroup);
      expect(db().tabGroups).toHaveLength(2);
      expect(db().tabGroups[0].id).toBe(2);
      expect(db().tabGroups[1].id).toBe(1);
    });

    it('addRecentlyClosedItem: prepends the item to recentlyClosed', async () => {
      mock.local.seed({ recentlyClosed: [
        { id: 'c1', title: 'Site 1', url: 'https://site1.com', timestamp: '2026-08-18' },
      ] });

      await addRecentlyClosedItem({
        id: 'c2',
        title: 'Site 2',
        url: 'https://site2.com',
        timestamp: '2026-08-19',
      });

      expect(db().recentlyClosed).toHaveLength(2);
      expect(db().recentlyClosed[0].id).toBe('c2');
      expect(db().recentlyClosed[1].id).toBe('c1');
    });

    it('unwrapDormantUrl: preserves encoded query parameters without double decoding', () => {
      const complexUrl = 'https://example.com/search?q=foo%2Bbar&page=1';
      const dormantUrl = `chrome-extension://twotab/dormant.html?url=${encodeURIComponent(complexUrl)}&title=${encodeURIComponent('Search results')}`;

      const unwrapped = unwrapDormantUrl(dormantUrl);
      expect(unwrapped).toBe(complexUrl);

      // The title embedded in the dormant URL wins over the placeholder page title
      expect(unwrapDormantTitle('Opening…', dormantUrl)).toBe('Search results');
      // Without an embedded title the given title is kept
      const noTitle = `chrome-extension://twotab/dormant.html?url=${encodeURIComponent(complexUrl)}&title=`;
      expect(unwrapDormantTitle('Opening…', noTitle)).toBe('Opening…');
    });

    it('runHealthCheck: detects invalid tab structures and corrupted recentlyClosed items', async () => {
      mock.local.seed({ tabGroups: [
        { id: 1, tabs: [{ title: 'Bad Tab', url: 12345 }] }, // invalid URL type
      ] });
      mock.local.seed({ recentlyClosed: [
        { id: 999, url: null }, // invalid item
      ] });

      const health = await runHealthCheck();
      expect(health.valid).toBe(false);
      expect(health.errors.some((e) => e.includes('missing or invalid url'))).toBe(true);
      expect(health.errors.some((e) => e.includes('recentlyClosed[0]'))).toBe(true);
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
    seed({ tabGroups: [active()], archivedGroups: [archived()] });
  });

  describe('edits apply to archived groups too', () => {
    it('renameGroup and setGroupColor update an archived group', async () => {
      await renameGroup(2, '  Renamed  ');
      await setGroupColor(2, 'red');
      expect(db().archivedGroups[0]).toMatchObject({ name: 'Renamed', color: 'red' });
      expect(db().tabGroups[0].name).toBe('Active');
    });

    it('renameGroup ignores blank names', async () => {
      await renameGroup(1, '   ');
      expect(db().tabGroups[0].name).toBe('Active');
    });

    it('reorder, add and batch delete work on archived groups', async () => {
      await reorderTabsInGroup(2, 0, 1);
      expect(db().archivedGroups[0].tabs.map((t: any) => t.title)).toEqual(['D', 'C']);
      await addTabToGroup(2, { title: '', url: ' https://e.com ' });
      expect(db().archivedGroups[0].tabs[2]).toEqual({ title: 'https://e.com', url: 'https://e.com' });
      const { undo } = await removeTabsWithUndo([{ groupId: 2, tabIndex: 0, url: 'https://d.com' }]);
      expect(db().archivedGroups[0].tabs.map((t: any) => t.title)).toEqual(['C', 'https://e.com']);
      await restoreRemovedTabs(undo);
      expect(db().archivedGroups[0].tabs.map((t: any) => t.title)).toEqual(['D', 'C', 'https://e.com']);
    });

    it('extractTabsToNewGroup keeps the new group in the archive', async () => {
      const { newGroupId: newId } = (await extractTabsToNewGroup(2, [{ tabIndex: 1, url: 'https://d.com' }]))!;
      expect(db().archivedGroups.map((g: any) => g.id)).toEqual([newId, 2]);
      expect(db().archivedGroups[0].tabs).toEqual([{ title: 'D', url: 'https://d.com' }]);
      expect(db().tabGroups).toHaveLength(1);
    });

    it('deleting the last tab of an archived group removes the group', async () => {
      const before = db().archivedGroups;
      const removed = await removeTabsWithUndo(before[0].tabs.map((t: any, tabIndex: number) => ({ groupId: 2, tabIndex, url: t.url })));
      expect(removed.prunedGroupIds).toEqual([2]);
      expect(db().archivedGroups).toEqual([]);

      // Undo puts it back in the Archive, not on the dashboard.
      await restoreRemovedTabs(removed.undo);
      expect(db().archivedGroups).toEqual(before);
      expect(db().tabGroups).toHaveLength(1);
    });
  });

  describe('removeTabsWithUndo', () => {
    it('removes only one tab when several share a URL', async () => {
      await removeTabsWithUndo([{ groupId: 1, url: 'https://a.com' }]);
      expect(db().tabGroups[0].tabs.map((t: any) => t.title)).toEqual(['A again', 'B']);
    });

    it('prefers the exact index when it matches the URL', async () => {
      await removeTabsWithUndo([{ groupId: 1, url: 'https://a.com', tabIndex: 1 }]);
      expect(db().tabGroups[0].tabs.map((t: any) => t.title)).toEqual(['A', 'B']);
    });

    it('falls back to the first match when the index is stale', async () => {
      await removeTabsWithUndo([{ groupId: 1, url: 'https://b.com', tabIndex: 0 }]);
      expect(db().tabGroups[0].tabs.map((t: any) => t.title)).toEqual(['A', 'A again']);
    });
  });

  describe('group removal and ids', () => {
    it('deleteGroupFromAnyList removes archived groups', async () => {
      const undo = await deleteGroupFromAnyList(2);
      expect(db().archivedGroups).toEqual([]);
      expect(await deleteGroupFromAnyList(42)).toBeNull();

      await undoLibraryChange(undo!);
      expect(db().archivedGroups).toEqual([archived()]);
    });

    it('restoreTabGroup with "remove" deletes an archived group', async () => {
      const res = await restoreTabGroup(archived(), { ...DEFAULT_USER_PREFERENCES, restoreBehavior: 'remove' });
      expect(res).toMatchObject({ count: 2, skipped: 0, groupsCount: 1, removed: true });
      expect(db().archivedGroups).toEqual([]);
    });

    it('a large restore opens local files directly: a placeholder could never reach them', async () => {
      const tabs = [
        { title: 'Web', url: 'https://a.com' },
        { title: 'PDF', url: 'file:///Users/me/report.pdf' },
        { title: 'Web 2', url: 'https://b.com' },
      ];
      await restoreTabGroup({ id: 9, date: '2026-08-18', tabs }, { ...DEFAULT_USER_PREFERENCES, lazyLoadRestoration: 'always', restoreDestination: 'current_window' });
      const opened = mockChrome.tabs.create.mock.calls.map(([props]: any[]) => props.url);
      expect(opened[0]).toContain('dormant.html?url=');
      expect(opened[1]).toBe('file:///Users/me/report.pdf');
      expect(opened[2]).toContain('dormant.html?url=');
    });

    describe('tabs that cannot be reopened', () => {
      const removePrefs = { ...DEFAULT_USER_PREFERENCES, restoreBehavior: 'remove' as const };
      const page = { title: 'Page', url: 'https://page.example/' };
      const settings = { title: 'Extensions', url: 'chrome://extensions/' };
      const mixed = { id: 501, date: '2026-08-18', name: 'Mixed', tabs: [settings, page] };
      const internal = { id: 502, date: '2026-08-18', name: 'Internal', tabs: [settings] };
      const web = { id: 503, date: '2026-08-18', name: 'Web', tabs: [page] };

      it('stay saved when the rest of the collection is restored and removed', async () => {
        mock.local.seed({ tabGroups: [mixed] });
        const res = await restoreTabGroup(mixed, removePrefs);
        expect(res).toMatchObject({ count: 1, skipped: 1, groupsCount: 1, removed: true });
        expect(db().tabGroups).toEqual([{ ...mixed, tabs: [settings] }]);
        expect(describeRestore(res)).toEqual({
          type: 'success',
          text: "Restored 1 tab. 1 browser page can't be reopened and was kept",
        });
      });

      it('are an error, and nothing is removed, when there is nothing else', async () => {
        mock.local.seed({ tabGroups: [internal] });
        const res = await restoreTabGroup(internal, removePrefs);
        expect(res).toEqual({ count: 0, skipped: 1, groupsCount: 0, removed: false });
        expect(db().tabGroups).toEqual([internal]);
        expect(describeRestore(res).type).toBe('error');
      });

      it('stay saved when several collections are restored at once', async () => {
        mock.local.seed({ tabGroups: [mixed, internal, web] });
        const res = await restoreAllTabGroups([mixed, internal, web], removePrefs);
        expect(res).toMatchObject({ count: 2, skipped: 2, groupsCount: 2, removed: true });
        expect(db().tabGroups).toEqual([{ ...mixed, tabs: [settings] }, internal]);
        expect(describeRestore(res).text).toBe("Restored 2 tabs from 2 collections. 2 browser pages can't be reopened and were kept");
      });

      it('leaves tabs added to the collection during the restore', async () => {
        const added = { title: 'Added meanwhile', url: 'https://added.example/' };
        mock.local.seed({ tabGroups: [{ ...web, tabs: [page, added] }] });
        await restoreTabGroup(web, removePrefs);
        expect(db().tabGroups).toEqual([{ ...web, tabs: [added] }]);
      });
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

    it('appendTabGroups keeps the order and re-keys ids that are taken or repeated', async () => {
      const make = (id: number, name: string) => ({ id, name, date: '2026-08-12', tabs: [{ title: name, url: `https://${name}.com` }] });
      const before = (await getGroups()).length;
      const stored = await appendTabGroups([make(2, 'a'), make(900, 'b'), make(900, 'c')]);
      expect(stored.map((g) => g.name)).toEqual(['a', 'b', 'c']);
      const groups = await getGroups();
      expect(groups.slice(0, 3).map((g) => g.name)).toEqual(['a', 'b', 'c']);
      expect(groups).toHaveLength(before + 3);
      expect(new Set(groups.map((g) => g.id)).size).toBe(groups.length);
    });

    it('appendTabGroup re-keys a colliding id', async () => {
      const stored = await appendTabGroup({ id: 2, date: '2026-08-12', tabs: [{ title: 'N', url: 'https://n.com' }] });
      expect(stored.id).toBe(3);
      expect(db().tabGroups[0].id).toBe(3);
    });

    it('generateUniqueGroupId skips taken ids', () => {
      expect(generateUniqueGroupId([5, 6, 7], 5)).toBe(8);
      expect(generateUniqueGroupId(new Set<number>(), 10)).toBe(10);
    });

    it('updateGroups reads inside the queue and skips writes when the transform returns null', async () => {
      await updateGroups((current) => [...current, { id: 9, date: '2026-08-12', tabs: [] }]);
      expect(db().tabGroups.map((g: any) => g.id)).toEqual([1, 9]);
      const writesBefore = mock.local.writeCount;
      expect(await updateGroups(() => null)).toBeNull();
      expect(mock.local.writeCount).toBe(writesBefore);
    });
  });

  describe('cross-context locking', () => {
    it('runs queued operations under the shared Web Lock when navigator.locks exists', async () => {
      const request = vi.fn((_name: string, cb: () => Promise<unknown>) => cb());
      const spy = vi.spyOn(navigator, 'locks', 'get').mockReturnValue({ request } as unknown as LockManager);
      try {
        await renameGroup(1, 'Locked');
        expect(request).toHaveBeenCalledWith('twotab-storage-write', expect.any(Function));
        expect(db().tabGroups[0].name).toBe('Locked');
      } finally {
        spy.mockRestore();
      }
    });

    it('a failed operation does not block later ones', async () => {
      mock.local.failWritesWith = 'boom';
      await expect(renameGroup(1, 'X')).rejects.toThrow('boom');
      mock.local.failWritesWith = null;
      await renameGroup(1, 'Y');
      expect(db().tabGroups[0].name).toBe('Y');
    });
  });

  describe('JSON import validation', () => {
    it('rejects objects without tabGroups/archivedGroups instead of wiping data', async () => {
      expect(await importOk('{}', 'replace')).toBe(false);
      expect(await importOk('{"foo": []}', 'replace')).toBe(false);
      expect(db().tabGroups).toHaveLength(1);
      expect(db().archivedGroups).toHaveLength(1);
    });

    it('rejects backups that contain no groups', async () => {
      expect(await importOk('{"tabGroups": [], "archivedGroups": []}', 'replace')).toBe(false);
      expect(await importOk('[]', 'merge')).toBe(false);
      expect(db().tabGroups).toHaveLength(1);
    });

    it('rejects invalid JSON', async () => {
      expect(await importOk('{not json', 'merge')).toBe(false);
    });

    it('imports a legacy bare array of groups as active groups', async () => {
      const ok = await importOk(JSON.stringify([{ id: 50, date: '2026-01-01T00:00:00Z', tabs: [{ url: 'https://x.com' }] }]), 'merge');
      expect(ok).toBe(true);
      expect(db().tabGroups.map((g: any) => g.id)).toEqual([1, 50]);
      expect(db().tabGroups[1].tabs[0]).toEqual({ title: 'https://x.com', url: 'https://x.com' });
    });

    it('sanitises imported groups (unknown fields, invalid colors, missing dates)', async () => {
      const ok = await importOk(JSON.stringify({
        tabGroups: [{ id: 60, tabs: [{ url: 'https://y.com', title: 'Y', extra: 1 }], color: 'magenta', locked: true }],
      }), 'merge');
      expect(ok).toBe(true);
      const g = db().tabGroups[1];
      expect(g.color).toBeUndefined();
      expect(g.locked).toBeUndefined();
      expect(typeof g.date).toBe('string');
      expect(g.tabs[0]).toEqual({ title: 'Y', url: 'https://y.com' });
    });

    it('replace snapshots the previous library first', async () => {
      const ok = await importOk(JSON.stringify({ tabGroups: [{ id: 70, date: '2026-01-01T00:00:00Z', tabs: [{ url: 'https://z.com' }] }] }), 'replace');
      expect(ok).toBe(true);
      expect(db().tabGroups.map((g: any) => g.id)).toEqual([70]);
      expect(db().archivedGroups).toEqual([]);
      const snapshots = await getRollingBackupSnapshots();
      expect(snapshots[0].data.tabGroups?.[0].id).toBe(1);
    });

    it('merge re-keys ids that collide within the payload itself', async () => {
      const ok = await importOk(JSON.stringify({
        tabGroups: [
          { id: 80, date: '2026-01-01T00:00:00Z', tabs: [{ url: 'https://p.com' }] },
          { id: 80, date: '2026-01-01T00:00:00Z', tabs: [{ url: 'https://q.com' }] },
        ],
      }), 'merge');
      expect(ok).toBe(true);
      const ids = db().tabGroups.map((g: any) => g.id);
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
      seed(library());
      const text = await exporter();
      seed({});
      const res = await importOneTabOrPlainText(text, 'merge');
      return { res, store: db() };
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
      expect(db().tabGroups).toHaveLength(1);
      expect(db().archivedGroups).toEqual([]);
      const snapshots = await getRollingBackupSnapshots();
      expect(snapshots[0].data.archivedGroups?.[0].id).toBe(2);
    });

    it('ignores prose lines that merely contain a dot', async () => {
      const res = await importOneTabOrPlainText('Read this. Then that.\nexample.com/page', 'merge');
      expect(res.importedTabsCount).toBe(1);
      expect(db().tabGroups[1].tabs[0].url).toBe('https://example.com/page');
    });
  });
});

describe('Storage round trips, limits and failure paths', () => {
  const library = () => ({
    tabGroups: [
      { id: 11, date: '2026-08-11T09:30:00.000Z', name: 'Research, "quoted" <b>', color: 'purple' as const, tabs: [
        { title: 'Doc', url: 'https://docs.example.com/a?x=1&y=2#frag' },
        { title: 'Ünïcødé ✓', url: 'https://example.org/b' },
      ] },
      { id: 12, date: '2025-12-31T23:59:59.000Z', tabs: [{ title: 'Untitled group tab', url: 'https://example.net/' }] },
    ],
    archivedGroups: [
      { id: 21, date: '2024-02-29T00:00:00.000Z', name: 'Old Stuff', color: 'cyan' as const, tabs: [{ title: 'Three', url: 'https://example.net/c' }] },
    ],
  });
  const other = () => ({
    tabGroups: [{ id: 99, date: '2026-01-01T00:00:00.000Z', name: 'Current', tabs: [{ title: 'Now', url: 'https://now.com' }] }],
    archivedGroups: [] as TabGroup[],
  });

  describe('exportAsJson → importData', () => {
    it('round-trips names, colors, dates, tabs and archived groups losslessly', async () => {
      seed(library());
      const json = await exportAsJson();
      const meta = JSON.parse(json)._metadata;
      expect(meta).toMatchObject({ version: CURRENT_SCHEMA_VERSION, totalGroups: 3, totalTabs: 4 });

      seed(other());
      expect(await importOk(json, 'replace')).toBe(true);

      expect(mock.local.tabGroups).toEqual(library().tabGroups);
      expect(mock.local.archivedGroups).toEqual(library().archivedGroups);
    });
  });

  describe('restoreTabGroup when opening tabs fails', () => {
    it('keeps the group when windows.create rejects in "remove" mode', async () => {
      seed(library());
      mockChrome.windows.create.mockRejectedValueOnce(new Error('No window'));
      const group = library().tabGroups[0];

      await expect(
        restoreTabGroup(group, { ...DEFAULT_USER_PREFERENCES, restoreDestination: 'new_window', restoreBehavior: 'remove' })
      ).rejects.toThrow('No window');
      expect(mock.local.tabGroups).toEqual(library().tabGroups);
    });

    it('keeps the group when tabs.create rejects in "remove" mode', async () => {
      seed(library());
      mockChrome.tabs.create.mockRejectedValueOnce(new Error('Tab limit'));
      const group = library().archivedGroups[0];

      await expect(
        restoreTabGroup(group, { ...DEFAULT_USER_PREFERENCES, restoreDestination: 'current_window', restoreBehavior: 'remove' })
      ).rejects.toThrow('Tab limit');
      expect(mock.local.archivedGroups).toEqual(library().archivedGroups);
    });
  });

  describe('imports when storage writes fail', () => {
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    const payload = JSON.stringify({ tabGroups: [{ id: 50, date: '2026-01-01T00:00:00.000Z', tabs: [{ title: 'X', url: 'https://x.com' }] }] });

    it.each(['merge', 'replace'] as const)('importData (%s) returns false and leaves the library unchanged', async (mode) => {
      seed(library());
      mock.local.failWritesWith = 'QUOTA_BYTES quota exceeded';

      expect(await importOk(payload, mode)).toBe(false);
      expect(mock.local.tabGroups).toEqual(library().tabGroups);
      expect(mock.local.archivedGroups).toEqual(library().archivedGroups);
      expect(mock.local.snapshots).toEqual([]);
    });

    it.each(['merge', 'replace'] as const)('importOneTabOrPlainText (%s) reports failure and leaves the library unchanged', async (mode) => {
      seed(library());
      mock.local.failWritesWith = 'QUOTA_BYTES quota exceeded';

      const res = await importOneTabOrPlainText('https://x.com | X\nhttps://y.com | Y', mode);
      expect(res).toEqual({ success: false, importedGroupsCount: 0, importedTabsCount: 0, skipped: [] });
      expect(mock.local.tabGroups).toEqual(library().tabGroups);
      expect(mock.local.archivedGroups).toEqual(library().archivedGroups);
    });
  });

  describe('import input limits', () => {
    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('rejects empty JSON input without writing', async () => {
      seed(library());
      expect(await importOk('', 'replace')).toBe(false);
      expect(await importOk('   ', 'merge')).toBe(false);
      expect(mock.local.writeCount).toBe(0);
      expect(mock.local.tabGroups).toEqual(library().tabGroups);
    });

    it('rejects empty or whitespace-only text input without writing', async () => {
      seed(library());
      for (const text of ['', '   \n\t ']) {
        expect(await importOneTabOrPlainText(text, 'replace')).toEqual({ success: false, importedGroupsCount: 0, importedTabsCount: 0, skipped: [] });
      }
      expect(mock.local.writeCount).toBe(0);
    });

    it('accepts JSON exactly at MAX_JSON_IMPORT_BYTES and rejects one byte more', async () => {
      seed(other());
      const base = JSON.stringify({ tabGroups: [{ id: 50, date: '2026-01-01T00:00:00.000Z', tabs: [{ title: 'X', url: 'https://x.com' }] }] });
      // Pad with insignificant whitespace so the payload stays valid JSON.
      const atLimit = base + ' '.repeat(MAX_JSON_IMPORT_BYTES - base.length);
      expect(atLimit.length).toBe(MAX_JSON_IMPORT_BYTES);

      expect(await importOk(atLimit + ' ', 'replace')).toBe(false);
      expect(mock.local.tabGroups).toEqual(other().tabGroups);

      expect(await importOk(atLimit, 'replace')).toBe(true);
      expect(mock.local.tabGroups.map((g) => g.id)).toEqual([50]);
    });

    it('accepts text exactly at MAX_TEXT_IMPORT_BYTES and rejects one byte more', async () => {
      seed(other());
      const base = 'https://x.com | X\n';
      const atLimit = base + ' '.repeat(MAX_TEXT_IMPORT_BYTES - base.length);
      expect(atLimit.length).toBe(MAX_TEXT_IMPORT_BYTES);

      expect((await importOneTabOrPlainText(atLimit + ' ', 'merge')).success).toBe(false);
      expect(mock.local.tabGroups).toEqual(other().tabGroups);

      expect((await importOneTabOrPlainText(atLimit, 'merge')).success).toBe(true);
      expect(mock.local.tabGroups).toHaveLength(2);
    });
  });

  describe('runHealthCheck', () => {
    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('reports a non-array tabGroups and archivedGroups', async () => {
      seed({ tabGroups: { 0: { id: 1, tabs: [] } }, archivedGroups: 'corrupt' });
      const health = await runHealthCheck();
      expect(health.valid).toBe(false);
      expect(health.errors).toEqual([
        'tabGroups exists but is not an array — data may be corrupted',
        'archivedGroups exists but is not an array — data may be corrupted',
      ]);
    });

    it('reports bad ids and tabs in archived groups', async () => {
      seed({ archivedGroups: [{ id: '7', tabs: 'nope' }] });
      const health = await runHealthCheck();
      expect(health.errors).toEqual([
        'archivedGroups[0] has invalid or missing id',
        'archivedGroups[0] has invalid or missing tabs array',
      ]);
    });

    it('reports a getBytesInUse failure without throwing', async () => {
      seed(library());
      mockChrome.storage.local.getBytesInUse = vi.fn(() => Promise.reject(new Error('unsupported')));
      const health = await runHealthCheck();
      expect(health).toEqual({ valid: false, errors: ['Unable to read storage quota usage'], bytesUsed: 0 });
    });

    it('returns the bytes in use for a valid library', async () => {
      seed(library());
      const health = await runHealthCheck();
      expect(health.valid).toBe(true);
      expect(health.bytesUsed).toBeGreaterThan(0);
    });
  });

  describe('updateLibrary', () => {
    it('passes the current lists to the transform and writes only the lists returned', async () => {
      seed(library());
      const result = await updateLibrary((state) => {
        expect(state).toEqual(library());
        return { next: { archivedGroups: [] }, result: 'done' };
      });

      expect(result).toBe('done');
      expect(mock.local.archivedGroups).toEqual([]);
      expect(mock.local.tabGroups).toEqual(library().tabGroups);
      expect(mock.local.snapshots).toEqual([]);
    });

    it('does not write when the transform returns null', async () => {
      seed(library());
      const onUndo = vi.fn();
      expect(await updateLibrary(() => null, { snapshot: 'Test', onUndo })).toBeNull();
      expect(mock.local.writeCount).toBe(0);
      expect(onUndo).not.toHaveBeenCalled();
    });

    it('snapshots the pre-change state', async () => {
      seed(library());
      await updateLibrary((state) => ({ next: { tabGroups: state.tabGroups.slice(1) }, result: null }), { snapshot: 'Test' });

      expect(mock.local.tabGroups.map((g) => g.id)).toEqual([12]);
      const snaps = mock.local.snapshots;
      expect(snaps).toHaveLength(1);
      expect(snaps[0].data).toEqual(library());
      expect(await restoreFromRollingBackup(snaps[0].timestamp)).not.toBeNull();
      expect(mock.local.tabGroups).toEqual(library().tabGroups);
    });

    it('rejects and leaves the library unchanged when the write fails', async () => {
      seed(library());
      vi.spyOn(console, 'error').mockImplementation(() => {});
      mock.local.failWritesWith = 'disk full';
      try {
        await expect(updateLibrary(() => ({ next: { tabGroups: [] }, result: 1 }))).rejects.toThrow('disk full');
      } finally {
        vi.restoreAllMocks();
      }
      expect(mock.local.tabGroups).toEqual(library().tabGroups);
    });
  });
});

describe('getFaviconUrl', () => {
  it('builds Chrome\'s local _favicon URL for page URLs and bare domains', () => {
    expect(getFaviconUrl('https://a.com/x?y=1', 16)).toBe(
      'chrome-extension://twotab/_favicon/?pageUrl=https%3A%2F%2Fa.com%2Fx%3Fy%3D1&size=16'
    );
    expect(getFaviconUrl('github.com')).toContain('pageUrl=https%3A%2F%2Fgithub.com%2F&size=32');
    expect(getFaviconUrl('')).toBe('');
  });
});

describe('removeTabsWithUndo when nothing matches', () => {
  it('writes nothing when the tab or its collection is already gone', async () => {
    seed({ tabGroups: [{ id: 1, date: '2026-01-01', tabs: [{ title: 'A', url: 'https://a.com' }] }], archivedGroups: [] });
    const writes = mock.local.writeCount;
    for (const ref of [{ groupId: 1, url: 'https://missing.com' }, { groupId: 99, url: 'https://a.com' }]) {
      expect(await removeTabsWithUndo([ref])).toEqual({ removedCount: 0, prunedGroupIds: [], undo: { groups: [] } });
    }
    expect(mock.local.writeCount).toBe(writes);
  });
});

describe('text exports read back in', () => {
  const tabs = [
    { title: 'Web page', url: 'https://page.example/a?b=1#c' },
    { title: 'Local file', url: 'file:///Users/me/report%20final.pdf' },
    { title: 'Browser page', url: 'chrome://extensions/' },
  ];

  it.each([
    ['OneTab text', exportAsPlainText],
    ['Markdown', exportAsMarkdown],
    ['HTML', exportAsHtmlBookmarks],
    ['CSV', exportAsCsv],
  ])('%s keeps local files and browser pages', async (_name, buildExport) => {
    const chromeMock = installChromeMock({ local: { tabGroups: [{ id: 1, date: '2026-08-18T10:00:00.000Z', name: 'Mixed', tabs }] } });
    const text = await buildExport();
    chromeMock.local.seed({ tabGroups: [] });

    const res = await importOneTabOrPlainText(text, 'merge');
    expect(res.skipped).toEqual([]);
    expect(chromeMock.local.tabGroups.map((g) => g.tabs)).toEqual([tabs]);
  });
});

describe('undoLibraryChange', () => {
  const g = (id: number, urls: string[], extra: Partial<TabGroup> = {}): TabGroup => ({
    id,
    date: '2026-01-01T00:00:00.000Z',
    name: `G${id}`,
    tabs: urls.map((u) => ({ title: u, url: `https://${u}.com` })),
    ...extra,
  });
  const active = [g(1, ['a', 'b']), g(2, ['c']), g(3, ['d'])];
  const archived = [g(9, ['z'])];

  /** Runs a change and returns its undo record. */
  const change = async (next: (s: LibraryState) => Partial<LibraryState>) => {
    let undo: LibraryUndo | undefined;
    await updateLibrary((s) => ({ next: next(s), result: true }), { onUndo: (u) => (undo = u) });
    return undo!;
  };

  beforeEach(() => {
    seed({ tabGroups: active, archivedGroups: archived });
  });

  it('reverses edits, removals, additions and moves between the lists, in place', async () => {
    const undo = await change((s) => ({
      // 1 loses a tab, 2 moves to the Archive, 3 is deleted, 4 is new
      tabGroups: [{ ...s.tabGroups[0], tabs: [s.tabGroups[0].tabs[0]] }, g(4, ['new'])],
      archivedGroups: [s.tabGroups[1], ...s.archivedGroups],
    }));
    expect(undo.changes).toHaveLength(4); // the untouched archived group is not part of it

    await undoLibraryChange(undo);
    expect(db().tabGroups).toEqual(active);
    expect(db().archivedGroups).toEqual(archived);
  });

  it('is empty for a write that changes nothing', async () => {
    expect((await change((s) => ({ tabGroups: [...s.tabGroups] }))).changes).toEqual([]);
  });

  it('still recognises the change when storage hands keys back in another order', async () => {
    const undo = await change(() => ({ tabGroups: [g(5, ['x'], { color: undefined })] }));
    const [stored] = db().tabGroups;
    seed({ tabGroups: [{ tabs: stored.tabs.map((t: any) => ({ url: t.url, title: t.title })), name: stored.name, id: stored.id, date: stored.date }] });

    await undoLibraryChange(undo);
    expect(db().tabGroups).toEqual(active);
  });
});

describe('importData: what it keeps, skips and says', () => {
  const g = (id: number, name: string, urls: string[]) => ({ id, date: '2026-01-01T00:00:00.000Z', name, tabs: urls.map((u) => ({ title: u, url: `https://${u}` })) });
  const mine = [g(1, 'Kyoto', ['a.com', 'b.com']), g(2, 'Rust', ['c.com'])];

  beforeEach(() => seed({ tabGroups: mine, archivedGroups: [g(3, 'Old', ['z.com'])] }));

  it('merging your own backup adds nothing', async () => {
    const result = await importData(await exportAsJson(), 'merge');
    expect(result).toMatchObject({ success: true, collections: 0, alreadyHere: 3 });
    expect(db().tabGroups).toEqual(mine);
    expect(describeJsonImport(result, 'merge')).toEqual({ type: 'info', text: 'Nothing new: all 3 collections are already in your library' });
  });

  it('merging an older backup adds only what is missing, snapshots first and can be undone', async () => {
    const backup = JSON.stringify({ tabGroups: [mine[0], g(2, 'Rust', ['c.com', 'gone.com'])] });
    const result = await importData(backup, 'merge');
    expect(db().tabGroups.map((x: TabGroup) => [x.name, x.tabs.length])).toEqual([['Kyoto', 2], ['Rust', 1], ['Rust', 2]]);
    expect(describeJsonImport(result, 'merge').text).toBe('Added 1 collection (2 tabs). 1 collection already here');
    expect((await getRollingBackupSnapshots())[0]).toMatchObject({ reason: 'Before an import', data: { tabGroups: mine } });

    await undoLibraryChange(result.undo!);
    expect(db().tabGroups).toEqual(mine);
  });

  it('one damaged entry does not cost the rest', async () => {
    const backup = JSON.stringify({
      tabGroups: [g(10, 'Good', ['x.com']), { id: 11, tabs: [{ title: 'No address' }, { title: 'Fine', url: 'https://y.com' }] }, { id: 12 }, null],
    });
    const result = await importData(backup, 'replace');
    expect(result).toMatchObject({ success: true, collections: 2, tabs: 2, skippedCollections: 2, skippedTabs: 1 });
    expect(describeJsonImport(result, 'replace').text).toBe(
      'Your library is now 2 collections (2 tabs). 2 damaged collections skipped. 1 tab without an address skipped'
    );
  });

  it('tells a cut-off backup from a file that is something else', async () => {
    const whole = await exportAsJson();
    const cut = await importData(whole.slice(0, whole.length / 2), 'replace');
    expect(cut.error).toBe('incomplete');
    expect(describeJsonImport(cut, 'replace').text).toMatch(/incomplete.*Nothing was changed/);
    expect((await importData('{"name": "package"}', 'replace')).error).toBe('not-a-backup');
    expect((await importData('hello', 'replace')).error).toBe('not-json');
    expect((await importData('{"tabGroups": [{"id": 1}]}', 'replace')).error).toBe('not-a-backup'); // nothing readable: never wipe
    expect(db().tabGroups).toEqual(mine);
  });
});
