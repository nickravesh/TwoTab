import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { emptyReport, type SaveReport } from '@/lib/saveReport';
import App from './App';
import {
  DEFAULT_USER_PREFERENCES,
  PREFERENCES_STORAGE_KEY,
  type BackupSnapshot,
  type ClosedTabItem,
  type Tab,
  type TabGroup,
  type UserPreferences,
} from '@/lib/storage';
import { SCAN_CACHE_STORAGE_KEY, SCAN_CACHE_VERSION, LIBRARY_CHANGED_ERROR, SORT_OFFER_DECLINED_KEY, SORTED_THROUGH_KEY, computeTabsFingerprint, type ClusterGroup } from '@/lib/semantic';
import { countStoredEmbeddings } from '@/lib/semantic/embeddingStore';
import { installChromeMock, type ChromeMock } from '../../../tests/helpers/chromeMock';
import { generateDeterministicEmbedding, topicEmbedding } from '../../../tests/helpers/vectors';
import { REFERENCE_MEAN_LATIN } from '@/lib/semantic/referenceVectors';

// =============================================================================
// Intelligent Grouping: fake embedding provider (real clustering & reorganizer)
// =============================================================================

const ai = vi.hoisted(() => ({
  provider: {
    getState: vi.fn(() => 'unavailable'),
    isModelCached: vi.fn(),
    initialize: vi.fn(),
    generateEmbeddings: vi.fn(),
    terminate: vi.fn(),
  },
  checkBrowserModelCache: vi.fn(),
  deleteCachedModel: vi.fn(),
}));

vi.mock('@/lib/semantic', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/semantic')>()),
  getEmbeddingProvider: () => ai.provider,
  checkBrowserModelCache: ai.checkBrowserModelCache,
  deleteCachedModel: ai.deleteCachedModel,
}));

/** Deterministic embedding: prompts about Python or recipes land in two distinct topics. */
function embed(prompt: string): Float32Array {
  const topic = /python|pandas|django|asyncio/i.test(prompt)
    ? 'python'
    : /recipe|pasta|sourdough|cake/i.test(prompt)
    ? 'recipes'
    : undefined;
  return generateDeterministicEmbedding(prompt, { topic, coherence: 0.97 });
}

// =============================================================================
// Fixtures
// =============================================================================

const now = Date.now();

const ALPHA: TabGroup = {
  id: 1,
  date: new Date(now - 1000).toISOString(),
  name: 'Alpha Research Group',
  color: 'blue',
  tabs: [
    { title: 'Google Search', url: 'https://www.google.com' },
    { title: 'GitHub Repository', url: 'https://github.com/nickravesh/TwoTab' },
  ],
};

const BETA: TabGroup = {
  id: 2,
  date: new Date(now - 2000).toISOString(),
  name: 'Beta Secondary Group',
  color: 'purple',
  tabs: [{ title: 'GitHub Repository Copy', url: 'https://github.com/nickravesh/TwoTab?utm_source=twitter' }],
};

const ARCHIVED: TabGroup = {
  id: 3,
  date: new Date(now - 3000).toISOString(),
  name: 'Old Archived Project',
  color: 'grey',
  tabs: [{ title: 'Archive Reference', url: 'https://archive.org' }],
};

const CLOSED: ClosedTabItem = {
  id: 'closed_1',
  title: 'Recently Closed Page',
  url: 'https://news.ycombinator.com',
  timestamp: new Date().toISOString(),
} as ClosedTabItem;

const PYTHON_TABS: Tab[] = [
  { title: 'Python Pandas DataFrame Guide', url: 'https://pandas.pydata.org/docs/user_guide' },
  { title: 'Django Python Tutorial', url: 'https://docs.djangoproject.com/en/tutorial' },
  { title: 'Python asyncio documentation', url: 'https://docs.python.org/3/library/asyncio.html' },
];
const RECIPE_TABS: Tab[] = [
  { title: 'Easy Pasta Recipe', url: 'https://www.allrecipes.com/pasta-recipe' },
  { title: 'Sourdough Bread Recipe', url: 'https://www.kingarthurbaking.com/recipes/sourdough' },
  { title: 'Chocolate Cake Recipe', url: 'https://www.bbcgoodfood.com/recipes/chocolate-cake' },
];
const AI_GROUPS: TabGroup[] = [
  { id: 11, date: new Date(now - 1000).toISOString(), name: 'Morning Tabs', tabs: [PYTHON_TABS[0], RECIPE_TABS[0], PYTHON_TABS[1]] },
  { id: 12, date: new Date(now - 2000).toISOString(), name: 'Evening Tabs', tabs: [PYTHON_TABS[2], RECIPE_TABS[1], RECIPE_TABS[2]] },
];

const savedReport = (count: number): SaveReport => ({ ...emptyReport(), status: 'success', count, collections: 1 });
type SaveResponse = SaveReport | { status: 'error'; message?: string } | undefined;

let mock: ChromeMock;

interface Seed {
  tabGroups?: TabGroup[];
  archivedGroups?: TabGroup[];
  recentlyClosed?: unknown[];
  prefs?: Partial<UserPreferences>;
  snapshots?: BackupSnapshot[];
  extra?: Record<string, unknown>;
}

/** Shared storage mock plus the tab/window APIs and background responses the dashboard uses. */
function setupChrome(seed: Seed = {}) {
  mock = installChromeMock({
    local: {
      [PREFERENCES_STORAGE_KEY]: { ...DEFAULT_USER_PREFERENCES, ...seed.prefs },
      _backupSnapshots: seed.snapshots ?? [],
      _schemaVersion: 1,
      tabGroups: seed.tabGroups ?? [ALPHA, BETA],
      archivedGroups: seed.archivedGroups ?? [ARCHIVED],
      recentlyClosed: seed.recentlyClosed ?? [CLOSED],
      ...seed.extra,
    },
  });
  mock.chrome.tabs = {
    query: vi.fn(() => Promise.resolve([])),
    create: vi.fn(() => Promise.resolve({ id: 1 })),
    remove: vi.fn(() => Promise.resolve()),
    group: vi.fn(() => Promise.resolve(100)),
  };
  mock.chrome.windows = { create: vi.fn(() => Promise.resolve({ id: 1, tabs: [{ id: 1 }] })) };
  mock.chrome.tabGroups = { update: vi.fn(() => Promise.resolve()) };
  respondToSaves({
    saveTabs: savedReport(3),
    saveAllWindows: savedReport(8),
    saveActiveTab: savedReport(1),
  });
  return mock;
}

function respondToSaves(responses: Record<string, SaveResponse>) {
  mock.chrome.runtime.sendMessage = vi.fn((msg: { action: string }, cb: (res: SaveResponse) => void) => {
    cb(responses[msg.action]);
  });
}

// =============================================================================
// Helpers
// =============================================================================

const groupCard = async (name: string) => {
  const card = (await screen.findByText(name)).closest('[data-group-id]');
  expect(card).toBeInstanceOf(HTMLElement);
  return card as HTMLElement;
};

const cardOrder = () =>
  Array.from(document.querySelectorAll('[data-group-id]')).map((el) => Number(el.getAttribute('data-group-id')));

const nav = (label: string) => within(screen.getByRole('navigation')).getByRole('button', { name: label });

const openSettings = async () => {
  fireEvent.click(nav('Settings'));
  await screen.findByText('Appearance');
};

const openSaveMenu = async () => {
  const trigger = screen.getByRole('button', { name: /Save Window/ }).nextElementSibling as HTMLElement;
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  await screen.findByText('Save Current Window');
};

const ids = (groups: TabGroup[]) => groups.map((g) => g.id);
const urls = (groups: TabGroup[]) => groups.flatMap((g) => g.tabs.map((t) => t.url)).sort();

// =============================================================================
// Suite
// =============================================================================

describe('<App /> dashboard', () => {
  beforeEach(() => {
    localStorage.clear();
    for (const fn of [ai.provider.isModelCached, ai.provider.initialize, ai.provider.generateEmbeddings, ai.provider.terminate, ai.checkBrowserModelCache, ai.deleteCachedModel]) {
      fn.mockReset();
    }
    ai.provider.isModelCached.mockResolvedValue(true);
    ai.provider.initialize.mockResolvedValue(undefined);
    ai.provider.generateEmbeddings.mockImplementation(async (prompts: string[]) => prompts.map(embed));
    ai.provider.terminate.mockResolvedValue(undefined);
    ai.checkBrowserModelCache.mockResolvedValue(false);
    ai.deleteCachedModel.mockResolvedValue(0);
    setupChrome();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ===========================================================================
  // Layout & navigation
  // ===========================================================================

  describe('layout and navigation', () => {
    it('renders the sidebar navigation, workspace stats and the saved groups', async () => {
      setupChrome({ tabGroups: [ALPHA, { ...BETA, date: new Date(now - 30 * 86_400_000).toISOString() }] });
      render(<App />);

      const navigation = screen.getByRole('navigation');
      for (const label of ['Dashboard', 'Archive', 'Recently Closed', 'Tools', 'Settings', 'Help']) {
        within(navigation).getByRole('button', { name: label });
      }
      await groupCard('Alpha Research Group');
      await groupCard('Beta Secondary Group');
      expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Dashboard');
      // Workspace stats: 3 saved tabs, 2 active groups, 1 archived
      const stats = screen.getByText('Workspace Stats').closest('div.p-2\\.5') as HTMLElement;
      expect(within(stats).getByText('Saved Tabs').previousElementSibling?.textContent).toBe('3');
      expect(within(stats).getByText('Collections').previousElementSibling?.textContent).toBe('2');
      expect(within(stats).getByText('Archived').previousElementSibling?.textContent).toBe('1');
      // A count, not a guess about memory: collections older than a week are left out.
      const week = within(stats).getByText('Saved This Week');
      expect(week.previousElementSibling?.textContent).toBe('2');
      expect(week.parentElement?.getAttribute('title')).toMatch(/last 7 days/);
      expect(stats.textContent).not.toContain('RAM');
    });

    it('titles each page with the same name as its sidebar item', async () => {
      render(<App />);
      await groupCard('Alpha Research Group');
      const header = document.querySelector('header') as HTMLElement;
      for (const label of ['Archive', 'Recently Closed', 'Tools', 'Settings', 'Help', 'Dashboard']) {
        fireEvent.click(nav(label));
        await waitFor(() => expect(within(header).getByRole('heading', { level: 2 }).textContent).toBe(label));
      }
    });

    it('shows the empty state and saves the current window from it', async () => {
      setupChrome({ tabGroups: [], archivedGroups: [] });
      render(<App />);

      await screen.findByText('No Saved Tabs Yet');
      screen.getByText(/saves the tabs of this window as a collection and closes them/);
      expect(screen.queryByRole('button', { name: /Restore All/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /Group Intelligently/ })).toBeNull();

      fireEvent.click(screen.getAllByRole('button', { name: /Save Window/ }).at(-1)!);
      await screen.findByText('Saved 3 tabs');
      expect(mock.chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'saveTabs' }, expect.any(Function));
    });

    it('takes a new user from the empty dashboard to the import box', async () => {
      setupChrome({ tabGroups: [], archivedGroups: [] });
      render(<App />);
      fireEvent.click(await screen.findByRole('button', { name: /Import from OneTab/ }));
      await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/Paste a OneTab export/)));
    });

    it('opens on the import box when the popup asks for it, and forgets the request', async () => {
      window.location.hash = '#import';
      render(<App />);
      await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/Paste a OneTab export/)));
      expect(window.location.hash).toBe('');
    });

    it('opens on the backups when a message asks for them', async () => {
      window.location.hash = '#backups';
      render(<App />);
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Backups' })));
    });

    it('points to the Archive when everything is there', async () => {
      setupChrome({ tabGroups: [] });
      render(<App />);
      await screen.findByText('Nothing on the Dashboard');
      fireEvent.click(screen.getByRole('button', { name: 'Open Archive (1)' }));
      await groupCard('Old Archived Project');
    });

    it('shows a read error as an error, never as an empty library', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const get = mock.chrome.storage.local.get;
      mock.chrome.storage.local.get = vi.fn(() => Promise.reject(new Error('IO error')));
      render(<App />);
      expect((await screen.findByRole('alert')).textContent).toContain('Your collections could not be read');
      expect(screen.queryByText('No Saved Tabs Yet')).toBeNull();

      mock.chrome.storage.local.get = get;
      fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
      await groupCard('Alpha Research Group');
    });

    it('switches to the Tools view and renders the tools with the dashboard data', async () => {
      render(<App />);
      await groupCard('Alpha Research Group');

      fireEvent.click(nav('Tools'));

      const tablist = await screen.findByRole('tablist', { name: 'Tools' });
      const tabs = within(tablist).getAllByRole('tab');
      expect(tabs.map((t) => t.textContent)).toEqual(['Link Health', 'Duplicates', 'Domain Sorter', 'Stale Tabs']);
      expect(tabs[0].getAttribute('aria-selected')).toBe('true');

      fireEvent.click(tabs[1]);
      await screen.findByRole('heading', { name: 'Duplicates' });
      // Alpha and Beta share a GitHub URL (one with a tracking parameter)
      screen.getByText(/Clean All 1 Duplicate/i);
    });

    it('navigates to the Help Center', async () => {
      render(<App />);

      fireEvent.click(nav('Help'));

      await screen.findByText(/TwoTab Knowledge Center/i);
    });
  });

  // ===========================================================================
  // Search, filter, sort
  // ===========================================================================

  describe('search, filters and sorting', () => {
    it('filters groups with the search box and clears it with Escape', async () => {
      render(<App />);
      await groupCard('Alpha Research Group');

      const searchInput = screen.getByPlaceholderText('Search saved tabs...') as HTMLInputElement;
      fireEvent.change(searchInput, { target: { value: 'Google' } });

      await waitFor(() => expect(screen.queryByText('Beta Secondary Group')).toBeNull());
      screen.getByText('Alpha Research Group');

      fireEvent.keyDown(searchInput, { key: 'Escape', code: 'Escape' });
      expect(searchInput.value).toBe('');
      await screen.findByText('Beta Secondary Group');
    });

    it('shows "1 of 2 tabs" on a searched card and marks the matching text', async () => {
      render(<App />);
      await groupCard('Alpha Research Group');
      fireEvent.change(screen.getByPlaceholderText('Search saved tabs...'), { target: { value: 'google' } });

      await waitFor(() => expect(screen.queryByText('Beta Secondary Group')).toBeNull());
      const card = await groupCard('Alpha Research Group');
      expect(card.textContent).toContain('1 of 2 tabs');
      const marks = Array.from(card.querySelectorAll('mark')).map((m) => m.textContent);
      expect(marks).toEqual(['Google']);
    });

    it('counts the matches and points to the ones in the Archive', async () => {
      const archived: TabGroup = { ...ALPHA, id: 3, name: 'Old Archived Project', tabs: [{ title: 'GitHub in 2019', url: 'https://old.example/1' }] };
      setupChrome({ archivedGroups: [archived] });
      render(<App />);
      await groupCard('Alpha Research Group');
      fireEvent.change(screen.getByPlaceholderText('Search saved tabs...'), { target: { value: 'github' } });

      const link = await screen.findByRole('button', { name: '1 more tab in the Archive' });
      expect(link.closest('[role="status"]')!.textContent).toContain('2 tabs in 2 collections');
      fireEvent.click(link);
      await groupCard('Old Archived Project');
      screen.getByRole('button', { name: '2 more tabs on the dashboard' });
    });

    it('shows the address when only the address matches', async () => {
      render(<App />);
      await groupCard('Alpha Research Group');
      expect(screen.queryByText('nickravesh')).toBeNull();
      fireEvent.change(screen.getByPlaceholderText('Search saved tabs...'), { target: { value: 'nickravesh' } });
      await waitFor(() => expect(screen.getAllByText('nickravesh', { selector: 'mark' })).toHaveLength(2));
    });

    it('shows a no-match state with a Clear Search action', async () => {
      render(<App />);
      await groupCard('Alpha Research Group');

      fireEvent.change(screen.getByPlaceholderText('Search saved tabs...'), { target: { value: 'zzz-nothing' } });

      await screen.findByText('No Matching Collections');
      screen.getByText('No collections match "zzz-nothing".');
      fireEvent.click(screen.getByRole('button', { name: 'Clear Search' }));
      await groupCard('Beta Secondary Group');
    });

    it('reorders the cards when a sort option is chosen', async () => {
      render(<App />);
      await groupCard('Alpha Research Group');
      expect(cardOrder()).toEqual([1, 2]); // Newest first

      const chooseSort = async (label: string) => {
        fireEvent.pointerDown(screen.getByRole('button', { name: /^Sort:/ }), { button: 0, ctrlKey: false });
        fireEvent.click(await screen.findByText(label));
      };

      await chooseSort('Name (Z → A)');
      await waitFor(() => expect(cardOrder()).toEqual([2, 1]));

      await chooseSort('Most Tabs');
      await waitFor(() => expect(cardOrder()).toEqual([1, 2]));

      await chooseSort('Fewest Tabs');
      await waitFor(() => expect(cardOrder()).toEqual([2, 1]));
    });

    it('filters by color tag and clears the filter', async () => {
      render(<App />);
      await groupCard('Alpha Research Group');

      fireEvent.pointerDown(screen.getByTitle('Filter by color tag'), { button: 0, ctrlKey: false });
      // Real menu items, so the keyboard and screen readers can use them.
      const purple = await screen.findByRole('menuitemcheckbox', { name: 'Purple, 1 collection' });
      expect(purple.getAttribute('aria-checked')).toBe('false');
      fireEvent.keyDown(purple, { key: 'Enter' });

      await waitFor(() => expect(cardOrder()).toEqual([2]));
      expect(purple.getAttribute('aria-checked')).toBe('true');

      fireEvent.click(await screen.findByText('Clear all'));
      await waitFor(() => expect(cardOrder()).toEqual([1, 2]));
    });

    it('leaves the keyboard to an open dialog: Cmd+K does not reach the search box behind it', async () => {
      render(<App />);
      fireEvent.click(within(await groupCard('Alpha Research Group')).getByTitle('Open collection'));
      const dialog = await screen.findByRole('dialog');
      const search = screen.getByLabelText('Search saved tabs');
      fireEvent.keyDown(dialog, { key: 'k', metaKey: true });
      expect(document.activeElement).not.toBe(search);
    });

    it('opens the Inspector with the full group even while a search filters the card', async () => {
      render(<App />);
      await groupCard('Alpha Research Group');

      fireEvent.change(screen.getByPlaceholderText('Search saved tabs...'), { target: { value: 'Google' } });
      await waitFor(() => expect(screen.queryByText('GitHub Repository')).toBeNull());

      fireEvent.click(screen.getAllByTitle('Open collection')[0]);

      const dialog = await screen.findByRole('dialog');
      within(dialog).getByText('Google Search');
      within(dialog).getByText('GitHub Repository');
    });

    it('removing the last tab in the Inspector closes it, says so, and Undo brings the collection back', async () => {
      render(<App />);
      const beta = await groupCard('Beta Secondary Group');
      fireEvent.click(within(beta).getByTitle('Open collection'));
      const dialog = await screen.findByRole('dialog');

      fireEvent.click(within(dialog).getByRole('button', { name: `Delete ${BETA.tabs[0].title}` }));

      const toast = await screen.findByRole('status');
      expect(toast.textContent).toContain('Tab removed, and the empty collection with it');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(ids(mock.local.tabGroups)).toEqual([1]);
      // Focus goes somewhere useful, not to the page body.
      await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Search saved tabs')));

      fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
      await screen.findByText('Collection restored');
      expect(mock.local.tabGroups.find((g) => g.id === 2)).toEqual(BETA);
      await screen.findByText('Beta Secondary Group');
    });
  });

  // ===========================================================================
  // Card actions
  // ===========================================================================

  describe('card actions', () => {
    it('renames a group from the card header', async () => {
      render(<App />);
      await groupCard('Alpha Research Group');

      fireEvent.click(screen.getAllByTitle('Rename collection')[0]);
      fireEvent.change(screen.getByDisplayValue('Alpha Research Group'), { target: { value: 'Renamed Alpha Workspace' } });
      fireEvent.click(screen.getByTitle('Save name'));

      await screen.findByText('Collection renamed');
      await screen.findByText('Renamed Alpha Workspace');
      expect(mock.local.tabGroups.find((g) => g.id === 1)?.name).toBe('Renamed Alpha Workspace');
    });

    it('cancels an inline rename with Escape', async () => {
      render(<App />);
      await groupCard('Alpha Research Group');

      fireEvent.click(screen.getAllByTitle('Rename collection')[0]);
      const input = screen.getByDisplayValue('Alpha Research Group');
      fireEvent.change(input, { target: { value: 'Discarded name' } });
      fireEvent.keyDown(input, { key: 'Escape' });

      expect(screen.queryByDisplayValue('Discarded name')).toBeNull();
      screen.getByText('Alpha Research Group');
      expect(mock.local.tabGroups[0].name).toBe('Alpha Research Group');
    });

    it('archives a group and unarchives it from the Archive view', async () => {
      render(<App />);

      fireEvent.click(within(await groupCard('Alpha Research Group')).getByTitle('Archive collection'));
      await screen.findByText('Collection archived');
      await waitFor(() => expect(screen.queryByText('Alpha Research Group')).toBeNull());
      expect(ids(mock.local.tabGroups)).toEqual([2]);
      expect(ids(mock.local.archivedGroups).sort()).toEqual([1, 3]);

      fireEvent.click(nav('Archive'));
      await groupCard('Old Archived Project');
      const unarchive = within(await groupCard('Alpha Research Group')).getByRole('button', { name: /^Unarchive/ });
      // Its icon differs from Restore's, so the two cannot be confused.
      expect(unarchive.querySelector('svg')?.getAttribute('class')).toContain('lucide-archive-restore');
      fireEvent.click(unarchive);
      await screen.findByText('Collection moved back to the dashboard');
      await waitFor(() => expect(screen.queryByText('Alpha Research Group')).toBeNull());

      fireEvent.click(nav('Dashboard'));
      await groupCard('Alpha Research Group');
      expect(ids(mock.local.tabGroups).sort()).toEqual([1, 2]);
      expect(ids(mock.local.archivedGroups)).toEqual([3]);
    });

    it('shows an error and keeps the group when archiving cannot be saved', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      render(<App />);
      const card = await groupCard('Alpha Research Group');
      mock.local.failWritesWith = 'QUOTA_BYTES quota exceeded';

      fireEvent.click(within(card).getByTitle('Archive collection'));

      expect((await screen.findByRole('alert')).textContent).toContain('Could not archive');
      expect(ids(mock.local.tabGroups)).toEqual([1, 2]);
      expect(ids(mock.local.archivedGroups)).toEqual([3]);
      await groupCard('Alpha Research Group');
    });

    it('deletes a group after confirming', async () => {
      render(<App />);

      fireEvent.click(within(await groupCard('Beta Secondary Group')).getByTitle('Delete collection'));
      const dialog = await screen.findByRole('alertdialog');
      within(dialog).getByText('Confirm Deletion');
      expect(dialog.textContent).toContain('"Beta Secondary Group"');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

      await screen.findByText('Collection deleted');
      await waitFor(() => expect(screen.queryByText('Beta Secondary Group')).toBeNull());
      expect(ids(mock.local.tabGroups)).toEqual([1]);

      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await screen.findByText('Collection restored');
      await groupCard('Beta Secondary Group');
      expect(mock.local.tabGroups).toEqual([ALPHA, BETA]);
    });

    it('Undo after archiving brings the collection back to the dashboard', async () => {
      render(<App />);
      fireEvent.click(within(await groupCard('Alpha Research Group')).getByTitle('Archive collection'));
      await screen.findByText('Collection archived');
      expect(ids(mock.local.archivedGroups).sort()).toEqual([1, 3]);

      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await groupCard('Alpha Research Group');
      expect(mock.local.tabGroups).toEqual([ALPHA, BETA]);
      expect(ids(mock.local.archivedGroups)).toEqual([3]);
    });

    it('keeps the group when deletion is cancelled', async () => {
      render(<App />);

      fireEvent.click(within(await groupCard('Beta Secondary Group')).getByTitle('Delete collection'));
      const dialog = await screen.findByRole('alertdialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      screen.getByText('Beta Secondary Group');
      expect(ids(mock.local.tabGroups)).toEqual([1, 2]);
    });

    it('removes a single tab from a card at once, and Undo puts it back in place', async () => {
      render(<App />);
      const alpha = await groupCard('Alpha Research Group');

      fireEvent.click(within(alpha).getByRole('button', { name: 'Remove Google Search' }));
      await screen.findByText('Tab removed');
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(mock.local.tabGroups.find((g) => g.id === 1)?.tabs).toEqual([ALPHA.tabs[1]]);
      await waitFor(() => expect(screen.queryByText('Google Search')).toBeNull());

      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await screen.findByText('Restored 1 tab');
      expect(mock.local.tabGroups.find((g) => g.id === 1)?.tabs).toEqual(ALPHA.tabs);
    });

    it('removing the last tab removes the collection, and Undo brings it back where it was', async () => {
      setupChrome({ tabGroups: [ALPHA, BETA, { ...ALPHA, id: 3, name: 'Gamma' }] });
      render(<App />);
      fireEvent.click(within(await groupCard('Beta Secondary Group')).getByRole('button', { name: 'Remove GitHub Repository Copy' }));

      await screen.findByText('Tab removed, and its empty collection with it');
      expect(ids(mock.local.tabGroups)).toEqual([1, 3]);

      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await screen.findByText('Restored 1 tab');
      expect(ids(mock.local.tabGroups)).toEqual([1, 2, 3]);
      expect(mock.local.tabGroups[1]).toEqual(BETA);
      await groupCard('Beta Secondary Group');
    });

    it('says which collection each card control acts on, and marks names as headings', async () => {
      render(<App />);
      const alpha = await groupCard('Alpha Research Group');
      within(alpha).getByRole('heading', { level: 3, name: 'Alpha Research Group' });
      for (const name of [
        'Delete Alpha Research Group',
        'Copy the URLs of Alpha Research Group',
        'Archive Alpha Research Group',
        'Open Alpha Research Group',
        'Restore: Alpha Research Group, 2 tabs',
      ]) {
        within(alpha).getByRole('button', { name });
      }
      screen.getByRole('button', { name: 'More save options' });
      expect(nav('Dashboard').getAttribute('aria-current')).toBe('page');
      expect(nav('Archive').getAttribute('aria-current')).toBeNull();
    });

    it('shows the tab controls to keyboard users, with names that say what they act on', async () => {
      render(<App />);
      const alpha = await groupCard('Alpha Research Group');
      const remove = within(alpha).getByRole('button', { name: 'Remove GitHub Repository' });
      const rename = within(alpha).getByRole('button', { name: 'Rename Alpha Research Group' });
      // Hidden until hover, but shown when focused from the keyboard.
      expect(remove.className).toContain('focus-visible:opacity-100');
      expect(rename.className).toContain('focus-visible:opacity-100');
    });

    it('copies a group\'s URLs and pluralizes the toast', async () => {
      const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
      render(<App />);

      fireEvent.click(within(await groupCard('Alpha Research Group')).getByTitle('Copy all URLs in this collection'));
      await screen.findByText('Copied 2 URLs to clipboard');
      expect(writeText).toHaveBeenLastCalledWith('https://www.google.com\nhttps://github.com/nickravesh/TwoTab');

      fireEvent.click(within(await groupCard('Beta Secondary Group')).getByTitle('Copy all URLs in this collection'));
      await screen.findByText('Copied 1 URL to clipboard');
    });

    it('shows an error toast when the URLs cannot be copied', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Document is not focused'));
      Object.defineProperty(document, 'execCommand', { value: () => false, configurable: true });
      try {
        render(<App />);

        fireEvent.click(within(await groupCard('Alpha Research Group')).getByTitle('Copy all URLs in this collection'));

        expect((await screen.findByRole('alert')).textContent).toContain('Failed to copy URLs to clipboard');
      } finally {
        delete (document as unknown as Record<string, unknown>).execCommand;
      }
    });
  });

  // ===========================================================================
  // Restore
  // ===========================================================================

  describe('restore', () => {
    it('restores a card into a new window and keeps the group by default', async () => {
      render(<App />);

      fireEvent.click(within(await groupCard('Alpha Research Group')).getByRole('button', { name: /^Restore/ }));

      await screen.findByText('Restored 2 tabs');
      expect(mock.chrome.windows.create).toHaveBeenCalledWith({ url: ALPHA.tabs.map((t) => t.url), focused: true });
      expect(ids(mock.local.tabGroups)).toEqual([1, 2]);
      screen.getByText('Alpha Research Group');
    });

    it('removes the group after restoring when the preference is "remove"', async () => {
      setupChrome({ prefs: { restoreBehavior: 'remove' } });
      render(<App />);

      fireEvent.click(within(await groupCard('Beta Secondary Group')).getByRole('button', { name: /^Restore/ }));

      await screen.findByText('Restored 1 tab & removed the collection');
      expect(mock.chrome.windows.create).toHaveBeenCalledWith({ url: [BETA.tabs[0].url], focused: true });
      await waitFor(() => expect(screen.queryByText('Beta Secondary Group')).toBeNull());
      expect(ids(mock.local.tabGroups)).toEqual([1]);
    });

    it('shows an error toast when the window cannot be opened', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      setupChrome({ prefs: { restoreBehavior: 'remove' } });
      mock.chrome.windows.create = vi.fn(() => Promise.reject(new Error('Window limit reached')));
      render(<App />);

      fireEvent.click(within(await groupCard('Beta Secondary Group')).getByRole('button', { name: /^Restore/ }));

      expect((await screen.findByRole('alert')).textContent).toContain('Failed to restore collection');
      expect(ids(mock.local.tabGroups)).toEqual([1, 2]);
    });

    it('opens nothing when Restore All is cancelled', async () => {
      render(<App />);
      await groupCard('Alpha Research Group');

      fireEvent.click(screen.getByRole('button', { name: /Restore All/ }));
      const dialog = await screen.findByRole('alertdialog');
      expect(dialog.textContent).toContain('Open 3 tabs from 2 collections?');
      expect(dialog.textContent).toContain('The collections stay in TwoTab');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(mock.chrome.windows.create).not.toHaveBeenCalled();
      expect(mock.chrome.tabs.create).not.toHaveBeenCalled();
    });

    it('restores every group when Restore All is confirmed', async () => {
      render(<App />);
      await groupCard('Alpha Research Group');

      fireEvent.click(screen.getByRole('button', { name: /Restore All/ }));
      const dialog = await screen.findByRole('alertdialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Open 3 Tabs' }));

      await screen.findByText('Restored 3 tabs from 2 collections');
      expect(mock.chrome.windows.create).toHaveBeenCalledWith({
        url: [...ALPHA.tabs, ...BETA.tabs].map((t) => t.url),
        focused: true,
      });
      expect(ids(mock.local.tabGroups)).toEqual([1, 2]);
    });

    it('restores only the collections a filter shows, whole, and says so', async () => {
      render(<App />);
      const alpha = await groupCard('Alpha Research Group');
      fireEvent.change(screen.getByPlaceholderText('Search saved tabs...'), { target: { value: 'Google' } });
      await waitFor(() => expect(screen.queryByText('Beta Secondary Group')).toBeNull());
      // The card shows one of its two tabs, but restores both.
      within(alpha).getByRole('button', { name: /^Restore all 2:/ });

      fireEvent.click(screen.getByRole('button', { name: 'Restore 1 Shown' }));
      const dialog = await screen.findByRole('alertdialog');
      expect(dialog.textContent).toContain('Only the collections your search or color filter shows');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Open 2 Tabs' }));

      await screen.findByText('Restored 2 tabs');
      expect(mock.chrome.windows.create).toHaveBeenCalledWith({ url: ALPHA.tabs.map((t) => t.url), focused: true });
    });

    it('Restore All with Remove warns, snapshots first, and can be undone', async () => {
      setupChrome({ prefs: { restoreBehavior: 'remove' } });
      render(<App />);
      await groupCard('Alpha Research Group');
      fireEvent.click(screen.getByRole('button', { name: 'Restore All' }));
      const dialog = await screen.findByRole('alertdialog');
      expect(dialog.textContent).toContain('then remove them from TwoTab');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Open 3 Tabs' }));

      await screen.findByText('Restored 3 tabs from 2 collections & removed them from TwoTab');
      expect(mock.local.tabGroups).toEqual([]);
      expect(mock.local.snapshots.at(-1)!.data.tabGroups).toEqual([ALPHA, BETA]);

      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await screen.findByText('Restored 3 tabs');
      expect(mock.local.tabGroups).toEqual([ALPHA, BETA]);
    });

    it('asks before opening a very large collection', async () => {
      const huge = { ...ALPHA, tabs: Array.from({ length: 150 }, (_, i) => ({ title: `T${i}`, url: `https://site.com/${i}` })) };
      setupChrome({ tabGroups: [huge] });
      render(<App />);
      fireEvent.click(within(await groupCard('Alpha Research Group')).getByRole('button', { name: /^Restore/ }));

      const dialog = await screen.findByRole('alertdialog');
      expect(dialog.textContent).toContain('Open 150 tabs?');
      expect(dialog.textContent).toContain('They open as placeholders');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(mock.chrome.windows.create).not.toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // Saving through the background worker
  // ===========================================================================

  describe('save actions', () => {
    it('saves the current window and pluralizes the toast', async () => {
      render(<App />);

      fireEvent.click(screen.getByRole('button', { name: /Save Window/ }));

      await screen.findByText('Saved 3 tabs');
      expect(mock.chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'saveTabs' }, expect.any(Function));
    });

    it('uses singular wording when one tab was saved', async () => {
      respondToSaves({ saveTabs: savedReport(1) });
      render(<App />);

      fireEvent.click(screen.getByRole('button', { name: /Save Window/ }));

      await screen.findByText('Saved 1 tab');
    });

    it('shows the new group the worker stored', async () => {
      const fresh: TabGroup = { id: 9, date: new Date().toISOString(), name: 'Fresh Window', tabs: [{ title: 'Vite', url: 'https://vite.dev' }] };
      mock.chrome.runtime.sendMessage = vi.fn((_msg: unknown, cb: (res: SaveResponse) => void) => {
        mock.local.seed({ tabGroups: [fresh, ALPHA, BETA] });
        cb(savedReport(1));
      });
      render(<App />);
      await groupCard('Alpha Research Group');

      fireEvent.click(screen.getByRole('button', { name: /Save Window/ }));

      await screen.findByText('Saved 1 tab');
      await groupCard('Fresh Window');
    });

    it('shows the worker reason when there is nothing to save', async () => {
      respondToSaves({ saveTabs: { ...emptyReport(), pinned: 1, browserPages: 2 } });
      render(<App />);

      fireEvent.click(screen.getByRole('button', { name: /Save Window/ }));

      expect((await screen.findByRole('alert')).textContent).toContain("Nothing was saved: 1 pinned and 2 browser pages can't be saved.");
    });

    it('shows chrome.runtime.lastError when the worker cannot be reached', async () => {
      mock.chrome.runtime.sendMessage = vi.fn((_msg: unknown, cb: (res: SaveResponse) => void) => {
        mock.chrome.runtime.lastError = { message: 'Could not establish connection.' };
        try {
          cb(undefined);
        } finally {
          mock.chrome.runtime.lastError = undefined;
        }
      });
      render(<App />);

      fireEvent.click(screen.getByRole('button', { name: /Save Window/ }));

      expect((await screen.findByRole('alert')).textContent).toContain('Could not establish connection.');
    });

    it('saves all windows from the split-button menu', async () => {
      render(<App />);
      await openSaveMenu();

      fireEvent.click(screen.getByText('Save All Windows'));

      await screen.findByText('Saved 8 tabs');
      expect(mock.chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'saveAllWindows' }, expect.any(Function));
    });

    it('shows the error message when saving all windows fails', async () => {
      respondToSaves({ saveAllWindows: { status: 'error', message: 'Storage quota exceeded' } });
      render(<App />);
      await openSaveMenu();

      fireEvent.click(screen.getByText('Save All Windows'));

      expect((await screen.findByRole('alert')).textContent).toContain('Storage quota exceeded');
    });

    it('reports a worker that does not answer', async () => {
      respondToSaves({});
      render(<App />);
      fireEvent.click(screen.getByRole('button', { name: /Save Window/ }));
      expect((await screen.findByRole('alert')).textContent).toContain('TwoTab did not answer');
    });

    it('offers no "save active tab": here that is always the dashboard itself', async () => {
      render(<App />);
      await openSaveMenu();
      screen.getByText('Save All Windows');
      expect(screen.queryByText(/Active Tab/)).toBeNull();
    });

    it('shows no shortcut hints while shortcuts are off and offers to turn them on', async () => {
      const getAll = vi.fn((cb: (c: chrome.commands.Command[]) => void) => cb([{ name: 'save-window', shortcut: 'Alt+Shift+W' }]));
      mock.chrome.commands = { getAll };
      render(<App />);

      await openSaveMenu();
      const item = screen.getByText('Save Current Window').closest('[role="menuitem"]') as HTMLElement;
      expect(item.querySelector('kbd')).toBeNull();
      expect(screen.queryByText('Customize keyboard shortcuts…')).toBeNull();

      fireEvent.click(screen.getByText('Turn on keyboard shortcuts…'));
      await screen.findByText('Saving & Restoring');
      expect(screen.getByRole('switch', { name: 'Keyboard shortcuts' }).getAttribute('aria-checked')).toBe('false');
    });

    it('shows the bound shortcuts and links to the shortcut settings', async () => {
      setupChrome({ prefs: { keyboardShortcutsEnabled: true } });
      mock.chrome.commands = {
        getAll: vi.fn((cb: (c: chrome.commands.Command[]) => void) =>
          cb([
            { name: 'save-window', shortcut: 'Alt+Shift+W' },
            { name: 'save-all-windows', shortcut: '' },
            { name: 'save-active-tab', shortcut: 'Alt+Shift+A' },
          ])
        ),
      };
      render(<App />);

      await waitFor(() => expect(screen.getByRole('button', { name: /Save Window/ }).title).toContain('(Alt+Shift+W)'));
      await openSaveMenu();
      const item = (text: string) => screen.getByText(text).closest('[role="menuitem"]') as HTMLElement;
      within(item('Save Current Window')).getByText('Alt+Shift+W');
      expect(item('Save All Windows').querySelector('kbd')).toBeNull();

      fireEvent.click(screen.getByText('Customize keyboard shortcuts…'));
      expect(mock.chrome.tabs.create).toHaveBeenCalledWith({ url: 'chrome://extensions/shortcuts' });
    });
  });

  // ===========================================================================
  // Recently Closed
  // ===========================================================================

  describe('recently closed', () => {
    it('lists closed tabs and reopens one', async () => {
      render(<App />);
      fireEvent.click(nav('Recently Closed'));

      await screen.findByText('Recently Closed Page');
      screen.getByText('1 Closed Tab');
      fireEvent.click(screen.getByRole('button', { name: /Reopen Tab/i }));

      await waitFor(() => expect(mock.local.data.recentlyClosed).toEqual([]));
      expect(mock.chrome.tabs.create).toHaveBeenCalledWith({ url: 'https://news.ycombinator.com', active: true });
      await screen.findByText('No Recently Closed Tabs');
    });

    it('asks before clearing the history and clears it on confirm', async () => {
      render(<App />);
      fireEvent.click(nav('Recently Closed'));
      await screen.findByText('Recently Closed Page');

      fireEvent.click(screen.getByRole('button', { name: /Clear History/i }));
      const dialog = await screen.findByRole('alertdialog');
      expect(dialog.textContent).toContain('This removes 1 entry from the history');
      expect(mock.local.data.recentlyClosed).toHaveLength(1);

      fireEvent.click(within(dialog).getByRole('button', { name: /Clear History/i }));
      await screen.findByText('Cleared recently closed history');
      expect(mock.local.data.recentlyClosed).toEqual([]);
      await screen.findByText('No Recently Closed Tabs');
    });

    it('removes one entry with its labelled remove button', async () => {
      render(<App />);
      fireEvent.click(nav('Recently Closed'));
      await screen.findByText('Recently Closed Page');

      fireEvent.click(screen.getByRole('button', { name: 'Remove "Recently Closed Page" from history' }));

      await screen.findByText('Removed item');
      expect(mock.local.data.recentlyClosed).toEqual([]);
      await screen.findByText('No Recently Closed Tabs');
    });

    it('shows an error and keeps the entry when it cannot be removed', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      render(<App />);
      fireEvent.click(nav('Recently Closed'));
      await screen.findByText('Recently Closed Page');
      mock.local.failWritesWith = 'QUOTA_BYTES quota exceeded';

      fireEvent.click(screen.getByRole('button', { name: 'Remove "Recently Closed Page" from history' }));

      expect((await screen.findByRole('alert')).textContent).toContain('Could not remove the item');
      expect(mock.local.data.recentlyClosed).toHaveLength(1);
      screen.getByText('Recently Closed Page');
    });
  });

  // ===========================================================================
  // Sidebar
  // ===========================================================================

  describe('sidebar', () => {
    it('collapses and expands with the header buttons and keyboard shortcuts', () => {
      const { container } = render(<App />);
      const aside = container.querySelector('aside') as HTMLElement;
      expect(aside.getAttribute('data-collapsed')).toBe('false');
      expect(screen.queryByTestId('toolbar-sidebar-toggle')).toBeNull();

      fireEvent.click(screen.getByTestId('sidebar-header-collapse'));
      expect(aside.getAttribute('data-collapsed')).toBe('true');
      expect(aside.className).toContain('w-[68px]');

      const expandBtn = screen.getByTestId('toolbar-sidebar-toggle');
      expect(expandBtn.getAttribute('aria-label')).toBe('Expand sidebar menu');
      fireEvent.click(expandBtn);
      expect(aside.getAttribute('data-collapsed')).toBe('false');
      expect(aside.className).toContain('w-64');

      fireEvent.keyDown(window, { key: 'b', metaKey: true });
      expect(aside.getAttribute('data-collapsed')).toBe('true');
      fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
      expect(aside.getAttribute('data-collapsed')).toBe('false');
      fireEvent.keyDown(window, { key: '\\', metaKey: true });
      expect(aside.getAttribute('data-collapsed')).toBe('true');
      expect(localStorage.getItem('twotab_sidebar_collapsed')).toBe('true');
    });

    it('starts collapsed in a narrow window, and expanding it there does not change the saved choice', async () => {
      vi.spyOn(window, 'matchMedia').mockImplementation(
        (query: string) =>
          ({
            matches: query === '(max-width: 899px)',
            media: query,
            addEventListener: () => {},
            removeEventListener: () => {},
          }) as unknown as MediaQueryList
      );
      localStorage.setItem('twotab_sidebar_collapsed', 'false');
      const { container } = render(<App />);
      const aside = container.querySelector('aside') as HTMLElement;
      expect(aside.getAttribute('data-collapsed')).toBe('true');

      fireEvent.click(screen.getByTestId('toolbar-sidebar-toggle'));
      expect(aside.getAttribute('data-collapsed')).toBe('false');
      await new Promise((r) => setTimeout(r, 400)); // past the debounced save
      expect(localStorage.getItem('twotab_sidebar_collapsed')).toBe('false');
      expect(mock.local.data[PREFERENCES_STORAGE_KEY].sidebarCollapsed).toBe(false);
    });

    it('does not toggle the sidebar while typing in an input', () => {
      const { container } = render(<App />);
      const aside = container.querySelector('aside') as HTMLElement;

      fireEvent.keyDown(screen.getByPlaceholderText(/Search saved tabs/i), { key: 'b', metaKey: true });

      expect(aside.getAttribute('data-collapsed')).toBe('false');
    });

    it('estimates grid columns from the window width and the sidebar state', async () => {
      vi.stubGlobal('innerWidth', 1366);
      expect(window.innerWidth).toBe(1366);
      const columns = () =>
        (document.querySelector('[style*="grid-template-columns"]') as HTMLElement | null)?.style.gridTemplateColumns;

      // Expanded sidebar (256px): (1366 - 256 - 36 - 64 + 20) / 300 → 3 columns
      const first = render(<App />);
      await groupCard('Alpha Research Group');
      expect(columns()).toBe('repeat(3, minmax(0, 1fr))');
      first.unmount();

      // Collapsed rail (68px): (1366 - 68 - 36 - 64 + 20) / 300 → 4 columns
      localStorage.setItem('twotab_sidebar_collapsed', 'true');
      render(<App />);
      await groupCard('Alpha Research Group');
      expect(columns()).toBe('repeat(4, minmax(0, 1fr))');
    });
  });

  // ===========================================================================
  // Cross-context sync
  // ===========================================================================

  describe('cross-context sync', () => {
    it('shows groups written to storage by another context', async () => {
      render(<App />);
      await groupCard('Alpha Research Group');

      const elsewhere: TabGroup = { id: 7, date: new Date().toISOString(), name: 'Saved From Popup', tabs: [{ title: 'X', url: 'https://x.com' }] };
      await act(async () => {
        await mock.local.set({ tabGroups: [elsewhere, ALPHA, BETA] });
      });

      await groupCard('Saved From Popup');
      expect(cardOrder()).toEqual([7, 1, 2]);
    });

    it('refreshes the Archive when archived groups change in another context', async () => {
      render(<App />);
      fireEvent.click(nav('Archive'));
      await groupCard('Old Archived Project');

      const elsewhere: TabGroup = { id: 9, date: new Date().toISOString(), name: 'Archived Elsewhere', tabs: [{ title: 'X', url: 'https://x.com' }] };
      await act(async () => {
        await mock.local.set({ archivedGroups: [ARCHIVED, elsewhere] });
      });

      await groupCard('Archived Elsewhere');
    });

    it('removes groups deleted in another context', async () => {
      render(<App />);
      await groupCard('Beta Secondary Group');

      await act(async () => {
        await mock.local.set({ tabGroups: [ALPHA] });
      });

      await waitFor(() => expect(screen.queryByText('Beta Secondary Group')).toBeNull());
    });
  });

  // ===========================================================================
  // Settings: preferences
  // ===========================================================================

  describe('settings: preferences', () => {
    it('toggles workflow and display preferences and stores them', async () => {
      render(<App />);
      await openSettings();
      screen.getByText('Saving & Restoring');

      const pinned = screen.getByRole('switch', { name: 'Protect pinned tabs' });
      expect(pinned.getAttribute('aria-checked')).toBe('true');
      fireEvent.click(pinned);
      await waitFor(() => expect(mock.local.data[PREFERENCES_STORAGE_KEY].protectPinnedTabs).toBe(false));
      await waitFor(() => expect(pinned.getAttribute('aria-checked')).toBe('false'));

      fireEvent.click(screen.getByText('Advanced Display & Interface Settings'));
      fireEvent.click(await screen.findByText('Compact Grid'));
      await waitFor(() => expect(mock.local.data[PREFERENCES_STORAGE_KEY].cardDensity).toBe('compact'));

      fireEvent.click(screen.getByText('Current Active Window'));
      await waitFor(() => expect(mock.local.data[PREFERENCES_STORAGE_KEY].restoreDestination).toBe('current_window'));
      await screen.findByText('Setting updated');

      // Every on/off setting is the same kind of switch.
      fireEvent.click(screen.getByRole('switch', { name: 'OLED pure black mode' }));
      await waitFor(() => expect(mock.local.data[PREFERENCES_STORAGE_KEY].oledBlack).toBe(true));
      fireEvent.click(screen.getByRole('switch', { name: 'Tactile matte film grain' }));
      await waitFor(() => expect(mock.local.data[PREFERENCES_STORAGE_KEY].enableFilmGrain).toBe(false));
      expect(screen.queryAllByRole('button', { name: /^(On|Off|Enabled|Disabled|Protected|Unprotected)$/ })).toHaveLength(0);
    });

    it('a lower Recently Closed limit takes effect at once, says so, and can be undone', async () => {
      const items = Array.from({ length: 12 }, (_, i) => ({ ...CLOSED, id: `c${i}`, title: `Closed ${i}` }));
      render(<App />);
      mock.local.seed({ recentlyClosed: items });
      await openSettings();
      // The first "10" is this setting's; the dormant threshold has one too.
      fireEvent.click(screen.getAllByRole('button', { name: '10' })[0]);

      await screen.findByText('Recently Closed keeps the last 10 tabs. 2 older entries removed');
      expect(mock.local.data.recentlyClosed).toHaveLength(10);

      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await screen.findByText('The older entries are back');
      expect(mock.local.data.recentlyClosed).toEqual(items);
      expect(mock.local.data[PREFERENCES_STORAGE_KEY].recentlyClosedLimit).toBe(50);
    });

    it('exposes which choice is selected in every group of choices', async () => {
      render(<App />);
      await openSettings();
      for (const name of ['Restore destination', 'After restoring', 'Recently Closed limit', 'Export format', 'Import mode']) {
        const buttons = within(screen.getByRole('group', { name })).getAllByRole('button');
        expect([name, buttons.filter((b) => b.getAttribute('aria-pressed') === 'true').length]).toEqual([name, 1]);
        expect(buttons.every((b) => b.hasAttribute('aria-pressed'))).toBe(true);
      }
    });

    it('a Help link opens the tool it names, and Tools reopens on the last one used', async () => {
      render(<App />);
      await groupCard('Alpha Research Group');
      fireEvent.click(screen.getByRole('button', { name: 'Help' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Open Domain Sorter' }));
      await waitFor(() => expect(screen.getByRole('tab', { name: 'Domain Sorter' }).getAttribute('aria-selected')).toBe('true'));

      fireEvent.click(screen.getByRole('button', { name: /^Dashboard/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Tools' }));
      expect((await screen.findByRole('tab', { name: 'Domain Sorter' })).getAttribute('aria-selected')).toBe('true');
    });

    it('groups the AI settings in one On-device AI section', async () => {
      render(<App />);
      await openSettings();
      const section = screen.getByText('On-device AI').closest('.animate-card-cascade') as HTMLElement;
      within(section).getByText('AI model');
      within(section).getByRole('switch', { name: 'Search by meaning' });
      const sort = within(section).getByRole('switch', { name: 'Offer to sort new tabs' });
      expect(sort.getAttribute('aria-checked')).toBe('true');
      fireEvent.click(sort);
      await waitFor(() => expect(mock.local.data[PREFERENCES_STORAGE_KEY].offerToSortNewTabs).toBe(false));
      // The storage card no longer holds AI settings.
      const storage = screen.getByText('System & Storage Diagnostics').closest('.animate-card-cascade') as HTMLElement;
      expect(within(storage).queryByRole('switch')).toBeNull();
    });

    it('keeps keyboard shortcuts off by default and turns them on from Settings', async () => {
      mock.chrome.commands = {
        getAll: vi.fn((cb: (c: chrome.commands.Command[]) => void) =>
          cb([
            { name: 'save-window', shortcut: 'Alt+Shift+W' },
            { name: 'save-all-windows', shortcut: '' },
            { name: 'save-active-tab', shortcut: 'Alt+Shift+S' },
          ])
        ),
      };
      render(<App />);
      await openSettings();

      const toggle = screen.getByRole('switch', { name: 'Keyboard shortcuts' });
      expect(toggle.getAttribute('aria-checked')).toBe('false');
      screen.getByText(/Off by default/);
      expect(screen.queryByText('Change keys…')).toBeNull();

      fireEvent.click(toggle);
      await waitFor(() => expect(mock.local.data[PREFERENCES_STORAGE_KEY].keyboardShortcutsEnabled).toBe(true));
      await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
      await screen.findByText('Alt+Shift+S');
      screen.getByText('no key set');

      fireEvent.click(screen.getByRole('button', { name: 'Change keys…' }));
      expect(mock.chrome.tabs.create).toHaveBeenCalledWith({ url: 'chrome://extensions/shortcuts' });

      fireEvent.click(toggle);
      await waitFor(() => expect(mock.local.data[PREFERENCES_STORAGE_KEY].keyboardShortcutsEnabled).toBe(false));
      await waitFor(() => expect(screen.queryByText('Alt+Shift+S')).toBeNull());
    });

    it('asks the user to choose keys after turning shortcuts on when Chrome has none bound', async () => {
      mock.chrome.commands = { getAll: vi.fn((cb: (c: chrome.commands.Command[]) => void) => cb([])) };
      render(<App />);
      await openSettings();

      fireEvent.click(screen.getByRole('switch', { name: 'Keyboard shortcuts' }));

      await screen.findByText("Keyboard shortcuts on. Choose their keys in Chrome's shortcut settings.");
      screen.getByText(/No keys chosen yet/);
      fireEvent.click(screen.getByRole('button', { name: 'Choose keys…' }));
      expect(mock.chrome.tabs.create).toHaveBeenCalledWith({ url: 'chrome://extensions/shortcuts' });
    });

    it('warns while shortcuts are off but Chrome still reserves keys for them, and links to clear them', async () => {
      mock.chrome.commands = {
        getAll: vi.fn((cb: (c: chrome.commands.Command[]) => void) =>
          cb([
            { name: 'save-window', shortcut: 'Alt+Shift+W' },
            { name: 'save-all-windows', shortcut: '' },
            { name: 'save-active-tab', shortcut: 'Alt+Shift+S' },
          ])
        ),
      };
      render(<App />);
      await openSettings();

      const note = await screen.findByRole('note');
      expect(note.textContent).toContain('Chrome still reserves Alt+Shift+W, Alt+Shift+S for TwoTab');
      fireEvent.click(within(note).getByRole('button', { name: 'Clear keys in Chrome…' }));
      expect(mock.chrome.tabs.create).toHaveBeenCalledWith({ url: 'chrome://extensions/shortcuts' });
    });

    it('shows no reserved-keys warning when Chrome has no keys bound (a fresh install)', async () => {
      mock.chrome.commands = { getAll: vi.fn((cb: (c: chrome.commands.Command[]) => void) => cb([{ name: 'save-window', shortcut: '' }])) };
      render(<App />);
      await openSettings();

      expect(screen.getByRole('switch', { name: 'Keyboard shortcuts' }).getAttribute('aria-checked')).toBe('false');
      expect(screen.queryByRole('note')).toBeNull();
      expect(screen.queryByText(/Chrome still reserves/)).toBeNull();
    });

    it('re-reads the bound keys when the dashboard regains focus', async () => {
      let bound = '';
      setupChrome({ prefs: { keyboardShortcutsEnabled: true } });
      mock.chrome.commands = {
        getAll: vi.fn((cb: (c: chrome.commands.Command[]) => void) => cb([{ name: 'save-window', shortcut: bound }])),
      };
      render(<App />);
      await openSettings();
      await screen.findByText(/No keys chosen yet/);

      bound = 'Ctrl+Shift+9';
      act(() => {
        window.dispatchEvent(new Event('focus'));
      });

      await screen.findByText('Ctrl+Shift+9');
      expect(screen.queryByText(/No keys chosen yet/)).toBeNull();
    });

    it('exposes dormant restore settings', async () => {
      render(<App />);
      await openSettings();
      screen.getByText('Dormant Tab Restoration');

      fireEvent.click(screen.getByRole('button', { name: /^Always/ }));
      await waitFor(() => expect(mock.local.data[PREFERENCES_STORAGE_KEY].lazyLoadRestoration).toBe('always'));

      fireEvent.click(screen.getByRole('button', { name: /Large Collections Only/i }));
      fireEvent.click(await screen.findByRole('button', { name: '20' }));
      await waitFor(() => expect(mock.local.data[PREFERENCES_STORAGE_KEY].lazyLoadThreshold).toBe(20));
    });

    it('runs the storage diagnostic and reports a healthy library', async () => {
      render(<App />);
      await openSettings();

      fireEvent.click(screen.getByRole('button', { name: 'Check Storage' }));

      await screen.findByText('Storage check passed: no problems found.');
      screen.getByText('✓ Storage Healthy');
    });

    it('runs the storage diagnostic and lists detected issues', async () => {
      setupChrome({ recentlyClosed: [{ id: 5, url: 'https://a.com', title: 'A', timestamp: new Date().toISOString() }] });
      render(<App />);
      await openSettings();

      fireEvent.click(screen.getByRole('button', { name: 'Check Storage' }));

      expect((await screen.findByRole('alert')).textContent).toContain('Storage check found 1 problem');
      screen.getByText('Detected Issues:');
      screen.getByText(/^recentlyClosed\[0\]/);
    });
  });

  // ===========================================================================
  // Settings: rolling backups & Clear All
  // ===========================================================================

  describe('settings: rolling backups', () => {
    const SNAPSHOT_GROUP: TabGroup = {
      id: 40,
      date: new Date(now - 86_400_000).toISOString(),
      name: 'Snapshot Group',
      tabs: [{ title: 'From Snapshot', url: 'https://snapshot.example.com' }],
    };
    const SNAPSHOT: BackupSnapshot = { timestamp: now - 3_600_000, data: { tabGroups: [SNAPSHOT_GROUP], archivedGroups: [] } };

    it('creates a snapshot with Backup Now and lists it', async () => {
      render(<App />);
      await openSettings();
      screen.getByText(/No snapshots recorded yet/);

      fireEvent.click(screen.getByRole('button', { name: /Backup Now/i }));

      await screen.findByText('Snapshot saved');
      expect(mock.local.snapshots).toHaveLength(1);
      expect(ids(mock.local.snapshots[0].data.tabGroups ?? [])).toEqual([1, 2]);
      screen.getByText('3 collections • 4 tabs');
      // The count matches how many snapshots are really kept (10), not a stale 5.
      screen.getByText('1 of 10 kept');
    });

    it('restores a snapshot after confirming', async () => {
      setupChrome({ snapshots: [SNAPSHOT] });
      render(<App />);
      await openSettings();

      fireEvent.click(screen.getByRole('button', { name: /^Restore$/ }));
      const dialog = await screen.findByRole('alertdialog');
      within(dialog).getByText('Restore this snapshot?');
      expect(dialog.textContent).toContain('(1 collection, 1 tab)');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Replace with Snapshot' }));

      await screen.findByText('Snapshot restored');
      expect(mock.local.tabGroups).toEqual([SNAPSHOT_GROUP]);
      expect(mock.local.archivedGroups).toEqual([]);
      // The library before the restore is snapshotted, so the restore can be undone
      expect(mock.local.snapshots).toHaveLength(2);
      expect(ids(mock.local.snapshots[1].data.tabGroups ?? [])).toEqual([1, 2]);
    });

    it('changes nothing when the snapshot restore is cancelled', async () => {
      setupChrome({ snapshots: [SNAPSHOT] });
      render(<App />);
      await openSettings();

      fireEvent.click(screen.getByRole('button', { name: /^Restore$/ }));
      const dialog = await screen.findByRole('alertdialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(ids(mock.local.tabGroups)).toEqual([1, 2]);
      expect(mock.local.snapshots).toEqual([SNAPSHOT]);
    });

    it('shows an error and keeps the library when the snapshot cannot be written', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      setupChrome({ snapshots: [SNAPSHOT] });
      render(<App />);
      await openSettings();

      fireEvent.click(screen.getByRole('button', { name: /^Restore$/ }));
      const dialog = await screen.findByRole('alertdialog');
      mock.local.failWritesWith = 'QUOTA_BYTES quota exceeded';
      fireEvent.click(within(dialog).getByRole('button', { name: 'Replace with Snapshot' }));

      expect((await screen.findByRole('alert')).textContent).toContain('Failed to restore snapshot');
      expect(ids(mock.local.tabGroups)).toEqual([1, 2]);
      expect(consoleError).toHaveBeenCalled();
    });

    it('changes nothing when Clear All is cancelled', async () => {
      render(<App />);
      await openSettings();

      fireEvent.click(screen.getByRole('button', { name: /Clear All Saved Data/i }));
      const dialog = await screen.findByRole('alertdialog');
      within(dialog).getByText('Clear all saved data?');
      expect(dialog.textContent).toContain('all 2 active and 1 archived collections');
      expect(dialog.textContent).toMatch(/Preferences and themes are kept/i);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(ids(mock.local.tabGroups)).toEqual([1, 2]);
      expect(ids(mock.local.archivedGroups)).toEqual([3]);
      expect(mock.local.snapshots).toEqual([]);
    });

    it('clears all saved data on confirm, keeps preferences and snapshots the library first', async () => {
      setupChrome({ prefs: { cardDensity: 'compact' } });
      render(<App />);
      await openSettings();

      fireEvent.click(screen.getByRole('button', { name: /Clear All Saved Data/i }));
      const dialog = await screen.findByRole('alertdialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, Clear All Data' }));

      await screen.findByText('All saved tabs cleared. A snapshot was kept in Settings → Backups.');
      const data = mock.local.data;
      expect(data.tabGroups).toBeUndefined();
      expect(data.archivedGroups).toBeUndefined();
      expect(data.recentlyClosed).toBeUndefined();
      expect(data[PREFERENCES_STORAGE_KEY].cardDensity).toBe('compact');
      expect(mock.local.snapshots).toHaveLength(1);
      expect(ids(mock.local.snapshots[0].data.tabGroups ?? [])).toEqual([1, 2]);
      expect(ids(mock.local.snapshots[0].data.archivedGroups ?? [])).toEqual([3]);

      fireEvent.click(nav('Dashboard'));
      await screen.findByText('No Saved Tabs Yet');
    });
  });

  // ===========================================================================
  // Settings: export
  // ===========================================================================

  describe('settings: export', () => {
    let blobs: Blob[];
    let downloads: string[];
    let revokeObjectURL: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      blobs = [];
      downloads = [];
      const createObjectURL = vi.fn((blob: Blob) => {
        blobs.push(blob);
        return `blob:twotab/${blobs.length}`;
      });
      revokeObjectURL = vi.fn();
      class StubURL extends URL {
        static override createObjectURL = createObjectURL;
        static override revokeObjectURL = revokeObjectURL as unknown as (url: string) => void;
      }
      vi.stubGlobal('URL', StubURL);
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        downloads.push(this.download);
      });
    });

    it('downloads every export format with the right extension, type and content', async () => {
      render(<App />);
      await openSettings();

      fireEvent.click(screen.getByRole('button', { name: /Download JSON File/ }));
      await screen.findByText('Exported as JSON successfully!');
      expect(downloads[0]).toMatch(/^twotab-export-\d{4}-\d{2}-\d{2}\.json$/);
      expect(blobs[0].type).toBe('application/json');
      const json = JSON.parse(await blobs[0].text());
      expect(ids(json.tabGroups)).toEqual([1, 2]);
      expect(ids(json.archivedGroups)).toEqual([3]);
      expect(json._metadata.totalTabs).toBe(4);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:twotab/1');

      const formats = [
        { pill: 'Markdown (.md)', label: 'MARKDOWN', ext: 'md', type: 'text/markdown', contains: '- [Google Search](https://www.google.com)' },
        { pill: 'OneTab (.txt)', label: 'ONETAB', ext: 'txt', type: 'text/plain', contains: 'https://www.google.com | Google Search' },
        { pill: 'HTML Bookmarks', label: 'HTML', ext: 'html', type: 'text/html', contains: '<A HREF="https://www.google.com"' },
        { pill: 'CSV Spreadsheet', label: 'CSV', ext: 'csv', type: 'text/csv', contains: '"Active","Alpha Research Group","Google Search","https://www.google.com"' },
      ];
      for (const [i, fmt] of formats.entries()) {
        fireEvent.click(screen.getByText(fmt.pill));
        fireEvent.click(screen.getByRole('button', { name: new RegExp(`Download ${fmt.label} File`) }));
        await screen.findByText(`Exported as ${fmt.label} successfully!`);
        expect(downloads[i + 1].endsWith(`.${fmt.ext}`)).toBe(true);
        expect(blobs[i + 1].type).toBe(fmt.type);
        expect(await blobs[i + 1].text()).toContain(fmt.contains);
      }
      expect(downloads).toHaveLength(5);
    });

    it('copies the selected export to the clipboard', async () => {
      const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
      render(<App />);
      await openSettings();

      fireEvent.click(screen.getByText('OneTab (.txt)'));
      fireEvent.click(screen.getByRole('button', { name: /Copy to Clipboard/ }));

      await screen.findByText('Copied ONETAB export to clipboard!');
      expect(writeText).toHaveBeenCalledWith(
        'https://www.google.com | Google Search\nhttps://github.com/nickravesh/TwoTab | GitHub Repository\n\n' +
          'https://github.com/nickravesh/TwoTab?utm_source=twitter | GitHub Repository Copy\n\n' +
          'https://archive.org | Archive Reference'
      );
    });

    it('shows an error and downloads nothing when the export cannot be built', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      render(<App />);
      await openSettings();
      mock.chrome.storage.local.get = vi.fn(() => Promise.reject(new Error('IO error')));

      fireEvent.click(screen.getByRole('button', { name: /Download JSON File/ }));

      expect((await screen.findByRole('alert')).textContent).toContain('Could not export');
      expect(downloads).toHaveLength(0);
    });

    it('shows an error when the export cannot be copied', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Document is not focused'));
      Object.defineProperty(document, 'execCommand', { value: () => false, configurable: true });
      try {
        render(<App />);
        await openSettings();

        fireEvent.click(screen.getByRole('button', { name: /Copy to Clipboard/ }));

        expect((await screen.findByRole('alert')).textContent).toContain('Failed to copy JSON export');
      } finally {
        delete (document as unknown as Record<string, unknown>).execCommand;
      }
    });
  });

  // ===========================================================================
  // Settings: import
  // ===========================================================================

  describe('settings: import', () => {
    const fileInput = () => document.querySelector('input[type="file"]') as HTMLInputElement;
    const chooseFile = (name: string, content: string) =>
      fireEvent.change(fileInput(), { target: { files: [new File([content], name, { type: 'text/plain' })] } });
    const newGroups = () => mock.local.tabGroups.filter((g) => g.id !== 1 && g.id !== 2);

    it('imports a pasted OneTab list as a new group', async () => {
      render(<App />);
      await openSettings();

      fireEvent.change(screen.getByPlaceholderText(/Paste OneTab text export here/i), {
        target: { value: 'https://vitest.dev | Vitest Next Gen Testing\nhttps://wxt.dev | Next-Gen Framework' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Parse & Import/i }));

      await screen.findByText(/^Imported 2 tabs in 1 collection.*\(Merged\)$/);
      expect(ids(mock.local.tabGroups)).toEqual(expect.arrayContaining([1, 2]));
      expect(newGroups()).toHaveLength(1);
      expect(newGroups()[0].tabs).toEqual([
        { title: 'Vitest Next Gen Testing', url: 'https://vitest.dev' },
        { title: 'Next-Gen Framework', url: 'https://wxt.dev' },
      ]);
      expect((screen.getByPlaceholderText(/Paste OneTab text export here/i) as HTMLTextAreaElement).value).toBe('');
      expect(screen.queryByText(/not imported/)).toBeNull();
    });

    it('says which lines of a pasted list were left out, and shows them', async () => {
      render(<App />);
      await openSettings();

      fireEvent.change(screen.getByPlaceholderText(/Paste OneTab text export here/i), {
        target: { value: 'file:///Users/me/report.pdf | Report\nbuy milk\nhttps://wxt.dev | WXT' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Parse & Import/i }));

      const toast = await screen.findByRole('status');
      expect(toast.textContent).toContain('Imported 2 tabs in 1 collection');
      expect(toast.textContent).toContain('1 line was not imported');
      expect(newGroups()[0].tabs.map((t) => t.url)).toEqual(['file:///Users/me/report.pdf', 'https://wxt.dev']);

      fireEvent.click(within(toast).getByRole('button', { name: 'Show' }));
      const dialog = await screen.findByRole('dialog', { name: 'Lines not imported' });
      within(dialog).getByText('buy milk');
      // The notice stays in Settings after the toast is gone.
      expect(screen.getByText(/not imported last time/)).toBeTruthy();
    });

    it('asks for confirmation before a Replace import and snapshots the library first', async () => {
      render(<App />);
      await openSettings();

      fireEvent.click(screen.getByText('Replace All'));
      fireEvent.change(screen.getByPlaceholderText(/Paste OneTab text export here/i), {
        target: { value: 'https://only.example.com | Only' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Parse & Import/i }));

      const dialog = await screen.findByRole('alertdialog');
      expect(dialog.textContent).toMatch(/Replace your whole library/i);
      expect(mock.local.tabGroups).toHaveLength(2);

      fireEvent.click(within(dialog).getByRole('button', { name: /Replace Library/i }));

      await waitFor(() => expect(mock.local.tabGroups).toHaveLength(1));
      expect(mock.local.tabGroups[0].tabs).toEqual([{ title: 'Only', url: 'https://only.example.com' }]);
      expect(mock.local.snapshots).toHaveLength(1);
      expect(mock.local.snapshots[0].data.tabGroups).toHaveLength(2);
    });

    it('rejects a JSON paste that is not a TwoTab backup without touching data', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      render(<App />);
      await openSettings();

      fireEvent.change(screen.getByPlaceholderText(/Paste OneTab text export here/i), { target: { value: '{"hello": "world"}' } });
      fireEvent.click(screen.getByRole('button', { name: /Parse & Import/i }));

      expect((await screen.findByRole('alert')).textContent).toMatch(/not a TwoTab backup/i);
      expect(mock.local.tabGroups).toEqual([ALPHA, BETA]);
    });

    it('merges a JSON backup file into the library', async () => {
      render(<App />);
      await openSettings();

      const backup = {
        tabGroups: [{ id: 50, date: new Date(now - 5000).toISOString(), name: 'Imported JSON Group', tabs: [{ title: 'Vitest', url: 'https://vitest.dev' }] }],
        archivedGroups: [],
      };
      chooseFile('backup.json', JSON.stringify(backup));

      await screen.findByText('Added 1 collection (1 tab)');
      expect(ids(mock.local.tabGroups)).toEqual(expect.arrayContaining([1, 2]));
      expect(newGroups().map((g) => [g.name, g.tabs])).toEqual([['Imported JSON Group', [{ title: 'Vitest', url: 'https://vitest.dev' }]]]);
      expect(fileInput().value).toBe('');
    });

    it('imports a text file of URLs', async () => {
      render(<App />);
      await openSettings();

      chooseFile('list.txt', 'https://vitest.dev | Vitest\nhttps://wxt.dev | WXT');

      await screen.findByText(/^Imported 2 tabs in 1 collection.*\(Merged\)$/);
      expect(newGroups()[0].tabs).toEqual([
        { title: 'Vitest', url: 'https://vitest.dev' },
        { title: 'WXT', url: 'https://wxt.dev' },
      ]);
    });

    it('shows an error and keeps the library for a file without URLs', async () => {
      render(<App />);
      await openSettings();

      chooseFile('notes.txt', 'just some words, no links');

      expect((await screen.findByRole('alert')).textContent).toContain('No valid URLs found to import. Nothing was changed.');
      expect(mock.local.tabGroups).toEqual([ALPHA, BETA]);
    });

    it('asks before a Replace file import: Cancel keeps the library, confirm replaces it', async () => {
      render(<App />);
      await openSettings();
      fireEvent.click(screen.getByText('Replace All'));

      chooseFile('list.txt', 'https://only.example.com | Only');
      let dialog = await screen.findByRole('alertdialog');
      expect(dialog.textContent).toContain('list.txt');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(mock.local.tabGroups).toEqual([ALPHA, BETA]);

      chooseFile('list.txt', 'https://only.example.com | Only');
      dialog = await screen.findByRole('alertdialog');
      fireEvent.click(within(dialog).getByRole('button', { name: /Replace Library/i }));

      await screen.findByText(/^Imported 1 tab in 1 collection.*\(Replaced\)$/);
      expect(mock.local.tabGroups.flatMap((g) => g.tabs)).toEqual([{ title: 'Only', url: 'https://only.example.com' }]);
      expect(mock.local.archivedGroups).toEqual([]);
    });
  });

  // ===========================================================================
  // Intelligent Grouping
  // ===========================================================================

  describe('Search by meaning', () => {
    // Vectors with the shared component real embeddings have, so centring works as in the extension.
    const realistic = (prompt: string) => {
      const topic = /python|pandas|django|asyncio/i.test(prompt) ? 'python' : /recipe|pasta|sourdough|cake/i.test(prompt) ? 'recipes' : null;
      return topicEmbedding(prompt, topic, REFERENCE_MEAN_LATIN);
    };
    beforeEach(() => {
      setupChrome({ tabGroups: AI_GROUPS, archivedGroups: [], recentlyClosed: [] });
      ai.provider.generateEmbeddings.mockImplementation(async (prompts: string[]) => prompts.map(realistic));
    });
    const toggle = () => screen.getByRole('button', { name: 'Search by meaning' });
    const searchBox = () => screen.getByRole('textbox', { name: 'Search saved tabs' });
    const shownTitles = () => screen.queryAllByText(/Python|Recipe/).map((e) => e.textContent);

    it('asks before downloading the model, prepares the tabs, then finds related ones', async () => {
      ai.checkBrowserModelCache.mockResolvedValue(false);
      render(<App />);
      await groupCard('Morning Tabs');

      fireEvent.click(toggle());
      const consent = await screen.findByRole('dialog');
      within(consent).getByText('Enable search by meaning');
      expect(ai.provider.initialize).not.toHaveBeenCalled();
      fireEvent.click(within(consent).getByRole('button', { name: /Download/ }));

      // Every saved tab is analysed once.
      await waitFor(() => expect(ai.provider.generateEmbeddings).toHaveBeenCalledWith(expect.arrayContaining([expect.stringContaining('Pandas')]), expect.any(Function)));
      await waitFor(() => expect(toggle().getAttribute('aria-pressed')).toBe('true'));
      expect(mock.local.data[PREFERENCES_STORAGE_KEY].searchByMeaning).toBe(true);
      expect(searchBox().getAttribute('placeholder')).toBe('Search by words or meaning...');

      // "asyncio" is in one title only; the other Python tabs match by meaning.
      fireEvent.change(searchBox(), { target: { value: 'asyncio' } });
      await waitFor(() => expect(screen.getByText('Django Python Tutorial')).toBeDefined());
      // The matching word is marked, so the title is found as a whole link.
      screen.getByRole('link', { name: 'Python asyncio documentation' });
      expect(screen.queryByText('Easy Pasta Recipe')).toBeNull();
      expect(ai.provider.generateEmbeddings).toHaveBeenLastCalledWith(['Title: asyncio.']);
    });

    it('turns on without asking when the model is already downloaded, and off again', async () => {
      ai.checkBrowserModelCache.mockResolvedValue(true);
      render(<App />);
      await groupCard('Morning Tabs');

      fireEvent.click(toggle());
      await waitFor(() => expect(toggle().getAttribute('aria-pressed')).toBe('true'));
      expect(screen.queryByText('Enable search by meaning')).toBeNull();
      await waitFor(() => expect(ai.provider.generateEmbeddings).toHaveBeenCalled());

      fireEvent.change(searchBox(), { target: { value: 'asyncio' } });
      await waitFor(() => expect(screen.getByText('Django Python Tutorial')).toBeDefined());

      fireEvent.click(toggle());
      await waitFor(() => expect(toggle().getAttribute('aria-pressed')).toBe('false'));
      await waitFor(() => expect(screen.queryByText('Django Python Tutorial')).toBeNull());
      expect(shownTitles()).toEqual(['Python asyncio documentation']);
    });

    it('reports a failure to prepare and keeps word search working', async () => {
      ai.checkBrowserModelCache.mockResolvedValue(true);
      ai.provider.initialize.mockRejectedValue(new Error('Worker crashed'));
      render(<App />);
      await groupCard('Morning Tabs');
      fireEvent.click(toggle());

      const status = await screen.findByRole('status');
      await waitFor(() => expect(status.textContent).toContain('Search by meaning is unavailable: Worker crashed'));
      fireEvent.change(searchBox(), { target: { value: 'asyncio' } });
      await screen.findByRole('link', { name: 'Python asyncio documentation' });
      expect(screen.queryByText('Django Python Tutorial')).toBeNull();
    });
  });

  describe('Sort new tabs', () => {
    const SAVED_LATER: TabGroup = {
      id: 31,
      date: new Date(now - 60_000).toISOString(),
      name: 'Window Group',
      tabs: [
        { title: 'Python dataclasses guide', url: 'https://docs.python.org/3/library/dataclasses.html' },
        { title: 'Banana Cake Recipe', url: 'https://www.example-recipes.com/banana-cake' },
      ],
    };
    const NAMED: TabGroup[] = [
      { id: 21, date: new Date(now - 86_400_000).toISOString(), name: 'Python', tabs: PYTHON_TABS },
      { id: 22, date: new Date(now - 86_400_000).toISOString(), name: 'Recipes', tabs: RECIPE_TABS },
    ];
    const setup = (extra: Record<string, unknown> = {}, prefs = {}) => {
      setupChrome({
        tabGroups: [SAVED_LATER, ...NAMED],
        archivedGroups: [],
        prefs,
        extra: { [SORTED_THROUGH_KEY]: now - 3_600_000, ...extra },
      });
      ai.checkBrowserModelCache.mockResolvedValue(true);
    };
    const banner = () => screen.findByRole('region', { name: 'New tabs to sort' });

    it('offers to sort tabs saved since the last sort, and moves the ones the user keeps', async () => {
      setup();
      render(<App />);
      expect((await banner()).textContent).toContain('You saved 2 tabs since you last sorted.');

      fireEvent.click(screen.getByRole('button', { name: /Sort new tabs/ }));
      const dialog = (await screen.findByText('Sort new tabs', { selector: 'h2' })).closest('[role="dialog"]') as HTMLElement;
      within(dialog).getByRole('heading', { name: /Move to Python \(1 tab\)/ });
      within(dialog).getByRole('heading', { name: /Move to Recipes \(1 tab\)/ });
      expect(within(dialog).getByText('2 of 2 tabs selected')).toBeDefined();

      // Keep the recipe where it is.
      fireEvent.click(within(dialog).getByRole('checkbox', { name: /Banana Cake Recipe/ }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Move 1 tab' }));

      await screen.findByText('Moved 1 tab into 1 collection.');
      const groups = mock.local.tabGroups;
      expect(groups.find((g) => g.id === 21)!.tabs.map((t) => t.title)).toContain('Python dataclasses guide');
      expect(groups.find((g) => g.id === 31)!.tabs.map((t) => t.title)).toEqual(['Banana Cake Recipe']);
      expect(mock.local.snapshots).toHaveLength(1);
      // Sorted: the prompt is gone until the next save.
      await waitFor(() => expect(screen.queryByRole('region', { name: 'New tabs to sort' })).toBeNull());
      expect(mock.local.data[SORTED_THROUGH_KEY]).toBeGreaterThan(now - 1000);

      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await screen.findByText('Tabs are back where they were.');
      expect(mock.local.tabGroups.find((g) => g.id === 31)!.tabs).toHaveLength(2);
    });

    it('"Not now" hides the prompt until the next save', async () => {
      setup();
      render(<App />);
      await banner();
      fireEvent.click(screen.getByRole('button', { name: /Not now/ }));
      await waitFor(() => expect(screen.queryByRole('region', { name: 'New tabs to sort' })).toBeNull());
      expect(mock.local.data[SORTED_THROUGH_KEY]).toBeGreaterThan(now - 1000);
      expect(ai.provider.generateEmbeddings).not.toHaveBeenCalled();
    });

    it('can be turned off in place once the user has said "Not now" before', async () => {
      setup();
      const first = render(<App />);
      await banner();
      expect(screen.queryByRole('button', { name: "Don't offer again" })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /Not now/ }));
      await waitFor(() => expect(mock.local.data[SORT_OFFER_DECLINED_KEY]).toBe(true));
      first.unmount();

      setup({ [SORT_OFFER_DECLINED_KEY]: true });
      render(<App />);
      await banner();
      fireEvent.click(screen.getByRole('button', { name: "Don't offer again" }));
      await screen.findByText(/You can turn it back on in Settings → On-device AI/);
      await waitFor(() => expect(screen.queryByRole('region', { name: 'New tabs to sort' })).toBeNull());
      expect((mock.local.data[PREFERENCES_STORAGE_KEY] as UserPreferences).offerToSortNewTabs).toBe(false);
    });

    it('stays quiet without the downloaded model, when turned off, or the first time', async () => {
      setup();
      ai.checkBrowserModelCache.mockResolvedValue(false);
      const first = render(<App />);
      await groupCard('Python');
      expect(screen.queryByRole('region', { name: 'New tabs to sort' })).toBeNull();
      first.unmount();

      setup({}, { offerToSortNewTabs: false });
      const second = render(<App />);
      await groupCard('Python');
      expect(screen.queryByRole('region', { name: 'New tabs to sort' })).toBeNull();
      second.unmount();

      // No marker yet: everything saved so far counts as sorted.
      setup({ [SORTED_THROUGH_KEY]: undefined });
      render(<App />);
      await groupCard('Python');
      await waitFor(() => expect(mock.local.data[SORTED_THROUGH_KEY]).toBeGreaterThan(now - 1000));
      expect(screen.queryByRole('region', { name: 'New tabs to sort' })).toBeNull();
    });
  });

  describe('Intelligent Grouping', () => {
    beforeEach(() => {
      setupChrome({ tabGroups: AI_GROUPS, archivedGroups: [], recentlyClosed: [] });
    });

    /** The "Choose collections" step; returns the dialog. */
    const openScope = async () => {
      fireEvent.click(await screen.findByRole('button', { name: /Group Intelligently/ }));
      const dialog = await screen.findByRole('dialog');
      within(dialog).getByText('Choose collections to organize');
      return dialog;
    };
    /** Confirms the scope dialog, first ticking every collection when `all`. */
    const confirmScope = async (all = true) => {
      const dialog = (await screen.findByText('Choose collections to organize')).closest('[role="dialog"]') as HTMLElement;
      if (all) {
        for (const box of within(dialog).getAllByRole('checkbox') as HTMLInputElement[]) {
          if (!box.checked) fireEvent.click(box);
        }
      }
      fireEvent.click(within(dialog).getByRole('button', { name: /Organize/ }));
    };
    // AI_GROUPS are named collections, so they are ticked here explicitly.
    const startGrouping = async () => {
      await openScope();
      await confirmScope();
    };
    const applyButton = () => screen.findByRole('button', { name: /^Apply Grouping/ });

    it('applies the proposed groups and undoes them', async () => {
      render(<App />);
      await groupCard('Morning Tabs');

      await startGrouping();
      const apply = await applyButton();
      expect(apply.textContent).toContain('Apply Grouping (2 groups)');
      expect(ai.provider.generateEmbeddings).toHaveBeenCalledTimes(1);
      expect(mock.local.data[SCAN_CACHE_STORAGE_KEY]).toMatchObject({ version: SCAN_CACHE_VERSION, targetGroupIds: [11, 12] });

      fireEvent.click(apply);

      await screen.findByText('Intelligent grouping applied.');
      const groups = mock.local.tabGroups;
      expect(groups.some((g) => g.id === 11 || g.id === 12)).toBe(false);
      expect(urls(groups)).toEqual(urls(AI_GROUPS));
      const tabSets = groups.map((g) => g.tabs.map((t) => t.url).sort());
      expect(tabSets).toEqual(
        expect.arrayContaining([PYTHON_TABS.map((t) => t.url).sort(), RECIPE_TABS.map((t) => t.url).sort()])
      );
      expect(mock.local.data[SCAN_CACHE_STORAGE_KEY]).toBeUndefined();
      expect(mock.local.snapshots).toHaveLength(1);
      await waitFor(() => expect(screen.queryByText('Morning Tabs')).toBeNull());

      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

      await screen.findByText('Grouping undone. Your previous collections are back.');
      expect(mock.local.tabGroups).toEqual(AI_GROUPS);
      await groupCard('Morning Tabs');
      await groupCard('Evening Tabs');
    });

    it('Re-scan reuses the stored analysis: unchanged tabs do not load the model again', async () => {
      render(<App />);
      await groupCard('Morning Tabs');
      await startGrouping();
      await applyButton();
      expect(ai.provider.initialize).toHaveBeenCalledTimes(1);
      expect(ai.provider.generateEmbeddings).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: /Re-scan/ }));
      await waitFor(() => expect(screen.queryByRole('button', { name: /^Apply Grouping/ })).toBeNull());
      await applyButton();
      expect(ai.provider.initialize).toHaveBeenCalledTimes(1);
      expect(ai.provider.generateEmbeddings).toHaveBeenCalledTimes(1);
    });

    it('Remove model also removes the stored analysis', async () => {
      render(<App />);
      await groupCard('Morning Tabs');
      await startGrouping();
      await applyButton();
      expect(await countStoredEmbeddings()).toBe(6);
      fireEvent.click(screen.getByRole('button', { name: /^Cancel$/ }));

      ai.checkBrowserModelCache.mockResolvedValue(true);
      ai.deleteCachedModel.mockResolvedValue(3);
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
      fireEvent.click(await screen.findByRole('button', { name: /Remove Model/ }));

      await screen.findByText(/Local AI model and its stored analysis removed/);
      expect(await countStoredEmbeddings()).toBe(0);
    });

    it('asks for consent before the first download and runs after Download & Enable', async () => {
      ai.provider.isModelCached.mockResolvedValue(false);
      render(<App />);
      await groupCard('Morning Tabs');

      await startGrouping();
      const consent = await screen.findByRole('dialog');
      within(consent).getByText('Enable Intelligent Tab Grouping');
      within(consent).getByText(/~23 MB One-Time Download/i);
      expect(ai.provider.initialize).not.toHaveBeenCalled();

      fireEvent.click(within(consent).getByRole('button', { name: /Download & Enable/ }));

      await applyButton();
      expect(ai.provider.initialize).toHaveBeenCalledTimes(1);
      expect(ai.provider.generateEmbeddings).toHaveBeenCalledTimes(1);
    });

    it('runs nothing when consent is declined', async () => {
      ai.provider.isModelCached.mockResolvedValue(false);
      render(<App />);
      await groupCard('Morning Tabs');

      await startGrouping();
      const consent = await screen.findByRole('dialog');
      fireEvent.click(within(consent).getByRole('button', { name: 'Cancel' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(ai.provider.initialize).not.toHaveBeenCalled();
      expect(ai.provider.generateEmbeddings).not.toHaveBeenCalled();
      expect(mock.local.tabGroups).toEqual(AI_GROUPS);
    });

    it('shows the error stage and changes nothing when embedding fails', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      ai.provider.generateEmbeddings.mockRejectedValue(new Error('The embedding worker crashed'));
      render(<App />);
      await groupCard('Morning Tabs');

      await startGrouping();

      const dialog = await screen.findByRole('dialog');
      await within(dialog).findByText('That did not work');
      within(dialog).getByText('The embedding worker crashed');
      expect(consoleError).toHaveBeenCalledWith('[TwoTab AI] Grouping pipeline failed:', expect.any(Error));
      expect(mock.local.tabGroups).toEqual(AI_GROUPS);
      expect(mock.local.data[SCAN_CACHE_STORAGE_KEY]).toBeUndefined();

      // The footer button (the dialog also has an icon-only "Close" in its corner)
      const footerClose = within(dialog).getAllByRole('button', { name: 'Close' }).find((b) => b.textContent === 'Close');
      expect(footerClose).toBeInstanceOf(HTMLElement);
      fireEvent.click(footerClose as HTMLElement);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect((screen.getByRole('button', { name: /Group Intelligently/ }) as HTMLButtonElement).disabled).toBe(false);
    });

    it('says so in plain words when the model cannot be downloaded, and Try Again starts over', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      ai.provider.isModelCached.mockResolvedValue(false);
      ai.provider.initialize.mockRejectedValueOnce(new TypeError('Failed to fetch model_quantized.onnx'));
      render(<App />);
      await groupCard('Morning Tabs');
      await startGrouping();
      fireEvent.click(await screen.findByRole('button', { name: /Download & Enable/ }));

      const dialog = await screen.findByRole('dialog', { name: 'That did not work' });
      expect(dialog.textContent).toContain("Couldn't download the AI model (~23 MB). Check your connection and try again. Nothing was changed.");
      expect(dialog.textContent).not.toContain('onnx');

      fireEvent.click(within(dialog).getByRole('button', { name: 'Try Again' }));
      await applyButton();
      expect(ai.provider.initialize).toHaveBeenCalledTimes(2);
    });

    it('refuses to apply when the library changed after the scan and offers a re-scan', async () => {
      render(<App />);
      await groupCard('Morning Tabs');

      await startGrouping();
      const apply = await applyButton();

      // Another context adds a tab to a scanned group
      const changed: TabGroup[] = [
        AI_GROUPS[0],
        { ...AI_GROUPS[1], tabs: [...AI_GROUPS[1].tabs, { title: 'Pasta Carbonara Recipe', url: 'https://www.seriouseats.com/carbonara-recipe' }] },
      ];
      await act(async () => {
        await mock.local.set({ tabGroups: changed });
      });

      fireEvent.click(apply);

      expect((await screen.findByRole('alert')).textContent).toContain(LIBRARY_CHANGED_ERROR);
      await waitFor(() => expect(screen.queryByRole('button', { name: /^Apply Grouping/ })).toBeNull());
      expect(mock.local.tabGroups).toEqual(changed);
      expect(mock.local.snapshots).toEqual([]);

      // Re-scan starts again from "Choose collections".
      fireEvent.click(screen.getByRole('button', { name: 'Re-scan' }));
      await confirmScope();

      await applyButton();
      expect(ai.provider.generateEmbeddings).toHaveBeenCalledTimes(2);
      // The 6 tabs analysed in the first scan are reused; only the new one is analysed.
      expect(ai.provider.generateEmbeddings.mock.calls[1][0]).toHaveLength(1);
      expect(ai.provider.generateEmbeddings.mock.calls[1][0][0]).toContain('Carbonara');
    });

    it('needs at least two saved tabs', async () => {
      setupChrome({
        tabGroups: [{ id: 21, date: new Date().toISOString(), name: 'Lonely', tabs: [PYTHON_TABS[0]] }],
        archivedGroups: [],
      });
      render(<App />);
      await groupCard('Lonely');

      const dialog = await openScope();
      fireEvent.click(within(dialog).getByRole('checkbox', { name: /Lonely/ }));

      within(dialog).getByText('Select collections with at least 2 tabs in total.');
      expect((within(dialog).getByRole('button', { name: /Organize/ }) as HTMLButtonElement).disabled).toBe(true);
      expect(ai.provider.isModelCached).not.toHaveBeenCalled();
      expect(ai.provider.generateEmbeddings).not.toHaveBeenCalled();
    });

    it('opens a cached scan without consent or a new analysis', async () => {
      ai.provider.isModelCached.mockResolvedValue(false);
      const allTabs = AI_GROUPS.flatMap((g) => g.tabs);
      const clusters: ClusterGroup[] = [
        { id: 'c-python', name: 'Cached Python Docs', color: 'blue', tabs: PYTHON_TABS, coherenceScore: 0.9 },
        { id: 'c-recipes', name: 'Cached Recipes', color: 'orange', tabs: RECIPE_TABS, coherenceScore: 0.9 },
      ];
      setupChrome({
        tabGroups: AI_GROUPS,
        archivedGroups: [],
        extra: {
          [SCAN_CACHE_STORAGE_KEY]: {
            version: SCAN_CACHE_VERSION,
            timestamp: Date.now() - 60_000,
            tabsFingerprint: computeTabsFingerprint(allTabs),
            clusters,
            ungroupedTabs: [],
            serializedItems: allTabs.map((tab) => ({ tab, embedding: Array.from(embed(tab.title)) })),
            targetGroupIds: [11, 12],
          },
        },
      });
      render(<App />);
      await groupCard('Morning Tabs');

      await startGrouping();

      await applyButton();
      expect(screen.getAllByText('Cached Python Docs').length).toBeGreaterThan(0);
      expect(screen.queryByText('Enable Intelligent Tab Grouping')).toBeNull();
      expect(ai.provider.isModelCached).not.toHaveBeenCalled();
      expect(ai.provider.generateEmbeddings).not.toHaveBeenCalled();
    });

    it('cancels during analysis without opening a preview or writing anything', async () => {
      let finishEmbedding: ((vectors: Float32Array[]) => void) | undefined;
      let prompts: string[] = [];
      ai.provider.generateEmbeddings.mockImplementation(
        (texts: string[]) =>
          new Promise<Float32Array[]>((resolve) => {
            prompts = texts;
            finishEmbedding = resolve;
          })
      );
      render(<App />);
      await groupCard('Morning Tabs');

      await startGrouping();
      const dialog = await screen.findByRole('dialog');
      await within(dialog).findByText('Reading Your Tabs...');
      // The modal hides the page from the accessibility tree, hence `hidden: true`
      const groupButton = screen.getByRole('button', { name: /Group Intelligently/, hidden: true }) as HTMLButtonElement;
      expect(groupButton.getAttribute('aria-disabled')).toBe('true');
      expect(groupButton.getAttribute('aria-busy')).toBe('true');

      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(ai.provider.terminate).toHaveBeenCalledTimes(1);

      expect(finishEmbedding).toBeTypeOf('function');
      await act(async () => finishEmbedding!(prompts.map(embed)));

      await waitFor(() => expect(screen.getByRole('button', { name: /Group Intelligently/ }).getAttribute('aria-disabled')).toBe('false'));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(mock.local.data[SCAN_CACHE_STORAGE_KEY]).toBeUndefined();
      expect(mock.local.tabGroups).toEqual(AI_GROUPS);
    });

    it('offers only unnamed collections by default and leaves named ones untouched', async () => {
      const trip: TabGroup = {
        id: 31,
        date: new Date(now - 5000).toISOString(),
        name: 'Trip Planning',
        color: 'red',
        tabs: [
          { title: 'Lisbon hotel shortlist', url: 'https://hotels.example/lisbon' },
          { title: 'Flights to Lisbon', url: 'https://flights.example/lis' },
        ],
      };
      // A group needs three tabs on one topic: three Python and three recipe tabs.
      const windowGroup: TabGroup = {
        id: 32,
        date: new Date(now - 9000).toISOString(),
        name: 'Window Group',
        tabs: [...PYTHON_TABS, ...RECIPE_TABS, { title: 'Local weather forecast', url: 'https://weather.example/today' }],
      };
      setupChrome({ tabGroups: [trip, windowGroup], archivedGroups: [] });
      render(<App />);
      await groupCard('Trip Planning');

      const dialog = await openScope();
      expect((within(dialog).getByRole('checkbox', { name: /& 5 more|Python/ }) as HTMLInputElement).checked).toBe(true);
      expect((within(dialog).getByRole('checkbox', { name: /Trip Planning/ }) as HTMLInputElement).checked).toBe(false);
      within(dialog).getByText('7 tabs from 1 collection');
      await confirmScope(false);

      const apply = await applyButton();
      // Only the Window Group was analysed.
      expect(ai.provider.generateEmbeddings.mock.calls[0][0]).toHaveLength(7);
      fireEvent.click(apply);
      await screen.findByText('Intelligent grouping applied.');

      const stored = mock.local.tabGroups;
      // The named collection is exactly as it was.
      expect(stored.find((g) => g.id === 31)).toEqual(trip);
      // The tab that fit no group stays in its collection, which keeps its id and date.
      expect(stored.find((g) => g.id === 32)).toEqual({ ...windowGroup, tabs: [windowGroup.tabs[6]] });
      // New groups keep the date of the collection their tabs came from.
      const created = stored.filter((g) => g.id !== 31 && g.id !== 32);
      expect(created.map((g) => g.tabs.length).sort()).toEqual([3, 3]);
      for (const g of created) expect(g.date).toBe(windowGroup.date);
      expect(urls(stored).sort()).toEqual(urls([trip, windowGroup]).sort());
    });

    it('closes the preview without changes when Cancel is clicked', async () => {
      render(<App />);
      await groupCard('Morning Tabs');

      await startGrouping();
      await applyButton();
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mock.local.tabGroups).toEqual(AI_GROUPS);
      expect(mock.local.snapshots).toEqual([]);
    });

    it('removes the downloaded AI model from Settings', async () => {
      ai.checkBrowserModelCache.mockResolvedValue(true);
      ai.deleteCachedModel.mockResolvedValue(3);
      setupChrome({ tabGroups: AI_GROUPS, archivedGroups: [], extra: { [SCAN_CACHE_STORAGE_KEY]: { version: 1 } } });
      render(<App />);
      await openSettings();

      await screen.findByText('Downloaded (~23 MB). Used by Intelligent Grouping, sorting new tabs and search by meaning.');
      ai.checkBrowserModelCache.mockResolvedValue(false);
      fireEvent.click(screen.getByRole('button', { name: /Remove Model/ }));

      await screen.findByText('Local AI model and its stored analysis removed. The model is downloaded again only if you use an AI feature and agree.');
      expect(ai.provider.terminate).toHaveBeenCalled();
      expect(ai.deleteCachedModel).toHaveBeenCalledTimes(1);
      expect(mock.local.data[SCAN_CACHE_STORAGE_KEY]).toBeUndefined();
      await screen.findByText('Not downloaded. It is fetched from Hugging Face only after you agree.');
      expect(screen.queryByRole('button', { name: /Remove Model/ })).toBeNull();
    });

    it('reports when the AI model cannot be removed', async () => {
      ai.checkBrowserModelCache.mockResolvedValue(true);
      ai.deleteCachedModel.mockRejectedValue(new Error('SecurityError'));
      render(<App />);
      await openSettings();

      fireEvent.click(await screen.findByRole('button', { name: /Remove Model/ }));

      expect((await screen.findByRole('alert')).textContent).toContain('Could not remove the AI model: SecurityError');
    });
  });
});
