import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { emptyReport, type SaveReport } from '@/lib/saveReport';
import App from './App';
import { NOTICE_MAX_AGE_MS } from '@/lib/notices';
import { DEFAULT_USER_PREFERENCES, PREFERENCES_STORAGE_KEY, type TabGroup, type UserPreferences } from '@/lib/storage';
import { installChromeMock, type ChromeMock } from '../../../tests/helpers/chromeMock';

// =============================================================================
// Fixtures & chrome mock
// =============================================================================

const savedReport = (count: number): SaveReport => ({ ...emptyReport(), status: 'success', count, collections: 1 });
type SaveResponse = SaveReport | { status: 'error'; message?: string } | undefined;

const RESEARCH: TabGroup = {
  id: 101,
  date: new Date(Date.now() - 60_000).toISOString(),
  name: 'Research Paper Tabs',
  color: 'blue',
  tabs: [
    { title: 'arXiv Quantum Computing', url: 'https://arxiv.org/abs/2101.00001' },
    { title: 'Nature Physics Journal', url: 'https://nature.com/articles/physics' },
    { title: 'Science Magazine', url: 'https://science.org/journal' },
  ],
};

const SOCIAL: TabGroup = {
  id: 102,
  date: new Date(Date.now() - 120_000).toISOString(),
  name: 'Social Media Feed',
  color: 'purple',
  tabs: [{ title: 'GitHub TwoTab Repo', url: 'https://github.com/nickravesh/TwoTab' }],
};

const DASHBOARD_URL = 'chrome-extension://test-extension-id/tabs.html';

let mock: ChromeMock;

/** Installs the shared storage mock plus the tab/window APIs the popup uses. */
function setupChrome(options: { tabGroups?: TabGroup[]; prefs?: Partial<UserPreferences> } = {}) {
  mock = installChromeMock({
    local: {
      [PREFERENCES_STORAGE_KEY]: { ...DEFAULT_USER_PREFERENCES, ...options.prefs },
      _backupSnapshots: [],
      _schemaVersion: 1,
      tabGroups: options.tabGroups ?? [RESEARCH, SOCIAL],
    },
  });
  mock.chrome.tabs = {
    query: vi.fn(() => Promise.resolve([])),
    create: vi.fn(() => Promise.resolve({ id: 999 })),
    remove: vi.fn(() => Promise.resolve()),
    group: vi.fn(() => Promise.resolve(100)),
  };
  mock.chrome.windows = {
    create: vi.fn(() => Promise.resolve({ id: 1, tabs: [{ id: 1 }] })),
  };
  mock.chrome.tabGroups = { update: vi.fn(() => Promise.resolve()) };
  respondToSaves({ saveActiveTab: savedReport(1), saveTabs: savedReport(3), saveAllWindows: savedReport(8) });
  return mock;
}

/** Makes the background worker answer each save action with the given response. */
function respondToSaves(responses: Partial<Record<string, SaveResponse>>) {
  mock.chrome.runtime.sendMessage = vi.fn((msg: { action: string }, cb: (res: SaveResponse) => void) => {
    cb(responses[msg.action]);
  });
}

const stashCard = async (name: string) => {
  const card = (await screen.findByText(name)).closest('.card-interactive');
  expect(card).toBeInstanceOf(HTMLElement);
  return card as HTMLElement;
};

describe('<PopupApp />', () => {
  beforeEach(() => {
    setupChrome();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ===========================================================================
  // Rendering
  // ===========================================================================

  it('renders header, quick actions and the recent stashes', async () => {
    render(<App />);

    screen.getByText('TwoTab');
    screen.getByTitle('Open Full Dashboard in new tab');
    screen.getByRole('button', { name: /Save Tab/i });
    screen.getByRole('button', { name: /Save Window/i });

    await screen.findByText('Recent Collections');
    expect(await screen.findByText('2 collections')).toBeTruthy();
    const research = await stashCard('Research Paper Tabs');
    within(research).getByText('3 tabs');
    within(research).getByText('arXiv Quantum Computing');
    within(research).getByText('+1 more tab');
    within(await stashCard('Social Media Feed')).getByText('1 tab');
  });

  it('renders the empty state when there are no stashes', async () => {
    setupChrome({ tabGroups: [] });
    render(<App />);

    await screen.findByText('No saved collections yet');
    screen.getByText(/saves the tabs of this window and closes them/i);
    expect(screen.queryByText(/^\d+ stash(es)?$/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Import from OneTab…' }));
    await waitFor(() => expect(mock.chrome.tabs.create).toHaveBeenCalledWith({ url: `${DASHBOARD_URL}#import` }));
  });

  it('says so when everything is archived', async () => {
    setupChrome({ tabGroups: [] });
    mock.local.seed({ archivedGroups: [RESEARCH] });
    render(<App />);
    await screen.findByText('Everything is in the Archive');
    screen.getByText(/Your 1 archived collection is in the dashboard/);
  });

  it('shows a read error as an error, never as an empty library', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const get = mock.chrome.storage.local.get;
    mock.chrome.storage.local.get = vi.fn(() => Promise.reject(new Error('IO error')));
    render(<App />);
    expect(screen.queryByText('No saved collections yet')).toBeNull(); // nor while loading
    expect((await screen.findByRole('alert')).textContent).toContain('They are not deleted');
    expect(screen.queryByText('No saved collections yet')).toBeNull();

    mock.chrome.storage.local.get = get;
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    await stashCard('Research Paper Tabs');
  });

  // ===========================================================================
  // Saving through the background worker
  // ===========================================================================

  it('saves the active tab through the background worker', async () => {
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /Save Tab/i }));

    await screen.findByText('Saved 1 tab');
    expect(mock.chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'saveActiveTab' }, expect.any(Function));
    // The popup does not write storage or close tabs itself
    expect(mock.chrome.tabs.remove).not.toHaveBeenCalled();
    expect(mock.local.tabGroups).toHaveLength(2);
  });

  it('shows the background reason when the active tab cannot be saved', async () => {
    respondToSaves({ saveActiveTab: { ...emptyReport(), pinned: 1, browserPages: 2 } });
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /Save Tab/i }));

    await screen.findByText("Nothing was saved: 1 pinned and 2 browser pages can't be saved.");
  });

  it('shows the error message the background reports', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    respondToSaves({ saveActiveTab: { status: 'error', message: 'Storage write failed' } });
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /Save Tab/i }));

    await screen.findByText('Could not save: Storage write failed');
  });

  it('shows the chrome.runtime.lastError message when the worker cannot be reached', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mock.chrome.runtime.sendMessage = vi.fn((_msg: unknown, cb: (res: unknown) => void) => {
      mock.chrome.runtime.lastError = { message: 'Could not establish connection. Receiving end does not exist.' };
      try {
        cb(undefined);
      } finally {
        mock.chrome.runtime.lastError = undefined;
      }
    });
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /Save Tab/i }));

    await screen.findByText('Could not save: Could not establish connection. Receiving end does not exist.');
    expect(consoleError).toHaveBeenCalled();
  });

  it('falls back to a generic error when the worker sends no response', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    respondToSaves({ saveTabs: undefined });
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /Save Window/i }));

    await screen.findByText('Could not save: TwoTab did not answer. Try again.');
  });

  it('disables every save control while a save is in flight', async () => {
    let finish: ((res: SaveResponse) => void) | undefined;
    mock.chrome.runtime.sendMessage = vi.fn((_msg: unknown, cb: (res: SaveResponse) => void) => {
      finish = cb;
    });
    render(<App />);
    await screen.findByText('Research Paper Tabs');

    const saveTab = screen.getByRole('button', { name: /Save Tab/i }) as HTMLButtonElement;
    fireEvent.click(saveTab);

    const saveWindow = screen.getByRole('button', { name: /Saving\.\.\./i }) as HTMLButtonElement;
    const dropdown = saveWindow.nextElementSibling as HTMLButtonElement;
    expect(saveTab.disabled).toBe(true);
    expect(saveWindow.disabled).toBe(true);
    expect(dropdown.disabled).toBe(true);
    expect(finish).toBeTypeOf('function');

    await act(async () => finish!(savedReport(1)));

    await screen.findByText('Saved 1 tab');
    expect(saveTab.disabled).toBe(false);
    expect((screen.getByRole('button', { name: /Save Window/i }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('saves the current window and shows the stash the worker stored', async () => {
    const saved: TabGroup = {
      id: 103,
      date: new Date().toISOString(),
      name: 'Fresh Window',
      tabs: [
        { title: 'Vite', url: 'https://vite.dev/guide' },
        { title: 'Tailwind', url: 'https://tailwindcss.com' },
      ],
    };
    mock.chrome.runtime.sendMessage = vi.fn((_msg: unknown, cb: (res: SaveResponse) => void) => {
      // The background worker writes the new group, then answers.
      mock.local.seed({ tabGroups: [saved, RESEARCH, SOCIAL] });
      cb(savedReport(2));
    });
    render(<App />);
    await screen.findByText('2 collections');

    fireEvent.click(screen.getByRole('button', { name: /Save Window/i }));

    await screen.findByText('Saved 2 tabs');
    expect(mock.chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'saveTabs' }, expect.any(Function));
    await screen.findByText('Fresh Window');
    screen.getByText('3 collections');
  });

  it('uses singular wording when one tab was saved', async () => {
    respondToSaves({ saveTabs: savedReport(1) });
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /Save Window/i }));

    await screen.findByText('Saved 1 tab');
  });

  it('shows the reason when the window has no eligible tabs', async () => {
    respondToSaves({ saveTabs: { ...emptyReport(), pinned: 1, browserPages: 2 } });
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /Save Window/i }));

    await screen.findByText("Nothing was saved: 1 pinned and 2 browser pages can't be saved.");
  });

  it('saves all windows from the split-button menu', async () => {
    render(<App />);

    const trigger = screen.getByRole('button', { name: /Save Window/i }).nextElementSibling as HTMLElement;
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByText('Save All Windows'));

    await screen.findByText('Saved 8 tabs');
    expect(mock.chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'saveAllWindows' }, expect.any(Function));
  });

  it('shows no shortcut hints while keyboard shortcuts are off (the default)', async () => {
    const getAll = vi.fn((cb: (commands: chrome.commands.Command[]) => void) =>
      cb([{ name: 'save-window', shortcut: 'Alt+Shift+W' }])
    );
    mock.chrome.commands = { getAll };
    render(<App />);
    await screen.findByText('Research Paper Tabs');

    const trigger = screen.getByRole('button', { name: /Save Window/i }).nextElementSibling as HTMLElement;
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });

    const saveWindowItem = (await screen.findByText('Save Current Window')).closest('[role="menuitem"]') as HTMLElement;
    expect(saveWindowItem.querySelector('kbd')).toBeNull();
    expect(screen.queryByText('Alt+Shift+W')).toBeNull();
    expect(getAll).not.toHaveBeenCalled();
  });

  it('shows the keyboard shortcuts Chrome reports in the save menu once they are turned on', async () => {
    setupChrome({ prefs: { keyboardShortcutsEnabled: true } });
    mock.chrome.commands = {
      getAll: vi.fn((cb: (commands: chrome.commands.Command[]) => void) =>
        cb([
          { name: 'save-window', shortcut: 'Alt+Shift+W' },
          { name: 'save-all-windows', shortcut: '' },
          { name: '_execute_action', shortcut: 'Alt+Shift+T' },
        ])
      ),
    };
    render(<App />);
    await screen.findByText('Research Paper Tabs');

    const trigger = screen.getByRole('button', { name: /Save Window/i }).nextElementSibling as HTMLElement;
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });

    const saveWindowItem = (await within(await screen.findByRole('menu')).findByText('Alt+Shift+W')).closest('[role="menuitem"]') as HTMLElement;
    const saveAllItem = screen.getByText('Save All Windows').closest('[role="menuitem"]') as HTMLElement;
    expect(within(saveWindowItem).getByText('Alt+Shift+W').tagName).toBe('KBD');
    // An unbound command shows no hint instead of a key that does nothing
    expect(saveAllItem.querySelector('kbd')).toBeNull();
  });

  // ===========================================================================
  // Restore
  // ===========================================================================

  it('hands the restore to the background, once, and shows its result', async () => {
    let answer!: (response: unknown) => void;
    mock.chrome.runtime.sendMessage = vi.fn((_msg: unknown, cb: (res: unknown) => void) => (answer = cb));
    render(<App />);

    const button = within(await stashCard('Research Paper Tabs')).getByRole('button', { name: /Restore/i }) as HTMLButtonElement;
    fireEvent.click(button);
    fireEvent.click(button); // a double click restores once
    expect(mock.chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
    expect(mock.chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'restoreGroup', groupId: 101 }, expect.any(Function));
    expect(button.textContent).toContain('Restoring…');
    expect(button.disabled).toBe(true);
    // The popup opens nothing itself: Chrome closes it when the window appears.
    expect(mock.chrome.windows.create).not.toHaveBeenCalled();

    answer({ status: 'success', result: { count: 3, skipped: 0, groupsCount: 1, removed: false } });
    await screen.findByText('Restored 3 tabs');
    expect(button.disabled).toBe(false);
  });

  it('asks before opening a very large collection', async () => {
    const huge = { ...RESEARCH, tabs: Array.from({ length: 150 }, (_, i) => ({ title: `T${i}`, url: `https://site.com/${i}` })) };
    setupChrome({ tabGroups: [huge] });
    render(<App />);
    fireEvent.click(within(await stashCard('Research Paper Tabs')).getByRole('button', { name: /Restore/i }));

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Open 150 tabs?');
    expect(mock.chrome.runtime.sendMessage).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open 150 Tabs' }));
    expect(mock.chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'restoreGroup', groupId: 101 }, expect.any(Function));
  });

  it('reloads the list when the restore took the collection out', async () => {
    mock.chrome.runtime.sendMessage = vi.fn((_msg: unknown, cb: (res: unknown) => void) => {
      mock.local.seed({ tabGroups: [RESEARCH] });
      cb({ status: 'success', result: { count: 1, skipped: 0, groupsCount: 1, removed: true } });
    });
    render(<App />);
    fireEvent.click(within(await stashCard('Social Media Feed')).getByRole('button', { name: /Restore/i }));

    await waitFor(() => expect(screen.queryByText('Social Media Feed')).toBeNull());
    screen.getByText('1 collection');
  });

  it('shows why a restore failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mock.chrome.runtime.sendMessage = vi.fn((_msg: unknown, cb: (res: unknown) => void) => cb({ status: 'error', message: 'Window limit reached' }));
    render(<App />);
    fireEvent.click(within(await stashCard('Social Media Feed')).getByRole('button', { name: /Restore/i }));

    expect((await screen.findByRole('alert')).textContent).toContain('Could not restore: Window limit reached');
    screen.getByText('Social Media Feed');
  });

  it('shows the result left while it was closed, once', async () => {
    mock.session.seed({ twotab_notice: { text: "Restored 4 tabs. 1 browser page can't be reopened", type: 'success', at: Date.now() } });
    const { unmount } = render(<App />);
    const notice = await screen.findByText(/1 browser page can't be reopened/);
    fireEvent.click(within(notice.parentElement!).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/1 browser page/)).toBeNull();
    unmount();

    render(<App />);
    await stashCard('Research Paper Tabs');
    expect(screen.queryByText(/1 browser page/)).toBeNull();
  });

  it('does not show an old result', async () => {
    mock.session.seed({ twotab_notice: { text: 'Saved 4 tabs', type: 'success', at: Date.now() - NOTICE_MAX_AGE_MS } });
    render(<App />);
    await stashCard('Research Paper Tabs');
    expect(screen.queryByText('Saved 4 tabs')).toBeNull();
  });

  // ===========================================================================
  // Delete
  // ===========================================================================

  it('deletes a stash after confirming in the dialog', async () => {
    render(<App />);

    fireEvent.click(within(await stashCard('Research Paper Tabs')).getByRole('button', { name: /Delete/i }));

    const dialog = await screen.findByRole('dialog');
    within(dialog).getByText('Delete Collection');
    expect(dialog.textContent).toContain('"Research Paper Tabs"');

    fireEvent.click(within(dialog).getByRole('button', { name: /^Delete$/i }));

    await waitFor(() => expect(screen.queryByText('Research Paper Tabs')).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mock.local.tabGroups.map((g) => g.id)).toEqual([102]);
  });

  it('keeps the stash when deletion is cancelled', async () => {
    render(<App />);

    fireEvent.click(within(await stashCard('Social Media Feed')).getByRole('button', { name: /Delete/i }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Cancel/i }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    screen.getByText('Social Media Feed');
    expect(mock.local.tabGroups.map((g) => g.id)).toEqual([101, 102]);
  });

  it('keeps the stash and shows an error when the deletion cannot be written', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<App />);

    fireEvent.click(within(await stashCard('Research Paper Tabs')).getByRole('button', { name: /Delete/i }));
    const dialog = await screen.findByRole('dialog');
    mock.local.failWritesWith = 'QUOTA_BYTES quota exceeded';
    fireEvent.click(within(dialog).getByRole('button', { name: /^Delete$/i }));

    await waitFor(() => expect(consoleError).toHaveBeenCalledWith('Error deleting group:', expect.any(Error)));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await screen.findByRole('alert')).textContent).toContain('Could not delete: Storage write failed');
    expect(mock.local.tabGroups.map((g) => g.id)).toEqual([101, 102]);
    screen.getByText('Research Paper Tabs');
  });

  // ===========================================================================
  // Navigation
  // ===========================================================================

  it.each([
    ['the header button', () => screen.getByTitle('Open Full Dashboard in new tab')],
    ['the footer link', () => screen.getByRole('button', { name: /View All Saved Tabs in Dashboard/i })],
  ])('opens the dashboard from %s', async (_name, button) => {
    render(<App />);
    fireEvent.click(button());
    await waitFor(() => expect(mock.chrome.tabs.create).toHaveBeenCalledWith({ url: DASHBOARD_URL }));
  });

  it('switches to the dashboard when it is already open', async () => {
    mock.chrome.tabs.query = vi.fn(async () => [{ id: 7, windowId: 3, url: DASHBOARD_URL }]);
    mock.chrome.tabs.update = vi.fn(async () => ({}));
    mock.chrome.windows.update = vi.fn(async () => ({}));
    render(<App />);
    fireEvent.click(screen.getByTitle('Open Full Dashboard in new tab'));

    await waitFor(() => expect(mock.chrome.windows.update).toHaveBeenCalledWith(3, { focused: true }));
    expect(mock.chrome.tabs.update).toHaveBeenCalledWith(7, { active: true });
    expect(mock.chrome.tabs.create).not.toHaveBeenCalled();
  });
});
