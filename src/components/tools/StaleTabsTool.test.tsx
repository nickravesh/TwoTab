import { describe, it, expect, vi, afterEach } from 'vitest';
import { render as renderUi, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { ToastProvider } from '@/components/Toaster';
import { StaleTabsTool } from './StaleTabsTool';
import { type TabGroup } from '@/lib/storage';
import * as staleTabsLib from '@/lib/staleTabs';
import * as storageLib from '@/lib/storage';
import { installChromeMock } from '../../../tests/helpers/chromeMock';

const DAY = 24 * 60 * 60 * 1000;
const GROUP_NAMES = ['Old Summer Vacation', 'Legacy Project Spec', 'Fresh Daily Tabs'];

/** Names of the rendered collection cards, in DOM order. */
function collectionOrder(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>('span[title]'))
    .filter((el) => GROUP_NAMES.includes(el.getAttribute('title') ?? '') && el.textContent === el.getAttribute('title'))
    .map((el) => el.textContent ?? '');
}

/** The card for a collection name. */
function collectionCard(name: string): HTMLElement {
  const nameEl = Array.from(document.querySelectorAll<HTMLElement>(`span[title="${name}"]`)).find(
    (el) => el.textContent === name
  );
  let el: HTMLElement | null = nameEl ?? null;
  while (el && !within(el).queryByTitle('Permanently delete collection (Safety backup taken)')) el = el.parentElement;
  if (!el?.parentElement) throw new Error(`No card for ${name}`);
  return el.parentElement;
}

/** Tools report through the dashboard's toast host. */
const render = (ui: React.ReactElement) => renderUi(ui, { wrapper: ToastProvider });

describe('<StaleTabsTool /> Power Tool Component Suite', () => {
  const oneHundredDaysAgo = new Date(Date.now() - 100 * DAY).toISOString();
  const twoHundredDaysAgo = new Date(Date.now() - 200 * DAY).toISOString();
  const fiveDaysAgo = new Date(Date.now() - 5 * DAY).toISOString();

  const mockTabGroups: TabGroup[] = [
    {
      id: 101,
      name: 'Old Summer Vacation',
      color: 'orange',
      date: oneHundredDaysAgo,
      tabs: [{ title: 'Airbnb Booking', url: 'https://airbnb.com/rooms/1' }],
    },
    {
      id: 102,
      name: 'Legacy Project Spec',
      color: 'purple',
      date: twoHundredDaysAgo,
      tabs: [
        { title: 'Project Spec RFC', url: 'https://docs.google.com/document/d/1' },
        { title: 'Legacy Architecture', url: 'https://github.com/org/repo' },
      ],
    },
    {
      id: 103,
      name: 'Fresh Daily Tabs',
      color: 'blue',
      date: fiveDaysAgo,
      tabs: [{ title: 'Daily News', url: 'https://news.ycombinator.com' }],
    },
  ];

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders up-to-date empty state when all tabs are newer than horizon', () => {
    const recentGroups: TabGroup[] = [
      {
        id: 201,
        name: 'Recent Work',
        color: 'blue',
        date: new Date().toISOString(),
        tabs: [{ title: 'Current Task', url: 'https://linear.app' }],
      },
    ];

    render(<StaleTabsTool tabGroups={recentGroups} />);

    expect(screen.getByText('Your Workspace is Up to Date!')).toBeTruthy();
    expect(screen.getByText(/You have no collections older than 3 months/i)).toBeTruthy();
  });

  it('renders impact preview and stale collections matching 3 months horizon', () => {
    render(<StaleTabsTool tabGroups={mockTabGroups} />);

    expect(screen.getByRole('heading', { name: 'Stale Tabs' })).toBeTruthy();
    expect(collectionOrder()).toEqual(['Legacy Project Spec', 'Old Summer Vacation']);
    // 5-day old group should NOT appear under 90-day horizon
    expect(screen.queryByText(/Fresh Daily Tabs/i)).toBeNull();
  });

  it('the before/after preview follows the selection', () => {
    render(<StaleTabsTool tabGroups={mockTabGroups} />);
    const preview = () => screen.getByText('After').parentElement!.textContent;
    expect(preview()).toBe('After1 collection');
    screen.getByText('2 selected collections');

    fireEvent.click(screen.getByRole('checkbox', { name: /Old Summer Vacation/ }));
    expect(preview()).toBe('After2 collections');
    screen.getByText('1 selected collection');

    fireEvent.click(screen.getByRole('checkbox', { name: /Legacy Project Spec/ }));
    expect(preview()).toBe('After3 collections');
    screen.getByText('Select collections below to move them to the Archive.');
  });

  it('switches time horizon filter to 1 Month and 6 Months', () => {
    render(<StaleTabsTool tabGroups={mockTabGroups} />);

    fireEvent.click(screen.getByRole('button', { name: /6 Months ago/i }));
    expect(collectionOrder()).toEqual(['Legacy Project Spec']);

    fireEvent.click(screen.getByRole('button', { name: /1 Month ago/i }));
    expect(collectionOrder()).toEqual(['Legacy Project Spec', 'Old Summer Vacation']);
  });

  it('searches stale collections by name or tab url', () => {
    render(<StaleTabsTool tabGroups={mockTabGroups} />);

    const searchInput = screen.getByPlaceholderText('Search older collections...');
    fireEvent.change(searchInput, { target: { value: 'Vacation' } });
    expect(collectionOrder()).toEqual(['Old Summer Vacation']);

    fireEvent.change(searchInput, { target: { value: 'github.com/org' } });
    expect(collectionOrder()).toEqual(['Legacy Project Spec']);

    fireEvent.change(searchInput, { target: { value: 'NonexistentSearch' } });
    expect(screen.getByText(/No collections match "NonexistentSearch"/i)).toBeTruthy();
  });

  it('reorders collections with the sort selector', () => {
    render(<StaleTabsTool tabGroups={mockTabGroups} />);

    const sortSelect = screen.getByDisplayValue('Oldest First') as HTMLSelectElement;
    expect(collectionOrder()).toEqual(['Legacy Project Spec', 'Old Summer Vacation']);

    fireEvent.change(sortSelect, { target: { value: 'newest' } });
    expect(collectionOrder()).toEqual(['Old Summer Vacation', 'Legacy Project Spec']);

    fireEvent.change(sortSelect, { target: { value: 'most_tabs' } });
    expect(collectionOrder()).toEqual(['Legacy Project Spec', 'Old Summer Vacation']);

    fireEvent.change(sortSelect, { target: { value: 'fewest_tabs' } });
    expect(collectionOrder()).toEqual(['Old Summer Vacation', 'Legacy Project Spec']);
  });

  it('toggles selection of individual groups and select/deselect all', () => {
    render(<StaleTabsTool tabGroups={mockTabGroups} />);

    const selectAllCheckbox = screen.getByLabelText(/Deselect All/i);
    fireEvent.click(selectAllCheckbox);

    expect((screen.getByRole('button', { name: /Move 0 to Archive/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('0 of 2 selected (0 tabs)')).toBeTruthy();

    fireEvent.click(screen.getByLabelText(/Select All \(2\)/i));
    expect((screen.getByRole('button', { name: /Move 2 to Archive/i }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText('2 of 2 selected (3 tabs)')).toBeTruthy();
  });

  it('expands and collapses every collection to show its tabs', () => {
    render(<StaleTabsTool tabGroups={mockTabGroups} />);

    expect(screen.queryByText('Airbnb Booking')).toBeNull();
    expect(screen.queryAllByTitle('Remove tab')).toHaveLength(0);

    fireEvent.click(screen.getByTitle('Expand All'));
    expect(screen.getByText('Airbnb Booking')).toBeTruthy();
    expect(screen.getByText('Project Spec RFC')).toBeTruthy();
    expect(screen.getAllByTitle('Remove tab')).toHaveLength(3);

    fireEvent.click(screen.getByTitle('Collapse All'));
    expect(screen.queryByText('Airbnb Booking')).toBeNull();
  });

  it('executes batch move to archive flow with confirmation modal', async () => {
    const onDataMutated = vi.fn();
    const archiveSpy = vi.spyOn(staleTabsLib, 'archiveStaleGroups').mockResolvedValue({
      count: 2,
      tabsArchived: 3,
    });

    render(<StaleTabsTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(screen.getByRole('button', { name: /Move 2 to Archive/i }));
    expect(screen.getByText(/Move 2 Collections to Archive\?/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Confirm & Move to Archive/i }));

    await waitFor(() => expect(onDataMutated).toHaveBeenCalledTimes(1));
    expect(archiveSpy).toHaveBeenCalledWith([102, 101]);
    expect((await screen.findByRole('status')).textContent).toContain('Moved 2 collections (3 tabs) to the Archive');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('archives only the collections still selected after "Keep Active"', async () => {
    const archiveSpy = vi.spyOn(staleTabsLib, 'archiveStaleGroups').mockResolvedValue({ count: 1, tabsArchived: 2 });

    render(<StaleTabsTool tabGroups={mockTabGroups} />);

    fireEvent.click(within(collectionCard('Old Summer Vacation')).getByRole('button', { name: 'Keep Active' }));
    expect(within(collectionCard('Old Summer Vacation')).getByRole('button', { name: 'Mark to Archive' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Move 1 to Archive/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm & Move to Archive/i }));

    await waitFor(() => expect(archiveSpy).toHaveBeenCalledWith([102]));
    expect((await screen.findByRole('status')).textContent).toContain('Moved 1 collection (2 tabs) to the Archive');
  });

  it('closes the dialog and announces an error when archiving fails', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onDataMutated = vi.fn();
    vi.spyOn(staleTabsLib, 'archiveStaleGroups').mockRejectedValue(new Error('disk'));

    render(<StaleTabsTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(within(collectionCard('Legacy Project Spec')).getByTitle('Move this collection to Archive'));
    fireEvent.click(screen.getByRole('button', { name: /Confirm & Move to Archive/i }));

    // The dialog closes, so the error is not hidden behind the modal.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Failed to archive collections. Nothing was changed.');
    expect(onDataMutated).not.toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalledWith('[TwoTab] Failed to archive collections:', expect.any(Error));
  });

  it('bundles the selected small collections with the default name', async () => {
    const onDataMutated = vi.fn();
    const bundleSpy = vi.spyOn(staleTabsLib, 'consolidateStaleFragments').mockResolvedValue({
      prunedGroupsCount: 2,
      consolidatedTabsCount: 3,
      newGroupId: 301,
    });

    render(<StaleTabsTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(screen.getByRole('button', { name: /Bundle Small Collections/i }));
    expect(screen.getByText('Bundle Small Collections into One')).toBeTruthy();
    const nameInput = screen.getByPlaceholderText(/Cold Storage Archive \(Q1 2026\)/) as HTMLInputElement;
    expect(nameInput.value).toMatch(/^Cold Storage Archive \(.+\)$/);

    fireEvent.click(screen.getByRole('button', { name: /Bundle into 1 Collection/i }));

    await waitFor(() => expect(onDataMutated).toHaveBeenCalledTimes(1));
    expect(bundleSpy).toHaveBeenCalledWith([102, 101], { groupName: nameInput.value, groupColor: 'purple' });
    expect((await screen.findByRole('status')).textContent).toContain(
      'Bundled 2 small collections (3 tabs) into one collection in your Archive'
    );
  });

  it('passes a custom bundle name and color through, and treats a blank name as none', async () => {
    const bundleSpy = vi.spyOn(staleTabsLib, 'consolidateStaleFragments').mockResolvedValue({
      prunedGroupsCount: 2,
      consolidatedTabsCount: 3,
      newGroupId: 301,
    });

    const { unmount } = render(<StaleTabsTool tabGroups={mockTabGroups} />);

    fireEvent.click(screen.getByRole('button', { name: /Bundle Small Collections/i }));
    let dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByPlaceholderText(/Cold Storage Archive/), { target: { value: '  Trip leftovers  ' } });
    fireEvent.click(within(dialog).getByTitle('Cyan'));
    fireEvent.click(within(dialog).getByRole('button', { name: /Bundle into 1 Collection/i }));

    await waitFor(() => expect(bundleSpy).toHaveBeenCalledTimes(1));
    expect(bundleSpy).toHaveBeenLastCalledWith([102, 101], { groupName: 'Trip leftovers', groupColor: 'cyan' });
    unmount();

    render(<StaleTabsTool tabGroups={mockTabGroups} />);
    fireEvent.click(screen.getByRole('button', { name: /Bundle Small Collections/i }));
    dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByPlaceholderText(/Cold Storage Archive/), { target: { value: '   ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Bundle into 1 Collection/i }));

    await waitFor(() => expect(bundleSpy).toHaveBeenCalledTimes(2));
    expect(bundleSpy).toHaveBeenLastCalledWith([102, 101], { groupName: undefined, groupColor: 'purple' });
  });

  it('closes the dialog and announces an error when bundling fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(staleTabsLib, 'consolidateStaleFragments').mockRejectedValue(new Error('nope'));

    render(<StaleTabsTool tabGroups={mockTabGroups} />);

    fireEvent.click(screen.getByRole('button', { name: /Bundle Small Collections/i }));
    fireEvent.click(screen.getByRole('button', { name: /Bundle into 1 Collection/i }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Failed to bundle collections. Nothing was changed.'
    );
  });

  it('permanently deletes the collection whose delete button was clicked', async () => {
    const onDataMutated = vi.fn();
    const deleteSpy = vi.spyOn(staleTabsLib, 'deleteStaleGroups').mockResolvedValue({
      count: 1,
      tabsDeleted: 2,
    });

    render(<StaleTabsTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(
      within(collectionCard('Legacy Project Spec')).getByTitle('Permanently delete collection (Safety backup taken)')
    );
    expect(screen.getByText('Confirm Permanent Deletion')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Delete Collections/i }));

    await waitFor(() => expect(onDataMutated).toHaveBeenCalledTimes(1));
    expect(deleteSpy).toHaveBeenCalledWith([102]);
    expect((await screen.findByRole('status')).textContent).toContain(
      'Deleted 1 collection (2 tabs)'
    );
  });

  it('closes the dialog and announces an error when deleting collections fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onDataMutated = vi.fn();
    vi.spyOn(staleTabsLib, 'deleteStaleGroups').mockRejectedValue(new Error('x'));

    render(<StaleTabsTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(
      within(collectionCard('Old Summer Vacation')).getByTitle('Permanently delete collection (Safety backup taken)')
    );
    fireEvent.click(screen.getByRole('button', { name: /Delete Collections/i }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Failed to delete collections. Nothing was changed.'
    );
    expect(onDataMutated).not.toHaveBeenCalled();
  });

  it('deletes a single tab inside an expanded stale collection', async () => {
    const onDataMutated = vi.fn();
    const deleteTabSpy = vi.spyOn(staleTabsLib, 'deleteSingleStaleTab').mockResolvedValue({
      groupPruned: false,
      remainingTabsCount: 1,
      removed: true,
    });

    render(<StaleTabsTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    const card = collectionCard('Legacy Project Spec');
    fireEvent.click(within(card).getByLabelText('Expand collection'));
    const removeButtons = within(card).getAllByTitle('Remove tab');
    expect(removeButtons).toHaveLength(2);
    fireEvent.click(removeButtons[1]);

    await waitFor(() => expect(onDataMutated).toHaveBeenCalledTimes(1));
    expect(deleteTabSpy).toHaveBeenCalledWith(102, 1, 'https://github.com/org/repo');
    expect((await screen.findByRole('status')).textContent).toContain('Tab removed from collection.');
  });

  it('undoes a single-tab delete, putting the tab back where it was (real storage)', async () => {
    const mock = installChromeMock({ local: { tabGroups: mockTabGroups, archivedGroups: [], _backupSnapshots: [] } });
    const onDataMutated = vi.fn();
    render(<StaleTabsTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    const card = collectionCard('Legacy Project Spec');
    fireEvent.click(within(card).getByLabelText('Expand collection'));
    fireEvent.click(within(card).getAllByTitle('Remove tab')[0]);

    const toast = await screen.findByRole('status');
    expect(toast.textContent).toContain('Tab removed from collection.');
    expect(mock.local.tabGroups.find((g) => g.id === 102)!.tabs.map((t) => t.title)).toEqual(['Legacy Architecture']);

    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Restored 1 tab'));
    expect(mock.local.tabGroups).toEqual(mockTabGroups);
    expect(onDataMutated).toHaveBeenCalledTimes(2);
  });

  it('undo brings back a collection deleted with its last tab', async () => {
    const mock = installChromeMock({ local: { tabGroups: mockTabGroups, archivedGroups: [], _backupSnapshots: [] } });
    render(<StaleTabsTool tabGroups={mockTabGroups} />);

    const card = collectionCard('Old Summer Vacation');
    fireEvent.click(within(card).getByLabelText('Expand collection'));
    fireEvent.click(within(card).getByTitle('Remove tab'));

    const toast = await screen.findByRole('status');
    expect(toast.textContent).toContain('Tab removed and the empty collection deleted.');
    expect(mock.local.tabGroups.map((g) => g.id)).toEqual([102, 103]);

    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Restored 1 tab'));
    expect(mock.local.tabGroups).toEqual(mockTabGroups);
  });

  it('reports a pruned collection and a failed single-tab removal', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const deleteTabSpy = vi
      .spyOn(staleTabsLib, 'deleteSingleStaleTab')
      .mockResolvedValueOnce({ groupPruned: true, remainingTabsCount: 0, removed: true })
      .mockRejectedValueOnce(new Error('gone'));

    render(<StaleTabsTool tabGroups={mockTabGroups} />);

    const card = collectionCard('Old Summer Vacation');
    fireEvent.click(within(card).getByLabelText('Expand collection'));
    fireEvent.click(within(card).getByTitle('Remove tab'));
    expect((await screen.findByRole('status')).textContent).toContain('Tab removed and the empty collection deleted.');
    expect(deleteTabSpy).toHaveBeenCalledWith(101, 0, 'https://airbnb.com/rooms/1');

    fireEvent.click(within(card).getByTitle('Remove tab'));
    expect((await screen.findByRole('alert')).textContent).toContain('Failed to remove the tab.');
    expect(consoleSpy).toHaveBeenCalledWith('[TwoTab] Failed to delete tab:', expect.any(Error));
  });

  it('exports the stale collections as Markdown to the clipboard', async () => {
    const copySpy = vi.spyOn(storageLib, 'copyToClipboardSafe').mockResolvedValue(true);

    render(<StaleTabsTool tabGroups={mockTabGroups} />);

    fireEvent.click(screen.getByRole('button', { name: /Export/i }));

    await waitFor(() => expect(copySpy).toHaveBeenCalledTimes(1));
    const md = copySpy.mock.calls[0][0];
    expect(md).toContain('# TwoTab Dormant Collections Archive');
    expect(md).toContain('2 collections, 3 total tabs');
    expect(md).toContain('## Legacy Project Spec (2 tabs)');
    expect(md).toContain('- [Project Spec RFC](https://docs.google.com/document/d/1)');
    expect(md).toContain('- [Legacy Architecture](https://github.com/org/repo)');
    expect(md).toContain('## Old Summer Vacation (1 tab)');
    expect(md).toContain('- [Airbnb Booking](https://airbnb.com/rooms/1)');
    expect(md).not.toContain('Fresh Daily Tabs');
    expect(md.indexOf('Legacy Project Spec')).toBeLessThan(md.indexOf('Old Summer Vacation'));

    expect((await screen.findByRole('status')).textContent).toContain(
      'Copied Markdown archive of 2 collections to clipboard!'
    );
  });

  it('exports only the selected collections, and downloads a file when copying fails', async () => {
    vi.spyOn(storageLib, 'copyToClipboardSafe').mockResolvedValue(false);
    const createUrl = vi.fn((_blob: Blob) => 'blob:twotab-export');
    const revokeUrl = vi.fn();
    vi.spyOn(URL, 'createObjectURL').mockImplementation(createUrl as any);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revokeUrl);
    let downloadName = '';
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloadName = this.download;
    });

    render(<StaleTabsTool tabGroups={mockTabGroups} />);

    fireEvent.click(within(collectionCard('Legacy Project Spec')).getByRole('button', { name: 'Keep Active' }));
    fireEvent.click(screen.getByRole('button', { name: /Export/i }));

    expect((await screen.findByRole('status')).textContent).toContain('Downloaded Markdown archive for 1 collections.');
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(downloadName).toMatch(/^twotab-inactive-archive-\d{4}-\d{2}-\d{2}\.md$/);
    expect(revokeUrl).toHaveBeenCalledWith('blob:twotab-export');
    const md = await createUrl.mock.calls[0][0].text();
    expect(md).toContain('## Old Summer Vacation (1 tab)');
    expect(md).not.toContain('Legacy Project Spec');
  });
});
