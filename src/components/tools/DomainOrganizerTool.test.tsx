import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as renderUi, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { ToastProvider } from '@/components/Toaster';
import { DomainOrganizerTool } from './DomainOrganizerTool';
import { type TabGroup } from '@/lib/storage';
import * as domainOrganizerLib from '@/lib/domainOrganizer';
import * as storageLib from '@/lib/storage';
import { installChromeMock } from '../../../tests/helpers/chromeMock';

/** Root domains of the rendered domain cards, in DOM order. */
function domainOrder(): string[] {
  return Array.from(document.querySelectorAll('[role="button"][aria-expanded]')).map(
    (header) => header.querySelector('span.font-mono')?.textContent ?? ''
  );
}

/** The domain card whose header shows `rootDomain`. */
function domainCard(rootDomain: string): HTMLElement {
  const header = Array.from(document.querySelectorAll<HTMLElement>('[role="button"][aria-expanded]')).find(
    (h) => h.querySelector('span.font-mono')?.textContent === rootDomain
  );
  if (!header?.parentElement) throw new Error(`No domain card for ${rootDomain}`);
  return header.parentElement;
}

/** Tools report through the dashboard's toast host. */
const render = (ui: React.ReactElement) => renderUi(ui, { wrapper: ToastProvider });

describe('<DomainOrganizerTool /> Power Tool Component Suite', () => {
  const mockTabGroups: TabGroup[] = [
    {
      id: 101,
      name: 'Development',
      color: 'blue',
      date: new Date(1700000000000).toISOString(),
      tabs: [
        { title: 'GitHub TwoTab Repo', url: 'https://github.com/nickravesh/TwoTab' },
        { title: 'GitHub PRs', url: 'https://github.com/pulls' },
        { title: 'Google Search', url: 'https://google.com/search?q=react' },
      ],
    },
    {
      id: 102,
      name: 'Reference & Reading',
      color: 'purple',
      date: new Date(1700000500000).toISOString(),
      tabs: [
        { title: 'GitHub Explore', url: 'https://github.com/explore' },
        { title: 'Google Cloud Console', url: 'https://console.cloud.google.com' },
        { title: 'Stack Overflow Question', url: 'https://stackoverflow.com/questions/123' },
      ],
    },
  ];

  const GITHUB_URLS = [
    'https://github.com/nickravesh/TwoTab',
    'https://github.com/pulls',
    'https://github.com/explore',
  ];

  beforeEach(() => {
    // Favicons are built from chrome.runtime.getURL
    installChromeMock();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows a placeholder icon instead of an empty image when no favicon URL is available', () => {
    installChromeMock().chrome.runtime.getURL = () => {
      throw new Error('Extension context invalidated');
    };
    const { container } = render(<DomainOrganizerTool tabGroups={mockTabGroups} />);

    expect(domainOrder()).toEqual(['github.com', 'google.com', 'stackoverflow.com']);
    expect(container.querySelectorAll('img')).toHaveLength(0);
    expect(domainCard('github.com').querySelector('svg.lucide-globe')).not.toBeNull();
  });

  it('renders zero domains empty state when no tab groups exist', () => {
    render(<DomainOrganizerTool tabGroups={[]} />);

    expect(screen.getByText('No Domains Found')).toBeTruthy();
    expect(screen.getByText(/Save some open tabs to inspect/i)).toBeTruthy();
  });

  it('computes metrics and displays domain clusters correctly', () => {
    render(<DomainOrganizerTool tabGroups={mockTabGroups} />);

    expect(screen.getByRole('heading', { name: 'Domain Sorter' })).toBeTruthy();
    expect(screen.getByText('Unique Domains')).toBeTruthy();
    expect(screen.getByText('Scattered Domains')).toBeTruthy();

    expect(domainOrder()).toEqual(['github.com', 'google.com', 'stackoverflow.com']);
    expect(within(domainCard('github.com')).getByText('Scattered in 2 collections')).toBeTruthy();
    expect(within(domainCard('stackoverflow.com')).getByText('Organized (1 collection)')).toBeTruthy();
  });

  it('filters domain clusters using filter tabs (scattered, organized)', () => {
    render(<DomainOrganizerTool tabGroups={mockTabGroups} />);

    fireEvent.click(screen.getByTitle('Click to filter to websites saved across 2 or more different collections'));
    expect(domainOrder()).toEqual(['github.com', 'google.com']);
    expect(screen.queryByText('stackoverflow.com')).toBeNull();

    fireEvent.click(screen.getByTitle('Click to filter to domains already organized in a single collection'));
    expect(domainOrder()).toEqual(['stackoverflow.com']);
    expect(screen.queryByText('github.com')).toBeNull();
    expect(screen.queryByText('google.com')).toBeNull();
  });

  it('searches domains and tab titles via search input', () => {
    render(<DomainOrganizerTool tabGroups={mockTabGroups} />);

    const searchInput = screen.getByPlaceholderText(/Search domains or URLs/i);
    fireEvent.change(searchInput, { target: { value: 'Stack' } });

    expect(domainOrder()).toEqual(['stackoverflow.com']);
    expect(screen.queryByText('github.com')).toBeNull();

    fireEvent.change(searchInput, { target: { value: 'NonexistentDomainXYZ' } });
    expect(screen.getByText('No matching domains found')).toBeTruthy();
    expect(domainOrder()).toEqual([]);
  });

  it('reorders domain cards by the selected sort option', () => {
    const groups: TabGroup[] = [
      ...mockTabGroups,
      {
        id: 103,
        name: 'Houses',
        color: 'green',
        date: new Date(1700000900000).toISOString(),
        tabs: [1, 2, 3, 4].map((n) => ({ title: `Listing ${n}`, url: `https://zillow.com/homes/${n}` })),
      },
    ];
    render(<DomainOrganizerTool tabGroups={groups} />);

    const sortSelect = screen.getByLabelText('Sort Domains') as HTMLSelectElement;
    expect(sortSelect.value).toBe('tabs_desc');
    expect(domainOrder()).toEqual(['zillow.com', 'github.com', 'google.com', 'stackoverflow.com']);

    fireEvent.change(sortSelect, { target: { value: 'scattered_desc' } });
    expect(domainOrder()).toEqual(['github.com', 'google.com', 'zillow.com', 'stackoverflow.com']);

    fireEvent.change(sortSelect, { target: { value: 'alpha_asc' } });
    expect(domainOrder()).toEqual(['github.com', 'google.com', 'stackoverflow.com', 'zillow.com']);
  });

  it('collapses and expands all domain cards', () => {
    render(<DomainOrganizerTool tabGroups={mockTabGroups} />);

    expect(screen.getAllByTitle('Copy URL')).toHaveLength(6);

    fireEvent.click(screen.getByRole('button', { name: /Collapse All/i }));
    expect(screen.queryAllByTitle('Copy URL')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: /Expand All/i }));
    expect(screen.getAllByTitle('Copy URL')).toHaveLength(6);
  });

  it('splits clusters by subdomain when the subdomain toggle is on', () => {
    render(<DomainOrganizerTool tabGroups={mockTabGroups} />);

    expect(domainOrder()).not.toContain('console.cloud.google.com');

    fireEvent.click(screen.getByRole('button', { name: /Root Domains/i }));

    expect(screen.getByRole('button', { name: /Subdomains/i })).toBeTruthy();
    expect(domainOrder()).toContain('console.cloud.google.com');
  });

  it('consolidates a domain into a new group in move mode', async () => {
    const onDataMutated = vi.fn();
    const consolidateSpy = vi.spyOn(domainOrganizerLib, 'consolidateDomain').mockResolvedValue({
      consolidatedCount: 3,
      prunedGroupsCount: 0,
      newGroupId: 301,
      affectedGroupsCount: 1,
    });

    render(<DomainOrganizerTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(within(domainCard('github.com')).getByTitle('Gather all tabs of this domain into a single dedicated collection'));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Consolidate Domain Tabs')).toBeTruthy();
    const nameInput = within(dialog).getByPlaceholderText('e.g. GitHub Collection') as HTMLInputElement;
    expect(nameInput.value).toBe('GitHub (github.com)');
    fireEvent.change(nameInput, { target: { value: 'Code Hosting' } });
    fireEvent.click(within(dialog).getByTitle('Red'));

    fireEvent.click(within(dialog).getByRole('button', { name: /Consolidate Tabs/i }));

    await waitFor(() => expect(onDataMutated).toHaveBeenCalledTimes(1));
    expect(consolidateSpy).toHaveBeenCalledTimes(1);
    const [domain, instances, options] = consolidateSpy.mock.calls[0];
    expect(domain).toBe('github.com');
    expect(instances.map((i) => i.url)).toEqual(GITHUB_URLS);
    expect(options).toEqual({
      mode: 'move',
      targetGroupId: undefined,
      targetGroupName: 'Code Hosting',
      targetGroupColor: 'red',
    });

    expect((await screen.findByRole('status')).textContent).toContain('Consolidated 3 GitHub tabs into "Code Hosting"');
    expect(within(domainCard('github.com')).queryByText('Scattered in 2 collections')).not.toBeNull();
  });

  it('consolidates in copy mode into an existing collection', async () => {
    const consolidateSpy = vi.spyOn(domainOrganizerLib, 'consolidateDomain').mockResolvedValue({
      consolidatedCount: 2,
      prunedGroupsCount: 1,
      newGroupId: 102,
      affectedGroupsCount: 2,
    });

    render(<DomainOrganizerTool tabGroups={mockTabGroups} />);

    fireEvent.click(within(domainCard('google.com')).getByTitle('Gather all tabs of this domain into a single dedicated collection'));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByText('Copy tabs to new collection'));
    fireEvent.click(within(dialog).getByRole('button', { name: /Existing Collection/i }));
    fireEvent.change(within(dialog).getByLabelText('Select Target Collection'), { target: { value: '102' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Consolidate Tabs/i }));

    await waitFor(() => expect(consolidateSpy).toHaveBeenCalledTimes(1));
    const [domain, instances, options] = consolidateSpy.mock.calls[0];
    expect(domain).toBe('google.com');
    expect(instances.map((i) => i.url)).toEqual([
      'https://google.com/search?q=react',
      'https://console.cloud.google.com',
    ]);
    expect(options).toEqual({
      mode: 'copy',
      targetGroupId: 102,
      targetGroupName: undefined,
      targetGroupColor: undefined,
    });
    expect((await screen.findByRole('status')).textContent).toContain(
      'Consolidated 2 Google tabs into "Reference & Reading" (removed 1 empty collection)'
    );
  });

  it('disables consolidation while the new collection name is blank', () => {
    const consolidateSpy = vi.spyOn(domainOrganizerLib, 'consolidateDomain');
    render(<DomainOrganizerTool tabGroups={mockTabGroups} />);

    fireEvent.click(within(domainCard('github.com')).getByTitle('Gather all tabs of this domain into a single dedicated collection'));
    fireEvent.change(screen.getByPlaceholderText('e.g. GitHub Collection'), { target: { value: '   ' } });

    const confirm = screen.getByRole('button', { name: /Consolidate Tabs/i }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(consolidateSpy).not.toHaveBeenCalled();
  });

  it('shows an error toast when consolidation fails', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onDataMutated = vi.fn();
    vi.spyOn(domainOrganizerLib, 'consolidateDomain').mockRejectedValue(new Error('Storage full'));

    render(<DomainOrganizerTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(within(domainCard('github.com')).getByTitle('Gather all tabs of this domain into a single dedicated collection'));
    fireEvent.click(screen.getByRole('button', { name: /Consolidate Tabs/i }));

    expect((await screen.findByRole('alert')).textContent).toContain('Could not consolidate: Storage full. Nothing was changed.');
    expect(onDataMutated).not.toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalledWith('Failed to consolidate domain:', expect.any(Error));
  });

  it('executes library auto-organize with grouping threshold picker', async () => {
    const onDataMutated = vi.fn();
    const autoOrganizeSpy = vi.spyOn(domainOrganizerLib, 'autoOrganizeLibraryByDomain').mockResolvedValue({
      organizedTabsCount: 6,
      createdGroupsCount: 2,
      duplicatesRemoved: 0,
    });

    render(<DomainOrganizerTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(screen.getByRole('button', { name: /Auto-Organize Library/i }));
    expect(screen.getByText('Auto-Organize Entire Library by Domain')).toBeTruthy();
    screen.getByText(/Each new collection gets the date of its newest tab/);

    fireEvent.click(screen.getByRole('button', { name: /At least 5 tabs/i }));
    fireEvent.click(screen.getByRole('button', { name: /Replace & Organize/i }));

    await waitFor(() => expect(onDataMutated).toHaveBeenCalledTimes(1));
    expect(autoOrganizeSpy).toHaveBeenCalledWith({ minTabsThreshold: 5 });
    expect((await screen.findByRole('status')).textContent).toContain('Organized 6 tabs into 2 collections');
  });

  it('shows an error toast when auto-organize fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(domainOrganizerLib, 'autoOrganizeLibraryByDomain').mockRejectedValue(new Error('busy'));

    render(<DomainOrganizerTool tabGroups={mockTabGroups} />);

    fireEvent.click(screen.getByRole('button', { name: /Auto-Organize Library/i }));
    fireEvent.click(screen.getByRole('button', { name: /Replace & Organize/i }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not organize the library: busy. Nothing was changed.'
    );
  });

  it('deletes every tab of a domain after confirmation', async () => {
    const onDataMutated = vi.fn();
    const deleteSpy = vi.spyOn(domainOrganizerLib, 'deleteDomainTabs').mockResolvedValue({
      deletedCount: 3,
      cleanedGroupsCount: 0,
    });

    render(<DomainOrganizerTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(within(domainCard('github.com')).getByTitle('Delete all tabs of this domain across the library'));

    expect(screen.getByText(/Delete All GitHub Tabs/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Permanently Delete/i }));

    await waitFor(() => expect(onDataMutated).toHaveBeenCalledTimes(1));
    expect(deleteSpy).toHaveBeenCalledTimes(1);
    expect(deleteSpy.mock.calls[0][0].map((i) => i.url)).toEqual(GITHUB_URLS);
    expect((await screen.findByRole('status')).textContent).toContain('Removed 3 tabs from "GitHub"');
  });

  it('shows an error toast when deleting a domain fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onDataMutated = vi.fn();
    vi.spyOn(domainOrganizerLib, 'deleteDomainTabs').mockRejectedValue(new Error('denied'));

    render(<DomainOrganizerTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(within(domainCard('github.com')).getByTitle('Delete all tabs of this domain across the library'));
    fireEvent.click(screen.getByRole('button', { name: /Permanently Delete/i }));

    expect((await screen.findByRole('alert')).textContent).toContain('Could not delete tabs: denied. Nothing was changed.');
    expect(onDataMutated).not.toHaveBeenCalled();
  });

  it('deletes a single tab instance directly from domain card', async () => {
    const onDataMutated = vi.fn();
    const deleteTabSpy = vi.spyOn(domainOrganizerLib, 'deleteSingleTabInstance').mockResolvedValue({
      success: true,
      remainingTabsCount: 2,
    });

    render(<DomainOrganizerTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(within(domainCard('github.com')).getAllByTitle('Remove tab from collection')[1]);

    await waitFor(() => expect(onDataMutated).toHaveBeenCalledTimes(1));
    expect(deleteTabSpy).toHaveBeenCalledWith(101, 1, 'https://github.com/pulls');
    expect((await screen.findByRole('status')).textContent).toContain('Removed "GitHub PRs"');
  });

  it('Enter on a button in a site header acts on the button and does not fold the card', async () => {
    render(<DomainOrganizerTool tabGroups={mockTabGroups} />);
    const consolidate = (await screen.findAllByRole('button', { name: /Consolidate/ })).find((b) => b.tagName === 'BUTTON')!;
    const header = consolidate.closest('[role="button"][aria-expanded]')!;
    const before = header.getAttribute('aria-expanded');
    // Not prevented, so the browser turns the key press into a click on the button.
    expect(fireEvent.keyDown(consolidate, { key: 'Enter' })).toBe(true);
    expect(header.getAttribute('aria-expanded')).toBe(before);
    fireEvent.keyDown(header, { key: 'Enter' });
    expect(header.getAttribute('aria-expanded')).not.toBe(before);
  });

  it('undoes a single-tab delete (real storage)', async () => {
    const mock = installChromeMock({ local: { tabGroups: mockTabGroups, archivedGroups: [], _backupSnapshots: [] } });
    const onDataMutated = vi.fn();
    render(<DomainOrganizerTool tabGroups={mockTabGroups} onDataMutated={onDataMutated} />);

    fireEvent.click(within(domainCard('github.com')).getAllByTitle('Remove tab from collection')[1]);

    const toast = await screen.findByRole('status');
    expect(toast.textContent).toContain('Removed "GitHub PRs"');
    expect(mock.local.tabGroups[0].tabs.map((t) => t.title)).toEqual(['GitHub TwoTab Repo', 'Google Search']);

    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Restored 1 tab'));
    expect(mock.local.tabGroups).toEqual(mockTabGroups);
    expect(onDataMutated).toHaveBeenCalledTimes(2);
  });

  it('reports a single tab that no longer exists', async () => {
    vi.spyOn(domainOrganizerLib, 'deleteSingleTabInstance').mockResolvedValue({
      success: false,
      remainingTabsCount: 0,
    });

    render(<DomainOrganizerTool tabGroups={mockTabGroups} />);
    fireEvent.click(within(domainCard('stackoverflow.com')).getByTitle('Remove tab from collection'));

    expect((await screen.findByRole('status')).textContent).toContain('That tab no longer exists.');
  });

  it('copies the tab URL to the clipboard and shows a check mark', async () => {
    const copySpy = vi.spyOn(storageLib, 'copyToClipboardSafe').mockResolvedValue(true);

    render(<DomainOrganizerTool tabGroups={mockTabGroups} />);

    const copyButtons = within(domainCard('github.com')).getAllByTitle('Copy URL');
    expect(copyButtons[2].querySelector('svg.lucide-check')).toBeNull();
    fireEvent.click(copyButtons[2]);

    expect(copySpy).toHaveBeenCalledWith('https://github.com/explore');
    await waitFor(() => expect(copyButtons[2].querySelector('svg.lucide-check')).not.toBeNull());
    // Only the copied row shows the confirmation
    expect(copyButtons[0].querySelector('svg.lucide-check')).toBeNull();
  });
});
