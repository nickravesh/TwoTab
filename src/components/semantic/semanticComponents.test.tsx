import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { ConsentDialog } from './ConsentDialog';
import { ProgressDialog } from './ProgressDialog';
import { GroupingPreviewDialog } from './GroupingPreviewDialog';
import type { ClusterGroup } from '@/lib/semantic';
import type { Tab } from '@/lib/storage';

describe('Semantic UI Components DOM Rendering & Interaction Suite', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('<ConsentDialog />', () => {
    it('renders consent disclosure with model size, privacy guarantees, and action buttons', () => {
      const handleConfirm = vi.fn();
      const handleOpenChange = vi.fn();

      render(
        <ConsentDialog
          open={true}
          onOpenChange={handleOpenChange}
          onConfirm={handleConfirm}
        />
      );

      expect(screen.getByText('Enable Intelligent Tab Grouping')).toBeDefined();
      expect(screen.getByText(/~23 MB One-Time Download/i)).toBeDefined();
      expect(screen.getByText(/100% Local & Private/i)).toBeDefined();
      expect(screen.getByText(/Works Offline/i)).toBeDefined();

      const downloadBtn = screen.getByRole('button', { name: /Download & Enable/i });
      fireEvent.click(downloadBtn);

      expect(handleOpenChange).toHaveBeenCalledWith(false);
      expect(handleConfirm).toHaveBeenCalled();
    });

    it('cancels without confirming when Cancel button is clicked', () => {
      const handleConfirm = vi.fn();
      const handleOpenChange = vi.fn();

      render(
        <ConsentDialog
          open={true}
          onOpenChange={handleOpenChange}
          onConfirm={handleConfirm}
        />
      );

      const cancelBtn = screen.getByRole('button', { name: /Cancel/i });
      fireEvent.click(cancelBtn);

      expect(handleOpenChange).toHaveBeenCalledWith(false);
      expect(handleConfirm).not.toHaveBeenCalled();
    });
  });

  describe('<ProgressDialog />', () => {
    it('renders downloading stage with progress percentage and file info', () => {
      render(
        <ProgressDialog
          open={true}
          stage="downloading"
          downloadProgress={{
            status: 'progress',
            file: 'onnx/model.onnx',
            progress: 45.6,
          }}
          error={null}
        />
      );

      expect(screen.getByText('Downloading Local AI Model...')).toBeDefined();
      expect(screen.getByText(/46%/)).toBeDefined();
    });

    it('displays file-specific details for config and tokenizer downloads without progress percentage', () => {
      render(
        <ProgressDialog
          open={true}
          stage="downloading"
          downloadProgress={{
            status: 'initiate',
            file: 'tokenizer.json',
          }}
          error={null}
        />
      );

      expect(screen.getByText(/Acquiring tokenizer\.json into local cache\.\.\./i)).toBeDefined();
    });

    it('triggers onCancel when Cancel button is clicked during downloading', () => {
      const handleCancel = vi.fn();
      render(
        <ProgressDialog
          open={true}
          stage="downloading"
          downloadProgress={null}
          error={null}
          onCancel={handleCancel}
        />
      );

      const cancelBtn = screen.getByRole('button', { name: /Cancel/i });
      fireEvent.click(cancelBtn);
      expect(handleCancel).toHaveBeenCalledTimes(1);
    });

    it('renders loading and embedding stages correctly', () => {
      const { rerender } = render(
        <ProgressDialog
          open={true}
          stage="loading"
          downloadProgress={null}
          error={null}
          onCancel={vi.fn()}
        />
      );

      expect(screen.getByText('Initializing ONNX WebAssembly Runtime...')).toBeDefined();

      rerender(
        <ProgressDialog
          open={true}
          stage="embedding"
          downloadProgress={null}
          error={null}
          onCancel={vi.fn()}
        />
      );

      expect(screen.getByText('Analyzing Tab Semantics...')).toBeDefined();
    });

    it('renders the clustering stage with its own title, description and a Cancel action', () => {
      const handleCancel = vi.fn();
      render(
        <ProgressDialog
          open={true}
          stage="clustering"
          downloadProgress={null}
          error={null}
          onCancel={handleCancel}
        />
      );

      expect(screen.getByText('Discovering Related Tab Groups...')).toBeDefined();
      expect(screen.getByText(/complete-linkage agglomerative clustering/i)).toBeDefined();
      expect(screen.getByText(/Running on this device/i)).toBeDefined();
      expect(screen.queryByText('Analysis Failed')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(handleCancel).toHaveBeenCalledTimes(1);
    });

    it('renders error stage with error message and close button', () => {
      const handleCancel = vi.fn();
      render(
        <ProgressDialog
          open={true}
          stage="error"
          downloadProgress={null}
          error="Network timeout downloading ONNX weights"
          onCancel={handleCancel}
        />
      );

      expect(screen.getByText('Analysis Failed')).toBeDefined();
      expect(screen.getByText('Network timeout downloading ONNX weights')).toBeDefined();

      const closeBtns = screen.getAllByRole('button', { name: /Close/i });
      fireEvent.click(closeBtns[0]);
      expect(handleCancel).toHaveBeenCalled();
    });
  });

  describe('<GroupingPreviewDialog />', () => {
    const mockClusters: ClusterGroup[] = [
      {
        id: 'cluster-1',
        name: 'Django & Python Web Development',
        color: 'blue',
        coherenceScore: 0.88,
        tabs: [
          { title: 'Django Authentication', url: 'https://docs.djangoproject.com/en/5.0/topics/auth/' },
          { title: 'Django REST Framework', url: 'https://www.django-rest-framework.org/' },
        ],
      },
      {
        id: 'cluster-2',
        name: 'PostgreSQL Database Optimization',
        color: 'green',
        coherenceScore: 0.82,
        tabs: [
          { title: 'PostgreSQL Indexes', url: 'https://www.postgresql.org/docs/current/indexes.html' },
          { title: 'EXPLAIN ANALYZE Guide', url: 'https://pgmustard.com/docs/explain' },
        ],
      },
    ];

    const mockUngrouped: Tab[] = [
      { title: 'Radiohead Spotify', url: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb' },
    ];

    it('stays open when applying fails and closes when it succeeds', async () => {
      const handleOpenChange = vi.fn();
      const failingApply = vi.fn().mockResolvedValue(false);

      const { rerender } = render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={handleOpenChange}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          onApply={failingApply}
          onCancel={vi.fn()}
        />
      );
      fireEvent.click(screen.getByRole('button', { name: /^Apply/i }));
      await waitFor(() => expect(failingApply).toHaveBeenCalled());
      expect(handleOpenChange).not.toHaveBeenCalledWith(false);

      const succeedingApply = vi.fn().mockResolvedValue(true);
      rerender(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={handleOpenChange}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          onApply={succeedingApply}
          onCancel={vi.fn()}
        />
      );
      fireEvent.click(screen.getByRole('button', { name: /^Apply/i }));
      await waitFor(() => expect(handleOpenChange).toHaveBeenCalledWith(false));
    });

    it('renders proposed clusters, tab lists, ungrouped bucket, and count labels', () => {
      const handleApply = vi.fn();
      const handleCancel = vi.fn();
      const handleOpenChange = vi.fn();

      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={handleOpenChange}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          onApply={handleApply}
          onCancel={handleCancel}
        />
      );

      expect(screen.getByText('Review Intelligent Grouping Proposal')).toBeDefined();
      expect(screen.getByText('Django & Python Web Development')).toBeDefined();
      expect(screen.getByText('PostgreSQL Database Optimization')).toBeDefined();
      expect(screen.getByText('Django Authentication')).toBeDefined();
      expect(screen.getByText(/Not grouped \(\d+ tabs?\)/i)).toBeDefined();
      expect(screen.getByText(/These stay in the collections they are in now/i)).toBeDefined();
    });

    it('allows in-place renaming of a proposed cluster group', async () => {
      const handleApply = vi.fn();
      const handleCancel = vi.fn();
      const handleOpenChange = vi.fn();

      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={handleOpenChange}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          onApply={handleApply}
          onCancel={handleCancel}
        />
      );

      const renameBtns = screen.getAllByTitle('Rename group');
      fireEvent.click(renameBtns[0]);

      const editInput = screen.getByDisplayValue('Django & Python Web Development');
      fireEvent.change(editInput, { target: { value: 'Custom Python Backend Suite' } });

      const saveBtn = screen.getByTitle('Save name');
      fireEvent.click(saveBtn);

      await waitFor(() => {
        expect(screen.getByText('Custom Python Backend Suite')).toBeDefined();
      });

      const applyBtn = screen.getByRole('button', { name: /Apply Grouping/i });
      fireEvent.click(applyBtn);

      await waitFor(() => {
        expect(handleApply).toHaveBeenCalledWith(
          expect.arrayContaining([
            expect.objectContaining({ name: 'Custom Python Backend Suite' }),
          ])
        );
        expect(handleApply.mock.calls[0]).toHaveLength(1);
      });
    });

    it('flushes in-progress rename automatically when Apply Grouping is clicked without hitting Enter', async () => {
      const handleApply = vi.fn();
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          onApply={handleApply}
          onCancel={vi.fn()}
        />
      );

      const renameBtns = screen.getAllByTitle('Rename group');
      fireEvent.click(renameBtns[0]);

      const editInput = screen.getByDisplayValue('Django & Python Web Development');
      fireEvent.change(editInput, { target: { value: 'Flushed Without Enter' } });

      // Click Apply directly while input is active
      const applyBtn = screen.getByRole('button', { name: /Apply Grouping/i });
      fireEvent.click(applyBtn);

      await waitFor(() => {
        expect(handleApply).toHaveBeenCalledWith(
          expect.arrayContaining([
            expect.objectContaining({ name: 'Flushed Without Enter' }),
          ])
        );
        expect(handleApply.mock.calls[0]).toHaveLength(1);
      });
    });

    it('cancels rename on Escape key without modifying the cluster name', () => {
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          onApply={vi.fn()}
          onCancel={vi.fn()}
        />
      );

      const renameBtns = screen.getAllByTitle('Rename group');
      fireEvent.click(renameBtns[0]);

      const editInput = screen.getByDisplayValue('Django & Python Web Development');
      fireEvent.change(editInput, { target: { value: 'Cancelled Change' } });
      fireEvent.keyDown(editInput, { key: 'Escape' });

      expect(screen.queryByDisplayValue('Cancelled Change')).toBeNull();
      expect(screen.getByText('Django & Python Web Development')).toBeDefined();
    });

    it('gracefully renders tabs with internal or malformed URLs without crashing', () => {
      const edgeCaseClusters: ClusterGroup[] = [
        {
          id: 'cluster-edge',
          name: 'Edge Case Tabs',
          color: 'purple',
          coherenceScore: 0.9,
          tabs: [
            { title: 'Chrome Settings', url: 'chrome://settings' },
            { title: 'Blank Tab', url: 'about:blank' },
            { title: 'Malformed URL Tab', url: 'ht tp://broken url/' },
          ],
        },
      ];

      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={edgeCaseClusters}
          ungroupedTabs={[]}
          onApply={vi.fn()}
          onCancel={vi.fn()}
        />
      );

      expect(screen.getByText('Chrome Settings')).toBeDefined();
      expect(screen.getByText('Blank Tab')).toBeDefined();
      expect(screen.getByText('Malformed URL Tab')).toBeDefined();
    });

    it('renders empty fallback state when no clusters could be formed', () => {
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={[]}
          ungroupedTabs={mockUngrouped}
          onApply={vi.fn()}
          onCancel={vi.fn()}
        />
      );

      expect(screen.getByText('No confident groups found')).toBeDefined();
    });

    it('renders proposal cards with semantic cohesion and domain summaries', () => {
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          onApply={vi.fn()}
          onCancel={vi.fn()}
        />
      );

      expect(screen.getByText('Django & Python Web Development')).toBeDefined();
      expect(screen.getAllByText(/Cohesion/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText('2 tabs').length).toBeGreaterThan(0);
    });

    it('dissolves a two-tab cluster into ungrouped when one of its tabs is excluded', () => {
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          onApply={vi.fn()}
          onCancel={vi.fn()}
        />
      );

      expect(screen.getByText('Not grouped (1 tab)')).toBeDefined();

      // Exclude "Django Authentication" (first tab of cluster-1)
      fireEvent.click(screen.getAllByTitle('Exclude from group')[0]);

      // Only one tab would remain, so the whole cluster dissolves: both its
      // tabs join the single pre-existing ungrouped tab.
      expect(screen.queryByText('Django & Python Web Development')).toBeNull();
      expect(screen.getByText('Not grouped (3 tabs)')).toBeDefined();
      expect(screen.getByText('PostgreSQL Database Optimization')).toBeDefined();
      expect(screen.getByRole('button', { name: 'Apply Grouping (1 group)' })).toBeDefined();
    });

    it('removes an excluded tab from a larger cluster and sends it to ungrouped in the Apply payload', async () => {
      const threeTabCluster: ClusterGroup = {
        id: 'cluster-3',
        name: 'Python Docs',
        color: 'blue',
        coherenceScore: 0.9,
        tabs: [
          { title: 'Python Tutorial', url: 'https://docs.python.org/3/tutorial/' },
          { title: 'Python Library', url: 'https://docs.python.org/3/library/' },
          { title: 'Python Glossary', url: 'https://docs.python.org/3/glossary.html' },
        ],
      };
      const handleApply = vi.fn().mockResolvedValue(true);
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={[threeTabCluster]}
          ungroupedTabs={mockUngrouped}
          onApply={handleApply}
          onCancel={vi.fn()}
        />
      );

      expect(screen.getByText('3 tabs included')).toBeDefined();
      // Exclude "Python Library" (second tab)
      fireEvent.click(screen.getAllByTitle('Exclude from group')[1]);

      expect(screen.getByText('2 tabs included')).toBeDefined();
      expect(screen.getByText('Not grouped (2 tabs)')).toBeDefined();
      // The excluded tab now has a "Move to" control, i.e. it lives in the ungrouped shelf.
      const excludedRow = screen.getByText('Python Library').parentElement!.parentElement!;
      expect(within(excludedRow).getByRole('button', { name: /Move to/i })).toBeDefined();
      // Only the two remaining tabs can still be excluded from the cluster.
      expect(screen.getAllByTitle('Exclude from group')).toHaveLength(2);

      fireEvent.click(screen.getByRole('button', { name: 'Apply Grouping (1 group)' }));
      await waitFor(() => expect(handleApply).toHaveBeenCalledTimes(1));

      // Only the groups are sent: the excluded tab is simply not in any of
      // them, so it stays in its current collection.
      const [appliedClusters] = handleApply.mock.calls[0];
      expect(handleApply.mock.calls[0]).toHaveLength(1);
      expect(appliedClusters).toHaveLength(1);
      expect(appliedClusters[0].tabs.map((t: Tab) => t.title)).toEqual(['Python Tutorial', 'Python Glossary']);
      expect(screen.getByText('Not grouped (2 tabs)')).toBeDefined();
    });

    describe('granularity presets', () => {
      // Two pairs of tabs whose embeddings have cosine similarity 0.73 within a
      // pair and 0 across pairs: grouped at Broad (0.64), split at Focused (0.76).
      const DIMS = 384;
      const vec = (entries: Record<number, number>) => {
        const v = new Float32Array(DIMS);
        for (const [i, x] of Object.entries(entries)) v[Number(i)] = x;
        return v;
      };
      const sin = Math.sqrt(1 - 0.73 * 0.73);
      const granularityItems = [
        { tab: { title: 'Kubernetes pod scheduling guide', url: 'https://kubernetes.io/docs/scheduling/' }, embedding: vec({ 0: 1 }) },
        { tab: { title: 'Kubernetes deployment rollout strategies', url: 'https://kubernetes.io/docs/deployments/' }, embedding: vec({ 0: 0.73, 1: sin }) },
        { tab: { title: 'Sourdough bread starter recipe', url: 'https://www.kingarthurbaking.com/sourdough' }, embedding: vec({ 2: 1 }) },
        { tab: { title: 'Sourdough bread hydration ratios', url: 'https://www.seriouseats.com/sourdough-hydration' }, embedding: vec({ 2: 0.73, 3: sin }) },
      ];

      const renderWithItems = (onApply = vi.fn().mockResolvedValue(true)) =>
        render(
          <GroupingPreviewDialog
            open={true}
            onOpenChange={vi.fn()}
            clusters={mockClusters}
            ungroupedTabs={mockUngrouped}
            items={granularityItems}
            onApply={onApply}
            onCancel={vi.fn()}
          />
        );

      it('replaces the proposal with a fresh in-memory clustering when a preset is chosen', () => {
        renderWithItems();
        expect(screen.getByText('Found 2 semantic groups across 5 tabs')).toBeDefined();

        fireEvent.click(screen.getByRole('button', { name: 'Tight & Focused' }));

        // At 0.76 neither pair reaches the threshold: no groups, the four item tabs are ungrouped.
        expect(screen.queryByText('Django & Python Web Development')).toBeNull();
        expect(screen.getByText('No confident groups found')).toBeDefined();
        expect(screen.getByText('Found 0 semantic groups across 4 tabs')).toBeDefined();
        expect(screen.getByText('Not grouped (4 tabs)')).toBeDefined();

        fireEvent.click(screen.getByRole('button', { name: 'Broad Themes' }));

        // At 0.64 each pair forms its own group.
        expect(screen.getByText('Found 2 semantic groups across 4 tabs')).toBeDefined();
        expect(screen.queryByText('No confident groups found')).toBeNull();
        expect(screen.getAllByText('2 tabs included')).toHaveLength(2);
        expect(screen.queryByText(/^Not grouped/)).toBeNull();
        expect(screen.getByText('Kubernetes pod scheduling guide')).toBeDefined();
        expect(screen.getByText('Sourdough bread hydration ratios')).toBeDefined();
      });

      it('asks before re-clustering over custom edits and keeps the edits when cancelled', () => {
        renderWithItems();

        fireEvent.click(screen.getAllByTitle('Dissolve group into ungrouped')[0]);
        expect(screen.getByText('Found 1 semantic group across 5 tabs')).toBeDefined();

        fireEvent.click(screen.getByRole('button', { name: 'Tight & Focused' }));
        expect(screen.getByText(/Re-clustering will recalculate groups from scratch/i)).toBeDefined();
        // Nothing re-clustered yet.
        expect(screen.getByText('Found 1 semantic group across 5 tabs')).toBeDefined();

        const banner = screen.getByText(/Re-clustering will recalculate groups from scratch/i).parentElement!;
        fireEvent.click(within(banner).getByRole('button', { name: 'Cancel' }));
        expect(screen.queryByText(/Re-clustering will recalculate groups from scratch/i)).toBeNull();
        expect(screen.getByText('Found 1 semantic group across 5 tabs')).toBeDefined();

        fireEvent.click(screen.getByRole('button', { name: 'Tight & Focused' }));
        fireEvent.click(screen.getByRole('button', { name: 'Re-cluster' }));
        expect(screen.queryByText(/Re-clustering will recalculate groups from scratch/i)).toBeNull();
        expect(screen.getByText('Found 0 semantic groups across 4 tabs')).toBeDefined();
      });
    });

    it('displays cached scan badge and relative time when cachedTimestamp is provided', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-03-01T12:00:00Z'));
      const fiveMinsAgo = Date.now() - 5 * 60 * 1000;
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          cachedTimestamp={fiveMinsAgo}
          onApply={vi.fn()}
          onCancel={vi.fn()}
        />
      );

      expect(screen.getByText(/Cached scan · 5m ago/i)).toBeDefined();
    });

    it('triggers onRescan directly when Re-scan button is clicked without custom edits', () => {
      const handleRescan = vi.fn();
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          cachedTimestamp={Date.now()}
          onRescan={handleRescan}
          onApply={vi.fn()}
          onCancel={vi.fn()}
        />
      );

      const rescanBtn = screen.getByRole('button', { name: /Re-scan/i });
      fireEvent.click(rescanBtn);
      expect(handleRescan).toHaveBeenCalledTimes(1);
    });

    it('guards re-scan with a confirmation banner when custom edits have been made', () => {
      const handleRescan = vi.fn();
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          cachedTimestamp={Date.now()}
          onRescan={handleRescan}
          onApply={vi.fn()}
          onCancel={vi.fn()}
        />
      );

      // Make a custom edit: rename cluster
      const renameBtns = screen.getAllByTitle('Rename group');
      fireEvent.click(renameBtns[0]);
      const editInput = screen.getByDisplayValue('Django & Python Web Development');
      fireEvent.change(editInput, { target: { value: 'Modified Name' } });
      const saveBtn = screen.getByTitle('Save name');
      fireEvent.click(saveBtn);

      // Click Re-scan
      const rescanBtn = screen.getByRole('button', { name: /Re-scan/i });
      fireEvent.click(rescanBtn);

      // Verify safety confirmation banner is displayed
      expect(screen.getByText(/Running a fresh scan will recalculate all groups from scratch/i)).toBeDefined();
      expect(handleRescan).not.toHaveBeenCalled();

      // Click confirm Re-scan button in banner
      const confirmBtns = screen.getAllByRole('button', { name: /Re-scan/i });
      const bannerConfirmBtn = confirmBtns[confirmBtns.length - 1];
      fireEvent.click(bannerConfirmBtn);
      expect(handleRescan).toHaveBeenCalledTimes(1);
    });

    it('filters visible tabs in cards when search query matches specific tabs', () => {
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          onApply={vi.fn()}
          onCancel={vi.fn()}
        />
      );

      const searchInput = screen.getByPlaceholderText(/Search tabs or domains/i);
      fireEvent.change(searchInput, { target: { value: 'Authentication' } });

      // Tab matching "Authentication" should be visible
      expect(screen.getByText('Django Authentication')).toBeDefined();
      // Tab not matching should be hidden
      expect(screen.queryByText('Django REST Framework')).toBeNull();
      // Match summary in card footer
      expect(screen.getByText('1 of 2 tabs match')).toBeDefined();
    });

    it('calls onCancel from the footer Cancel button without applying', () => {
      const handleCancel = vi.fn();
      const handleApply = vi.fn();
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          onApply={handleApply}
          onCancel={handleCancel}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(handleCancel).toHaveBeenCalledTimes(1);
      expect(handleApply).not.toHaveBeenCalled();
    });

    it('disables Apply and Cancel while applying so a double click applies only once', async () => {
      let resolveApply!: (applied: boolean) => void;
      const handleApply = vi.fn(
        () => new Promise<boolean>((resolve) => { resolveApply = resolve; })
      );
      const handleOpenChange = vi.fn();
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={handleOpenChange}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          onApply={handleApply}
          onCancel={vi.fn()}
        />
      );

      const applyBtn = screen.getByRole('button', { name: 'Apply Grouping (2 groups)' });
      fireEvent.click(applyBtn);
      fireEvent.click(applyBtn);

      const applyingBtn = await screen.findByRole('button', { name: 'Applying...' });
      expect((applyingBtn as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(applyingBtn);
      expect(handleApply).toHaveBeenCalledTimes(1);

      resolveApply(true);
      await waitFor(() => expect(handleOpenChange).toHaveBeenCalledWith(false));
      expect(handleApply).toHaveBeenCalledTimes(1);
      const enabledBtn = await screen.findByRole('button', { name: 'Apply Grouping (2 groups)' });
      expect((enabledBtn as HTMLButtonElement).disabled).toBe(false);
    });

    it('ignores a rename to whitespace and keeps the previous name', async () => {
      const handleApply = vi.fn().mockResolvedValue(true);
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          onApply={handleApply}
          onCancel={vi.fn()}
        />
      );

      fireEvent.click(screen.getAllByTitle('Rename group')[0]);
      fireEvent.change(screen.getByDisplayValue('Django & Python Web Development'), {
        target: { value: '   ' },
      });
      fireEvent.click(screen.getByTitle('Save name'));

      expect(screen.queryByTitle('Save name')).toBeNull();
      expect(screen.getByText('Django & Python Web Development')).toBeDefined();

      fireEvent.click(screen.getByRole('button', { name: 'Apply Grouping (2 groups)' }));
      await waitFor(() => expect(handleApply).toHaveBeenCalledTimes(1));
      expect(handleApply.mock.calls[0][0].map((c: ClusterGroup) => c.name)).toEqual([
        'Django & Python Web Development',
        'PostgreSQL Database Optimization',
      ]);
    });

    it('applies a color picked from the group options menu', async () => {
      const handleApply = vi.fn().mockResolvedValue(true);
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          onApply={handleApply}
          onCancel={vi.fn()}
        />
      );

      fireEvent.pointerDown(screen.getAllByRole('button', { name: 'Group options' })[0]);
      const redSwatch = await screen.findByTitle('Red');
      expect(redSwatch.className).not.toContain('ring-2');
      fireEvent.click(redSwatch);
      // The picked swatch is now marked as the current color.
      await waitFor(() => expect(screen.getByTitle('Red').className).toContain('ring-2'));
      expect(screen.getByTitle('Blue').className).not.toContain('ring-2');

      // Swatches are plain buttons, so the menu stays open until dismissed.
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

      fireEvent.click(screen.getByRole('button', { name: 'Apply Grouping (2 groups)' }));
      await waitFor(() => expect(handleApply).toHaveBeenCalledTimes(1));
      const appliedClusters: ClusterGroup[] = handleApply.mock.calls[0][0];
      expect(appliedClusters.map((c) => [c.id, c.color])).toEqual([
        ['cluster-1', 'red'],
        ['cluster-2', 'green'],
      ]);
    });
  });

  describe('Advanced Studio Controls & Two-Way Tab Flow', () => {
    const mockClusters: ClusterGroup[] = [
      {
        id: 'c-web',
        name: 'Web Frameworks',
        color: 'blue',
        coherenceScore: 0.85,
        tabs: [
          { title: 'React Documentation', url: 'https://react.dev' },
          { title: 'Next.js Framework', url: 'https://nextjs.org' },
        ],
      },
    ];

    const mockUngrouped: Tab[] = [
      { title: 'Vue.js Progressive Framework', url: 'https://vuejs.org' },
    ];

    it('filters tabs in real-time when typing in studio search input', () => {
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          onApply={vi.fn()}
          onCancel={vi.fn()}
        />
      );

      const searchInput = screen.getByPlaceholderText('Search tabs or domains...');
      fireEvent.change(searchInput, { target: { value: 'React' } });

      expect(screen.getByText('React Documentation')).toBeDefined();
      expect(screen.queryByText('Vue.js Progressive Framework')).toBeNull();

      // Clear search via clear button
      const clearBtn = screen.getByTitle('Clear search');
      fireEvent.click(clearBtn);

      expect(screen.getByText('Vue.js Progressive Framework')).toBeDefined();
    });

    it('dissolves an entire cluster into ungrouped with one click on the trash button', () => {
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          onApply={vi.fn()}
          onCancel={vi.fn()}
        />
      );

      const dissolveBtn = screen.getByTitle('Dissolve group into ungrouped');
      fireEvent.click(dissolveBtn);

      // Web Frameworks should no longer be a cluster
      expect(screen.queryByText('Web Frameworks')).toBeNull();
      // All its tabs are now in Ungrouped
      expect(screen.getByText(/Not grouped \(3 tabs\)/i)).toBeDefined();
    });

    it('allows moving an ungrouped tab into an existing group', async () => {
      const handleApply = vi.fn().mockResolvedValue(true);
      render(
        <GroupingPreviewDialog
          open={true}
          onOpenChange={vi.fn()}
          clusters={mockClusters}
          ungroupedTabs={mockUngrouped}
          onApply={handleApply}
          onCancel={vi.fn()}
        />
      );

      expect(screen.getByText('2 tabs included')).toBeDefined();
      fireEvent.pointerDown(screen.getByRole('button', { name: /Move to/i }));

      // The menu item only exists once the Radix menu has opened.
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Web Frameworks' }));

      await waitFor(() => expect(screen.getByText('3 tabs included')).toBeDefined());
      expect(screen.queryByText(/^Not grouped/)).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Apply Grouping (1 group)' }));
      await waitFor(() => expect(handleApply).toHaveBeenCalledTimes(1));
      const [appliedClusters] = handleApply.mock.calls[0];
      expect(appliedClusters[0].tabs.map((t: Tab) => t.title)).toEqual([
        'React Documentation',
        'Next.js Framework',
        'Vue.js Progressive Framework',
      ]);
    });
  });
});
