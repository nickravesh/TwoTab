// =============================================================================
// TwoTab Storage Engine — Reliability-Hardened Architecture
// =============================================================================
// Features:
//   - StorageQueue: serialises read-modify-write operations within a context
//     and, through the Web Locks API, across popup / dashboard / service worker
//   - safeStorageSet: wraps chrome.storage.local.set with error detection
//   - Group edits work on active AND archived groups (mutateGroupById)
//   - Atomic multi-key writes: archive/unarchive/restore write both lists at once
//   - Rolling snapshots before destructive writes (imports, Clear All, tools)
//   - Schema versioning: _schemaVersion tag with deterministic migration runner
// =============================================================================

import { parseTextImport, type TextImportFormat } from './importParsers';
import { TAB_GROUP_COLORS } from './colors';
import { collectionName, hasAutomaticName } from './collectionName';
import { foldText, queryTerms } from './textSearch';
import { clearEmbeddingStore } from './semantic/embeddingStore';

export const CURRENT_SCHEMA_VERSION = 1;

export interface Tab {
  title: string;
  url: string;
}

export type TabGroupColor = 'grey' | 'blue' | 'red' | 'yellow' | 'green' | 'pink' | 'purple' | 'cyan' | 'orange';

export type SortOption =
  | 'date-desc'
  | 'date-asc'
  | 'tabs-desc'
  | 'tabs-asc'
  | 'title-asc'
  | 'title-desc'
  | 'color';

export interface SortOptionItem {
  id: SortOption;
  label: string;
  description: string;
}

export const SORT_OPTIONS: SortOptionItem[] = [
  { id: 'date-desc', label: 'Newest First', description: 'Recent collections first' },
  { id: 'date-asc', label: 'Oldest First', description: 'Earliest collections first' },
  { id: 'tabs-desc', label: 'Most Tabs', description: 'Largest collections first' },
  { id: 'tabs-asc', label: 'Fewest Tabs', description: 'Smallest collections first' },
  { id: 'title-asc', label: 'Name (A → Z)', description: 'Alphabetical order' },
  { id: 'title-desc', label: 'Name (Z → A)', description: 'Reverse alphabetical' },
  { id: 'color', label: 'Color Tag', description: 'Grouped by tag color' },
];

export interface ColorFilterItem {
  id: string;
  label: string;
  colorStyle: string;
  borderStyle: string;
}

export const COLOR_FILTER_ITEMS: ColorFilterItem[] = [
  ...TAB_GROUP_COLORS.map(({ id, label, colorStyle, borderStyle }) => ({ id, label, colorStyle, borderStyle })),
  { id: 'none', label: 'Untagged', colorStyle: 'hsl(var(--muted-foreground) / 0.3)', borderStyle: 'hsl(var(--border))' },
];

const searchableTexts = new WeakMap<Tab, string>();

/** A tab's title and address as search compares them (worked out once per tab). */
function searchableText(tab: Tab): string {
  let text = searchableTexts.get(tab);
  if (text === undefined) {
    const url = tab.url ?? '';
    // Also the readable form of an encoded address, so words in it are found.
    text = foldText([tab.title, url, url.includes('%') ? formatDisplayUrl(url) : ''].filter(Boolean).join('\n'));
    searchableTexts.set(tab, text);
  }
  return text;
}

/**
 * Filters by colour and search query, then sorts.
 *
 * With `meaningScore` (search by meaning), a tab also matches when it has a
 * score, and collections are ranked by their best match (a word match counts
 * as a perfect one) before `sortOption`.
 */
export function filterAndSortTabGroups(
  groups: TabGroup[],
  selectedColorFilters: Set<string> | string[] = new Set(),
  searchQuery: string = '',
  sortOption: SortOption = 'date-desc',
  meaningScore?: (tab: Tab) => number | undefined
): TabGroup[] {
  let result = [...groups];
  const filterSet = selectedColorFilters instanceof Set ? selectedColorFilters : new Set(selectedColorFilters);

  // 1. Color Tag Filtering
  if (filterSet.size > 0) {
    result = result.filter((g) => {
      const c = g.color || 'none';
      return filterSet.has(c);
    });
  }

  // 2. Search Query Filtering
  const relevance = new Map<TabGroup, number>();
  if (searchQuery && searchQuery.trim() !== '') {
    // A tab matches when every word is in its title, address or collection name,
    // and at least one word is in the tab itself.
    const terms = queryTerms(searchQuery);
    result = result
      .map((g) => {
        let best = 0;
        const name = hasAutomaticName(g) ? '' : foldText(g.name!);
        const inTab = terms.filter((term) => !name.includes(term));
        const nameMatches = inTab.length === 0;
        const byWords = (t: Tab) => {
          const text = searchableText(t);
          return inTab.every((term) => text.includes(term)) && terms.some((term) => text.includes(term));
        };
        const tabs = g.tabs.filter((t) => {
          if (byWords(t)) {
            best = 1;
            return true;
          }
          const score = meaningScore?.(t);
          if (score === undefined) return false;
          best = Math.max(best, score);
          return true;
        });
        if (tabs.length === 0 && !nameMatches) return null;
        // The copy keeps the name of the whole collection, not of the matching tabs.
        const filtered = { ...g, name: collectionName(g), tabs: tabs.length > 0 ? tabs : g.tabs };
        relevance.set(filtered, nameMatches ? 1 : best);
        return filtered;
      })
      .filter(Boolean) as TabGroup[];
  }

  // 3. Sorting. A missing or invalid date sorts as the oldest possible date,
  // so one bad group cannot make the comparator return NaN for the others.
  const dateValue = (g: TabGroup): number => {
    const t = new Date(g.date).getTime();
    return Number.isNaN(t) ? 0 : t;
  };
  result.sort((a, b) => {
    if (meaningScore && relevance.size > 0) {
      const byRelevance = (relevance.get(b) ?? 0) - (relevance.get(a) ?? 0);
      if (byRelevance !== 0) return byRelevance;
    }
    switch (sortOption) {
      case 'date-desc':
        return dateValue(b) - dateValue(a);
      case 'date-asc':
        return dateValue(a) - dateValue(b);
      case 'tabs-desc':
        return (b.tabs?.length || 0) - (a.tabs?.length || 0);
      case 'tabs-asc':
        return (a.tabs?.length || 0) - (b.tabs?.length || 0);
      case 'title-asc':
        return (collectionName(a)).localeCompare(collectionName(b));
      case 'title-desc':
        return (collectionName(b)).localeCompare(collectionName(a));
      case 'color': {
        const colorOrder = ['blue', 'cyan', 'green', 'yellow', 'orange', 'red', 'pink', 'purple', 'grey', 'none'];
        const aIdx = colorOrder.indexOf(a.color || 'none');
        const bIdx = colorOrder.indexOf(b.color || 'none');
        return aIdx - bIdx;
      }
      default:
        return dateValue(b) - dateValue(a);
    }
  });

  return result;
}

/** Counts groups per color tag; groups without a color are counted under 'none'. */
export function countGroupsByColor(groups: readonly Pick<TabGroup, 'color'>[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const g of groups) {
    const c = g.color || 'none';
    counts.set(c, (counts.get(c) || 0) + 1);
  }
  return counts;
}

export interface TabGroup {
  id: number;
  date: string;
  name?: string;
  color?: TabGroupColor;
  tabs: Tab[];
}

export interface ClosedTabItem {
  id: string;
  title: string;
  url: string;
  timestamp: string;
}

export interface UserPreferences {
  protectPinnedTabs: boolean;
  restoreDestination: 'new_window' | 'current_window';
  restoreBehavior: 'keep' | 'remove';
  recentlyClosedLimit: number;
  enableFilmGrain?: boolean;
  cardDensity?: 'comfortable' | 'compact' | 'list';
  ambientGlow?: 'subtle' | 'vibrant' | 'none';
  faviconStyle?: 'color' | 'monochrome' | 'hidden';
  uiScale?: 'compact' | 'standard' | 'large';
  oledBlack?: boolean;
  lazyLoadRestoration?: 'threshold' | 'always' | 'never';
  lazyLoadThreshold?: number;
  sidebarCollapsed?: boolean;
  /**
   * Whether the save keyboard shortcuts (save window / all windows / active
   * tab) do anything. Off by default: they close tabs, so a stray key press
   * should not trigger them until the user opts in.
   */
  keyboardShortcutsEnabled?: boolean;
  /**
   * Whether the dashboard offers to sort tabs of newly saved windows into
   * named collections (only once the on-device AI model is downloaded).
   */
  offerToSortNewTabs?: boolean;
  /** Search also finds tabs by meaning (on-device AI model). Off until turned on. */
  searchByMeaning?: boolean;
  /** The user was told that a Link Health scan contacts every saved site, and agreed. */
  linkHealthOnlineConfirmed?: boolean;
}

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  protectPinnedTabs: true,
  restoreDestination: 'new_window',
  restoreBehavior: 'keep',
  recentlyClosedLimit: 50,
  enableFilmGrain: true,
  cardDensity: 'comfortable',
  ambientGlow: 'subtle',
  faviconStyle: 'color',
  uiScale: 'standard',
  oledBlack: false,
  lazyLoadRestoration: 'threshold',
  lazyLoadThreshold: 10,
  sidebarCollapsed: false,
  keyboardShortcutsEnabled: false,
  offerToSortNewTabs: true,
  searchByMeaning: false,
  linkHealthOnlineConfirmed: false,
};

export const PREFERENCES_STORAGE_KEY = 'twotab_user_preferences';

export async function getUserPreferences(): Promise<UserPreferences> {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      const data = await chrome.storage.local.get(PREFERENCES_STORAGE_KEY);
      if (data && data[PREFERENCES_STORAGE_KEY]) {
        return {
          ...DEFAULT_USER_PREFERENCES,
          ...data[PREFERENCES_STORAGE_KEY],
        };
      }
    }
  } catch (e) {
    console.error('[TwoTab Storage] Error reading user preferences:', e);
  }
  return DEFAULT_USER_PREFERENCES;
}

export async function setUserPreferences(prefs: Partial<UserPreferences>): Promise<UserPreferences> {
  const current = await getUserPreferences();
  const updated: UserPreferences = { ...current, ...prefs };
  await safeStorageSet({ [PREFERENCES_STORAGE_KEY]: updated });
  return updated;
}

// =============================================================================
// Storage Write Queue — Cross-Context Mutex for Read-Modify-Write Operations
// =============================================================================
// The popup, the dashboard and the background service worker are separate
// JavaScript contexts that all mutate the same chrome.storage.local keys.
//
// Two layers of serialisation are applied:
//   1. An in-context promise chain, so operations from the same context run in
//      submission order.
//   2. The Web Locks API (`navigator.locks`), which is shared by every context
//      of the extension origin (pages, workers and the service worker). This is
//      what prevents a popup save from interleaving with a dashboard write.
//
// Where Web Locks are unavailable (unit tests, very old browsers) only the
// in-context chain applies.
//
// Never call `storageQueue.enqueue()` from inside an operation that is
// already running in the queue: it would wait on itself and deadlock. Use the
// `*Unlocked` helpers inside queued operations instead. Two guards back this up:
//   - In tests, a context tracker (tests/setup/storageQueueGuard.ts, built on
//     Node's AsyncLocalStorage) makes a nested enqueue reject immediately with
//     StorageQueueReentrancyError, so the mistake fails the suite instead of
//     hanging. Browsers have no equivalent async-context API yet.
//   - In the browser, a watchdog logs any operation that holds the queue for
//     longer than STORAGE_QUEUE_WATCHDOG_MS, so a deadlock is never silent.

export const STORAGE_LOCK_NAME = 'twotab-storage-write';
export const STORAGE_QUEUE_WATCHDOG_MS = 30_000;

interface LockManagerLike {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

function getLockManager(): LockManagerLike | null {
  try {
    const locks = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;
    return locks && typeof locks.request === 'function' ? locks : null;
  } catch {
    return null;
  }
}

/** Raised when a queued storage operation enqueues another one (a deadlock). */
export class StorageQueueReentrancyError extends Error {
  constructor() {
    super(
      'storageQueue.enqueue() was called from inside a queued storage operation. ' +
        'This would deadlock; use the *Unlocked helpers inside queued work.'
    );
    this.name = 'StorageQueueReentrancyError';
  }
}

/**
 * Tracks whether code runs inside a queued operation, across awaits. Only
 * available where the platform can propagate async context (Node in tests).
 */
export interface StorageQueueContextTracker {
  run<T>(operation: () => Promise<T>): Promise<T>;
  isInsideOperation(): boolean;
}

let contextTracker: StorageQueueContextTracker | null = null;

/** Installs (or removes, with null) the context tracker. Used by the test setup. */
export function setStorageQueueContextTracker(tracker: StorageQueueContextTracker | null): void {
  contextTracker = tracker;
}

class StorageQueue {
  private tail: Promise<unknown> = Promise.resolve();

  enqueue<T>(operation: () => Promise<T>): Promise<T> {
    if (contextTracker?.isInsideOperation()) {
      return Promise.reject(new StorageQueueReentrancyError());
    }
    const tracked = contextTracker ? () => contextTracker!.run(operation) : operation;
    const watched = async (): Promise<T> => {
      const watchdog = setTimeout(() => {
        console.error(
          `[TwoTab] A storage operation has held the write queue for over ${STORAGE_QUEUE_WATCHDOG_MS / 1000} s. ` +
            'If saves have stopped working, a queued operation may be waiting on itself.'
        );
      }, STORAGE_QUEUE_WATCHDOG_MS);
      try {
        return await tracked();
      } finally {
        clearTimeout(watchdog);
      }
    };
    const run = (): Promise<T> => {
      const locks = getLockManager();
      return locks ? locks.request(STORAGE_LOCK_NAME, watched) : watched();
    };
    const result = this.tail.then(run, run);
    // Keep the chain alive even when an operation rejects.
    this.tail = result.catch(() => undefined);
    return result;
  }
}

export const storageQueue = new StorageQueue();

// =============================================================================
// Safe Storage Write Wrapper — Error Detection
// =============================================================================

export async function safeStorageSet(data: Record<string, any>): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    chrome.storage.local.set(data, () => {
      if (chrome.runtime.lastError) {
        console.error('[TwoTab] Storage write failed:', chrome.runtime.lastError.message);
        reject(new Error(`Storage write failed: ${chrome.runtime.lastError.message}`));
      } else {
        resolve();
      }
    });
  });
}

// =============================================================================
// Schema Migration System
// =============================================================================

export async function migrateIfNeeded(): Promise<void> {
  const data = await chrome.storage.local.get('_schemaVersion');
  const version = (data._schemaVersion as number) || 0;

  if (version < CURRENT_SCHEMA_VERSION) {
    // Migration v0 → v1: Tag existing data with schema version
    // Future migrations add incremental if (version < N) blocks here
    await safeStorageSet({ _schemaVersion: CURRENT_SCHEMA_VERSION });
    console.log(`[TwoTab] Schema migrated from v${version} to v${CURRENT_SCHEMA_VERSION}`);
  }
}

// =============================================================================
// Startup Health Check
// =============================================================================

export interface HealthCheckResult {
  valid: boolean;
  errors: string[];
  bytesUsed: number;
}

export async function runHealthCheck(): Promise<HealthCheckResult> {
  const errors: string[] = [];

  const data = await chrome.storage.local.get(['tabGroups', 'archivedGroups', 'recentlyClosed', '_schemaVersion']);

  // Validate tabGroups structure
  if (data.tabGroups !== undefined && !Array.isArray(data.tabGroups)) {
    errors.push('tabGroups exists but is not an array — data may be corrupted');
  } else if (Array.isArray(data.tabGroups)) {
    data.tabGroups.forEach((g: any, i: number) => {
      if (typeof g?.id !== 'number') errors.push(`tabGroups[${i}] has invalid or missing id`);
      if (!Array.isArray(g?.tabs)) errors.push(`tabGroups[${i}] has invalid or missing tabs array`);
      else {
        g.tabs.forEach((t: any, j: number) => {
          if (!t || typeof t.url !== 'string') errors.push(`tabGroups[${i}].tabs[${j}] has missing or invalid url`);
        });
      }
    });
  }

  // Validate archivedGroups structure
  if (data.archivedGroups !== undefined && !Array.isArray(data.archivedGroups)) {
    errors.push('archivedGroups exists but is not an array — data may be corrupted');
  } else if (Array.isArray(data.archivedGroups)) {
    data.archivedGroups.forEach((g: any, i: number) => {
      if (typeof g?.id !== 'number') errors.push(`archivedGroups[${i}] has invalid or missing id`);
      if (!Array.isArray(g?.tabs)) errors.push(`archivedGroups[${i}] has invalid or missing tabs array`);
      else {
        g.tabs.forEach((t: any, j: number) => {
          if (!t || typeof t.url !== 'string') errors.push(`archivedGroups[${i}].tabs[${j}] has missing or invalid url`);
        });
      }
    });
  }

  // Validate recentlyClosed structure
  if (data.recentlyClosed !== undefined && !Array.isArray(data.recentlyClosed)) {
    errors.push('recentlyClosed exists but is not an array — data may be corrupted');
  } else if (Array.isArray(data.recentlyClosed)) {
    data.recentlyClosed.forEach((item: any, i: number) => {
      if (!item || typeof item.id !== 'string' || typeof item.url !== 'string') {
        errors.push(`recentlyClosed[${i}] has invalid or missing id/url`);
      }
    });
  }

  // Check storage quota usage
  let bytesUsed = 0;
  try {
    bytesUsed = await chrome.storage.local.getBytesInUse(null);
  } catch (e) {
    errors.push('Unable to read storage quota usage');
  }

  if (errors.length > 0) {
    console.warn('[TwoTab] Health check found issues:', errors);
  }

  return { valid: errors.length === 0, errors, bytesUsed };
}

// =============================================================================
// Recently Closed Items
// =============================================================================

export async function getRecentlyClosedItems(): Promise<ClosedTabItem[]> {
  const data = await chrome.storage.local.get('recentlyClosed');
  return (data.recentlyClosed as ClosedTabItem[]) || [];
}

export async function addRecentlyClosedItem(item: ClosedTabItem): Promise<void> {
  const prefs = await getUserPreferences();
  const limit = prefs.recentlyClosedLimit || 50;
  return storageQueue.enqueue(async () => {
    const items = await getRecentlyClosedItems();
    const updated = [item, ...items.filter(i => i.id !== item.id)].slice(0, limit);
    await safeStorageSet({ recentlyClosed: updated });
  });
}

export async function saveRecentlyClosedItems(items: ClosedTabItem[]): Promise<void> {
  const prefs = await getUserPreferences();
  const limit = prefs.recentlyClosedLimit || 50;
  return storageQueue.enqueue(async () => {
    await safeStorageSet({ recentlyClosed: items.slice(0, limit) });
  });
}

export async function removeRecentlyClosedItem(id: string): Promise<void> {
  const prefs = await getUserPreferences();
  const limit = prefs.recentlyClosedLimit || 50;
  return storageQueue.enqueue(async () => {
    const items = await getRecentlyClosedItems();
    const updated = items.filter(item => item.id !== id);
    await safeStorageSet({ recentlyClosed: updated.slice(0, limit) });
  });
}

/** Drops the entries past `limit` now. Returns the whole earlier list, or null when nothing was dropped. */
export async function trimRecentlyClosedItems(limit: number): Promise<ClosedTabItem[] | null> {
  return storageQueue.enqueue(async () => {
    const items = await getRecentlyClosedItems();
    if (items.length <= limit) return null;
    await safeStorageSet({ recentlyClosed: items.slice(0, limit) });
    return items;
  });
}

export async function clearRecentlyClosedItems(): Promise<void> {
  return storageQueue.enqueue(async () => {
    await safeStorageSet({ recentlyClosed: [] });
  });
}

// =============================================================================
// Tab Groups — Shared Helpers
// =============================================================================

export type GroupListKey = 'tabGroups' | 'archivedGroups';

function normaliseGroupList(raw: unknown): TabGroup[] {
  if (!Array.isArray(raw)) return [];
  return (raw as TabGroup[]).map((g) => ({
    ...g,
    tabs: Array.isArray(g?.tabs) ? g.tabs : [],
  }));
}

/**
 * Returns a group id that does not collide with any id in `taken`.
 * Ids are millisecond timestamps by convention; collisions are resolved by
 * incrementing, which keeps them sortable and readable.
 */
export function generateUniqueGroupId(taken: Iterable<number>, seed: number = Date.now()): number {
  const used = taken instanceof Set ? taken : new Set(taken);
  let id = Math.floor(seed);
  while (used.has(id)) id++;
  return id;
}

/**
 * Applies `mutate` to the group with `id`, wherever it lives (active list or
 * archive), inside the storage queue. Returns `true` when a group was found
 * and written.
 */
async function mutateGroupById(
  id: number,
  mutate: (group: TabGroup) => TabGroup
): Promise<boolean> {
  return storageQueue.enqueue(async () => {
    const data = await chrome.storage.local.get(['tabGroups', 'archivedGroups']);
    for (const key of ['tabGroups', 'archivedGroups'] as GroupListKey[]) {
      const list = normaliseGroupList(data[key]);
      const index = list.findIndex((g) => g.id === id);
      if (index === -1) continue;

      const next = [...list];
      next[index] = mutate({ ...list[index], tabs: [...list[index].tabs] });
      await safeStorageSet({ [key]: next });
      return true;
    }
    return false;
  });
}

// =============================================================================
// Tab Groups (Active)
// =============================================================================

export async function getGroups(): Promise<TabGroup[]> {
  const data = await chrome.storage.local.get('tabGroups');
  return normaliseGroupList(data.tabGroups);
}

/** Prepends a group to the active list, re-keying it if its id is taken. */
export async function appendTabGroup(newGroup: TabGroup): Promise<TabGroup> {
  return (await appendTabGroups([newGroup]))[0];
}

/**
 * Prepends groups to the active list in the given order, re-keying any whose id
 * is taken. One write, so either all of them are saved or none.
 */
export async function appendTabGroups(newGroups: TabGroup[]): Promise<TabGroup[]> {
  return storageQueue.enqueue(async () => {
    const data = await chrome.storage.local.get(['tabGroups', 'archivedGroups']);
    const groups = normaliseGroupList(data.tabGroups);
    const archived = normaliseGroupList(data.archivedGroups);
    const taken = new Set([...groups, ...archived].map((g) => g.id));
    const stored = newGroups.map((group) => {
      const id = taken.has(group.id) ? generateUniqueGroupId(taken, group.id) : group.id;
      taken.add(id);
      return id === group.id ? group : { ...group, id };
    });
    await safeStorageSet({ tabGroups: [...stored, ...groups] });
    return stored;
  });
}

/**
 * Overwrites the whole active list. Prefer `updateGroups()` for
 * read-modify-write changes so the read happens inside the queue.
 */
export async function saveGroups(groups: TabGroup[]): Promise<void> {
  return storageQueue.enqueue(async () => {
    await safeStorageSet({ tabGroups: groups });
  });
}

/**
 * Atomic read-modify-write of the active list: `transform` receives the
 * current stored groups (read inside the queue) and returns the new list.
 * Returning `null` leaves storage untouched.
 */
export async function updateGroups(
  transform: (current: TabGroup[]) => TabGroup[] | null | Promise<TabGroup[] | null>
): Promise<TabGroup[] | null> {
  return storageQueue.enqueue(async () => {
    const current = await getGroups();
    const next = await transform(current);
    if (next === null) return null;
    await safeStorageSet({ tabGroups: next });
    return next;
  });
}

export interface LibraryState {
  tabGroups: TabGroup[];
  archivedGroups: TabGroup[];
}

export interface LibraryUpdate<R> {
  /** Lists to write. Omitted lists are left untouched. */
  next: Partial<LibraryState>;
  /** Value returned to the caller. */
  result: R;
}

/**
 * The single primitive for bulk library mutations (tools, reorganiser, ...).
 *
 * Inside one storage-queue operation it:
 *   1. reads the CURRENT active and archived lists (never a stale UI copy),
 *   2. runs `transform` — returning `null` aborts without writing,
 *   3. optionally writes a rolling safety snapshot of the pre-change state,
 *   4. writes the changed lists in a single atomic `set`,
 *   5. optionally hands back a record that `undoLibraryChange()` can reverse.
 */
export async function updateLibrary<R>(
  transform: (state: LibraryState) => LibraryUpdate<R> | null,
  options: {
    /** Snapshots the library first, and says why in the list of backups. */
    snapshot?: string;
    /** Receives the record that reverses this change, once it is written. */
    onUndo?: (undo: LibraryUndo) => void;
  } = {}
): Promise<R | null> {
  return storageQueue.enqueue(async () => {
    const data = await chrome.storage.local.get(['tabGroups', 'archivedGroups']);
    const state: LibraryState = {
      tabGroups: normaliseGroupList(data.tabGroups),
      archivedGroups: normaliseGroupList(data.archivedGroups),
    };
    const update = transform(state);
    if (update === null) return null;

    if (options.snapshot) await writeRollingSnapshotUnlocked({ force: true, reason: options.snapshot });
    const write: Record<string, TabGroup[]> = {};
    if (update.next.tabGroups) write.tabGroups = update.next.tabGroups;
    if (update.next.archivedGroups) write.archivedGroups = update.next.archivedGroups;
    if (Object.keys(write).length > 0) await safeStorageSet(write);
    options.onUndo?.(diffLibrary(state, { ...state, ...update.next }));
    return update.result;
  });
}

/**
 * A bulk change the user can take back: snapshots first, and returns the
 * result together with the record that reverses it (see undoLibraryChange).
 */
export async function changeLibrary<R extends object>(
  /** Shown next to the snapshot, e.g. "Before merging collections". */
  reason: string,
  transform: (state: LibraryState) => LibraryUpdate<R> | null
): Promise<(R & { undo: LibraryUndo }) | null> {
  let undo: LibraryUndo = { changes: [] };
  const result = await updateLibrary(transform, { snapshot: reason, onUndo: (record) => (undo = record) });
  return result && { ...result, undo };
}

interface PlacedGroup {
  list: GroupListKey;
  position: number;
  group: TabGroup;
}

/**
 * What one library change did: every group it added, removed, edited or moved
 * between the lists, before and after. It holds only those groups, so undoing
 * never touches anything else (a window saved meanwhile stays saved).
 */
export interface LibraryUndo {
  changes: Array<{ before: PlacedGroup | null; after: PlacedGroup | null }>;
}

/** Same group with the same content. Compares fields, because storage reorders keys. */
function sameGroup(a: PlacedGroup | null, b: PlacedGroup | null): boolean {
  if (!a || !b) return a === b;
  if (a.list !== b.list) return false;
  const [x, y] = [a.group, b.group];
  if (x === y) return true;
  return (
    x.id === y.id &&
    x.date === y.date &&
    (x.name ?? '') === (y.name ?? '') &&
    (x.color ?? '') === (y.color ?? '') &&
    x.tabs.length === y.tabs.length &&
    x.tabs.every((t, i) => t.url === y.tabs[i].url && t.title === y.tabs[i].title)
  );
}

function placeGroups(state: LibraryState): Map<number, PlacedGroup> {
  const placed = new Map<number, PlacedGroup>();
  for (const list of ['tabGroups', 'archivedGroups'] as GroupListKey[]) {
    state[list].forEach((group, position) => placed.set(group.id, { list, position, group }));
  }
  return placed;
}

function diffLibrary(before: LibraryState, after: LibraryState): LibraryUndo {
  const old = placeGroups(before);
  const now = placeGroups(after);
  const changes: LibraryUndo['changes'] = [];
  for (const id of new Set([...old.keys(), ...now.keys()])) {
    const change = { before: old.get(id) ?? null, after: now.get(id) ?? null };
    if (!sameGroup(change.before, change.after)) changes.push(change);
  }
  return { changes };
}

/**
 * Reverses a change recorded by `updateLibrary({ onUndo })` and leaves every
 * other collection as it is. Rejects, changing nothing, when one of the
 * collections it touched was edited since: putting the old version back would
 * lose that edit.
 */
export async function undoLibraryChange(undo: LibraryUndo): Promise<void> {
  const done = await updateLibrary((state) => {
    const now = placeGroups(state);
    const idOf = (c: LibraryUndo['changes'][number]) => (c.before ?? c.after)!.group.id;
    if (!undo.changes.every((c) => sameGroup(now.get(idOf(c)) ?? null, c.after))) return null;

    const lists: LibraryState = { tabGroups: [...state.tabGroups], archivedGroups: [...state.archivedGroups] };
    // Edited in place: swap the old version in. Everything else is taken out
    // first, then what was there before goes back at its old position.
    const rest = undo.changes.filter((c) => {
      if (!c.before || !c.after || c.before.list !== c.after.list) return true;
      const list = lists[c.before.list];
      list[list.findIndex((g) => g.id === c.before!.group.id)] = c.before.group;
      return false;
    });
    for (const { after } of rest) {
      if (after) lists[after.list] = lists[after.list].filter((g) => g.id !== after.group.id);
    }
    const returning = rest.flatMap((c) => (c.before ? [c.before] : [])).sort((a, b) => a.position - b.position);
    for (const { list, position, group } of returning) {
      lists[list].splice(Math.min(position, lists[list].length), 0, group);
    }
    return { next: lists, result: true };
  });
  if (!done) throw new Error('some of these collections were changed since');
}

/**
 * Points at one tab as the UI saw it. `tabIndex` may be stale if storage
 * changed since; `url` is used to verify or re-locate the tab.
 */
export interface TabRef {
  groupId: number;
  tabIndex?: number;
  url: string;
}

/**
 * Pure helper: removes the referenced tabs from `groups`.
 *
 * Each ref removes exactly one tab: the tab at `tabIndex` when it still has
 * the expected URL, otherwise the first not-yet-removed tab in that group with
 * that URL. Refs that no longer match anything are skipped, so a stale UI can
 * never delete the wrong tab. Empty groups are pruned.
 */
export function removeTabsByRef(
  groups: TabGroup[],
  refs: TabRef[],
  /** Which list `groups` is, so a pruned group is recreated in the right one. */
  list: GroupListKey = 'tabGroups'
): { groups: TabGroup[]; removedCount: number; prunedGroupIds: number[]; undo: RemovedTabsUndo } {
  const marked = new Map<number, Set<number>>();
  let removedCount = 0;

  for (const ref of refs) {
    const group = groups.find((g) => g.id === ref.groupId);
    if (!group) continue;
    const taken = marked.get(group.id) ?? new Set<number>();
    let index =
      typeof ref.tabIndex === 'number' && !taken.has(ref.tabIndex) && group.tabs[ref.tabIndex]?.url === ref.url
        ? ref.tabIndex
        : -1;
    if (index === -1) {
      index = group.tabs.findIndex((t, i) => !taken.has(i) && t.url === ref.url);
    }
    if (index === -1) continue;
    taken.add(index);
    marked.set(group.id, taken);
    removedCount++;
  }

  const prunedGroupIds: number[] = [];
  const undo: RemovedTabsUndo = { groups: [] };
  const next: TabGroup[] = [];
  groups.forEach((group, position) => {
    const taken = marked.get(group.id);
    if (!taken || taken.size === 0) {
      next.push(group);
      return;
    }
    const { tabs: _allTabs, ...meta } = group;
    undo.groups.push({
      group: meta,
      position,
      ...(list === 'archivedGroups' ? { list } : {}),
      removed: [...taken].sort((a, b) => a - b).map((index) => ({ index, tab: group.tabs[index] })),
    });
    const tabs = group.tabs.filter((_, i) => !taken.has(i));
    if (tabs.length === 0) prunedGroupIds.push(group.id);
    else next.push({ ...group, tabs });
  });
  return { groups: next, removedCount, prunedGroupIds, undo };
}

/**
 * Exactly what removeTabsByRef took out, so it can be put back. It records
 * tabs, not a copy of the whole library, so undoing never discards changes
 * made since (in this page or another one).
 */
export interface RemovedTabsUndo {
  groups: Array<{
    /** The group as it was, without its tabs (to recreate it if it is gone). */
    group: Omit<TabGroup, 'tabs'>;
    /** Its position in its list at the time. */
    position: number;
    /** The list it was in; the active list when not set. */
    list?: GroupListKey;
    /** Removed tabs with their original indices, ascending. */
    removed: Array<{ index: number; tab: Tab }>;
  }>;
}

/** Pure core of restoreRemovedTabs: the library with the removed tabs back in place. */
function putTabsBack(state: LibraryState, undo: RemovedTabsUndo): LibraryState {
  const lists: LibraryState = { tabGroups: [...state.tabGroups], archivedGroups: [...state.archivedGroups] };
  for (const entry of undo.groups) {
    const key = (['tabGroups', 'archivedGroups'] as GroupListKey[]).find((k) => lists[k].some((g) => g.id === entry.group.id));
    if (key) {
      const i = lists[key].findIndex((g) => g.id === entry.group.id);
      const merged = [...lists[key][i].tabs];
      for (const { index, tab } of entry.removed) merged.splice(Math.min(index, merged.length), 0, tab);
      lists[key][i] = { ...lists[key][i], tabs: merged };
    } else {
      const home = lists[entry.list ?? 'tabGroups'];
      home.splice(Math.min(entry.position, home.length), 0, { ...entry.group, tabs: entry.removed.map((r) => r.tab) });
    }
  }
  return lists;
}

/**
 * Puts tabs removed by removeTabsByRef back where they were. A group that
 * still exists (active or archived) gets each tab back at its original
 * index (or at the end if the group is shorter now). A group that is gone,
 * because removing its last tab deleted it, is recreated at its old position.
 */
export async function restoreRemovedTabs(undo: RemovedTabsUndo): Promise<{ restoredCount: number }> {
  const restoredCount = undo.groups.reduce((n, g) => n + g.removed.length, 0);
  if (restoredCount === 0) return { restoredCount: 0 };
  await updateLibrary((state) => ({ next: putTabsBack(state, undo), result: true }));
  return { restoredCount };
}

export interface RemovedTabs {
  removedCount: number;
  /** Collections deleted because their last tab was removed. */
  prunedGroupIds: number[];
  /** Pass to restoreRemovedTabs() to put the tabs back. */
  undo: RemovedTabsUndo;
}

/**
 * Removes the referenced tabs from the library, active or archived. The refs
 * are checked against storage (see removeTabsByRef), so a stale page can't
 * remove the wrong tab. Collections left empty are deleted.
 */
export async function removeTabsWithUndo(refs: TabRef[], options: { snapshot?: string } = {}): Promise<RemovedTabs> {
  const outcome = await updateLibrary<RemovedTabs>(({ tabGroups, archivedGroups }) => {
    const active = removeTabsByRef(tabGroups, refs);
    const archived = removeTabsByRef(archivedGroups, refs, 'archivedGroups');
    if (active.removedCount + archived.removedCount === 0) return null;
    return {
      next: {
        ...(active.removedCount > 0 ? { tabGroups: active.groups } : {}),
        ...(archived.removedCount > 0 ? { archivedGroups: archived.groups } : {}),
      },
      result: {
        removedCount: active.removedCount + archived.removedCount,
        prunedGroupIds: [...active.prunedGroupIds, ...archived.prunedGroupIds],
        undo: { groups: [...active.undo.groups, ...archived.undo.groups] },
      },
    };
  }, options);
  return outcome ?? { removedCount: 0, prunedGroupIds: [], undo: { groups: [] } };
}

/**
 * Removes a group from whichever list (active or archive) contains it.
 * Returns the record that brings it back, or null when it no longer exists.
 */
export async function deleteGroupFromAnyList(id: number): Promise<LibraryUndo | null> {
  return moveOrDeleteGroup(id, null);
}

/**
 * Takes a group out of the list it is in and puts it at the end of `target`,
 * or deletes it when `target` is null. Both lists are written in one `set`, so
 * a crash can't lose the group between two writes.
 */
async function moveOrDeleteGroup(id: number, target: GroupListKey | null): Promise<LibraryUndo | null> {
  let undo: LibraryUndo | null = null;
  await updateLibrary(
    (state) => {
      const from = (['tabGroups', 'archivedGroups'] as GroupListKey[]).find((k) => state[k].some((g) => g.id === id));
      if (!from || from === target) return null;
      const group = state[from].find((g) => g.id === id)!;
      const next: Partial<LibraryState> = { [from]: state[from].filter((g) => g.id !== id) };
      if (target) next[target] = [...state[target], group];
      return { next, result: true };
    },
    { onUndo: (record) => (undo = record) }
  );
  return undo;
}

export async function renameGroup(id: number, newName: string): Promise<void> {
  const trimmed = newName.trim();
  if (!trimmed) return;
  await mutateGroupById(id, (g) => ({ ...g, name: trimmed }));
}

export async function setGroupColor(id: number, color?: TabGroupColor): Promise<void> {
  await mutateGroupById(id, (g) => ({ ...g, color }));
}

export async function reorderTabsInGroup(groupId: number, fromIndex: number, toIndex: number): Promise<void> {
  await mutateGroupById(groupId, (g) => {
    const newTabs = [...g.tabs];
    if (fromIndex >= 0 && fromIndex < newTabs.length && toIndex >= 0 && toIndex < newTabs.length) {
      const [moved] = newTabs.splice(fromIndex, 1);
      newTabs.splice(toIndex, 0, moved);
    }
    return { ...g, tabs: newTabs };
  });
}

export async function addTabToGroup(groupId: number, tab: Tab): Promise<void> {
  if (!tab.url || !tab.url.trim()) return;
  const url = tab.url.trim();
  const title = (tab.title || '').trim() || url;
  await mutateGroupById(groupId, (g) => ({ ...g, tabs: [...g.tabs, { title, url }] }));
}

export interface ExtractedTabs {
  newGroupId: number;
  /** Pass to undoExtract() to move the tabs back. */
  undo: RemovedTabsUndo;
}

/**
 * Moves the referenced tabs out of the source group into a new group that is
 * placed in the same list (active or archive) as the source.
 */
export async function extractTabsToNewGroup(
  sourceGroupId: number,
  refs: Array<Omit<TabRef, 'groupId'>>,
  newGroupName?: string
): Promise<ExtractedTabs | null> {
  return updateLibrary((state) => {
    const key = (['tabGroups', 'archivedGroups'] as GroupListKey[]).find((k) => state[k].some((g) => g.id === sourceGroupId));
    if (!key) return null;
    const source = state[key].find((g) => g.id === sourceGroupId)!;
    const removed = removeTabsByRef(state[key], refs.map((r) => ({ ...r, groupId: sourceGroupId })), key);
    if (removed.removedCount === 0) return null;

    const newGroupId = generateUniqueGroupId([...state.tabGroups, ...state.archivedGroups].map((g) => g.id));
    const newGroup: TabGroup = {
      id: newGroupId,
      date: new Date().toISOString(),
      name: (newGroupName || `${collectionName(source)} (Extract)`).trim(),
      tabs: removed.undo.groups.flatMap((g) => g.removed.map((r) => r.tab)),
      color: source.color,
    };
    return { next: { [key]: [newGroup, ...removed.groups] }, result: { newGroupId, undo: removed.undo } };
  });
}

/**
 * Moves extracted tabs back where they came from and deletes the new group if
 * nothing else was put in it. Rejects, changing nothing, when the extracted
 * tabs are no longer all in that group (moving them back would duplicate them).
 */
export async function undoExtract({ newGroupId, undo }: ExtractedTabs): Promise<{ restoredCount: number }> {
  const refs = undo.groups.flatMap((g) => g.removed.map((r) => ({ groupId: newGroupId, url: r.tab.url })));
  const outcome = await updateLibrary((state) => {
    const active = removeTabsByRef(state.tabGroups, refs);
    const archived = removeTabsByRef(state.archivedGroups, refs, 'archivedGroups');
    if (active.removedCount + archived.removedCount !== refs.length) return null;
    return {
      next: putTabsBack({ tabGroups: active.groups, archivedGroups: archived.groups }, undo),
      result: { restoredCount: refs.length },
    };
  });
  if (!outcome) throw new Error('the extracted collection was changed since');
  return outcome;
}

export function exportSingleGroupAsMarkdown(group: TabGroup): string {
  const lines: string[] = [];
  lines.push(`## ${collectionName(group)} (${group.tabs.length} tabs)`);
  lines.push(`*Created: ${new Date(group.date).toLocaleString()}*\n`);
  for (const tab of group.tabs) {
    const title = (tab.title || tab.url).replace(/[\[\]]/g, '');
    lines.push(`- [${title}](${tab.url})`);
  }
  return lines.join('\n');
}

export function exportSingleGroupAsPlainText(group: TabGroup): string {
  return group.tabs.map(t => `${t.url} | ${t.title || t.url}`).join('\n');
}

export function unwrapDormantUrl(url?: string): string {
  if (!url) return '';
  if (url.includes('dormant.html') && url.includes('url=')) {
    try {
      const parsed = new URL(url);
      const target = parsed.searchParams.get('url');
      if (target) return target;
    } catch (_) {}
  }
  return url;
}

export function unwrapDormantTitle(title?: string, url?: string): string {
  if (!url) return title || '';
  if (url.includes('dormant.html') && url.includes('title=')) {
    try {
      const parsed = new URL(url);
      const target = parsed.searchParams.get('title');
      if (target) return target;
    } catch (_) {}
  }
  return title || '';
}

export function getDormantUrl(targetUrl: string, title?: string): string {
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) {
    try {
      const dormantPath = chrome.runtime.getURL('dormant.html');
      return `${dormantPath}?url=${encodeURIComponent(targetUrl)}&title=${encodeURIComponent(title || '')}`;
    } catch (_) {}
  }
  return targetUrl;
}

// =============================================================================
// Tab Restoration Engine (respects UserPreferences)
// =============================================================================

const NON_RESTORABLE_PREFIXES = ['chrome-extension://', 'chrome://', 'about:', 'edge:', 'data:'];

/** True when a URL can be reopened by the extension (not an internal page). */
export function isRestorableUrl(url?: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return !NON_RESTORABLE_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function filterRestorableTabs(tabs: Tab[] | undefined): Tab[] {
  return (tabs || []).filter((t) => t && isRestorableUrl(t.url));
}

/** Whether a restore of `count` tabs should open dormant placeholders. */
export function shouldLazyLoadRestore(count: number, prefs: UserPreferences): boolean {
  if (prefs.lazyLoadRestoration === 'always') return true;
  if (prefs.lazyLoadRestoration === 'never') return false;
  return count > (prefs.lazyLoadThreshold ?? DEFAULT_USER_PREFERENCES.lazyLoadThreshold ?? 10);
}

/**
 * The address a lazy restore opens for a tab: a placeholder for web pages, the
 * page itself for anything else. A placeholder can't navigate to a local file
 * (Chrome blocks it), so a `file://` tab would never open from one.
 */
function lazyUrl(tab: Tab): string {
  return /^https?:/i.test(tab.url) ? getDormantUrl(tab.url, tab.title) : tab.url;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Opens `tabs` in a new window or the current window, honouring the lazy-load
 * preference. Returns the ids of the created tabs (best effort).
 */
async function openTabsForRestore(
  tabs: Tab[],
  destination: 'new_window' | 'current_window',
  prefs: UserPreferences
): Promise<number[]> {
  const createdTabIds: number[] = [];
  if (tabs.length === 0 || typeof chrome === 'undefined' || !chrome.tabs) return createdTabIds;

  const lazy = shouldLazyLoadRestore(tabs.length, prefs);
  const throttle = async (i: number) => {
    if (i % 5 === 0 && tabs.length > 15) await pause(15);
  };

  if (destination === 'new_window' && chrome.windows) {
    if (lazy) {
      const win = await chrome.windows.create({ url: tabs[0].url, focused: true });
      if (win) {
        if (win.tabs && win.tabs[0]?.id) createdTabIds.push(win.tabs[0].id);
        for (let i = 1; i < tabs.length; i++) {
          const tab = await chrome.tabs.create({
            url: lazyUrl(tabs[i]),
            windowId: win.id,
            active: false,
          });
          if (tab?.id) createdTabIds.push(tab.id);
          await throttle(i);
        }
      }
    } else {
      const win = await chrome.windows.create({ url: tabs.map((t) => t.url), focused: true });
      if (win?.tabs && win.tabs.length > 0) {
        for (const t of win.tabs) if (t.id) createdTabIds.push(t.id);
      } else if (win?.id && chrome.tabs.query) {
        for (const t of await chrome.tabs.query({ windowId: win.id })) if (t.id) createdTabIds.push(t.id);
      }
    }
    return createdTabIds;
  }

  for (let i = 0; i < tabs.length; i++) {
    const url = lazy ? lazyUrl(tabs[i]) : tabs[i].url;
    const tab = await chrome.tabs.create({ url, active: false });
    if (tab?.id) createdTabIds.push(tab.id);
    await throttle(i);
  }
  return createdTabIds;
}

export async function restoreTabsAsChromeGroup(
  groupName: string,
  tabs: Tab[],
  groupColor?: TabGroupColor,
  destination: 'current_window' | 'new_window' = 'current_window',
  prefs?: UserPreferences
): Promise<{ count: number }> {
  const userPrefs = prefs || (await getUserPreferences());
  const validTabs = filterRestorableTabs(tabs);
  if (validTabs.length === 0 || typeof chrome === 'undefined' || !chrome.tabs) {
    return { count: 0 };
  }

  const createdTabIds = await openTabsForRestore(validTabs, destination, userPrefs);

  if (createdTabIds.length > 0 && chrome.tabs.group) {
    try {
      const groupId = await chrome.tabs.group({ tabIds: createdTabIds as [number, ...number[]] });
      if (chrome.tabGroups && chrome.tabGroups.update) {
        const updateProps: chrome.tabGroups.UpdateProperties = {
          title: groupName || 'TwoTab Group',
        };
        if (groupColor) {
          updateProps.color = groupColor as chrome.tabGroups.UpdateProperties['color'];
        }
        if (validTabs.length >= 20) {
          updateProps.collapsed = true;
        }
        await chrome.tabGroups.update(groupId as number, updateProps);
      }
    } catch (err) {
      console.warn('[TwoTab] Failed to create native chrome tab group:', err);
    }
  }

  return { count: validTabs.length };
}

export interface RestoreOverrides {
  /** Overrides `prefs.restoreDestination` for this call. */
  destination?: 'new_window' | 'current_window';
  /** Overrides `prefs.restoreBehavior` for this call. */
  behavior?: 'keep' | 'remove';
}

export interface RestoreResult {
  /** Tabs that were opened. */
  count: number;
  /** Tabs that can't be reopened (browser pages); they always stay saved. */
  skipped: number;
  /** Collections whose tabs were opened. */
  groupsCount: number;
  /** True when the opened tabs were taken out of the library ('remove'). */
  removed: boolean;
  /** With 'remove': puts the tabs back in the library (restoreRemovedTabs). */
  undo?: RemovedTabsUndo;
}

/**
 * Restores one group. With restoreBehavior 'remove' the opened tabs are taken
 * out of whichever list (active or archive) holds the group.
 */
export async function restoreTabGroup(
  group: TabGroup,
  prefs?: UserPreferences,
  overrides: RestoreOverrides = {}
): Promise<RestoreResult> {
  const userPrefs = prefs || (await getUserPreferences());
  return restoreGroups(
    [group],
    userPrefs,
    overrides.destination ?? userPrefs.restoreDestination,
    overrides.behavior ?? userPrefs.restoreBehavior
  );
}

export async function restoreAllTabGroups(groups: TabGroup[], prefs?: UserPreferences): Promise<RestoreResult> {
  const userPrefs = prefs || (await getUserPreferences());
  return restoreGroups(groups, userPrefs, userPrefs.restoreDestination, userPrefs.restoreBehavior);
}

async function restoreGroups(
  groups: TabGroup[],
  prefs: UserPreferences,
  destination: 'new_window' | 'current_window',
  behavior: 'keep' | 'remove'
): Promise<RestoreResult> {
  const openable = groups.flatMap((g) => filterRestorableTabs(g.tabs));
  const skipped = groups.reduce((n, g) => n + (g.tabs?.length ?? 0), 0) - openable.length;
  if (openable.length === 0) return { count: 0, skipped, groupsCount: 0, removed: false };

  await openTabsForRestore(openable, destination, prefs);

  // Take out exactly the tabs that were opened, wherever their collections live
  // now. What could not be opened stays saved.
  let undo: RemovedTabsUndo | undefined;
  if (behavior === 'remove') {
    const refs: TabRef[] = groups.flatMap((g) =>
      (g.tabs || []).flatMap((t, tabIndex) => (t && isRestorableUrl(t.url) ? [{ groupId: g.id, tabIndex, url: t.url }] : []))
    );
    undo = (await removeTabsWithUndo(refs, groups.length > 1 ? { snapshot: 'Before Restore All took collections out' } : {})).undo;
  }

  return {
    count: openable.length,
    skipped,
    groupsCount: groups.filter((g) => filterRestorableTabs(g.tabs).length > 0).length,
    removed: behavior === 'remove',
    ...(undo ? { undo } : {}),
  };
}

/** What a restore did, in words, for the dashboard, the Inspector and the popup. */
export function describeRestore(result: RestoreResult): { text: string; type: 'success' | 'error' } {
  const pages = `${result.skipped} browser ${result.skipped === 1 ? 'page' : 'pages'}`;
  if (result.count === 0) {
    return {
      text: result.skipped > 0
        ? `Nothing was opened: ${pages} can't be reopened by an extension. Nothing was removed.`
        : 'Nothing to open: there are no tabs here.',
      type: 'error',
    };
  }
  const many = result.groupsCount > 1;
  let text = `Restored ${result.count} ${result.count === 1 ? 'tab' : 'tabs'}`;
  if (many) text += ` from ${result.groupsCount} collections`;
  if (result.skipped > 0) {
    text += `. ${pages} can't be reopened`;
    if (result.removed) text += ` and ${result.skipped === 1 ? 'was' : 'were'} kept`;
  } else if (result.removed) {
    text += many ? ' & removed them from TwoTab' : ' & removed the collection';
  }
  return { text, type: 'success' };
}

// =============================================================================
// Archived Groups
// =============================================================================

export async function getArchivedGroups(): Promise<TabGroup[]> {
  const data = await chrome.storage.local.get('archivedGroups');
  return normaliseGroupList(data.archivedGroups);
}

export async function saveArchivedGroups(groups: TabGroup[]): Promise<void> {
  return storageQueue.enqueue(async () => {
    await safeStorageSet({ archivedGroups: groups });
  });
}

/** Moves a group to the Archive. Returns the record that moves it back. */
export async function archiveGroup(id: number): Promise<LibraryUndo | null> {
  return moveOrDeleteGroup(id, 'archivedGroups');
}

/** Moves a group from the Archive to the active list. Returns the record that moves it back. */
export async function unarchiveGroup(id: number): Promise<LibraryUndo | null> {
  return moveOrDeleteGroup(id, 'tabGroups');
}

// =============================================================================
// URL Utilities
// =============================================================================

export function getSafeDomain(url: string): string | null {
  try {
    if (!url) return null;
    const lower = url.toLowerCase();
    if (
      lower.startsWith('chrome://') ||
      lower.startsWith('chrome-extension://') ||
      lower.startsWith('about:') ||
      lower.startsWith('data:') ||
      lower.startsWith('edge://')
    ) {
      return null;
    }
    const parsed = new URL(url);
    return parsed.hostname || null;
  } catch (e) {
    return null;
  }
}

/**
 * Favicon served by Chrome itself through the extension's "_favicon" endpoint
 * (needs the "favicon" permission). Unlike third-party favicon services, no
 * request — and no browsing data — leaves the browser.
 *
 * Accepts a full page URL or a bare domain. Returns '' when not running as an
 * extension (callers then show their fallback icon).
 */
export function getFaviconUrl(pageUrlOrDomain: string, size = 32): string {
  if (!pageUrlOrDomain || typeof chrome === 'undefined' || !chrome.runtime?.getURL) return '';
  const pageUrl = /^[a-z][a-z0-9+.-]*:/i.test(pageUrlOrDomain) ? pageUrlOrDomain : `https://${pageUrlOrDomain}/`;
  try {
    const base = chrome.runtime.getURL('/_favicon/');
    return `${base}?pageUrl=${encodeURIComponent(pageUrl)}&size=${size}`;
  } catch {
    return '';
  }
}

export function formatDisplayUrl(url: string): string {
  try {
    if (!url) return '';
    return decodeURIComponent(url);
  } catch (e) {
    return url;
  }
}

// =============================================================================
// Export / Import — Multi-Format Exporters & Smart Importers
// =============================================================================

export interface ExportMetadata {
  version: number;
  exportedAt: string;
  totalGroups: number;
  totalTabs: number;
}

export async function exportAsJson(): Promise<string> {
  const data = await chrome.storage.local.get(['tabGroups', 'archivedGroups']);
  const tabGroups: TabGroup[] = (data.tabGroups as TabGroup[]) || [];
  const archivedGroups: TabGroup[] = (data.archivedGroups as TabGroup[]) || [];

  const totalTabs = [...tabGroups, ...archivedGroups].reduce((sum, g) => sum + (g.tabs?.length || 0), 0);

  const payload = {
    _metadata: {
      version: CURRENT_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      totalGroups: tabGroups.length + archivedGroups.length,
      totalTabs,
    },
    tabGroups,
    archivedGroups,
  };

  return JSON.stringify(payload, null, 2);
}

export async function exportData(): Promise<string> {
  return exportAsJson();
}

export async function exportAsMarkdown(): Promise<string> {
  const data = await chrome.storage.local.get(['tabGroups', 'archivedGroups']);
  const tabGroups: TabGroup[] = (data.tabGroups as TabGroup[]) || [];
  const archivedGroups: TabGroup[] = (data.archivedGroups as TabGroup[]) || [];

  let md = `# TwoTab Saved Collections\n\n*Exported on ${new Date().toLocaleString()}*\n\n`;

  if (tabGroups.length > 0) {
    md += `## 📂 Active Collections (${tabGroups.length})\n\n`;
    for (const g of tabGroups) {
      const title = collectionName(g);
      const date = g.date ? new Date(g.date).toLocaleString() : 'Unknown date';
      md += `### ${title} — *${date}* (${g.tabs.length} tabs)\n\n`;
      for (const t of g.tabs) {
        const tabTitle = (t.title || t.url || 'Untitled').replace(/[\[\]]/g, '');
        md += `- [${tabTitle}](${t.url})\n`;
      }
      md += '\n';
    }
  }

  if (archivedGroups.length > 0) {
    md += `## 📦 Archived Collections (${archivedGroups.length})\n\n`;
    for (const g of archivedGroups) {
      const title = collectionName(g);
      const date = g.date ? new Date(g.date).toLocaleString() : 'Unknown date';
      md += `### ${title} — *${date}* (${g.tabs.length} tabs)\n\n`;
      for (const t of g.tabs) {
        const tabTitle = (t.title || t.url || 'Untitled').replace(/[\[\]]/g, '');
        md += `- [${tabTitle}](${t.url})\n`;
      }
      md += '\n';
    }
  }

  return md;
}

export async function exportAsPlainText(): Promise<string> {
  const data = await chrome.storage.local.get(['tabGroups', 'archivedGroups']);
  const tabGroups: TabGroup[] = (data.tabGroups as TabGroup[]) || [];
  const archivedGroups: TabGroup[] = (data.archivedGroups as TabGroup[]) || [];
  const allGroups = [...tabGroups, ...archivedGroups];

  const lines: string[] = [];
  for (let i = 0; i < allGroups.length; i++) {
    const g = allGroups[i];
    if (g && g.tabs) {
      for (const t of g.tabs) {
        lines.push(`${t.url} | ${t.title || t.url}`);
      }
      if (i < allGroups.length - 1) {
        lines.push(''); // Blank line separates groups
      }
    }
  }
  return lines.join('\n');
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export async function exportAsHtmlBookmarks(): Promise<string> {
  const data = await chrome.storage.local.get(['tabGroups', 'archivedGroups']);
  const tabGroups: TabGroup[] = (data.tabGroups as TabGroup[]) || [];
  const archivedGroups: TabGroup[] = (data.archivedGroups as TabGroup[]) || [];

  let html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file.
     It will be read and overwritten.
     DO NOT EDIT! -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>TwoTab Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="${Math.floor(Date.now() / 1000)}" LAST_MODIFIED="${Math.floor(Date.now() / 1000)}">TwoTab Collections</H3>
    <DL><p>
`;

  for (const g of tabGroups) {
    const groupName = collectionName(g);
    const groupDate = Math.floor(new Date(g.date).getTime() / 1000) || Math.floor(Date.now() / 1000);
    html += `        <DT><H3 ADD_DATE="${groupDate}">${escapeHtml(groupName)}</H3>\n        <DL><p>\n`;
    for (const t of g.tabs) {
      html += `            <DT><A HREF="${escapeHtml(t.url)}" ADD_DATE="${groupDate}">${escapeHtml(t.title || t.url)}</A>\n`;
    }
    html += `        </DL><p>\n`;
  }

  if (archivedGroups.length > 0) {
    html += `        <DT><H3 ADD_DATE="${Math.floor(Date.now() / 1000)}">Archive</H3>\n        <DL><p>\n`;
    for (const g of archivedGroups) {
      const groupName = collectionName(g);
      const groupDate = Math.floor(new Date(g.date).getTime() / 1000) || Math.floor(Date.now() / 1000);
      html += `            <DT><H3 ADD_DATE="${groupDate}">${escapeHtml(groupName)}</H3>\n            <DL><p>\n`;
      for (const t of g.tabs) {
        html += `                <DT><A HREF="${escapeHtml(t.url)}" ADD_DATE="${groupDate}">${escapeHtml(t.title || t.url)}</A>\n`;
      }
      html += `            </DL><p>\n`;
    }
    html += `        </DL><p>\n`;
  }

  html += `    </DL><p>\n</DL><p>\n`;
  return html;
}

export async function exportAsCsv(): Promise<string> {
  const data = await chrome.storage.local.get(['tabGroups', 'archivedGroups']);
  const tabGroups: TabGroup[] = (data.tabGroups as TabGroup[]) || [];
  const archivedGroups: TabGroup[] = (data.archivedGroups as TabGroup[]) || [];

  const rows: string[] = ['"Section","Collection","Tab Title","URL","Saved Date"'];

  const addGroup = (section: string, g: TabGroup) => {
    const gName = (collectionName(g)).replace(/"/g, '""');
    const gDate = (g.date || '').replace(/"/g, '""');
    for (const t of g.tabs) {
      const title = (t.title || t.url || '').replace(/"/g, '""');
      const url = (t.url || '').replace(/"/g, '""');
      rows.push(`"${section}","${gName}","${title}","${url}","${gDate}"`);
    }
  };

  for (const g of tabGroups) addGroup('Active', g);
  for (const g of archivedGroups) addGroup('Archived', g);

  return rows.join('\n');
}

// Derived from colors.ts, the single source of truth, so the two cannot drift.
const VALID_GROUP_COLORS: ReadonlySet<string> = new Set<string>(TAB_GROUP_COLORS.map((c) => c.id));

export const MAX_JSON_IMPORT_BYTES = 50 * 1024 * 1024;
export const MAX_TEXT_IMPORT_BYTES = 10 * 1024 * 1024;

/**
 * Reads one group of a backup, keeping only known fields and repairing optional
 * ones (id, date, name, color, titles). Tabs without an address are left out and
 * counted. Returns null for something that is not a group, or holds no tab.
 */
function readImportedGroup(raw: unknown): { group: TabGroup; skippedTabs: number } | null {
  if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as TabGroup).tabs)) return null;
  const g = raw as TabGroup;
  const tabs = g.tabs
    .filter((t) => typeof t === 'object' && t !== null && typeof t.url === 'string' && t.url.trim() !== '')
    .map((t) => ({ title: typeof t.title === 'string' && t.title ? t.title : t.url, url: t.url }));
  if (tabs.length === 0 && g.tabs.length > 0) return null;

  const group: TabGroup = {
    id: typeof g.id === 'number' && Number.isFinite(g.id) ? g.id : 0, // 0 is always replaced
    date: typeof g.date === 'string' && !Number.isNaN(new Date(g.date).getTime()) ? g.date : new Date().toISOString(),
    tabs,
  };
  if (typeof g.name === 'string' && g.name.trim()) group.name = g.name;
  if (typeof g.color === 'string' && VALID_GROUP_COLORS.has(g.color)) group.color = g.color;
  return { group, skippedTabs: g.tabs.length - tabs.length };
}

export type JsonImportError =
  | 'too-large'
  | 'not-json'
  /** Cut off or damaged: it starts like a TwoTab backup but doesn't end like one. */
  | 'incomplete'
  | 'not-a-backup'
  | 'empty'
  | 'write-failed';

export interface JsonImportResult {
  success: boolean;
  error?: JsonImportError;
  /** What was added (merge) or is now the library (replace). */
  collections: number;
  tabs: number;
  /** Merge: collections that were already in the library, with the same content. */
  alreadyHere: number;
  /** Entries that could not be read as a collection, and tabs without an address. */
  skippedCollections: number;
  skippedTabs: number;
  /** Takes the import back (undoLibraryChange). */
  undo?: LibraryUndo;
}

/** What makes two groups the same collection, whatever their ids. */
const contentKey = (g: TabGroup) => JSON.stringify([g.name ?? '', new Date(g.date).getTime(), g.tabs.map((t) => [t.url, t.title])]);

/**
 * Imports a TwoTab JSON backup.
 *
 * Accepted shapes:
 *   - `{ tabGroups?: TabGroup[], archivedGroups?: TabGroup[], _metadata?: ... }`
 *     with at least one of the two arrays present
 *   - a bare `TabGroup[]` (legacy backups), imported as active groups
 *
 * One damaged entry doesn't cost the rest: what can be read is imported and the
 * result counts what was left out. 'merge' skips collections that are already in
 * the library, so importing your own backup doesn't double it. A backup with
 * nothing to import is refused, so 'replace' can never wipe the library by
 * accident. Both snapshot the library first and can be undone.
 */
export async function importData(jsonString: string, mode: 'merge' | 'replace' = 'replace'): Promise<JsonImportResult> {
  const refuse = (error: JsonImportError): JsonImportResult => {
    console.warn(`[TwoTab] JSON import refused: ${error}`);
    return { success: false, error, collections: 0, tabs: 0, alreadyHere: 0, skippedCollections: 0, skippedTabs: 0 };
  };
  if (jsonString.length > MAX_JSON_IMPORT_BYTES) return refuse('too-large');

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    return refuse(/^\s*\{[\s\S]*"(?:tabGroups|archivedGroups|_metadata)"\s*:/.test(jsonString.slice(0, 5000)) ? 'incomplete' : 'not-json');
  }
  const lists = (Array.isArray(parsed) ? { tabGroups: parsed } : parsed) as { tabGroups?: unknown; archivedGroups?: unknown } | null;
  if (typeof lists !== 'object' || lists === null || (!Array.isArray(lists.tabGroups) && !Array.isArray(lists.archivedGroups))) {
    return refuse('not-a-backup');
  }

  let skippedCollections = 0;
  let skippedTabs = 0;
  const read = (raw: unknown): TabGroup[] =>
    (Array.isArray(raw) ? raw : []).flatMap((entry) => {
      const result = readImportedGroup(entry);
      if (!result) {
        skippedCollections++;
        return [];
      }
      skippedTabs += result.skippedTabs;
      return [result.group];
    });
  const imported: LibraryState = { tabGroups: read(lists.tabGroups), archivedGroups: read(lists.archivedGroups) };
  if (imported.tabGroups.length + imported.archivedGroups.length === 0) {
    return refuse(skippedCollections > 0 ? 'not-a-backup' : 'empty');
  }

  try {
    let undo: LibraryUndo | undefined;
    const result = await updateLibrary(
      (state) => {
        const current: LibraryState = mode === 'replace' ? { tabGroups: [], archivedGroups: [] } : state;
        const existing = [...current.tabGroups, ...current.archivedGroups];
        const known = new Set(existing.map(contentKey));
        const taken = new Set([0, ...existing.map((g) => g.id)]);
        let alreadyHere = 0;
        const add = (group: TabGroup): TabGroup[] => {
          if (known.has(contentKey(group))) {
            alreadyHere++;
            return [];
          }
          const id = taken.has(group.id) ? generateUniqueGroupId(taken) : group.id;
          taken.add(id);
          return [{ ...group, id }];
        };
        const active = imported.tabGroups.flatMap(add);
        const archived = imported.archivedGroups.flatMap(add);
        return {
          next: { tabGroups: [...current.tabGroups, ...active], archivedGroups: [...current.archivedGroups, ...archived] },
          result: {
            collections: active.length + archived.length,
            tabs: [...active, ...archived].reduce((n, g) => n + g.tabs.length, 0),
            alreadyHere,
          },
        };
      },
      { snapshot: mode === 'replace' ? 'Before a Replace All import' : 'Before an import', onUndo: (record) => (undo = record) }
    );
    return { success: true, ...result!, skippedCollections, skippedTabs, undo };
  } catch (e) {
    console.error('[TwoTab] Import failed:', e);
    return refuse('write-failed');
  }
}

const IMPORT_ERRORS: Record<JsonImportError, string> = {
  'too-large': 'This file is larger than 50 MB.',
  'not-json': 'This is not a TwoTab backup.',
  incomplete: 'This backup is incomplete: the file ends too early. Export it again, or use another copy.',
  'not-a-backup': 'This JSON is not a TwoTab backup: it holds no collections.',
  empty: 'This backup holds no collections.',
  'write-failed': 'The import could not be saved.',
};

/** What a JSON import did, in words. */
export function describeJsonImport(result: JsonImportResult, mode: 'merge' | 'replace'): { text: string; type: 'success' | 'info' | 'error' } {
  if (!result.success) return { text: `${IMPORT_ERRORS[result.error ?? 'not-a-backup']} Nothing was changed.`, type: 'error' };
  const plural = (n: number, noun: string) => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`;
  if (result.collections === 0) {
    return { text: `Nothing new: ${result.alreadyHere === 1 ? 'that collection is' : `all ${plural(result.alreadyHere, 'collection')} are`} already in your library`, type: 'info' };
  }
  const what = `${plural(result.collections, 'collection')} (${plural(result.tabs, 'tab')})`;
  const parts = [mode === 'replace' ? `Your library is now ${what}` : `Added ${what}`];
  if (result.alreadyHere > 0 && mode === 'merge') parts.push(`${plural(result.alreadyHere, 'collection')} already here`);
  if (result.skippedCollections > 0) parts.push(`${plural(result.skippedCollections, 'damaged collection')} skipped`);
  if (result.skippedTabs > 0) parts.push(`${plural(result.skippedTabs, 'tab')} without an address skipped`);
  return { text: parts.join('. '), type: 'success' };
}

export interface TextImportResult {
  success: boolean;
  importedGroupsCount: number;
  importedTabsCount: number;
  /** Entries that hold no usable address and were left out, as they were written. */
  skipped: string[];
  format?: TextImportFormat;
  /** Takes the import back (undoLibraryChange). */
  undo?: LibraryUndo;
}

/**
 * Imports non-JSON text: Netscape HTML bookmarks, CSV, Markdown link outlines
 * or OneTab / plain URL lists (format is auto-detected).
 *
 * 'merge' appends the imported groups. 'replace' snapshots the current library,
 * then replaces BOTH the active list and the archive with the imported groups
 * (groups marked archived in TwoTab's own exports go back to the archive).
 */
export async function importOneTabOrPlainText(
  text: string,
  mode: 'merge' | 'replace' = 'merge'
): Promise<TextImportResult> {
  const failure: TextImportResult = { success: false, importedGroupsCount: 0, importedTabsCount: 0, skipped: [] };
  if (!text || !text.trim()) return failure;

  if (text.length > MAX_TEXT_IMPORT_BYTES) {
    console.warn('[TwoTab] Text import rejected: input exceeds 10 MB limit');
    return failure;
  }

  try {
    const { format, groups: parsed, skipped } = parseTextImport(text);
    if (parsed.length === 0) return { ...failure, format, skipped };

    const totalTabsCount = parsed.reduce((sum, g) => sum + g.tabs.length, 0);
    const baseTime = Date.now();

    let undo: LibraryUndo | undefined;
    await updateLibrary(
      (state) => {
        const current: LibraryState = mode === 'replace' ? { tabGroups: [], archivedGroups: [] } : state;
        const taken = new Set<number>([...current.tabGroups, ...current.archivedGroups].map((g) => g.id));
        const active: TabGroup[] = [];
        const archived: TabGroup[] = [];
        parsed.forEach((g, i) => {
          const id = generateUniqueGroupId(taken, baseTime + i);
          taken.add(id);
          const parsedDate = g.date && !Number.isNaN(new Date(g.date).getTime()) ? new Date(g.date).toISOString() : null;
          const group: TabGroup = {
            id,
            // Preserve block order when sorted newest-first: earlier blocks are "newer".
            date: parsedDate ?? new Date(baseTime - i * 60000).toISOString(),
            tabs: g.tabs,
          };
          if (g.name) group.name = g.name;
          if (g.color) group.color = g.color;
          (g.archived ? archived : active).push(group);
        });
        return {
          next: { tabGroups: [...current.tabGroups, ...active], archivedGroups: [...current.archivedGroups, ...archived] },
          result: true,
        };
      },
      { snapshot: mode === 'replace' ? 'Before a Replace All import' : 'Before an import', onUndo: (record) => (undo = record) }
    );
    return {
      success: true,
      importedGroupsCount: parsed.length,
      importedTabsCount: totalTabsCount,
      skipped,
      format,
      undo,
    };
  } catch (e) {
    console.error('[TwoTab] Text import failed:', e);
    return failure;
  }
}

// =============================================================================
// Clear All Data — with a restorable pre-clear snapshot
// =============================================================================

/**
 * Keys that hold data derived from the library (caches). They are removed by
 * Clear All Data. Kept in sync with linkHealth.ts and semantic/scanCache.ts
 * (verified by unit tests).
 */
export const DERIVED_DATA_KEYS = [
  'twotab_link_health_cache',
  'twotab_link_health_scan_state',
  'twotab_semantic_scan_cache',
] as const;

/** Legacy key written by clearAllData() before v1.18; it had no restore path. */
const LEGACY_EMERGENCY_BACKUP_KEY = '_emergencyBackup';

/**
 * Removes saved tab data: active groups, archived groups, Recently Closed and
 * derived caches, including the stored AI analysis of every tab (IndexedDB).
 * A rolling snapshot is taken first, so the library can be restored from
 * Settings → Backups. Preferences, theme and the snapshots themselves
 * are kept.
 */
export async function clearAllData(): Promise<void> {
  await storageQueue.enqueue(async () => {
    await writeRollingSnapshotUnlocked({ force: false, reason: 'Before Clear All' });
    await chrome.storage.local.remove([
      'tabGroups',
      'archivedGroups',
      'recentlyClosed',
      LEGACY_EMERGENCY_BACKUP_KEY,
      ...DERIVED_DATA_KEYS,
    ]);
  });
  try {
    await clearEmbeddingStore();
  } catch (err: any) {
    throw new Error(`Saved tabs were cleared, but the stored AI analysis could not be removed (${err?.message || err})`);
  }
}

// =============================================================================
// Rolling Backup Helpers (used by background.ts alarms, tools and Settings UI)
// =============================================================================

export const MAX_BACKUP_SNAPSHOTS = 10;

export interface BackupSnapshot {
  timestamp: number;
  /** Why it was taken, in words. Missing on snapshots of earlier versions. */
  reason?: string;
  data: {
    tabGroups?: TabGroup[];
    archivedGroups?: TabGroup[];
  };
}

export async function getRollingBackupSnapshots(): Promise<BackupSnapshot[]> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return [];
  const res = await chrome.storage.local.get('_backupSnapshots');
  const snapshots = (res._backupSnapshots as BackupSnapshot[]) || [];
  return [...snapshots].sort((a: BackupSnapshot, b: BackupSnapshot) => b.timestamp - a.timestamp);
}

/** The timed snapshot; the first to go when a restore needs room. */
export const TIMED_SNAPSHOT_REASON = 'Every 6 hours';
/** Shared by every action that removes one tab, so a series of them counts once. */
export const SINGLE_REMOVAL_REASON = 'Before removing single tabs';
const RESTORE_REASON = 'Before restoring a snapshot';
/** One-by-one removals within this time share the snapshot taken before the first. */
const SINGLE_REMOVAL_SERIES_MS = 10 * 60 * 1000;

function sameLibrary(snapshot: BackupSnapshot | undefined, tabGroups: TabGroup[], archivedGroups: TabGroup[]): boolean {
  return (
    !!snapshot?.data &&
    JSON.stringify(snapshot.data.tabGroups || []) === JSON.stringify(tabGroups) &&
    JSON.stringify(snapshot.data.archivedGroups || []) === JSON.stringify(archivedGroups)
  );
}

/**
 * Appends a snapshot of the current library to the rolling ring. Must run
 * inside the storage queue.
 *
 * - An empty library is skipped unless `force` is set.
 * - A snapshot identical to the most recent one is never duplicated, so the
 *   newest snapshot always reflects the current state and repeated safety
 *   snapshots do not evict older history.
 * - Removing tabs one by one takes one snapshot for the series, not one each.
 * - Trying out snapshots loses none: a restore takes no snapshot of a state that
 *   is already kept, and makes room by dropping the oldest timed one.
 */
async function writeRollingSnapshotUnlocked({ force, reason }: { force: boolean; reason: string }): Promise<boolean> {
  const data = await chrome.storage.local.get(['tabGroups', 'archivedGroups', '_backupSnapshots']);
  const currentTabGroups = (data.tabGroups as TabGroup[]) || [];
  const currentArchivedGroups = (data.archivedGroups as TabGroup[]) || [];

  if (!force && currentTabGroups.length === 0 && currentArchivedGroups.length === 0) {
    return false;
  }

  const existingSnapshots = [...((data._backupSnapshots as BackupSnapshot[]) || [])].sort(
    (a, b) => a.timestamp - b.timestamp
  );
  const latest = existingSnapshots[existingSnapshots.length - 1];
  if (sameLibrary(latest, currentTabGroups, currentArchivedGroups)) return false;
  if (reason === RESTORE_REASON && existingSnapshots.some((s) => sameLibrary(s, currentTabGroups, currentArchivedGroups))) return false;
  if (
    reason === SINGLE_REMOVAL_REASON &&
    latest?.reason === SINGLE_REMOVAL_REASON &&
    Date.now() - latest.timestamp < SINGLE_REMOVAL_SERIES_MS
  ) {
    return false;
  }

  const kept = [...existingSnapshots];
  while (kept.length > MAX_BACKUP_SNAPSHOTS - 1) {
    const oldestTimed = reason === RESTORE_REASON ? kept.findIndex((s) => s.reason === TIMED_SNAPSHOT_REASON) : -1;
    kept.splice(Math.max(0, oldestTimed), 1);
  }
  const timestamp = Math.max(Date.now(), (latest?.timestamp ?? 0) + 1);
  const snapshots: BackupSnapshot[] = [
    ...kept,
    { timestamp, reason, data: { tabGroups: currentTabGroups, archivedGroups: currentArchivedGroups } },
  ];
  await safeStorageSet({ _backupSnapshots: snapshots });
  console.log(`[TwoTab] Rolling backup created at ${new Date(timestamp).toISOString()} (${snapshots.length} snapshots stored)`);
  return true;
}

/**
 * Takes a rolling snapshot of active and archived groups.
 * Returns true when a new snapshot was written; false when the library is
 * empty or unchanged since the latest snapshot.
 */
export async function createRollingBackup(reason: string): Promise<boolean> {
  return storageQueue.enqueue(() => writeRollingSnapshotUnlocked({ force: false, reason }));
}

/**
 * Restores a snapshot over the current library, which is snapshotted first.
 * Returns the record that undoes the restore, or null when the snapshot is gone.
 */
export async function restoreFromRollingBackup(timestamp: number): Promise<LibraryUndo | null> {
  const target = (await getRollingBackupSnapshots()).find((s) => s.timestamp === timestamp);
  if (!target?.data) return null;
  let undo: LibraryUndo | null = null;
  await updateLibrary(
    () => ({
      next: { tabGroups: target.data.tabGroups || [], archivedGroups: target.data.archivedGroups || [] },
      result: true,
    }),
    { snapshot: RESTORE_REASON, onUndo: (record) => (undo = record) }
  );
  return undo;
}

// =============================================================================
// Time Formatting
// =============================================================================

export function getRelativeTime(input: string | number): string {
  if (!input) return 'N/A';
  let date: Date;
  if (typeof input === 'number') {
    date = new Date(input < 1e11 ? input * 1000 : input);
  } else {
    const num = Number(input);
    if (!isNaN(num) && input.trim() !== '') {
      date = new Date(num < 1e11 ? num * 1000 : num);
    } else {
      date = new Date(input);
    }
  }

  if (isNaN(date.getTime())) return 'Unknown';

  const now = new Date();
  const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);

  if (diffSec < 0 || diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return 'yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;

  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

// =============================================================================
// Robust Clipboard Copy with DOM Fallback
// =============================================================================

export async function copyToClipboardSafe(text: string): Promise<boolean> {
  if (!text) return false;

  // 1. Try modern Async Clipboard API
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      console.warn('[TwoTab] navigator.clipboard failed, falling back to execCommand:', e);
    }
  }

  // 2. Fallback to hidden textarea with document.execCommand
  if (typeof document !== 'undefined') {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.left = '-9999px';
      textarea.style.top = '-9999px';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      const success = document.execCommand('copy');
      document.body.removeChild(textarea);
      return success;
    } catch (e) {
      console.error('[TwoTab] document.execCommand copy fallback failed:', e);
    }
  }

  return false;
}
