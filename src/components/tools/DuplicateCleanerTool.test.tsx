import { describe, it, expect, vi, afterEach } from 'vitest';
import { render as renderUi, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { ToastProvider } from '@/components/Toaster';
import { DuplicateCleanerTool } from './DuplicateCleanerTool';
import { type TabGroup } from '@/lib/storage';
import * as deduplicationLib from '@/lib/deduplication';
import { installChromeMock } from '../../../tests/helpers/chromeMock';

const GROUP_NAMES = ['Work Research', 'Duplicate Group'];

/** The duplicate-cluster card whose header shows `title`. */
function clusterCard(title: string): HTMLElement {
  const header = screen.getByText(title).closest('[role="button"]');
  if (!header?.parentElement) throw new Error(`No cluster card for "${title}"`);
  return header.parentElement;
}

/** The group name on the instance row marked KEEP inside a cluster card. */
function keptGroupIn(title: string): string {
  const badge = within(clusterCard(title)).getByText('KEEP');
  let el: HTMLElement | null = badge;
  while (el && !GROUP_NAMES.some((n) => el!.textContent?.includes(n))) el = el.parentElement;
  const name = GROUP_NAMES.find((n) => el?.textContent?.includes(n));
  if (!name) throw new Error('KEEP row has no group name');
  return name;
}

/** The instance row (inside a cluster card) for a given group. */
function instanceRow(title: string, groupName: string): HTMLElement {
  const nameEl = within(clusterCard(title)).getByText(groupName);
  let el: HTMLElement | null = nameEl;
  while (el && !within(el).queryByTitle('Delete only this tab copy immediately')) el = el.parentElement;
  if (!el) throw new Error(`No instance row for ${groupName}`);
  return el;
}

/** Tools report through the dashboard's toast host. */
const render = (ui: React.ReactElement) => renderUi(ui, { wrapper: ToastProvider });

describe('<DuplicateCleanerTool /> Power Tool Component Suite', () => {
  const mockTabGroups: TabGroup[] = [
    {
      id: 101,
      name: 'Work Research',
      color: 'blue',
      date: new Date(1700000000000).toISOString(),
      tabs: [
        { title: 'GitHub Documentation', url: 'https://docs.github.com/en' },
        { title: 'React Documentation', url: 'https://react.dev/learn' },
        { title: 'Vite Guide', url: 'https://vitejs.dev/guide/?utm_source=nav' },
      ],
    },
    {
      id: 102,
      name: 'Duplicate Group',
      color: 'purple',
      date: new Date(1700000500000).toISOString(),
      tabs: [
        { title: 'GitHub Documentation', url: 'https://docs.github.com/en' }, // exact match with id 1
        { title: 'React Docs (learn)', url: 'https://react.dev/learn' }, // exact URL match
        { title: 'Vite Guide', url: 'https://vitejs.dev/guide/' }, // canonical match with id 3
      ],
    },
  ];

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders zero duplicates empty state when library has no duplicate links', () => {
    const singleGroup: TabGroup[] = [
      {
        id: 201,
        name: 'Unique Group',
        color: 'cyan',
        date: new Date().toISOString(),
        tabs: [{ title: 'TwoTab Home', url: 'https://twotab.dev' }],
      },
    ];

    render(<DuplicateCleanerTool tabGroups={singleGroup} />);

    expect(screen.getByText('Zero Duplicate Tabs Found')).toBeTruthy();
    expect(screen.getByText(/Your library of 1 tab has no tab saved more than once/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Clean All/i })).toBeNull();
  });

  it('computes metrics and renders overview cards with redundant tabs', () => {
    render(<DuplicateCleanerTool tabGroups={mockTabGroups} />);

    expect(screen.getByRole('heading', { name: 'Duplicates' })).toBeTruthy();
    expect(screen.getByText('Redundant Tabs')).toBeTruthy();
    expect(screen.getByText('Duplicated Pages')).toBeTruthy();
    expect(screen.getByText('Collections Affected')).toBeTruthy();
    expect(screen.queryByText('Est. Memory Saved')).toBeNull();

    // 3 pages saved twice: 3 redundant copies
    expect(screen.getByRole('button', { name: /Clean All 3 Duplicates/i })).toBeTruthy();
  });

  it('filters duplicate clusters by match type tab (exact, canonical)', () => {
    render(<DuplicateCleanerTool tabGroups={mockTabGroups} />);

    fireEvent.click(screen.getByRole('button', { name: /Exact URLs \(2\)/i }));
    expect(screen.getByText('GitHub Documentation')).toBeTruthy();
    expect(screen.getByText('React Documentation')).toBeTruthy();
    expect(screen.queryByText('Vite Guide')).toBeNull();
    expect(screen.getByRole('button', { name: /Clean Shown 2 Duplicates/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Cleaned Links \(1\)/i }));
    expect(screen.getByText('Vite Guide')).toBeTruthy();
    expect(screen.queryByText('GitHub Documentation')).toBeNull();
    expect(screen.queryByText('React Documentation')).toBeNull();
  });

  it('filters duplicate clusters with search query input', () => {
    render(<DuplicateCleanerTool tabGroups={mockTabGroups} />);

    const searchInput = screen.getByPlaceholderText('Filter duplicates...');
    fireEvent.change(searchInput, { target: { value: 'React' } });

    expect(screen.getByText('React Documentation')).toBeTruthy();
    expect(screen.queryByText('GitHub Documentation')).toBeNull();

    fireEvent.change(searchInput, { target: { value: 'NonexistentTabXYZ' } });
    expect(screen.getByText('No matching duplicate tabs found')).toBeTruthy();
    expect(screen.getByText(/No duplicates match "NonexistentTabXYZ"/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Reset Filters/i }));
    expect(screen.getByText('GitHub Documentation')).toBeTruthy();
  });

  it('moves the KEEP badge when the deduplication strategy changes', () => {
    render(<DuplicateCleanerTool tabGroups={mockTabGroups} />);

    const strategySelect = screen.getByLabelText('Deduplication Strategy') as HTMLSelectElement;
    expect(strategySelect.value).toBe('keep_oldest');
    expect(keptGroupIn('GitHub Documentation')).toBe('Work Research');

    fireEvent.change(strategySelect, { target: { value: 'keep_newest' } });
    expect(keptGroupIn('GitHub Documentation')).toBe('Duplicate Group');
    expect(within(clusterCard('GitHub Documentation')).getByText('Keep Most Recent')).toBeTruthy();

    // Both groups have 3 tabs: the tie keeps the first-saved copy
    fireEvent.change(strategySelect, { target: { value: 'keep_largest' } });
    expect(keptGroupIn('GitHub Documentation')).toBe('Work Research');
    expect(within(clusterCard('GitHub Documentation')).getByText('Largest Collection')).toBeTruthy();
  });

  it('toggles collapse and expand for duplicate clusters', () => {
    render(<DuplicateCleanerTool tabGroups={mockTabGroups} />);

    expect(screen.getAllByTitle('Delete only this tab copy immediately')).toHaveLength(6);

    fireEvent.click(screen.getByRole('button', { name: /Collapse All/i }));
    expect(screen.queryAllByTitle('Delete only this tab copy immediately')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: /Expand All/i }));
    expect(screen.getAllByTitle('Delete only this tab copy immediately')).toHaveLength(6);
  });

  it('executes clean all duplicates flow with the visible clusters and strategy', async () => {
    const onDataMutated = vi.fn();
    const cleanAllSpy = vi.spyOn(deduplicationLib, 'cleanAllDuplicates').mockResolvedValue({
      removedCount: 3,
      cleanedGroupsCount: 1,
    });

    render(<DuplicateCleanerTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(screen.getByRole('button', { name: /Clean All/i }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Clean Duplicates')).toBeTruthy();
    expect(dialog.textContent).toContain('You are about to remove 3 redundant tabs across 3 duplicated pages');
    expect(dialog.textContent).toContain('Keep First Saved');

    fireEvent.click(within(dialog).getByRole('button', { name: /Proceed & Clean/i }));

    await waitFor(() => expect(onDataMutated).toHaveBeenCalledTimes(1));
    expect(cleanAllSpy).toHaveBeenCalledTimes(1);
    const [strategy, passedClusters] = cleanAllSpy.mock.calls[0];
    expect(strategy).toBe('keep_oldest');
    expect(passedClusters.map((c) => [c.representativeTitle, c.matchType])).toEqual([
      ['GitHub Documentation', 'exact'],
      ['React Documentation', 'exact'],
      ['Vite Guide', 'canonical'],
    ]);

    expect((await screen.findByRole('status')).textContent).toContain('Cleaned 3 duplicate tabs (removed 1 empty collection)');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('cleans only the shown cluster with the chosen strategy', async () => {
    const cleanAllSpy = vi.spyOn(deduplicationLib, 'cleanAllDuplicates').mockResolvedValue({
      removedCount: 1,
      cleanedGroupsCount: 0,
    });

    render(<DuplicateCleanerTool tabGroups={mockTabGroups} />);

    fireEvent.change(screen.getByLabelText('Deduplication Strategy'), { target: { value: 'keep_newest' } });
    fireEvent.change(screen.getByPlaceholderText('Filter duplicates...'), { target: { value: 'Vite' } });

    fireEvent.click(screen.getByRole('button', { name: /Clean Shown 1 Duplicate$/i }));
    expect(screen.getByRole('dialog').textContent).toContain('1 redundant tab across 1 duplicated page');
    fireEvent.click(screen.getByRole('button', { name: /Proceed & Clean/i }));

    await waitFor(() => expect(cleanAllSpy).toHaveBeenCalledTimes(1));
    const [strategy, passedClusters] = cleanAllSpy.mock.calls[0];
    expect(strategy).toBe('keep_newest');
    expect(passedClusters).toHaveLength(1);
    expect(passedClusters[0].instances.map((i) => i.originalUrl)).toEqual([
      'https://vitejs.dev/guide/?utm_source=nav',
      'https://vitejs.dev/guide/',
    ]);
    expect((await screen.findByRole('status')).textContent).toContain('Cleaned 1 duplicate tab');
  });

  it('shows an error toast and does not report a mutation when cleaning fails', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onDataMutated = vi.fn();
    vi.spyOn(deduplicationLib, 'cleanAllDuplicates').mockRejectedValue(new Error('Quota exceeded'));

    render(<DuplicateCleanerTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(screen.getByRole('button', { name: /Clean All/i }));
    fireEvent.click(screen.getByRole('button', { name: /Proceed & Clean/i }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not clean duplicates: Quota exceeded. Nothing was changed.');
    expect(onDataMutated).not.toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalledWith('Failed to clean duplicates:', expect.any(Error));
    // The button is usable again after the failure
    expect((screen.getByRole('button', { name: /Clean All/i }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('handles cancelling the clean all modal without mutating data', () => {
    const cleanAllSpy = vi.spyOn(deduplicationLib, 'cleanAllDuplicates');

    render(<DuplicateCleanerTool tabGroups={mockTabGroups} />);

    fireEvent.click(screen.getByRole('button', { name: /Clean All/i }));
    fireEvent.click(screen.getByRole('button', { name: /Cancel/i }));

    expect(cleanAllSpy).not.toHaveBeenCalled();
    expect(screen.queryByText(/You are about to remove/i)).toBeNull();
  });

  it('removes a specific single duplicate instance', async () => {
    const onDataMutated = vi.fn();
    const removeSpecificSpy = vi.spyOn(deduplicationLib, 'removeSpecificInstances').mockResolvedValue({ removedCount: 1 });

    render(<DuplicateCleanerTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    const row = instanceRow('GitHub Documentation', 'Duplicate Group');
    fireEvent.click(within(row).getByTitle('Delete only this tab copy immediately'));

    await waitFor(() => expect(onDataMutated).toHaveBeenCalledTimes(1));
    expect(removeSpecificSpy).toHaveBeenCalledWith([
      { groupId: 102, tabIndex: 0, url: 'https://docs.github.com/en' },
    ]);
    expect((await screen.findByRole('status')).textContent).toContain('Removed 1 copy from "Duplicate Group"');
  });

  it('"Keep this instead" keeps the chosen copy and removes the others', async () => {
    const onDataMutated = vi.fn();
    const removeSpecificSpy = vi.spyOn(deduplicationLib, 'removeSpecificInstances').mockResolvedValue({ removedCount: 1 });

    render(<DuplicateCleanerTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    // Default rule keeps the Work Research copy, so the other row offers "Keep this instead"
    const keptRow = instanceRow('Vite Guide', 'Work Research');
    expect(within(keptRow).queryByRole('button', { name: /Keep this instead/i })).toBeNull();
    const otherRow = instanceRow('Vite Guide', 'Duplicate Group');
    fireEvent.click(within(otherRow).getByRole('button', { name: /Keep this instead/i }));

    await waitFor(() => expect(onDataMutated).toHaveBeenCalledTimes(1));
    expect(removeSpecificSpy).toHaveBeenCalledWith([
      { groupId: 101, tabIndex: 2, url: 'https://vitejs.dev/guide/?utm_source=nav' },
    ]);
    expect((await screen.findByRole('status')).textContent).toContain('Kept 1 copy in "Duplicate Group", removed 1 other');
  });

  it('undoes removing a copy (real storage)', async () => {
    const mock = installChromeMock({ local: { tabGroups: mockTabGroups, archivedGroups: [], _backupSnapshots: [] } });
    const onDataMutated = vi.fn();
    render(<DuplicateCleanerTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(within(instanceRow('GitHub Documentation', 'Duplicate Group')).getByTitle('Delete only this tab copy immediately'));

    const toast = await screen.findByRole('status');
    expect(toast.textContent).toContain('Removed 1 copy from "Duplicate Group"');
    expect(mock.local.tabGroups[1].tabs).toHaveLength(2);

    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Restored 1 tab'));
    expect(mock.local.tabGroups).toEqual(mockTabGroups);
    expect(onDataMutated).toHaveBeenCalledTimes(2);
  });

  it('undoes "Keep this instead", restoring every removed copy (real storage)', async () => {
    const mock = installChromeMock({ local: { tabGroups: mockTabGroups, archivedGroups: [], _backupSnapshots: [] } });
    render(<DuplicateCleanerTool tabGroups={mockTabGroups} />);

    fireEvent.click(within(instanceRow('GitHub Documentation', 'Duplicate Group')).getByRole('button', { name: /Keep this instead/i }));

    const toast = await screen.findByRole('status');
    expect(toast.textContent).toContain('removed 1 other');
    expect(mock.local.tabGroups[0].tabs.map((t) => t.url)).not.toContain('https://docs.github.com/en');

    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Restored 1 tab'));
    expect(mock.local.tabGroups).toEqual(mockTabGroups);
  });

  it('shows an error toast when removing a copy fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onDataMutated = vi.fn();
    vi.spyOn(deduplicationLib, 'removeSpecificInstances').mockRejectedValue(new Error('locked'));

    render(<DuplicateCleanerTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(within(instanceRow('Vite Guide', 'Duplicate Group')).getByRole('button', { name: /Keep this instead/i }));

    expect((await screen.findByRole('alert')).textContent).toContain('Could not remove copies: locked');
    expect(onDataMutated).not.toHaveBeenCalled();
  });

  it('switches to Similar Groups mode and merges in the chosen direction', async () => {
    const onDataMutated = vi.fn();
    const mergeSpy = vi.spyOn(deduplicationLib, 'mergeGroups').mockResolvedValue({ mergedCount: 1, undo: { changes: [] } });

    render(<DuplicateCleanerTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(screen.getByRole('button', { name: /Similar Collections/i }));

    expect(screen.getByText(/"Work Research"/i)).toBeTruthy();
    expect(screen.getByText(/"Duplicate Group"/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Merge Collections/i }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Merge Overlapping Collections')).toBeTruthy();
    expect(dialog.textContent).toContain('Merge "Work Research" into "Duplicate Group"?');

    fireEvent.click(within(dialog).getByRole('button', { name: /Confirm & Merge/i }));

    await waitFor(() => expect(onDataMutated).toHaveBeenCalledTimes(1));
    expect(mergeSpy).toHaveBeenCalledWith(101, 102);
    expect((await screen.findByRole('status')).textContent).toContain(
      'Merged "Work Research" into "Duplicate Group" (1 new tab)'
    );
  });

  it('Swap direction merges the other group into the first', async () => {
    const mergeSpy = vi.spyOn(deduplicationLib, 'mergeGroups').mockResolvedValue({ mergedCount: 2, undo: { changes: [] } });

    render(<DuplicateCleanerTool tabGroups={mockTabGroups} />);

    fireEvent.click(screen.getByRole('button', { name: /Similar Collections/i }));
    fireEvent.click(screen.getByRole('button', { name: /Merge Collections/i }));
    fireEvent.click(screen.getByRole('button', { name: /Swap direction/i }));
    expect(screen.getByRole('dialog').textContent).toContain('Merge "Duplicate Group" into "Work Research"?');
    fireEvent.click(screen.getByRole('button', { name: /Confirm & Merge/i }));

    await waitFor(() => expect(mergeSpy).toHaveBeenCalledWith(102, 101));
    expect((await screen.findByRole('status')).textContent).toContain(
      'Merged "Duplicate Group" into "Work Research" (2 new tabs)'
    );
  });

  it('reports a merge whose groups no longer exist as an error', async () => {
    vi.spyOn(deduplicationLib, 'mergeGroups').mockResolvedValue(null);

    render(<DuplicateCleanerTool tabGroups={mockTabGroups} />);

    fireEvent.click(screen.getByRole('button', { name: /Similar Collections/i }));
    fireEvent.click(screen.getByRole('button', { name: /Merge Collections/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm & Merge/i }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'One of these collections no longer exists. Nothing was merged.'
    );
  });
});
