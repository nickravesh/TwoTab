import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as renderUi, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { ToastProvider } from '@/components/Toaster';
import { LinkHealthTool } from './LinkHealthTool';
import { type TabGroup } from '@/lib/storage';
import {
  LINK_HEALTH_CACHE_KEY,
  LINK_HEALTH_SCAN_STATE_KEY,
  type LinkHealthResult,
  type LinkHealthScanState,
} from '@/lib/linkHealth';
import { installChromeMock, type ChromeMock } from '../../../tests/helpers/chromeMock';

type SendMessage = (msg: any, cb?: (res: any) => void) => void;

const OK = 'https://example.com/ok';
const OLD = 'https://example.com/old-path';
const DEAD = 'https://example.com/dead-link';

function result(url: string, extra: Partial<LinkHealthResult>): LinkHealthResult {
  return { url, status: 'healthy', statusCode: 200, checkedAt: new Date().toISOString(), ...extra } as LinkHealthResult;
}

function scanState(extra: Partial<LinkHealthScanState> = {}): LinkHealthScanState {
  return {
    total: 3,
    checked: 3,
    healthy: 1,
    redirected: 1,
    protected: 0,
    broken: 1,
    unreachable: 0,
    isScanning: false,
    isPaused: false,
    isWaitingForNetwork: false,
    velocity: 0,
    lastUpdated: new Date().toISOString(),
    ...extra,
  } as LinkHealthScanState;
}

/** Tools report through the dashboard's toast host. */
const render = (ui: React.ReactElement) => renderUi(ui, { wrapper: ToastProvider });

describe('<LinkHealthTool /> Power Tool Component Suite', () => {
  const mockTabGroups: TabGroup[] = [
    {
      id: 101,
      name: 'Docs & Tools',
      color: 'blue',
      date: new Date().toISOString(),
      tabs: [
        { title: 'Healthy Website', url: OK },
        { title: 'Old Redirect Link', url: OLD },
        { title: 'Broken 404 Page', url: DEAD },
      ],
    },
  ];

  const cachedResults = (): Record<string, LinkHealthResult> => ({
    [OK]: result(OK, {}),
    [OLD]: result(OLD, { status: 'redirected', statusCode: 301, finalUrl: 'https://example.com/new-path' }),
    [DEAD]: result(DEAD, { status: 'broken', statusCode: 404, error: 'Not Found' }),
  });

  let mock: ChromeMock;
  let sendMessage: ReturnType<typeof vi.fn<SendMessage>>;

  /** Answers background messages the way the service worker does. */
  const defaultResponder: SendMessage = (msg, cb) => {
    if (msg.action === 'startLinkHealthScan') cb?.({ status: 'started', total: 3 });
    else if (msg.action === 'pauseLinkHealthScan') cb?.({ status: 'paused', state: { isPaused: true } });
    else if (msg.action === 'resumeLinkHealthScan') cb?.({ status: 'resumed', state: { isPaused: false } });
    else cb?.({ status: 'stopped' });
  };

  function setup(local: Record<string, unknown> = {}) {
    mock = installChromeMock({
      local: {
        [LINK_HEALTH_CACHE_KEY]: cachedResults(),
        [LINK_HEALTH_SCAN_STATE_KEY]: scanState(),
        twotab_user_preferences: { linkHealthOnlineConfirmed: true },
        ...local,
      },
    });
    sendMessage = vi.fn<SendMessage>(defaultResponder);
    mock.chrome.runtime.sendMessage = sendMessage;
    mock.chrome.tabs = { create: vi.fn() };
  }

  /** Every message action sent to the background, in order. */
  const sentActions = () => sendMessage.mock.calls.map(([msg]) => msg);

  beforeEach(() => {
    setup();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads the stored cache on mount and displays the results', async () => {
    render(<LinkHealthTool tabGroups={mockTabGroups} />);

    expect(screen.getByRole('heading', { name: 'Link Health' })).toBeTruthy();
    expect(await screen.findByText(OK)).toBeTruthy();
    expect(screen.getByText(OLD)).toBeTruthy();
    expect(screen.getByText(DEAD)).toBeTruthy();
    expect(screen.getByText('Scan complete: 1 broken, 1 moved of 3 links')).toBeTruthy();
    // Everything is checked: no button that would do nothing.
    expect(screen.queryByRole('button', { name: /Scan Library|Remaining/ })).toBeNull();
    screen.getByRole('button', { name: 'Re-scan All' });
  });

  it('ignores expired cache entries and offers a first scan', async () => {
    setup({
      [LINK_HEALTH_CACHE_KEY]: { [OK]: result(OK, { checkedAt: new Date(0).toISOString() }) },
      [LINK_HEALTH_SCAN_STATE_KEY]: scanState({ total: 0, checked: 0 }),
    });
    render(<LinkHealthTool tabGroups={mockTabGroups} />);

    expect(await screen.findByText('No links checked yet')).toBeTruthy();
    expect(screen.getByText('Ready to check 3 links')).toBeTruthy();
    expect(screen.queryByText(OK)).toBeNull();
  });

  it('filters evaluated links by status tab', async () => {
    render(<LinkHealthTool tabGroups={mockTabGroups} />);
    await screen.findByText(DEAD);

    fireEvent.click(screen.getByRole('button', { name: /^Broken/ }));
    expect(screen.getByText(DEAD)).toBeTruthy();
    expect(screen.queryByText(OK)).toBeNull();
    expect(screen.queryByText(OLD)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^Redirects/ }));
    expect(screen.getByText(OLD)).toBeTruthy();
    expect(screen.queryByText(DEAD)).toBeNull();
  });

  it('filters links using the search input', async () => {
    render(<LinkHealthTool tabGroups={mockTabGroups} />);
    await screen.findByText(OK);

    fireEvent.change(screen.getByPlaceholderText(/Search by title/i), { target: { value: 'dead-link' } });

    expect(screen.getByText(DEAD)).toBeTruthy();
    expect(screen.queryByText(OK)).toBeNull();
  });

  it('offers a single scan button before the first scan', async () => {
    setup({ [LINK_HEALTH_CACHE_KEY]: {}, [LINK_HEALTH_SCAN_STATE_KEY]: scanState({ total: 0, checked: 0 }) });
    render(<LinkHealthTool tabGroups={mockTabGroups} />);

    await screen.findByRole('button', { name: 'Scan Library (3)' });
    expect(screen.getAllByRole('button', { name: /scan/i })).toHaveLength(1);
    screen.getByText('Click "Scan Library" above to check your 3 links.');
  });

  it('starts a background scan and switches the UI to the scanning state', async () => {
    setup({ [LINK_HEALTH_CACHE_KEY]: {}, [LINK_HEALTH_SCAN_STATE_KEY]: scanState({ total: 0, checked: 0 }) });
    render(<LinkHealthTool tabGroups={mockTabGroups} />);

    const scanBtn = await screen.findByRole('button', { name: 'Scan Library (3)' });
    fireEvent.click(scanBtn);

    await waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith({ action: 'startLinkHealthScan', forceRefresh: false }, expect.any(Function))
    );
    expect(screen.getByText('Checking 0 of 3 links (0%)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Scan Library/i })).toBeNull();
    // With no results yet there is nothing to re-scan, so only one scan button was ever shown.
    expect(screen.queryByRole('button', { name: /Re-scan All/i })).toBeNull();
  });

  it('explains once that a scan goes online, and contacts nothing until the user agrees', async () => {
    setup({ [LINK_HEALTH_CACHE_KEY]: {}, [LINK_HEALTH_SCAN_STATE_KEY]: scanState({ total: 0, checked: 0 }), twotab_user_preferences: {} });
    render(<LinkHealthTool tabGroups={mockTabGroups} />);
    const scan = await screen.findByRole('button', { name: 'Scan Library (3)' });

    fireEvent.click(scan);
    const dialog = await screen.findByRole('dialog', { name: 'Contact your saved websites?' });
    expect(dialog.textContent).toContain('google.com');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(sendMessage).not.toHaveBeenCalled();

    fireEvent.click(scan);
    fireEvent.click(await screen.findByRole('button', { name: 'Start Scan' }));
    expect(sentActions()).toEqual([{ action: 'startLinkHealthScan', forceRefresh: false }]);
    await waitFor(() => expect(mock.local.data.twotab_user_preferences.linkHealthOnlineConfirmed).toBe(true));
  });

  it('shows the offline banner and retries from it', async () => {
    sendMessage.mockImplementation((msg, cb) => {
      if (msg.action === 'startLinkHealthScan') cb?.({ status: 'offline', message: 'No internet connection detected' });
    });

    render(<LinkHealthTool tabGroups={mockTabGroups} />);

    fireEvent.click(await screen.findByRole('button', { name: /Re-scan All/i }));

    expect(await screen.findByText('No internet connection detected')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();

    sendMessage.mockImplementation(defaultResponder);
    fireEvent.click(screen.getByRole('button', { name: /Retry Connection/i }));

    expect(screen.queryByText('No internet connection detected')).toBeNull();
    expect(sentActions()).toEqual([
      { action: 'startLinkHealthScan', forceRefresh: true },
      { action: 'startLinkHealthScan', forceRefresh: false },
    ]);
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
  });

  it('logs and stays idle when the background cannot be reached (lastError)', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    sendMessage.mockImplementation((_msg, cb) => {
      mock.chrome.runtime.lastError = { message: 'Could not establish connection.' };
      try {
        cb?.(undefined);
      } finally {
        mock.chrome.runtime.lastError = undefined;
      }
    });

    render(<LinkHealthTool tabGroups={mockTabGroups} />);
    fireEvent.click(await screen.findByRole('button', { name: /Re-scan All/i }));

    expect((await screen.findByRole('alert')).textContent).toContain('Could not start the scan');
    expect(warnSpy).toHaveBeenCalledWith(
      '[TwoTab LinkHealth] Start scan message failed:',
      'Could not establish connection.'
    );
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    expect(screen.getByText('Scan complete: 1 broken, 1 moved of 3 links')).toBeTruthy();
  });

  it('updates live progress and results from runtime progress messages', async () => {
    setup({ [LINK_HEALTH_CACHE_KEY]: { [OK]: result(OK, {}) } });
    render(<LinkHealthTool tabGroups={mockTabGroups} />);
    await screen.findByText('Healthy Website');
    screen.getByText('1 of 3 links checked');
    screen.getByRole('button', { name: 'Check 2 Remaining' });
    expect(mock.onMessage.listeners).toHaveLength(1);

    act(() => {
      mock.onMessage.emit({
        action: 'linkHealthProgress',
        progress: { total: 10, checked: 5, isScanning: true, isPaused: false },
        currentResult: result(DEAD, { status: 'unreachable', statusCode: undefined }),
      });
    });

    expect(screen.getByText('Checking 5 of 10 links (50%)')).toBeTruthy();
    expect(screen.getByText('Broken 404 Page')).toBeTruthy();
    // Existing results are kept when only the current result arrives
    expect(screen.getByText('Healthy Website')).toBeTruthy();
  });

  it('a linkHealthCompleted message replaces the results and ends scanning', async () => {
    setup({ [LINK_HEALTH_SCAN_STATE_KEY]: scanState({ isScanning: true, checked: 1 }) });
    render(<LinkHealthTool tabGroups={mockTabGroups} />);

    expect(await screen.findByRole('button', { name: 'Stop' })).toBeTruthy();

    act(() => {
      mock.onMessage.emit({
        action: 'linkHealthCompleted',
        progress: { total: 3, checked: 3, isScanning: true },
        results: { [OK]: result(OK, {}) },
      });
    });

    expect(screen.getByText(OK)).toBeTruthy();
    expect(screen.queryByText(DEAD)).toBeNull();
    expect(screen.queryByText(OLD)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    expect(screen.getByText('1 of 3 links checked')).toBeTruthy();
    expect((screen.getByRole('button', { name: /Re-scan All/i }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('refreshes results and progress when storage changes', async () => {
    render(<LinkHealthTool tabGroups={mockTabGroups} />);
    await screen.findByText(DEAD);

    await act(async () => {
      await mock.local.set({
        [LINK_HEALTH_CACHE_KEY]: { [DEAD]: result(DEAD, { status: 'broken', statusCode: 410 }) },
        [LINK_HEALTH_SCAN_STATE_KEY]: scanState({ isScanning: true, total: 4, checked: 2 }),
      });
    });

    expect(screen.queryByText(OK)).toBeNull();
    expect(screen.getByText(DEAD)).toBeTruthy();
    expect(screen.getByText('410')).toBeTruthy();
    expect(screen.getByText('Checking 2 of 4 links (50%)')).toBeTruthy();

    // Changes to the session area are ignored
    await act(async () => {
      await mock.session.set({ [LINK_HEALTH_CACHE_KEY]: {} });
    });
    expect(screen.getByText(DEAD)).toBeTruthy();
  });

  it('Pause, Resume and Stop send the right actions and update the UI', async () => {
    setup({ [LINK_HEALTH_SCAN_STATE_KEY]: scanState({ isScanning: true }) });
    render(<LinkHealthTool tabGroups={mockTabGroups} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Pause' }));
    expect(sentActions().at(-1)).toEqual({ action: 'pauseLinkHealthScan' });
    expect(screen.getByText('Scan paused at 3 of 3 links (100%)')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(sentActions().at(-1)).toEqual({ action: 'resumeLinkHealthScan' });
    expect(screen.getByText('Checking 3 of 3 links (100%)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(sentActions().at(-1)).toEqual({ action: 'stopLinkHealthScan' });
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    expect(screen.getByRole('button', { name: /Re-scan All/i })).toBeTruthy();
  });

  it('Pause follows the state the background reports back', async () => {
    setup({ [LINK_HEALTH_SCAN_STATE_KEY]: scanState({ isScanning: true }) });
    // The background refuses to pause (e.g. the scan just finished a batch)
    sendMessage.mockImplementation((_msg, cb) => cb?.({ state: { isPaused: false } }));
    render(<LinkHealthTool tabGroups={mockTabGroups} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Pause' }));

    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
    expect(screen.queryByText(/Scan paused/)).toBeNull();
  });

  describe('redirects', () => {
    const MOVED = 'https://news.com/article';
    const SOLD = 'https://expired-blog.com/post#comments';
    const groups: TabGroup[] = [
      { id: 1, name: 'Reading', date: '2026-01-01T00:00:00.000Z', tabs: [{ title: 'Old doc', url: `${OLD}#install` }, { title: 'Article', url: MOVED }] },
      { id: 2, name: 'Blogs', date: '2026-01-02T00:00:00.000Z', tabs: [{ title: 'A post', url: SOLD }] },
    ];
    const redirect = (url: string, finalUrl: string) => result(url, { status: 'redirected', statusCode: 200, finalUrl });

    beforeEach(() => {
      setup({
        tabGroups: groups,
        [LINK_HEALTH_CACHE_KEY]: {
          [`${OLD}#install`]: redirect(`${OLD}#install`, 'https://example.com/new-path'),
          [MOVED]: redirect(MOVED, 'https://news.com/'),
          [SOLD]: redirect(SOLD, 'https://domains-for-sale.com/expired-blog.com'),
        },
      });
    });

    it('lists every old and new address, and starts with doubtful ones unticked', async () => {
      render(<LinkHealthTool tabGroups={groups} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Review 3 Redirects' }));

      const dialog = screen.getByRole('dialog', { name: 'Review redirects' });
      within(dialog).getByText('https://example.com/new-path#install'); // the anchor is kept
      within(dialog).getByText('Leads to a different site');
      within(dialog).getByText('Leads to the homepage: the page itself may be gone');
      expect((within(dialog).getAllByRole('checkbox') as HTMLInputElement[]).map((c) => c.checked)).toEqual([true, false, false]);
      within(dialog).getByText('1 of 3 links selected');
    });

    it('updates only the ticked links, and Undo brings the old addresses back', async () => {
      const onDataMutated = vi.fn();
      render(<LinkHealthTool tabGroups={groups} onDataMutated={onDataMutated} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Review 3 Redirects' }));
      fireEvent.click(screen.getByRole('button', { name: 'Update 1 Link' }));

      const toast = await screen.findByRole('status');
      expect(toast.textContent).toContain('Updated 1 address in 1 collection');
      expect(mock.local.tabGroups.flatMap((g) => g.tabs.map((t) => t.url))).toEqual(['https://example.com/new-path#install', MOVED, SOLD]);
      expect(onDataMutated).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

      fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
      await screen.findByText('The old addresses are back');
      expect(mock.local.tabGroups).toEqual(groups);
    });

    it('updates one link from its row', async () => {
      render(<LinkHealthTool tabGroups={groups} />);
      await screen.findByText(MOVED);
      fireEvent.click(screen.getAllByRole('button', { name: /^Update$/ })[1]);
      await waitFor(() => expect(mock.local.tabGroups[0].tabs[1].url).toBe('https://news.com/'));
    });

    it('reports a failed update as an error and changes nothing', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      render(<LinkHealthTool tabGroups={groups} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Review 3 Redirects' }));
      mock.local.failWritesWith = 'disk full';
      fireEvent.click(screen.getByRole('button', { name: 'Update 1 Link' }));

      expect((await screen.findByRole('alert')).textContent).toContain('Could not update the addresses');
      expect(mock.local.tabGroups).toEqual(groups);
    });
  });

  describe('broken links', () => {
    const PRIVATE = 'https://github.com/me/private/issues/7';
    const groups: TabGroup[] = [
      { id: 1, name: 'Work', date: '2026-01-01T00:00:00.000Z', tabs: [{ title: 'Broken page', url: DEAD }, { title: 'My private issue', url: PRIVATE }] },
      { id: 2, name: 'Trip', date: '2026-01-02T00:00:00.000Z', tabs: [{ title: 'Broken page', url: DEAD }] },
    ];
    const broken = (url: string) => result(url, { status: 'broken', statusCode: 404, error: 'Page not found' });

    beforeEach(() => {
      setup({ tabGroups: groups, archivedGroups: [], [LINK_HEALTH_CACHE_KEY]: { [DEAD]: broken(DEAD), [PRIVATE]: broken(PRIVATE) } });
    });
    const openReview = async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Review 2 Broken Links' }));
      return screen.getByRole('dialog', { name: 'Review broken links' });
    };

    it('shows each tab by its title, with its collections', async () => {
      render(<LinkHealthTool tabGroups={groups} />);
      expect((await screen.findByRole('link', { name: 'Broken page' })).getAttribute('href')).toBe(DEAD);
      screen.getByText(/In Work, Trip/);
    });

    it('leaves pages that may only need a sign-in unticked, and deletes only the ticked ones', async () => {
      render(<LinkHealthTool tabGroups={groups} />);
      const dialog = await openReview();
      within(dialog).getByText(/May only need a sign-in/);
      expect((within(dialog).getAllByRole('checkbox') as HTMLInputElement[]).map((c) => c.checked)).toEqual([true, false]);

      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 1' }));
      const toast = await screen.findByRole('status');
      expect(toast.textContent).toContain('Removed 2 tabs from 2 collections');
      expect(mock.local.tabGroups).toEqual([{ ...groups[0], tabs: [groups[0].tabs[1]] }]);

      fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
      await screen.findByText('Restored 2 tabs');
      expect(mock.local.tabGroups).toEqual(groups);
    });

    it('moves the ticked links to the Archive, and Undo moves them back', async () => {
      render(<LinkHealthTool tabGroups={groups} />);
      const dialog = await openReview();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Move 1 to Archive' }));

      const toast = await screen.findByRole('status');
      expect(toast.textContent).toContain('to a new collection in your Archive');
      expect(mock.local.archivedGroups[0].tabs.map((t) => t.url)).toEqual([DEAD, DEAD]);

      fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
      await screen.findByText('The links are back in their collections');
      expect(mock.local.tabGroups).toEqual(groups);
      expect(mock.local.archivedGroups).toEqual([]);
    });

    it('removes one link from its row', async () => {
      render(<LinkHealthTool tabGroups={groups} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Remove My private issue' }));
      await screen.findByText('Removed 1 tab from 1 collection');
      expect(mock.local.tabGroups[0].tabs).toEqual([groups[0].tabs[0]]);
      expect(sendMessage).not.toHaveBeenCalled(); // no new scan as a side effect
    });

    it('shows an error when the change cannot be saved', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      render(<LinkHealthTool tabGroups={groups} />);
      const dialog = await openReview();
      mock.local.failWritesWith = 'Storage write failed';
      fireEvent.click(within(dialog).getByRole('button', { name: 'Move 1 to Archive' }));

      expect((await screen.findByRole('alert')).textContent).toContain('Could not move the links');
      expect(mock.local.tabGroups).toEqual(groups);
    });
  });

  it('drops results of links that are no longer saved', async () => {
    const without = [{ ...mockTabGroups[0], tabs: mockTabGroups[0].tabs.filter((t) => t.url !== DEAD) }];
    render(<LinkHealthTool tabGroups={without} />);
    await screen.findByText('Scan complete: 1 moved of 2 links');
    expect(screen.queryByText(DEAD)).toBeNull();
  });

  it('says so when nothing is wrong, and offers no scan for an empty library', async () => {
    const healthy = [{ ...mockTabGroups[0], tabs: [mockTabGroups[0].tabs[0]] }];
    const { rerender } = render(<LinkHealthTool tabGroups={healthy} />);
    await screen.findByText('No problems found in 1 link');

    rerender(<LinkHealthTool tabGroups={[]} />);
    await screen.findByText('There are no web links to check yet');
    expect(screen.queryByRole('button', { name: /Scan/ })).toBeNull();
  });

  it('opens the Wayback Machine for a broken link', async () => {
    render(<LinkHealthTool tabGroups={mockTabGroups} />);

    fireEvent.click(await screen.findByRole('button', { name: /Wayback/i }));

    expect(mock.chrome.tabs.create).toHaveBeenCalledWith({ url: `https://web.archive.org/web/*/${DEAD}` });
  });

  it('Re-scan All starts a forced scan and keeps current results visible and cached', async () => {
    render(<LinkHealthTool tabGroups={mockTabGroups} />);
    await screen.findByText(OK);
    const cachedBefore = mock.local.data[LINK_HEALTH_CACHE_KEY];

    fireEvent.click(screen.getByRole('button', { name: /Re-scan All/i }));

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith({ action: 'startLinkHealthScan', forceRefresh: true }, expect.any(Function));
    });
    expect(mock.local.data[LINK_HEALTH_CACHE_KEY]).toEqual(cachedBefore);
    expect(screen.getByText(OK)).toBeTruthy();
  });

  it('removes its listeners on unmount', async () => {
    const { unmount } = render(<LinkHealthTool tabGroups={mockTabGroups} />);
    await screen.findByText(OK);
    expect(mock.onMessage.listeners).toHaveLength(1);
    expect(mock.onChanged.listeners).toHaveLength(1);

    unmount();

    expect(mock.onMessage.listeners).toHaveLength(0);
    expect(mock.onChanged.listeners).toHaveLength(0);
  });
});
