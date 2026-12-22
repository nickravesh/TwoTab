import { describe, it, expect, beforeEach, beforeAll, afterEach, vi } from 'vitest';
import { installChromeMock, createEvent, type ChromeMock } from '../../../tests/helpers/chromeMock';
import { emptyReport, type SaveReport } from '@/lib/saveReport';
import { LINK_HEALTH_SCAN_STATE_KEY, type HealthScanProgress, type LinkHealthResult } from '@/lib/linkHealth';

// background.ts is imported for real. WXT's `defineBackground` global is
// shimmed so the entry function can be captured and run once per test.
vi.hoisted(() => {
  (globalThis as any).defineBackground = (fn: () => void) => {
    (globalThis as any).__backgroundEntryFn = fn;
    return fn;
  };
});

// The real HealthScanController fetches URLs. It is replaced by a controllable
// fake; everything else in linkHealth (state persistence, isCheckableUrl) is real.
const linkHealth = vi.hoisted(() => {
  type Progress = (progress: any, current?: any) => void;
  class FakeHealthScanController {
    static instances: FakeHealthScanController[] = [];
    tabs: Array<{ url: string; title: string }> = [];
    onProgress: Progress = () => {};
    scanOptions: unknown;
    pause = vi.fn();
    resume = vi.fn();
    cancel = vi.fn();
    finish!: (results: Record<string, any>) => void;
    fail!: (error: Error) => void;
    constructor(public options: unknown) {
      FakeHealthScanController.instances.push(this);
    }
    scan(tabs: Array<{ url: string; title: string }>, onProgress: Progress, scanOptions: unknown) {
      this.tabs = tabs;
      this.onProgress = onProgress;
      this.scanOptions = scanOptions;
      return new Promise<Record<string, any>>((resolve, reject) => {
        this.finish = resolve;
        this.fail = reject;
      });
    }
  }
  return { FakeHealthScanController, checkInternetConnectivity: vi.fn<(timeoutMs?: number) => Promise<boolean>>() };
});

vi.mock('@/lib/linkHealth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/linkHealth')>()),
  HealthScanController: linkHealth.FakeHealthScanController,
  checkInternetConnectivity: linkHealth.checkInternetConnectivity,
}));

// -----------------------------------------------------------------------------
// A small model of the browser's tabs, answered by queryInfo
// -----------------------------------------------------------------------------

interface FakeTab {
  id: number;
  windowId: number;
  url: string;
  title: string;
  pinned?: boolean;
  active?: boolean;
  highlighted?: boolean;
  incognito?: boolean;
  windowType?: 'normal' | 'popup' | 'app';
  groupId?: number;
}

interface FakeTabGroup {
  id: number;
  windowId: number;
  title?: string;
  color: string;
}

interface Env {
  mock: ChromeMock;
  chrome: any;
  tabs: FakeTab[];
  tabGroups: FakeTabGroup[];
  currentWindowId: number;
  badge: { text: string; color: string };
  events: {
    installed: ReturnType<typeof createEvent>;
    message: ReturnType<typeof createEvent>;
    menuClicked: ReturnType<typeof createEvent>;
    command: ReturnType<typeof createEvent>;
    alarm: ReturnType<typeof createEvent>;
    tabUpdated: ReturnType<typeof createEvent>;
    tabCreated: ReturnType<typeof createEvent>;
    tabRemoved: ReturnType<typeof createEvent>;
  };
}

const DEFAULT_PREFS = {
  protectPinnedTabs: true,
  restoreDestination: 'new_window',
  restoreBehavior: 'keep',
  recentlyClosedLimit: 50,
};

const DASHBOARD_URL = 'chrome-extension://test-extension-id/tabs.html';

let entryFn: () => void;
let env: Env;

/** Lets every pending promise chain run (setImmediate is not faked). */
const flush = async (rounds = 3) => {
  for (let i = 0; i < rounds; i++) await new Promise<void>((r) => setImmediate(r));
};

function matches(tab: FakeTab, info: chrome.tabs.QueryInfo, currentWindowId: number): boolean {
  if (info.windowType && (tab.windowType ?? 'normal') !== info.windowType) return false;
  if (info.currentWindow && tab.windowId !== currentWindowId) return false;
  if (info.windowId !== undefined && tab.windowId !== info.windowId) return false;
  if (info.active !== undefined && Boolean(tab.active) !== info.active) return false;
  if (info.highlighted !== undefined && Boolean(tab.highlighted) !== info.highlighted) return false;
  if (typeof info.url === 'string' && tab.url !== info.url) return false;
  return true;
}

/**
 * Installs a fresh chrome mock, runs the background entry function and waits
 * until its startup work (migration, health check, tab cache, menus, alarm,
 * scan recovery) has finished, so it never overlaps the test body.
 */
async function boot(options: { alarm?: { name: string }; local?: Record<string, unknown>; session?: Record<string, unknown>; tabs?: FakeTab[] } = {}): Promise<Env> {
  const mock = installChromeMock({
    local: options.local ?? {
      tabGroups: [],
      archivedGroups: [],
      recentlyClosed: [],
      twotab_user_preferences: DEFAULT_PREFS,
    },
    session: options.session,
  });
  const state: Env = {
    mock,
    chrome: mock.chrome,
    tabs: options.tabs ? [...options.tabs] : [],
    tabGroups: [],
    currentWindowId: 1,
    badge: { text: '', color: '' },
    events: {
      installed: mock.chrome.runtime.onInstalled,
      message: mock.onMessage,
      menuClicked: createEvent(),
      command: createEvent(),
      alarm: createEvent(),
      tabUpdated: createEvent(),
      tabCreated: createEvent(),
      tabRemoved: createEvent(),
    },
  };
  let nextTabId = 1000;

  Object.assign(mock.chrome, {
    action: {
      setBadgeText: vi.fn(({ text }: { text: string }) => {
        state.badge.text = text;
      }),
      setBadgeBackgroundColor: vi.fn(({ color }: { color: string }) => {
        state.badge.color = color;
      }),
    },
    contextMenus: {
      removeAll: vi.fn((cb?: () => void) => cb?.()),
      create: vi.fn(),
      onClicked: state.events.menuClicked,
    },
    commands: { onCommand: state.events.command },
    alarms: { create: vi.fn(async () => {}), get: vi.fn(async () => options.alarm), onAlarm: state.events.alarm },
    tabs: {
      TAB_ID_NONE: -1,
      query: vi.fn(async (info: chrome.tabs.QueryInfo) =>
        state.tabs.filter((t) => matches(t, info, state.currentWindowId)).map((t) => ({ ...t }))
      ),
      create: vi.fn(async (props: { url: string; windowId?: number }) => {
        const tab = { id: nextTabId++, windowId: props.windowId ?? state.currentWindowId, url: props.url, title: '' };
        state.tabs.push(tab);
        return { ...tab };
      }),
      remove: vi.fn(async (ids: number | number[]) => {
        const list = Array.isArray(ids) ? ids : [ids];
        state.tabs = state.tabs.filter((t) => !list.includes(t.id));
      }),
      update: vi.fn(async () => ({})),
      onUpdated: state.events.tabUpdated,
      onCreated: state.events.tabCreated,
      onRemoved: state.events.tabRemoved,
    },
    tabGroups: { query: vi.fn(async ({ windowId }: { windowId: number }) => state.tabGroups.filter((g) => g.windowId === windowId)) },
    windows: { update: vi.fn(async () => ({})), create: vi.fn(async () => ({ id: 77, tabs: [{ id: 700 }] })) },
  });

  entryFn();
  await flush();
  return state;
}

/** Sends a runtime message and resolves with the background's response. */
function send(request: Record<string, unknown>): Promise<any> {
  return new Promise((resolve) => {
    const results = env.events.message.emit(request, {}, resolve);
    expect(results).toEqual([true]); // keeps the channel open for the async reply
  });
}

async function clickMenu(info: Record<string, unknown>, tab?: Partial<FakeTab>) {
  await Promise.all(env.events.menuClicked.emit(info, tab));
}

async function runCommand(command: string) {
  await Promise.all(env.events.command.emit(command));
}

const tab = (id: number, url: string, extra: Partial<FakeTab> = {}): FakeTab => ({
  id,
  url,
  title: `Title ${id}`,
  windowId: 1,
  ...extra,
});

const savedGroups = () => env.mock.local.tabGroups;
/** A save report with only the interesting fields spelled out. */
const report = (fields: Partial<SaveReport>): SaveReport => ({ ...emptyReport(), ...fields });
const notice = () => env.mock.session.data.twotab_notice as { text: string; type: string } | undefined;

describe('background service worker', () => {
  beforeAll(async () => {
    await import('../background');
    entryFn = (globalThis as any).__backgroundEntryFn;
    expect(typeof entryFn).toBe('function');
  });

  beforeEach(async () => {
    // Only setTimeout is faked: badge resets are driven explicitly and never
    // outlive the test; setImmediate stays real for flush().
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    linkHealth.FakeHealthScanController.instances.length = 0;
    linkHealth.checkInternetConnectivity.mockReset();
    linkHealth.checkInternetConnectivity.mockResolvedValue(true);
    env = await boot();
  });

  afterEach(() => {
    vi.useRealTimers();
    // Restores the console spies; the chrome mock is rebuilt per test.
    vi.restoreAllMocks();
  });

  // ===========================================================================
  // Startup and installation
  // ===========================================================================
  describe('startup and installation', () => {
    describe('placeholders closed by an update', () => {
      const placeholder = (url: string, title: string) =>
        `chrome-extension://test-extension-id/dormant.html?url=${encodeURIComponent(url)}&title=${encodeURIComponent(title)}`;
      const tab = (id: number, url: string, title = 'x'): FakeTab => ({ id, windowId: 1, url, title });

      it('keeps a list of the open ones, and drops them when they load or close', async () => {
        env = await boot({ tabs: [tab(1, 'https://real.com', 'Real')] });
        expect(env.mock.local.data.twotab_open_placeholders).toBeUndefined();

        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        env.tabs.push(tab(2, placeholder('https://a.com', 'A')), tab(3, placeholder('https://b.com', 'B')));
        env.events.tabUpdated.emit(2, { url: env.tabs[1].url }, env.tabs[1]);
        env.events.tabUpdated.emit(3, { url: env.tabs[2].url }, env.tabs[2]);
        await vi.advanceTimersByTimeAsync(300);
        await flush();
        expect(env.mock.local.data.twotab_open_placeholders).toEqual([{ url: 'https://a.com', title: 'A' }, { url: 'https://b.com', title: 'B' }]);

        env.tabs[1].url = 'https://a.com';
        env.events.tabUpdated.emit(2, { url: 'https://a.com' }, env.tabs[1]);
        await vi.advanceTimersByTimeAsync(300);
        await flush();
        expect(env.mock.local.data.twotab_open_placeholders).toEqual([{ url: 'https://b.com', title: 'B' }]);
      });

      it('go into a new collection after an update, unless they are open or saved', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const saved = { id: 1, date: '2026-01-01T00:00:00.000Z', name: 'Kept', tabs: [{ url: 'https://saved.com', title: 'Saved' }] };
        env = await boot({
          tabs: [tab(1, placeholder('https://open.com', 'Open'))],
          local: {
            tabGroups: [saved],
            twotab_open_placeholders: ['lost', 'open', 'saved'].map((n) => ({ url: `https://${n}.com`, title: n })),
          },
        });
        env.events.installed.emit({ reason: 'update' });
        await flush();
        await vi.advanceTimersByTimeAsync(5000);
        await flush();

        expect(env.mock.local.tabGroups).toHaveLength(2);
        expect(env.mock.local.tabGroups[0]).toMatchObject({
          name: expect.stringContaining('Unopened tabs from before the update'),
          tabs: [{ url: 'https://lost.com', title: 'lost' }],
        });
      });

      it('are left alone on a first install', async () => {
        env = await boot({ local: { twotab_open_placeholders: [{ url: 'https://lost.com', title: 'lost' }] } });
        env.events.installed.emit({ reason: 'install' });
        await flush();
        expect(env.mock.local.tabGroups).toEqual([]);
      });
    });

    it('leaves an existing autoBackup alarm alone, so its 6-hour countdown is not restarted', async () => {
      env = await boot({ alarm: { name: 'autoBackup' } });
      env.events.installed.emit({ reason: 'update' });
      await flush();
      expect(env.chrome.alarms.get).toHaveBeenCalledWith('autoBackup');
      expect(env.chrome.alarms.create).not.toHaveBeenCalled();
    });

    it('creates the autoBackup alarm and the full context menu tree on startup', () => {
      expect(env.chrome.alarms.create).toHaveBeenCalledWith('autoBackup', { periodInMinutes: 360 });
      expect(env.chrome.contextMenus.removeAll).toHaveBeenCalledTimes(1);
      expect(env.chrome.contextMenus.create.mock.calls.map(([props]: any[]) => props)).toEqual([
        { id: 'twotab_root', title: 'TwoTab', contexts: ['tab', 'page', 'link', 'selection', 'action'] },
        { id: 'twotab_save_active', parentId: 'twotab_root', title: 'Save Tab', contexts: ['tab', 'page', 'selection', 'action'] },
        { id: 'twotab_save_selected', parentId: 'twotab_root', title: 'Save Selected Tabs', contexts: ['tab', 'page', 'action'] },
        { id: 'twotab_save_link', parentId: 'twotab_root', title: 'Save Link to TwoTab', contexts: ['link'] },
        { id: 'twotab_save_window', parentId: 'twotab_root', title: 'Save Current Window', contexts: ['tab', 'page', 'selection', 'action'] },
        { id: 'twotab_open_dashboard', parentId: 'twotab_root', title: 'Open Dashboard', contexts: ['tab', 'page', 'selection', 'link', 'action'] },
      ]);
    });

    it('migrates the schema version on startup without writing a backup', () => {
      expect(env.mock.local.data._schemaVersion).toEqual(expect.any(Number));
      expect(env.mock.local.snapshots).toEqual([]);
    });

    it('onInstalled writes a rolling backup snapshot of the library', async () => {
      const group = { id: 1, date: '2026-08-18', name: 'G1', tabs: [{ title: 'T1', url: 'https://1.com' }] };
      env.mock.local.seed({ tabGroups: [group] });
      expect(env.mock.local.snapshots).toEqual([]);

      env.events.installed.emit();
      await flush();

      const snapshots = env.mock.local.snapshots;
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0].data.tabGroups).toEqual([group]);
      expect(snapshots[0].data.archivedGroups).toEqual([]);
    });

    it('initialises the session tab cache with unwrapped dormant titles and URLs', async () => {
      env = await boot({
        tabs: [
          tab(10, 'https://google.com', { title: 'Google' }),
          tab(11, 'chrome-extension://test-extension-id/dormant.html?url=https%3A%2F%2Fgithub.com&title=GitHub', { title: 'Dormant Tab' }),
        ],
      });

      expect(env.mock.session.data.tab_10).toEqual({ title: 'Google', url: 'https://google.com' });
      expect(env.mock.session.data.tab_11).toEqual({ title: 'GitHub', url: 'https://github.com' });
    });

    it('clears a stale "scanning" flag left by a terminated service worker', async () => {
      env = await boot({
        local: {
          [LINK_HEALTH_SCAN_STATE_KEY]: {
            isScanning: true, isPaused: true, isWaitingForNetwork: true,
            total: 10, checked: 4, healthy: 4, redirected: 0, protected: 0, broken: 0, unreachable: 0,
            velocity: 3, lastUpdated: '2026-01-01T00:00:00.000Z',
          },
        },
      });

      expect(env.mock.local.data[LINK_HEALTH_SCAN_STATE_KEY]).toMatchObject({
        isScanning: false, isPaused: false, isWaitingForNetwork: false, total: 10, checked: 4, velocity: 0,
      });
    });
  });

  // ===========================================================================
  // Context menus and badge feedback
  // ===========================================================================
  describe('context menu clicks', () => {
    it('Save Tab saves and closes the clicked tab, shows a check badge, then clears it', async () => {
      const clicked = tab(1, 'https://example.com/page', { title: 'Active Page' });
      env.tabs = [clicked, tab(2, 'https://other.com')];

      await clickMenu({ menuItemId: 'twotab_save_active' }, clicked);

      expect(savedGroups()).toHaveLength(1);
      expect(savedGroups()[0]).toMatchObject({ tabs: [{ title: 'Active Page', url: 'https://example.com/page' }] });
      expect(env.chrome.tabs.remove).toHaveBeenCalledWith([1]);
      expect(env.chrome.tabs.create).not.toHaveBeenCalled();
      expect(env.badge).toEqual({ text: '✓', color: '#10b981' });

      vi.advanceTimersByTime(2499);
      expect(env.badge.text).toBe('✓');
      vi.advanceTimersByTime(1);
      expect(env.badge.text).toBe('');
    });

    it('Save Tab refuses a protected pinned tab with a warning badge', async () => {
      const pinned = tab(1, 'https://pinned.com', { pinned: true });
      env.tabs = [pinned];

      await clickMenu({ menuItemId: 'twotab_save_active' }, pinned);

      expect(savedGroups()).toEqual([]);
      expect(env.chrome.tabs.remove).not.toHaveBeenCalled();
      expect(env.badge).toEqual({ text: '!', color: '#f59e0b' });
      vi.advanceTimersByTime(2500);
      expect(env.badge.text).toBe('');
    });

    it('Save Selected Tabs saves the highlighted tabs as one group and shows the count', async () => {
      env.tabs = [
        tab(21, 'https://site1.com', { highlighted: true }),
        tab(22, 'https://site2.com', { highlighted: true }),
        tab(23, 'https://keep.com'),
      ];

      await clickMenu({ menuItemId: 'twotab_save_selected' }, env.tabs[0]);

      expect(savedGroups()).toHaveLength(1);
      expect(savedGroups()[0].name).toBeUndefined(); // shown by its websites
      expect(savedGroups()[0].tabs.map((t) => t.url)).toEqual(['https://site1.com', 'https://site2.com']);
      expect(env.chrome.tabs.remove).toHaveBeenCalledWith([21, 22]);
      expect(env.tabs.map((t) => t.id)).toEqual([23]);
      expect(env.badge.text).toBe('2');
    });

    it('Save Selected Tabs saves the clicked tab when it is not part of the selection', async () => {
      env.tabs = [tab(21, 'https://active.com', { highlighted: true, active: true }), tab(22, 'https://clicked.com')];
      await clickMenu({ menuItemId: 'twotab_save_selected' }, env.tabs[1]);
      expect(savedGroups()[0].tabs.map((t) => t.url)).toEqual(['https://clicked.com']);
      expect(env.tabs.map((t) => t.id)).toEqual([21]);
    });

    it('Save Selected Tabs falls back to the clicked tab when nothing is highlighted', async () => {
      const clicked = tab(24, 'https://clicked.com', { title: 'Clicked' });
      env.tabs = [clicked, tab(25, 'https://other.com')];

      await clickMenu({ menuItemId: 'twotab_save_selected' }, clicked);

      expect(savedGroups()).toHaveLength(1);
      expect(savedGroups()[0].tabs).toEqual([{ title: 'Clicked', url: 'https://clicked.com' }]);
      expect(env.chrome.tabs.remove).toHaveBeenCalledWith([24]);
      expect(env.badge.text).toBe('✓');
    });

    it('Save Link saves the link with the selected text and closes nothing', async () => {
      await clickMenu({
        menuItemId: 'twotab_save_link',
        linkUrl: 'https://news.ycombinator.com/item?id=12345',
        selectionText: 'Hacker News Article',
      });

      expect(savedGroups()).toHaveLength(1);
      expect(savedGroups()[0].tabs).toEqual([{ title: 'Hacker News Article', url: 'https://news.ycombinator.com/item?id=12345' }]);
      expect(env.chrome.tabs.remove).not.toHaveBeenCalled();
      expect(env.badge.text).toBe('✓');
    });

    it('Save Link without a linkUrl does nothing', async () => {
      await clickMenu({ menuItemId: 'twotab_save_link', selectionText: 'just text' });

      expect(savedGroups()).toEqual([]);
      expect(env.chrome.action.setBadgeText).not.toHaveBeenCalled();
    });

    it('Save Current Window opens a New Tab page before closing the last saved tabs', async () => {
      env.currentWindowId = 77;
      env.tabs = [tab(31, 'https://a.com', { windowId: 77 }), tab(32, 'https://b.com', { windowId: 77 })];

      await clickMenu({ menuItemId: 'twotab_save_window' });

      expect(savedGroups()).toHaveLength(1);
      expect(savedGroups()[0].name).toBeUndefined();
      expect(savedGroups()[0].tabs.map((t) => t.url)).toEqual(['https://a.com', 'https://b.com']);
      expect(env.chrome.tabs.create).toHaveBeenCalledWith({ url: 'chrome://newtab', windowId: 77 });
      expect(env.chrome.tabs.create.mock.invocationCallOrder[0]).toBeLessThan(env.chrome.tabs.remove.mock.invocationCallOrder[0]);
      expect(env.chrome.tabs.remove).toHaveBeenCalledWith([31, 32]);
      expect(env.tabs.map((t) => t.url)).toEqual(['chrome://newtab']);
      expect(env.badge.text).toBe('2');
    });

    it('Open Dashboard creates the dashboard tab when none is open', async () => {
      await clickMenu({ menuItemId: 'twotab_open_dashboard' });

      expect(env.chrome.tabs.create).toHaveBeenCalledWith({ url: DASHBOARD_URL });
      expect(env.chrome.tabs.update).not.toHaveBeenCalled();
    });

    it('Open Dashboard focuses an existing dashboard tab and its window', async () => {
      env.tabs = [tab(88, DASHBOARD_URL, { windowId: 99 })];

      await clickMenu({ menuItemId: 'twotab_open_dashboard' });

      expect(env.chrome.tabs.update).toHaveBeenCalledWith(88, { active: true });
      expect(env.chrome.windows.update).toHaveBeenCalledWith(99, { focused: true });
      expect(env.chrome.tabs.create).not.toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // Tab lifecycle and Recently Closed
  // ===========================================================================
  describe('tab lifecycle', () => {
    it('caches a created tab in session storage', async () => {
      await Promise.all(env.events.tabCreated.emit({ id: 55, title: 'New Tab', url: 'https://github.com' }));

      expect(env.mock.session.data.tab_55).toEqual({ title: 'New Tab', url: 'https://github.com' });
    });

    it('keeps no trace of incognito tabs', async () => {
      const secret = tab(90, 'https://secret.com', { incognito: true, windowId: 5 });
      env = await boot({ tabs: [secret] });
      await Promise.all(env.events.tabCreated.emit(secret));
      await Promise.all(env.events.tabUpdated.emit(90, { url: secret.url }, secret));
      expect(env.mock.session.data.tab_90).toBeUndefined();

      await Promise.all(env.events.tabRemoved.emit(90));
      expect(env.mock.local.data.recentlyClosed).toEqual([]);
    });

    it('updates the session cache on a title or URL change', async () => {
      await Promise.all(
        env.events.tabUpdated.emit(55, { title: 'Updated Title' }, { id: 55, title: 'Updated Title', url: 'https://github.com' })
      );

      expect(env.mock.session.data.tab_55).toEqual({ title: 'Updated Title', url: 'https://github.com' });
    });

    it('ignores updates that change neither title nor URL', async () => {
      env.mock.session.seed({ tab_56: { title: 'Old', url: 'https://old.com' } });
      const writes = env.mock.session.writeCount;

      await Promise.all(
        env.events.tabUpdated.emit(56, { status: 'complete', audible: true }, { id: 56, title: 'New', url: 'https://new.com' })
      );

      expect(env.mock.session.writeCount).toBe(writes);
      expect(env.mock.session.data.tab_56).toEqual({ title: 'Old', url: 'https://old.com' });
    });

    it('records a closed tab in Recently Closed and drops its cache entry', async () => {
      env.mock.session.seed({ tab_70: { title: 'Closed Webpage', url: 'https://wired.com/story' } });

      await Promise.all(env.events.tabRemoved.emit(70));

      expect(env.mock.session.data.tab_70).toBeUndefined();
      expect(env.mock.local.data.recentlyClosed).toEqual([
        expect.objectContaining({ title: 'Closed Webpage', url: 'https://wired.com/story' }),
      ]);
    });

    it('does not record internal pages when they close', async () => {
      env.mock.session.seed({ tab_71: { title: 'Settings', url: 'chrome://settings' } });

      await Promise.all(env.events.tabRemoved.emit(71));

      expect(env.mock.session.data.tab_71).toBeUndefined();
      expect(env.mock.local.data.recentlyClosed).toEqual([]);
    });
  });

  // ===========================================================================
  // Save messages
  // ===========================================================================
  describe('save messages', () => {
    it('saveTabs saves the current window and responds with the count', async () => {
      env.tabs = [tab(81, 'https://one.com', { title: 'Tab 1' }), tab(82, 'https://elsewhere.com', { windowId: 2 })];

      await expect(send({ action: 'saveTabs' })).resolves.toEqual(report({ status: 'success', count: 1, collections: 1 }));

      expect(savedGroups()[0].tabs).toEqual([{ title: 'Tab 1', url: 'https://one.com' }]);
      expect(env.tabs.map((t) => t.id)).toEqual([82, 1000]); // other window untouched + New Tab page
    });

    it('saveActiveTab saves only the active tab', async () => {
      env.tabs = [tab(91, 'https://active.com', { title: 'Active', active: true }), tab(92, 'https://bg.com')];

      await expect(send({ action: 'saveActiveTab' })).resolves.toEqual(report({ status: 'success', count: 1, collections: 1 }));

      expect(savedGroups()).toHaveLength(1);
      expect(savedGroups()[0]).toMatchObject({ tabs: [{ title: 'Active', url: 'https://active.com' }] });
      expect(env.chrome.tabs.remove).toHaveBeenCalledWith([91]);
      expect(env.chrome.tabs.create).not.toHaveBeenCalled();
    });

    it('saveActiveTab opens a New Tab page when it closes the last tab', async () => {
      env.currentWindowId = 12;
      env.tabs = [tab(93, 'https://only.com', { active: true, windowId: 12 })];

      await expect(send({ action: 'saveActiveTab' })).resolves.toEqual(report({ status: 'success', count: 1, collections: 1 }));

      expect(env.chrome.tabs.create).toHaveBeenCalledWith({ url: 'chrome://newtab', windowId: 12 });
      expect(env.chrome.tabs.remove).toHaveBeenCalledWith([93]);
    });

    it('saveActiveTab refuses a protected pinned tab', async () => {
      env.tabs = [tab(94, 'https://pinned.com', { active: true, pinned: true })];

      await expect(send({ action: 'saveActiveTab' })).resolves.toEqual(report({ status: 'no_tabs', pinned: 1 }));
      expect(notice()).toMatchObject({ type: 'error', text: 'Nothing was saved: pinned tabs are protected.' });
      expect(env.chrome.tabs.remove).not.toHaveBeenCalled();
      expect(savedGroups()).toEqual([]);
    });

    describe('Chrome tab groups', () => {
      const urls = () => savedGroups().map((g) => g.tabs.map((t) => t.url));

      beforeEach(() => {
        env.tabGroups = [
          { id: 7, windowId: 1, title: ' Work ', color: 'blue' },
          { id: 8, windowId: 1, title: '', color: 'pink' },
          { id: 9, windowId: 2, title: 'Trip', color: 'green' },
        ];
        env.tabs = [
          tab(1, 'https://loose.com/1'),
          tab(2, 'https://work.com/1', { groupId: 7 }),
          tab(3, 'https://work.com/2', { groupId: 7 }),
          tab(4, 'https://loose.com/2', { groupId: -1 }),
          tab(5, 'https://shop.com/1', { groupId: 8 }),
        ];
      });

      it('each become a collection with their title and colour, and the other tabs one more', async () => {
        await expect(send({ action: 'saveTabs' })).resolves.toEqual(report({ status: 'success', count: 5, collections: 3 }));

        expect(urls()).toEqual([
          ['https://loose.com/1', 'https://loose.com/2'],
          ['https://work.com/1', 'https://work.com/2'],
          ['https://shop.com/1'],
        ]);
        expect(savedGroups().map((g) => [g.name, g.color])).toEqual([
          [undefined, undefined],
          ['Work', 'blue'],
          [undefined, 'pink'], // no title: named by its tabs, like any unnamed save
        ]);
        expect(new Set(savedGroups().map((g) => g.id)).size).toBe(3);
        expect(env.tabs.map((t) => t.url)).toEqual(['chrome://newtab']);
        expect(notice()?.text).toBe('Saved 5 tabs in 3 collections');
      });

      it('are saved for every window by Save All Windows', async () => {
        env.tabs.push(tab(6, 'https://trip.com', { windowId: 2, groupId: 9 }));
        await expect(send({ action: 'saveAllWindows' })).resolves.toMatchObject({ count: 6, collections: 4 });
        expect(savedGroups().map((g) => g.name).filter(Boolean).sort()).toEqual(['Trip', 'Work']);
      });

      it('leave out what cannot be saved, and a group with nothing to save makes no collection', async () => {
        env.tabs = [tab(1, 'https://work.com/1', { groupId: 7 }), tab(2, 'chrome://settings', { groupId: 7 }), tab(3, 'chrome://flags', { groupId: 8 })];
        await expect(send({ action: 'saveTabs' })).resolves.toEqual(report({ status: 'success', count: 1, collections: 1, browserPages: 2 }));
        expect(savedGroups()).toEqual([expect.objectContaining({ name: 'Work', color: 'blue' })]);
        expect(env.tabs.map((t) => t.id)).toEqual([2, 3]);
      });

      it('are still saved apart when their titles cannot be read', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        env.chrome.tabGroups.query.mockRejectedValueOnce(new Error('no tab groups here'));
        await expect(send({ action: 'saveTabs' })).resolves.toMatchObject({ status: 'success', count: 5, collections: 3 });
        expect(savedGroups().every((g) => g.name === undefined)).toBe(true);
      });

      it('are saved all together or not at all, and the tabs stay open when saving fails', async () => {
        env.mock.local.failWritesWith = 'disk full';
        await expect(send({ action: 'saveTabs' })).resolves.toMatchObject({ status: 'error' });
        env.mock.local.failWritesWith = null;
        expect(savedGroups()).toEqual([]);
        expect(env.tabs).toHaveLength(5);
      });

      it('do not split tabs the user picked: Save Selected Tabs makes one collection', async () => {
        env.tabs = env.tabs.map((t) => ({ ...t, highlighted: true }));
        await clickMenu({ menuItemId: 'twotab_save_selected' }, env.tabs[0]);
        expect(savedGroups()).toHaveLength(1);
        expect(savedGroups()[0].tabs).toHaveLength(5);
      });
    });

    it('saveAllWindows saves one group per window', async () => {
      env.tabs = [tab(101, 'https://w1.com', { windowId: 1 }), tab(102, 'https://w2.com', { windowId: 2 })];

      await expect(send({ action: 'saveAllWindows' })).resolves.toEqual(report({ status: 'success', count: 2, collections: 2 }));

      expect(savedGroups().map((g) => g.tabs.map((t) => t.url)).sort()).toEqual([['https://w1.com'], ['https://w2.com']]);
    });

    it('saveAllWindows leaves incognito windows alone, but they can be saved on their own', async () => {
      const secret = tab(102, 'https://secret.com', { windowId: 2, incognito: true });
      env.tabs = [tab(101, 'https://w1.com'), secret];
      await expect(send({ action: 'saveAllWindows' })).resolves.toMatchObject({ count: 1 });
      expect(env.tabs).toContainEqual(secret);

      env.currentWindowId = 2;
      await expect(send({ action: 'saveTabs' })).resolves.toMatchObject({ count: 1 });
    });

    it('saveAllWindows leaves pop-up and app windows alone', async () => {
      env.tabs = [tab(101, 'https://w1.com'), tab(102, 'https://login.com', { windowId: 2, windowType: 'popup' }), tab(103, 'https://music.com', { windowId: 3, windowType: 'app' })];
      await expect(send({ action: 'saveAllWindows' })).resolves.toMatchObject({ count: 1, collections: 1 });
      expect(env.tabs.map((t) => t.id)).toEqual(expect.arrayContaining([102, 103]));
    });

    it('saveTabs answers no_tabs when every tab is protected', async () => {
      env.tabs = [tab(105, 'https://pinned.com', { pinned: true })];

      await expect(send({ action: 'saveTabs' })).resolves.toEqual(report({ status: 'no_tabs', pinned: 1 }));
      expect(savedGroups()).toEqual([]);
    });

    it('answers with an error status when saving throws', async () => {
      env.chrome.tabs.query.mockRejectedValueOnce(new Error('Tabs API unavailable'));

      await expect(send({ action: 'saveTabs' })).resolves.toEqual({ status: 'error', message: 'Tabs API unavailable' });
      expect(savedGroups()).toEqual([]);
    });

    it('says what it left open and why, except blank pages and its own', async () => {
      env.tabs = [
        tab(1, 'https://a.com'),
        tab(2, 'https://b.com'),
        tab(3, 'https://mail.com', { pinned: true }),
        tab(4, 'chrome://version/'),
        tab(5, 'chrome://extensions/'),
        tab(6, 'about:blank'),
        tab(7, 'chrome://newtab/'),
        tab(8, DASHBOARD_URL),
      ];
      await expect(send({ action: 'saveTabs' })).resolves.toEqual(report({ status: 'success', count: 2, collections: 1, pinned: 1, browserPages: 2 }));
      // Nobody sees the popup's own message when Chrome closes it, so the result waits there too.
      expect(notice()).toMatchObject({ type: 'success', text: 'Saved 2 tabs. 3 left open (1 pinned, 2 browser pages)' });
      expect(env.badge.text).toBe('2');
    });

    it('leaves no badge or notice for the dashboard, which shows the result itself', async () => {
      env.tabs = [tab(1, 'https://a.com')];
      await new Promise((resolve) => env.events.message.emit({ action: 'saveTabs' }, { tab: { id: 9 } }, resolve));
      expect(savedGroups()).toHaveLength(1);
      expect(notice()).toBeUndefined();
      expect(env.badge.text).toBe('');
    });

    it('one window that cannot be saved does not hide the others', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      env.tabs = [tab(101, 'https://w1.com', { windowId: 1 }), tab(102, 'https://w2.com', { windowId: 2 })];
      const set = env.mock.local.set;
      let groupWrites = 0;
      env.chrome.storage.local.set = (items: Record<string, unknown>, cb?: () => void) => {
        env.mock.local.failWritesWith = 'tabGroups' in items && ++groupWrites === 1 ? 'disk full' : null;
        return set(items, cb);
      };

      const res = await send({ action: 'saveAllWindows' });
      expect(res).toEqual(report({ status: 'success', count: 1, collections: 1, failedWindows: 1 }));
      expect(notice()?.text).toBe('Saved 1 tab. 1 window could not be saved');
      expect(env.tabs.some((t) => t.url === 'https://w1.com')).toBe(true); // its tabs stay open
    });

    it('reports a failed close; the group stays saved and a later close is recorded normally', async () => {
      env.tabs = [tab(61, 'https://saved.com', { title: 'Saved' }), tab(62, 'https://pinned.com', { pinned: true })];
      vi.spyOn(console, 'error').mockImplementation(() => {});
      env.chrome.tabs.remove.mockRejectedValueOnce(new Error('Tab is being dragged'));

      await expect(send({ action: 'saveTabs' })).resolves.toEqual(
        report({ status: 'success', count: 1, collections: 1, pinned: 1, stillOpen: true })
      );
      expect(notice()?.text).toBe('Saved 1 tab. 1 left open (1 pinned). Some could not be closed and are still open');
      expect(savedGroups()[0].tabs).toEqual([{ title: 'Saved', url: 'https://saved.com' }]);

      // The id is no longer treated as "closed by TwoTab".
      env.mock.session.seed({ tab_61: { title: 'Saved', url: 'https://saved.com' } });
      await Promise.all(env.events.tabRemoved.emit(61));
      expect(env.mock.local.data.recentlyClosed).toEqual([expect.objectContaining({ url: 'https://saved.com' })]);
    });
  });

  // ===========================================================================
  // Alarms
  // ===========================================================================
  describe('restoring for the popup', () => {
    const web = (n: number) => ({ title: `T${n}`, url: `https://site.com/${n}` });
    const big = { id: 5, date: '2026-01-01T00:00:00.000Z', name: 'Big', tabs: Array.from({ length: 12 }, (_, i) => web(i)) };

    it('opens every tab of a large collection, and once for a double click', async () => {
      env.mock.local.seed({ tabGroups: [big] });
      const [first, second] = await Promise.all([send({ action: 'restoreGroup', groupId: 5 }), send({ action: 'restoreGroup', groupId: 5 })]);
      expect(first).toEqual({ status: 'success', result: { count: 12, skipped: 0, groupsCount: 1, removed: false } });
      expect(second).toEqual({ status: 'busy' });
      expect(env.chrome.windows.create).toHaveBeenCalledTimes(1);
      expect(env.chrome.tabs.create).toHaveBeenCalledTimes(11);
      expect(env.mock.session.data.twotab_notice).toBeUndefined();
    });

    it('leaves a notice for the popup when tabs could not be opened, or the restore failed', async () => {
      env.mock.local.seed({ tabGroups: [{ ...big, tabs: [web(1), { title: 'Settings', url: 'chrome://settings/' }] }] });
      await send({ action: 'restoreGroup', groupId: 5 });
      expect(env.mock.session.data.twotab_notice).toMatchObject({ type: 'success', text: "Restored 1 tab. 1 browser page can't be reopened" });

      env.chrome.windows.create.mockRejectedValueOnce(new Error('Window limit reached'));
      expect(await send({ action: 'restoreGroup', groupId: 5 })).toEqual({ status: 'error', message: 'Window limit reached' });
      expect(env.mock.session.data.twotab_notice).toMatchObject({ type: 'error', text: 'Could not restore: Window limit reached' });
    });

    it('answers with an error for a collection that is gone', async () => {
      expect(await send({ action: 'restoreGroup', groupId: 404 })).toEqual({ status: 'error', message: 'this collection no longer exists' });
    });
  });

  describe('alarms', () => {
    const group = { id: 1, date: '2026-08-18', name: 'G1', tabs: [{ title: 'T1', url: 'https://1.com' }] };

    it('autoBackup writes a rolling snapshot', async () => {
      env.mock.local.seed({ tabGroups: [group] });

      await Promise.all(env.events.alarm.emit({ name: 'autoBackup' }));

      expect(env.mock.local.snapshots).toHaveLength(1);
      expect(env.mock.local.snapshots[0].data.tabGroups).toEqual([group]);
    });

    it('ignores other alarms', async () => {
      env.mock.local.seed({ tabGroups: [group] });

      await Promise.all(env.events.alarm.emit({ name: 'somethingElse' }));

      expect(env.mock.local.snapshots).toEqual([]);
    });
  });

  // ===========================================================================
  // Save safety
  // ===========================================================================
  describe('save safety', () => {
    it('Save Window keeps protected pinned tabs and internal pages open', async () => {
      env.tabs = [
        tab(41, 'https://site.com', { title: 'Site' }),
        tab(42, 'https://mail.com', { pinned: true }),
        tab(43, DASHBOARD_URL),
        tab(44, 'chrome://settings'),
      ];

      await clickMenu({ menuItemId: 'twotab_save_window' });

      expect(savedGroups()[0].tabs).toEqual([{ title: 'Site', url: 'https://site.com' }]);
      expect(env.chrome.tabs.remove).toHaveBeenCalledWith([41]);
      expect(env.tabs.map((t) => t.id)).toEqual([42, 43, 44]);
      expect(env.chrome.tabs.create).not.toHaveBeenCalled();
    });

    it('tabs closed by a save are not recorded in Recently Closed', async () => {
      env.tabs = [tab(61, 'https://saved.com', { title: 'Saved' })];
      env.mock.session.seed({ tab_61: { title: 'Saved', url: 'https://saved.com' } });

      await clickMenu({ menuItemId: 'twotab_save_window' });
      await Promise.all(env.events.tabRemoved.emit(61));

      expect(env.mock.local.data.recentlyClosed).toEqual([]);
      expect(env.mock.session.data.tab_61).toBeUndefined();

      // A later, user-initiated close of a reused id is recorded normally.
      env.mock.session.seed({ tab_61: { title: 'Again', url: 'https://again.com' } });
      await Promise.all(env.events.tabRemoved.emit(61));
      expect(env.mock.local.data.recentlyClosed).toEqual([expect.objectContaining({ title: 'Again', url: 'https://again.com' })]);
    });
  });

  // ===========================================================================
  // Keyboard commands
  // ===========================================================================
  describe('keyboard commands', () => {
    it.each(['save-window', 'save-all-windows', 'save-active-tab'])(
      '%s saves nothing while keyboard shortcuts are off (the default), and says why',
      async (command) => {
        env.tabs = [tab(1, 'https://a.com', { active: true }), tab(2, 'https://b.com')];
        env.chrome.tabs.query.mockClear();

        await runCommand(command);

        expect(savedGroups()).toEqual([]);
        expect(env.chrome.tabs.query).not.toHaveBeenCalled();
        expect(env.chrome.tabs.remove).not.toHaveBeenCalled();
        expect(env.badge.text).toBe('off');
        expect(notice()?.text).toContain('Turn them on in Settings');
      }
    );

    describe('with keyboard shortcuts turned on', () => {
      beforeEach(() => {
        env.mock.local.seed({ twotab_user_preferences: { ...DEFAULT_PREFS, keyboardShortcutsEnabled: true } });
      });

      it('save-window saves the current window and shows a count badge', async () => {
        env.tabs = [tab(1, 'https://a.com'), tab(2, 'https://b.com'), tab(3, 'https://other-window.com', { windowId: 2 })];

        await runCommand('save-window');

        expect(savedGroups()).toHaveLength(1);
        expect(savedGroups()[0].tabs.map((t) => t.url)).toEqual(['https://a.com', 'https://b.com']);
        expect(env.badge).toEqual({ text: '2', color: '#10b981' });
        vi.advanceTimersByTime(2500);
        expect(env.badge.text).toBe('');
      });

      it('save-all-windows saves every window and shows the total', async () => {
        env.tabs = [
          tab(1, 'https://a.com', { windowId: 1 }),
          tab(2, 'https://b.com', { windowId: 2 }),
          tab(3, 'https://c.com', { windowId: 2 }),
          tab(4, 'chrome://settings', { windowId: 2 }),
        ];

        await runCommand('save-all-windows');

        expect(savedGroups().map((g) => g.tabs.map((t) => t.url)).sort()).toEqual([
          ['https://a.com'],
          ['https://b.com', 'https://c.com'],
        ]);
        expect(env.chrome.tabs.remove).toHaveBeenCalledWith([1]);
        expect(env.chrome.tabs.remove).toHaveBeenCalledWith([2, 3]);
        expect(env.badge).toEqual({ text: '3', color: '#10b981' });
      });

      it('save-active-tab shows a check badge for a single saved tab', async () => {
        env.tabs = [tab(5, 'https://one.com', { active: true }), tab(6, 'https://two.com')];

        await runCommand('save-active-tab');

        expect(savedGroups()[0].tabs.map((t) => t.url)).toEqual(['https://one.com']);
        expect(env.badge.text).toBe('✓');
      });

      it('save-active-tab shows a warning badge when nothing can be saved', async () => {
        env.tabs = [tab(7, 'chrome://extensions', { active: true })];

        await runCommand('save-active-tab');

        expect(savedGroups()).toEqual([]);
        expect(env.badge).toEqual({ text: '!', color: '#f59e0b' });
      });

      it('ignores unknown commands', async () => {
        env.chrome.tabs.query.mockClear();

        await runCommand('something-else');

        expect(env.chrome.tabs.query).not.toHaveBeenCalled();
        expect(env.chrome.action.setBadgeText).not.toHaveBeenCalled();
        expect(savedGroups()).toEqual([]);
      });
    });
  });

  // ===========================================================================
  // Link Health scanning
  // ===========================================================================
  describe('link health scan', () => {
    const scanState = () => env.mock.local.data[LINK_HEALTH_SCAN_STATE_KEY];
    const controllers = linkHealth.FakeHealthScanController.instances;
    const sentMessages = (action: string) =>
      env.chrome.runtime.sendMessage.mock.calls.map(([m]: any[]) => m).filter((m: any) => m.action === action);

    const progress = (overrides: Partial<HealthScanProgress> = {}): HealthScanProgress => ({
      total: 2, checked: 1, healthy: 1, redirected: 0, protected: 0, broken: 0, unreachable: 0,
      isScanning: true, isPaused: false, isWaitingForNetwork: false, velocity: 2.5,
      ...overrides,
    });
    const result = (url: string, status: LinkHealthResult['status']): LinkHealthResult => ({
      url, status, checkedAt: '2026-12-01T00:00:00.000Z',
    });

    beforeEach(() => {
      env.mock.local.seed({
        tabGroups: [
          { id: 1, date: '2026-01-01', name: 'A', tabs: [
            { title: 'Example', url: 'https://example.com' },
            { title: 'Settings', url: 'chrome://settings' },
            { title: '', url: 'https://docs.dev/page' },
          ] },
          { id: 2, date: '2026-01-02', name: 'B', tabs: [
            { title: 'Example again', url: 'https://example.com' },
            { title: 'Local', url: 'file:///tmp/a.html' },
          ] },
        ],
      });
    });

    it('answers offline without starting a scan', async () => {
      linkHealth.checkInternetConnectivity.mockResolvedValue(false);

      await expect(send({ action: 'startLinkHealthScan' })).resolves.toEqual({
        status: 'offline',
        message: 'No internet connection detected. Please check your network connection.',
      });
      expect(controllers).toHaveLength(0);
      expect(scanState()).toBeUndefined();
    });

    it('starts a scan of the de-duplicated checkable URLs', async () => {
      await expect(send({ action: 'startLinkHealthScan', forceRefresh: true })).resolves.toEqual({ status: 'started', total: 2 });

      expect(linkHealth.checkInternetConnectivity).toHaveBeenCalledWith(2500);
      expect(controllers).toHaveLength(1);
      expect(controllers[0].options).toEqual({ maxGlobalConcurrency: 6, maxPerDomainConcurrency: 2 });
      expect(controllers[0].tabs).toEqual([
        { url: 'https://example.com', title: 'Example' },
        { url: 'https://docs.dev/page', title: 'https://docs.dev/page' },
      ]);
      expect(controllers[0].scanOptions).toEqual({ forceRefresh: true });
    });

    it('persists and broadcasts progress, then the final state', async () => {
      await send({ action: 'startLinkHealthScan' });
      const controller = controllers[0];
      expect(controller.scanOptions).toEqual({ forceRefresh: false });

      const current = result('https://example.com', 'healthy');
      controller.onProgress(progress(), current);
      await flush();

      expect(scanState()).toMatchObject({ isScanning: true, total: 2, checked: 1, healthy: 1, velocity: 2.5 });
      expect(sentMessages('linkHealthProgress')).toEqual([
        {
          action: 'linkHealthProgress',
          progress: expect.objectContaining({ isScanning: true, checked: 1, total: 2 }),
          currentResult: current,
        },
      ]);
      // Progress updates carry only the newest result, never the whole map.
      expect(sentMessages('linkHealthProgress')[0]).not.toHaveProperty('results');

      const finalResults = {
        'https://example.com': current,
        'https://docs.dev/page': result('https://docs.dev/page', 'broken'),
      };
      controller.finish(finalResults);
      await flush();

      const expectedFinal = {
        isScanning: false, isPaused: false, isWaitingForNetwork: false,
        total: 2, checked: 2, healthy: 1, redirected: 0, protected: 0, broken: 1, unreachable: 0, velocity: 0,
      };
      expect(scanState()).toMatchObject(expectedFinal);
      expect(sentMessages('linkHealthCompleted')).toEqual([
        { action: 'linkHealthCompleted', progress: expect.objectContaining(expectedFinal), results: finalResults },
      ]);
    });

    it('a superseded scan neither broadcasts nor overwrites the newer scan state', async () => {
      await send({ action: 'startLinkHealthScan' });
      await send({ action: 'startLinkHealthScan' });
      const [first, second] = controllers;
      expect(first.cancel).toHaveBeenCalledTimes(1);
      expect(second.cancel).not.toHaveBeenCalled();

      second.onProgress(progress({ checked: 1 }));
      await flush();
      first.onProgress(progress({ checked: 99 }));
      first.finish({ 'https://example.com': result('https://example.com', 'broken') });
      await flush();

      expect(sentMessages('linkHealthProgress')).toHaveLength(1);
      expect(sentMessages('linkHealthCompleted')).toEqual([]);
      expect(scanState()).toMatchObject({ isScanning: true, checked: 1 });

      second.finish({});
      await flush();
      expect(sentMessages('linkHealthCompleted')).toHaveLength(1);
      expect(scanState()).toMatchObject({ isScanning: false, checked: 0 });
    });

    it('a failed scan still ends with a stopped state', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      await send({ action: 'startLinkHealthScan' });

      controllers[0].fail(new Error('boom'));
      await flush();

      expect(error).toHaveBeenCalledWith('[TwoTab] Link health scan failed:', expect.any(Error));
      expect(scanState()).toMatchObject({ isScanning: false, total: 2, checked: 0 });
      expect(sentMessages('linkHealthCompleted')).toEqual([expect.objectContaining({ results: {} })]);
    });

    it('answers with an error status when starting throws', async () => {
      linkHealth.checkInternetConnectivity.mockRejectedValue(new Error('probe crashed'));

      await expect(send({ action: 'startLinkHealthScan' })).resolves.toEqual({ status: 'error', message: 'probe crashed' });
      expect(controllers).toHaveLength(0);
    });

    it('pause and resume reach the running scan and persist isPaused', async () => {
      await send({ action: 'startLinkHealthScan' });
      controllers[0].onProgress(progress());
      await flush();

      const paused = await send({ action: 'pauseLinkHealthScan' });
      expect(controllers[0].pause).toHaveBeenCalledTimes(1);
      expect(paused).toEqual({ status: 'paused', state: expect.objectContaining({ isPaused: true, isScanning: true, checked: 1 }) });
      expect(scanState()).toEqual(paused.state);

      const resumed = await send({ action: 'resumeLinkHealthScan' });
      expect(controllers[0].resume).toHaveBeenCalledTimes(1);
      expect(resumed).toEqual({ status: 'resumed', state: expect.objectContaining({ isPaused: false, isScanning: true }) });
      expect(scanState()).toEqual(resumed.state);
    });

    it('stop cancels the scan, persists a stopped state and ignores its later results', async () => {
      await send({ action: 'startLinkHealthScan' });
      controllers[0].onProgress(progress());
      await flush();
      await send({ action: 'pauseLinkHealthScan' });

      const stopped = await send({ action: 'stopLinkHealthScan' });
      expect(controllers[0].cancel).toHaveBeenCalledTimes(1);
      expect(stopped).toEqual({ status: 'stopped', state: expect.objectContaining({ isScanning: false, isPaused: false, checked: 1 }) });
      expect(scanState()).toEqual(stopped.state);

      controllers[0].finish({});
      await flush();
      expect(sentMessages('linkHealthCompleted')).toEqual([]);
      expect(scanState()).toEqual(stopped.state);
    });

    it('pause with no running scan still persists and reports the paused state', async () => {
      await expect(send({ action: 'pauseLinkHealthScan' })).resolves.toEqual({
        status: 'paused',
        state: expect.objectContaining({ isPaused: true, isScanning: false }),
      });
      expect(scanState()).toMatchObject({ isPaused: true });
    });

    it.each([
      ['pauseLinkHealthScan', 'paused'],
      ['resumeLinkHealthScan', 'resumed'],
      ['stopLinkHealthScan', 'stopped'],
    ])('%s still answers when the state cannot be saved', async (action, status) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      await send({ action: 'startLinkHealthScan' });
      const before = scanState();
      env.mock.local.failWritesWith = 'QUOTA_BYTES quota exceeded';

      await expect(send({ action })).resolves.toEqual({ status, state: expect.any(Object) });
      expect(warn).toHaveBeenCalledWith('[TwoTab LinkHealth] Failed to persist scan state:', expect.any(Error));
      expect(scanState()).toEqual(before);
    });
  });
});
