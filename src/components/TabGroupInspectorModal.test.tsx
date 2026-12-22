import React from 'react';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { render as renderUi, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { TabGroupInspectorModal } from './TabGroupInspectorModal';
import { ToastProvider } from './Toaster';
import * as storage from '@/lib/storage';
import { installChromeMock } from '../../tests/helpers/chromeMock';

// In-memory mock storage
let mockGroups: storage.TabGroup[] = [];

vi.mock('@/lib/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/storage')>();
  return {
    ...actual,
    getGroups: vi.fn(() => Promise.resolve([...mockGroups])),
    renameGroup: vi.fn((id: number, newName: string) => {
      const g = mockGroups.find((x) => x.id === id);
      if (g) g.name = newName;
      return Promise.resolve();
    }),
    setGroupColor: vi.fn((id: number, color?: storage.TabGroupColor) => {
      const g = mockGroups.find((x) => x.id === id);
      if (g) g.color = color;
      return Promise.resolve();
    }),
    addTabToGroup: vi.fn((groupId: number, tab: storage.Tab) => {
      const g = mockGroups.find((x) => x.id === groupId);
      if (g) g.tabs.push(tab);
      return Promise.resolve();
    }),
    restoreTabsAsChromeGroup: vi.fn(() => Promise.resolve({ count: 2 })),
    restoreTabGroup: vi.fn(() => Promise.resolve({ count: 3, skipped: 0, groupsCount: 1, removed: false })),
    reorderTabsInGroup: vi.fn((id: number, from: number, to: number) => {
      const g = mockGroups.find((x) => x.id === id);
      if (g) {
        const [moved] = g.tabs.splice(from, 1);
        g.tabs.splice(to, 0, moved);
      }
      return Promise.resolve();
    }),
    copyToClipboardSafe: vi.fn(() => Promise.resolve(true)),
  };
});

/** The Inspector reports through the dashboard's toast host. */
const render = (ui: React.ReactElement) => renderUi(ui, { wrapper: ToastProvider });

describe('TabGroupInspectorModal Interactive Component Test Suite', () => {
  const mockOnClose = vi.fn();
  const mockOnGroupUpdated = vi.fn();
  const mockOnDeleteGroup = vi.fn();
  const mockOnArchiveGroup = vi.fn();

  const testGroup: storage.TabGroup = {
    id: 101,
    name: 'Frontend Frameworks',
    date: new Date(Date.now() - 3600 * 1000).toISOString(),
    color: 'blue',
    tabs: [
      { title: 'React Documentation', url: 'https://react.dev' },
      { title: 'Vue.js Official Guide', url: 'https://vuejs.org' },
      { title: 'React GitHub Repo', url: 'https://github.com/facebook/react' },
    ],
  };

  let chromeMock: ReturnType<typeof installChromeMock>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockGroups = [JSON.parse(JSON.stringify(testGroup))];
    // Gives favicons a real chrome-extension:// URL and lets tests add chrome.tabs.
    // Removing and extracting run the real storage code against this library.
    chromeMock = installChromeMock({ local: { tabGroups: [testGroup] } });
  });

  const storedTabs = (index = 0) => chromeMock.local.tabGroups[index].tabs.map((t) => t.title);

  afterEach(() => {
    vi.useRealTimers();
  });

  // ===========================================================================
  // 1. Rendering, Spatial Morph & Domain Filter Statistics
  // ===========================================================================
  it('renders modal with group details, domain pills, and tabs when open', () => {
    render(
      <TabGroupInspectorModal
        isOpen={true}
        group={mockGroups[0]}
        onClose={mockOnClose}
        onGroupUpdated={mockOnGroupUpdated}
        onDeleteGroup={mockOnDeleteGroup}
        onArchiveGroup={mockOnArchiveGroup}
      />
    );

    expect(screen.getByText('Frontend Frameworks')).toBeTruthy();
    expect(screen.getByText('React Documentation')).toBeTruthy();
    expect(screen.getByText('Vue.js Official Guide')).toBeTruthy();
    expect(screen.getByText('React GitHub Repo')).toBeTruthy();

    // Verify domain chips (react.dev, vuejs.org, github.com)
    expect(screen.getByText('react.dev')).toBeTruthy();
    expect(screen.getByText('vuejs.org')).toBeTruthy();
    expect(screen.getByText('github.com')).toBeTruthy();
  });

  it('filters tabs in real-time when searching by query', () => {
    render(
      <TabGroupInspectorModal
        isOpen={true}
        group={mockGroups[0]}
        onClose={mockOnClose}
        onGroupUpdated={mockOnGroupUpdated}
        onDeleteGroup={mockOnDeleteGroup}
      />
    );

    const searchInput = screen.getByPlaceholderText(/Filter tabs in this collection/i);
    fireEvent.change(searchInput, { target: { value: 'vue' } });

    // Vue tab matches (highlighted across <mark> elements)
    expect(screen.getByText((_, element) => element?.textContent === 'Vue.js Official Guide')).toBeTruthy();
    // React tabs are filtered out
    expect(screen.queryByText('React Documentation')).toBeNull();
  });

  it('filters tabs when clicking domain chip', () => {
    render(
      <TabGroupInspectorModal
        isOpen={true}
        group={mockGroups[0]}
        onClose={mockOnClose}
        onGroupUpdated={mockOnGroupUpdated}
        onDeleteGroup={mockOnDeleteGroup}
      />
    );

    const githubChip = screen.getByText('github.com').closest('button');
    expect(githubChip).not.toBeNull();
    fireEvent.click(githubChip!);

    expect(screen.getByText('React GitHub Repo')).toBeTruthy();
    expect(screen.queryByText('Vue.js Official Guide')).toBeNull();
    expect(screen.queryByText('React Documentation')).toBeNull();

    // Click again to deactivate filter
    fireEvent.click(githubChip!);
    expect(screen.getByText('Vue.js Official Guide')).toBeTruthy();
    expect(screen.getByText('React Documentation')).toBeTruthy();
  });

  // ===========================================================================
  // 2. Inline Group Title Renaming
  // ===========================================================================
  it('handles inline title editing, saving on Enter', async () => {
    render(
      <TabGroupInspectorModal
        isOpen={true}
        group={mockGroups[0]}
        onClose={mockOnClose}
        onGroupUpdated={mockOnGroupUpdated}
        onDeleteGroup={mockOnDeleteGroup}
      />
    );

    // Click title to enter rename mode
    const titleContainer = screen.getByTitle('Click to rename');
    fireEvent.click(titleContainer);

    const titleInput = screen.getByDisplayValue('Frontend Frameworks');
    fireEvent.change(titleInput, { target: { value: 'Modern UI Libraries' } });

    // Press Enter to save
    fireEvent.keyDown(titleInput, { key: 'Enter', code: 'Enter' });

    await waitFor(() => {
      expect(storage.renameGroup).toHaveBeenCalledWith(101, 'Modern UI Libraries');
      expect(mockOnGroupUpdated).toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // 3. Color Palette Selection
  // ===========================================================================
  it('updates group color when clicking a palette swatch in dropdown', async () => {
    render(
      <TabGroupInspectorModal
        isOpen={true}
        group={mockGroups[0]}
        onClose={mockOnClose}
        onGroupUpdated={mockOnGroupUpdated}
        onDeleteGroup={mockOnDeleteGroup}
      />
    );

    // Open color dropdown
    const colorTrigger = screen.getByTitle(/Color tag:/i);
    fireEvent.pointerDown(colorTrigger, { button: 0, ctrlKey: false });

    // Color swatch button for Emerald/Green
    const greenSwatch = await screen.findByTitle('Emerald');
    fireEvent.click(greenSwatch);

    await waitFor(() => {
      expect(storage.setGroupColor).toHaveBeenCalledWith(101, 'green');
      expect(mockOnGroupUpdated).toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // 4. Tab Multi-Selection & Batch Actions
  // ===========================================================================
  it('selects multiple tabs and batch deletes them', async () => {
    render(
      <TabGroupInspectorModal
        isOpen={true}
        group={mockGroups[0]}
        onClose={mockOnClose}
        onGroupUpdated={mockOnGroupUpdated}
        onDeleteGroup={mockOnDeleteGroup}
      />
    );

    // Select first tab checkbox
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]); // Select Tab 0

    // Batch actions bar should appear
    expect(screen.getByText('1 tab selected')).toBeTruthy();

    // Select Tab 1
    fireEvent.click(checkboxes[1]);
    expect(screen.getByText('2 tabs selected')).toBeTruthy();

    // Click Batch Delete button
    const deleteBatchBtn = screen.getByRole('button', { name: 'Delete' });
    fireEvent.click(deleteBatchBtn);

    await waitFor(() => {
      expect(storedTabs()).toEqual(['React GitHub Repo']);
      expect(mockOnGroupUpdated).toHaveBeenCalled();
    });
  });

  it('selects tabs and extracts them into a new group', async () => {
    render(
      <TabGroupInspectorModal
        isOpen={true}
        group={mockGroups[0]}
        onClose={mockOnClose}
        onGroupUpdated={mockOnGroupUpdated}
        onDeleteGroup={mockOnDeleteGroup}
      />
    );

    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]); // Select Tab 0

    const extractBtn = screen.getByRole('button', { name: /Extract/i });
    fireEvent.click(extractBtn);

    await waitFor(() => {
      expect(chromeMock.local.tabGroups.map((g) => [g.name, g.tabs.map((t) => t.title)])).toEqual([
        ['Frontend Frameworks (Extract)', ['React Documentation']],
        ['Frontend Frameworks', ['Vue.js Official Guide', 'React GitHub Repo']],
      ]);
      expect(mockOnGroupUpdated).toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // 5. Add Tab Manually to Group
  // ===========================================================================
  it('adds a new tab with validation to the group', async () => {
    render(
      <TabGroupInspectorModal
        isOpen={true}
        group={mockGroups[0]}
        onClose={mockOnClose}
        onGroupUpdated={mockOnGroupUpdated}
        onDeleteGroup={mockOnDeleteGroup}
      />
    );

    // Click Add Link button
    const addLinkToggleBtn = screen.getByRole('button', { name: /Add Link/i });
    fireEvent.click(addLinkToggleBtn);

    const urlInput = screen.getByPlaceholderText('https://example.com');
    const titleInput = screen.getByPlaceholderText('Title (optional)');

    fireEvent.change(urlInput, { target: { value: 'svelte.dev' } });
    fireEvent.change(titleInput, { target: { value: 'Svelte' } });

    const submitBtn = screen.getByRole('button', { name: 'Add' });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(storage.addTabToGroup).toHaveBeenCalledWith(101, {
        url: 'https://svelte.dev',
        title: 'Svelte',
      });
      expect(mockOnGroupUpdated).toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // 6. Native Chrome Group Restoration & Clipboard Exports
  // ===========================================================================
  it('restores group as native Chrome tab group via dropdown menu', async () => {
    render(
      <TabGroupInspectorModal
        isOpen={true}
        group={mockGroups[0]}
        onClose={mockOnClose}
        onGroupUpdated={mockOnGroupUpdated}
        onDeleteGroup={mockOnDeleteGroup}
      />
    );

    // Open restore dropdown
    const restoreMenuBtn = screen.getByTitle('More restore options');
    fireEvent.pointerDown(restoreMenuBtn, { button: 0, ctrlKey: false });

    const restoreChromeOption = await screen.findByText('Restore as Chrome Tab Group');
    fireEvent.click(restoreChromeOption);

    await waitFor(() => {
      expect(storage.restoreTabsAsChromeGroup).toHaveBeenCalledWith(
        'Frontend Frameworks',
        mockGroups[0].tabs,
        'blue',
        'current_window',
        undefined
      );
    });
  });

  it('triggers single group Markdown export from export menu', async () => {
    render(
      <TabGroupInspectorModal
        isOpen={true}
        group={mockGroups[0]}
        onClose={mockOnClose}
        onGroupUpdated={mockOnGroupUpdated}
        onDeleteGroup={mockOnDeleteGroup}
      />
    );

    const exportMenuBtn = screen.getByRole('button', { name: /Export/i });
    fireEvent.pointerDown(exportMenuBtn, { button: 0, ctrlKey: false });

    const copyMdBtn = await screen.findByText('Copy as Markdown');
    fireEvent.click(copyMdBtn);

    expect((await screen.findByText('Copied as Markdown!')).getAttribute('role')).toBe('status');
    expect(storage.copyToClipboardSafe).toHaveBeenCalledTimes(1);
    const copied = vi.mocked(storage.copyToClipboardSafe).mock.calls[0][0];
    expect(copied).toBe(storage.exportSingleGroupAsMarkdown(testGroup));
    expect(copied.split('\n')[0]).toBe('## Frontend Frameworks (3 tabs)');
    expect(copied).toContain('- [React Documentation](https://react.dev)');
    expect(copied).toContain('- [Vue.js Official Guide](https://vuejs.org)');
    expect(copied).toContain('- [React GitHub Repo](https://github.com/facebook/react)');
  });

  // ===========================================================================
  // 7. Group Archival & Deletion Confirmations
  // ===========================================================================
  it('calls onArchiveGroup and closes when archive button clicked', async () => {
    render(
      <TabGroupInspectorModal
        isOpen={true}
        group={mockGroups[0]}
        onClose={mockOnClose}
        onGroupUpdated={mockOnGroupUpdated}
        onDeleteGroup={mockOnDeleteGroup}
        onArchiveGroup={mockOnArchiveGroup}
        isArchived={false}
      />
    );

    const archiveBtn = screen.getByRole('button', { name: /Archive/i });
    fireEvent.click(archiveBtn);

    expect(mockOnArchiveGroup).toHaveBeenCalledWith(101);
    // Archiving also dismisses the inspector once the collapse animation ends.
    await waitFor(() => expect(mockOnClose).toHaveBeenCalledTimes(1));
  });

  it('opens confirmation modal and invokes onDeleteGroup upon confirmation', async () => {
    render(
      <TabGroupInspectorModal
        isOpen={true}
        group={mockGroups[0]}
        onClose={mockOnClose}
        onGroupUpdated={mockOnGroupUpdated}
        onDeleteGroup={mockOnDeleteGroup}
      />
    );

    const deleteGroupBtn = screen.getByRole('button', { name: /Delete Collection/i });
    fireEvent.click(deleteGroupBtn);

    // Confirmation dialog appears
    expect(screen.getByText('Delete Collection?')).toBeTruthy();
    const confirmBtns = screen.getAllByRole('button', { name: 'Delete Collection' });
    fireEvent.click(confirmBtns[confirmBtns.length - 1]);

    expect(mockOnDeleteGroup).toHaveBeenCalledWith(101, 'Frontend Frameworks');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(mockOnClose).toHaveBeenCalledTimes(1));
  });

  it('calls onClose only after the collapse animation when the close button is clicked', () => {
    vi.useFakeTimers();
    render(
      <TabGroupInspectorModal
        isOpen={true}
        group={mockGroups[0]}
        onClose={mockOnClose}
        onGroupUpdated={mockOnGroupUpdated}
        onDeleteGroup={mockOnDeleteGroup}
      />
    );

    act(() => {
      vi.advanceTimersByTime(20); // opening animation frame
    });
    const closeBtn = screen.getByTitle('Close (Esc)');
    fireEvent.click(closeBtn);

    // The collapse animation runs first (280 ms without reduced motion).
    act(() => {
      vi.advanceTimersByTime(279);
    });
    expect(mockOnClose).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });

  // ===========================================================================
  // Audit remediation regressions
  // ===========================================================================
  describe('audit remediation', () => {
    const renderInspector = (extra: Partial<React.ComponentProps<typeof TabGroupInspectorModal>> = {}) =>
      render(
        <TabGroupInspectorModal
          isOpen={true}
          group={mockGroups[0]}
          onClose={mockOnClose}
          onGroupUpdated={mockOnGroupUpdated}
          onDeleteGroup={mockOnDeleteGroup}
          {...extra}
        />
      );

    it('lets each title set its own direction, so right-to-left ones are cut at their end', () => {
      renderInspector();
      expect(screen.getByText('React Documentation').closest('[dir="auto"]')).not.toBeNull();
    });

    it('is an accessible modal dialog labelled by the group name', () => {
      renderInspector();
      const dialog = screen.getByRole('dialog');
      expect(dialog.getAttribute('aria-modal')).toBe('true');
      const labelId = dialog.getAttribute('aria-labelledby')!;
      expect(document.getElementById(labelId)?.textContent).toBe('Frontend Frameworks');
    });

    it('undo after Extract restores the tabs and removes the extracted group', async () => {
      renderInspector();
      fireEvent.click(screen.getByRole('checkbox', { name: /Select React Documentation/i }));
      fireEvent.click(screen.getByRole('button', { name: /Extract/i }));

      await waitFor(() => expect(chromeMock.local.tabGroups).toHaveLength(2));

      fireEvent.click(await screen.findByRole('button', { name: /Undo/i }));

      await waitFor(() => expect(chromeMock.local.tabGroups).toEqual([testGroup]));
      await screen.findByText('Tab moved back');
    });

    it('undo after Extract changes nothing when the extracted tabs moved on', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      renderInspector();
      fireEvent.click(screen.getByRole('checkbox', { name: /Select React Documentation/i }));
      fireEvent.click(screen.getByRole('button', { name: /Extract/i }));
      const undo = await screen.findByRole('button', { name: /Undo/i });

      // The new collection is deleted in another window.
      chromeMock.local.seed({ tabGroups: [chromeMock.local.tabGroups[1]] });
      fireEvent.click(undo);

      expect((await screen.findByRole('alert')).textContent).toContain('the extracted collection was changed since');
      expect(storedTabs()).toEqual(['Vue.js Official Guide', 'React GitHub Repo']);
    });

    it('keeps the remaining selection pointed at the same tabs after a single delete', async () => {
      const { rerender } = renderInspector();
      fireEvent.click(screen.getByRole('checkbox', { name: /Select React GitHub Repo/i }));
      fireEvent.click(screen.getByRole('button', { name: /Delete React Documentation/i }));
      await waitFor(() => expect(storedTabs()).toEqual(['Vue.js Official Guide', 'React GitHub Repo']));

      rerender(
        <TabGroupInspectorModal
          isOpen={true}
          group={chromeMock.local.tabGroups[0]}
          onClose={mockOnClose}
          onGroupUpdated={mockOnGroupUpdated}
          onDeleteGroup={mockOnDeleteGroup}
        />
      );
      // The GitHub tab moved from index 2 to 1 and must still be the selected one
      expect(screen.getByRole('checkbox', { name: /Select React GitHub Repo/i }).getAttribute('aria-checked')).toBe('true');
      expect(screen.getByRole('checkbox', { name: /Select Vue.js Official Guide/i }).getAttribute('aria-checked')).toBe('false');
    });

    it('restores with the user preferences and reports the result', async () => {
      const prefs = { ...storage.DEFAULT_USER_PREFERENCES, lazyLoadRestoration: 'always' as const };
      renderInspector({ userPreferences: prefs });

      fireEvent.click(screen.getByRole('button', { name: /^Restore$/ }));

      await waitFor(() => {
        expect(storage.restoreTabGroup).toHaveBeenCalledWith(mockGroups[0], prefs, { destination: 'current_window', behavior: 'keep' });
      });
      expect((await screen.findByRole('status')).textContent).toContain('Restored 3 tabs');
    });

    it('Space on a focused button keeps its native action instead of toggling selection', () => {
      renderInspector();
      const addLink = screen.getByRole('button', { name: /Add Link/i });
      addLink.focus();
      fireEvent.keyDown(addLink, { key: ' ', code: 'Space' });
      expect(screen.getAllByRole('checkbox').every((c) => c.getAttribute('aria-checked') === 'false')).toBe(true);
    });

    it('Escape closes the delete confirmation without closing the inspector', async () => {
      renderInspector();
      fireEvent.click(screen.getByRole('button', { name: /Delete Collection/i }));
      const confirm = screen.getByRole('alertdialog');
      await waitFor(() => expect(confirm.contains(document.activeElement)).toBe(true)); // focus moves into it

      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });

      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(mockOnClose).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog')).toBeTruthy();
    });

    it('Alt+ArrowDown reorders the focused tab', async () => {
      renderInspector();
      fireEvent.keyDown(window, { key: 'ArrowDown' });
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown', altKey: true });
      await waitFor(() => expect(storage.reorderTabsInGroup).toHaveBeenCalledWith(101, 0, 1));
      screen.getByText('React Documentation moved to position 2 of 3');
    });

    it('the drop line is on the side of the row where the dragged tab lands', async () => {
      renderInspector();
      const row = (title: string) => screen.getByText(title).closest('[draggable]') as HTMLElement;
      const titles = mockGroups[0].tabs.map((t) => t.title);

      fireEvent.dragStart(row(titles[0]));
      fireEvent.dragOver(row(titles[2]));
      expect(row(titles[2]).className).toContain('border-b-primary');
      expect(row(titles[2]).className).not.toContain('border-t-primary');
      fireEvent.drop(row(titles[2]));
      await waitFor(() => expect(storage.reorderTabsInGroup).toHaveBeenCalledWith(101, 0, 2)); // now last

      fireEvent.dragStart(row(titles[2]));
      fireEvent.dragOver(row(titles[1]));
      expect(row(titles[1]).className).toContain('border-t-primary');
      expect(row(titles[1]).className).not.toContain('border-b-primary');
      fireEvent.dragEnd(row(titles[2]));
    });

    it('shows shortcuts the way this computer writes them', () => {
      const platform = vi.spyOn(window.navigator, 'platform', 'get');
      platform.mockReturnValue('Win32');
      const { unmount } = renderInspector();
      expect(screen.getByLabelText('Filter tabs in this collection').getAttribute('placeholder')).toContain('(Ctrl+F)');
      unmount();
      platform.mockReturnValue('MacIntel');
      renderInspector();
      expect(screen.getByLabelText('Filter tabs in this collection').getAttribute('placeholder')).toContain('(⌘F)');
      platform.mockRestore();
    });

    it('Backspace or Delete right after opening removes nothing', () => {
      renderInspector();
      const writes = chromeMock.local.writeCount;
      fireEvent.keyDown(window, { key: 'Delete' });
      fireEvent.keyDown(window, { key: 'Backspace' });
      expect(chromeMock.local.writeCount).toBe(writes);
      expect(storedTabs()).toHaveLength(3);
    });

    it('typing goes to the filter, and the down arrow goes from there to the first match', () => {
      renderInspector();
      const filter = screen.getByLabelText('Filter tabs in this collection');
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'v' });
      expect(document.activeElement).toBe(filter);

      fireEvent.change(filter, { target: { value: 'github' } });
      fireEvent.keyDown(filter, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: 'Select React GitHub Repo' }));
    });

    it('arrow keys move real focus between rows, and Delete removes the focused one', async () => {
      renderInspector();
      const row = (name: string) => screen.getByRole('checkbox', { name: `Select ${name}` });
      fireEvent.keyDown(window, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(row('React Documentation'));
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(row('Vue.js Official Guide'));
      // Only the current row is in the Tab order.
      expect(screen.getAllByRole('checkbox').map((c) => c.tabIndex)).toEqual([-1, 0, -1]);

      fireEvent.keyDown(document.activeElement!, { key: 'Backspace' });
      await waitFor(() => expect(storedTabs()).toEqual(['React Documentation', 'React GitHub Repo']));
    });

    // -------------------------------------------------------------------------
    // Undo
    // -------------------------------------------------------------------------
    it('Shift-click selects only the rows the filter shows', async () => {
      renderInspector();
      fireEvent.change(screen.getByLabelText('Filter tabs in this collection'), { target: { value: 'react' } });
      expect(screen.getAllByRole('checkbox')).toHaveLength(2);

      // The hidden Vue.js tab sits between these two.
      fireEvent.click(screen.getByRole('checkbox', { name: /Select React Documentation/i }));
      fireEvent.click(screen.getByRole('checkbox', { name: /Select React GitHub Repo/i }), { shiftKey: true });
      screen.getByText('2 tabs selected');

      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      await waitFor(() => expect(storedTabs()).toEqual(['Vue.js Official Guide']));
    });

    it('narrowing the filter drops hidden tabs from the selection', () => {
      renderInspector();
      fireEvent.click(screen.getByRole('checkbox', { name: /Select React Documentation/i }));
      fireEvent.click(screen.getByRole('checkbox', { name: /Select Vue.js Official Guide/i }));
      screen.getByText('2 tabs selected');

      fireEvent.click(screen.getByText('vuejs.org').closest('button')!);
      screen.getByText('1 tab selected');
    });

    it('Undo after a single delete puts the tab back, and keeps a link added meanwhile', async () => {
      renderInspector();
      fireEvent.click(screen.getByRole('button', { name: 'Delete React Documentation' }));
      const toast = await screen.findByRole('status');
      expect(toast.textContent).toContain('1 tab removed');
      expect(storedTabs()).toEqual(['Vue.js Official Guide', 'React GitHub Repo']);

      const stored = chromeMock.local.tabGroups[0];
      chromeMock.local.seed({ tabGroups: [{ ...stored, tabs: [...stored.tabs, { title: 'Added', url: 'https://added.dev' }] }] });
      fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));

      await screen.findByText('Tab restored');
      expect(storedTabs()).toEqual(['React Documentation', 'Vue.js Official Guide', 'React GitHub Repo', 'Added']);
    });

    it('Undo still works after the Inspector is closed', async () => {
      const { rerender } = renderInspector();
      fireEvent.click(screen.getByRole('button', { name: 'Delete React Documentation' }));
      const undo = await screen.findByRole('button', { name: 'Undo' });
      rerender(<TabGroupInspectorModal isOpen={false} group={null} onClose={mockOnClose} onGroupUpdated={mockOnGroupUpdated} onDeleteGroup={mockOnDeleteGroup} />);
      expect(screen.queryByRole('dialog')).toBeNull();

      fireEvent.click(undo);
      await waitFor(() => expect(chromeMock.local.tabGroups).toEqual([testGroup]));
    });

    it('Cmd+Z after a batch delete puts the original tabs back', async () => {
      renderInspector();
      fireEvent.click(screen.getByRole('checkbox', { name: /Select React Documentation/i }));
      fireEvent.click(screen.getByRole('checkbox', { name: /Select Vue.js Official Guide/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

      expect(await screen.findByText('2 tabs removed')).toBeTruthy();
      expect(storedTabs()).toEqual(['React GitHub Repo']);

      fireEvent.keyDown(window, { key: 'z', metaKey: true });

      await waitFor(() => expect(chromeMock.local.tabGroups).toEqual([testGroup]));
      await waitFor(() => expect(screen.queryByText('2 tabs removed')).toBeNull());
    });

    it('Cmd+Z does nothing when there is nothing to undo', () => {
      renderInspector();
      const writes = chromeMock.local.writeCount;
      fireEvent.keyDown(window, { key: 'z', metaKey: true });
      expect(chromeMock.local.writeCount).toBe(writes);
    });

    it('removes tabs of an archived collection, and Undo returns them to the Archive', async () => {
      const one = { ...testGroup, tabs: [testGroup.tabs[0]] };
      chromeMock.local.seed({ tabGroups: [], archivedGroups: [one] });
      renderInspector({ group: one, isArchived: true });
      fireEvent.click(screen.getByRole('button', { name: 'Delete React Documentation' }));
      await waitFor(() => expect(chromeMock.local.archivedGroups).toEqual([]));

      fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(chromeMock.local.archivedGroups).toEqual([one]));
      expect(chromeMock.local.tabGroups).toEqual([]);
    });

    it('reports an error when the tabs cannot be removed', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      renderInspector();
      chromeMock.local.failWritesWith = 'QUOTA_BYTES quota exceeded';
      fireEvent.click(screen.getByRole('button', { name: 'Delete React Documentation' }));

      expect((await screen.findByRole('alert')).textContent).toContain('Could not remove the tabs');
      expect(chromeMock.local.tabGroups).toEqual([testGroup]);
    });

    // -------------------------------------------------------------------------
    // Restore failures
    // -------------------------------------------------------------------------
    it('reports a rejected restore as an error', async () => {
      vi.mocked(storage.restoreTabGroup).mockRejectedValueOnce(new Error('Window was closed'));
      renderInspector();

      fireEvent.click(screen.getByRole('button', { name: /^Restore$/ }));

      expect((await screen.findByRole('alert')).textContent).toContain('Could not restore: Window was closed');
    });

    it('restores in a new window from the restore menu', async () => {
      renderInspector();
      fireEvent.pointerDown(screen.getByTitle('More restore options'), { button: 0, ctrlKey: false });
      fireEvent.click(await screen.findByText(/new window/i));

      await waitFor(() =>
        expect(storage.restoreTabGroup).toHaveBeenCalledWith(mockGroups[0], undefined, { destination: 'new_window', behavior: 'keep' })
      );
      expect((await screen.findByRole('status')).textContent).toContain('Restored 3 tabs');
    });

    // -------------------------------------------------------------------------
    // Keyboard close and focus trap
    // -------------------------------------------------------------------------
    it('calls onClose once when closed before the opening animation frame runs', () => {
      vi.useFakeTimers();
      renderInspector();

      // Close straight away, before the opening frame has run.
      fireEvent.click(screen.getByTitle('Close (Esc)'));
      act(() => {
        vi.advanceTimersByTime(20); // the opening frame would run here
      });
      // Without the fix the frame flips the state back to 'open', so a
      // second close is accepted and onClose fires twice.
      fireEvent.click(screen.getByTitle('Close (Esc)'));
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(mockOnClose).toHaveBeenCalledTimes(1);
    });

    it('Escape calls onClose once, after the close animation', () => {
      vi.useFakeTimers();
      renderInspector();
      // Let the opening animation frame run so the dialog is fully open.
      act(() => {
        vi.advanceTimersByTime(20);
      });

      fireEvent.keyDown(window, { key: 'Escape' });
      // A second Escape while collapsing is ignored.
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(mockOnClose).not.toHaveBeenCalled();

      act(() => {
        vi.advanceTimersByTime(279);
      });
      expect(mockOnClose).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(mockOnClose).toHaveBeenCalledTimes(1);
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(mockOnClose).toHaveBeenCalledTimes(1);
    });

    it('Tab and Shift+Tab wrap focus within the dialog', () => {
      renderInspector();
      const dialog = screen.getByRole('dialog');
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      );
      expect(focusables.length).toBeGreaterThan(2);
      const first = focusables[0];
      const last = focusables[focusables.length - 1];

      last.focus();
      const forward = fireEvent.keyDown(last, { key: 'Tab' });
      expect(forward).toBe(false); // default prevented
      expect(document.activeElement).toBe(first);

      const backward = fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
      expect(backward).toBe(false);
      expect(document.activeElement).toBe(last);

      // Tab from a middle element is left to the browser.
      const middle = focusables[1];
      middle.focus();
      expect(fireEvent.keyDown(middle, { key: 'Tab' })).toBe(true);
      expect(document.activeElement).toBe(middle);
    });

    // -------------------------------------------------------------------------
    // Batch bar actions
    // -------------------------------------------------------------------------
    it('Open selected opens one background tab per selected URL', async () => {
      const create = vi.fn((_props: chrome.tabs.CreateProperties) => Promise.resolve({} as chrome.tabs.Tab));
      chromeMock.chrome.tabs = { create };
      renderInspector();

      fireEvent.click(screen.getByRole('checkbox', { name: /Select React Documentation/i }));
      fireEvent.click(screen.getByRole('checkbox', { name: /Select React GitHub Repo/i }));
      const toolbar = screen.getByRole('toolbar', { name: 'Selected tabs actions' });
      fireEvent.click(within(toolbar).getByRole('button', { name: 'Open' }));

      await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
      expect(create.mock.calls.map((c) => c[0])).toEqual([
        { url: 'https://react.dev', active: false },
        { url: 'https://github.com/facebook/react', active: false },
      ]);
    });

    it('Copy selected copies the selected URLs and confirms it', async () => {
      renderInspector();
      fireEvent.click(screen.getByRole('checkbox', { name: /Select React Documentation/i }));
      fireEvent.click(screen.getByRole('checkbox', { name: /Select React GitHub Repo/i }));
      const toolbar = screen.getByRole('toolbar', { name: 'Selected tabs actions' });
      fireEvent.click(within(toolbar).getByRole('button', { name: 'Copy' }));

      expect(await screen.findByText('Copied 2 URLs!')).toBeTruthy();
      expect(storage.copyToClipboardSafe).toHaveBeenCalledWith('https://react.dev\nhttps://github.com/facebook/react');
    });

    it('shows "Copy failed" when the clipboard write fails', async () => {
      vi.mocked(storage.copyToClipboardSafe).mockResolvedValueOnce(false);
      renderInspector();
      fireEvent.click(screen.getByRole('button', { name: 'Copy URL of Vue.js Official Guide' }));

      expect(await screen.findByText('Copy failed')).toBeTruthy();
      expect(storage.copyToClipboardSafe).toHaveBeenCalledWith('https://vuejs.org');
      expect(screen.queryByText('URL Copied!')).toBeNull();
    });

    // -------------------------------------------------------------------------
    // Archived groups
    // -------------------------------------------------------------------------
    it('Unarchive calls onUnarchiveGroup and closes the inspector', async () => {
      const onUnarchiveGroup = vi.fn();
      renderInspector({ isArchived: true, onUnarchiveGroup, onArchiveGroup: mockOnArchiveGroup });

      expect(screen.queryByRole('button', { name: /^Archive$/ })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /Unarchive/ }));

      expect(onUnarchiveGroup).toHaveBeenCalledWith(101);
      expect(mockOnArchiveGroup).not.toHaveBeenCalled();
      await waitFor(() => expect(mockOnClose).toHaveBeenCalledTimes(1));
    });

    it('rejects invalid URLs when adding a link', async () => {
      renderInspector();
      fireEvent.click(screen.getByRole('button', { name: /Add Link/i }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Link URL' }), { target: { value: 'not a url' } });
      fireEvent.click(screen.getByRole('button', { name: /^Add$/ }));

      expect((await screen.findByRole('alert')).textContent).toMatch(/valid web address/i);
      expect(storage.addTabToGroup).not.toHaveBeenCalled();
    });
  });
});
