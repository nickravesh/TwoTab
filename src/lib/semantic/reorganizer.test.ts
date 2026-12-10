import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installChromeMock, type MemoryStorageArea } from '../../../tests/helpers/chromeMock';
import {
  applyReorganization,
  rollbackReorganization,
  LIBRARY_CHANGED_ERROR,
} from './reorganizer';
import type { ReorganizationPlan } from './types';
import type { TabGroup } from '../storage';
import { getRollingBackupSnapshots } from '../storage';

describe('Storage Safety & Reorganization (reorganizer.ts)', () => {
  let mockStorage: MemoryStorageArea;

  const initialGroups: TabGroup[] = [
    {
      id: 101,
      date: '2026-10-01T10:00:00Z',
      name: 'Unorganized Mess',
      color: 'blue',
      tabs: [
        { title: 'Django Auth', url: 'https://docs.djangoproject.com/auth' },
        { title: 'PostgreSQL Indexing', url: 'https://postgresql.org/index' },
      ],
    },
    {
      id: 102,
      date: '2026-10-01T11:00:00Z',
      name: 'Untouched Work',
      color: 'grey',
      tabs: [{ title: 'Work Jira', url: 'https://jira.company.com' }],
    },
  ];

  beforeEach(() => {
    mockStorage = installChromeMock({
      local: { tabGroups: initialGroups, archivedGroups: [] },
    }).local;
  });

  it('creates rolling backup before applying reorganization', async () => {
    const plan: ReorganizationPlan = {
      originalGroups: [initialGroups[0]],
      proposedGroups: [
        {
          id: 201,
          date: new Date().toISOString(),
          name: 'Django Group',
          color: 'green',
          tabs: [{ title: 'Django Auth', url: 'https://docs.djangoproject.com/auth' }],
        },
      ],
      ungroupedTabs: [{ title: 'PostgreSQL Indexing', url: 'https://postgresql.org/index' }],
    };

    const res = await applyReorganization(plan);
    expect(res.success).toBe(true);
    expect(res.snapshotTimestamp).toBeGreaterThan(0);

    const snapshots = await getRollingBackupSnapshots();
    const used = snapshots.find((snap) => snap.timestamp === res.snapshotTimestamp);
    // Original 2 groups preserved in the snapshot used for Undo
    expect(used?.data.tabGroups).toEqual(initialGroups);

    // Leftovers land in a grey "Ungrouped Tabs" group right after the proposed
    // group, at the position of the scanned group; the unrelated group follows.
    const stored = mockStorage.tabGroups;
    expect(stored.map((g) => g.name)).toEqual(['Django Group', 'Ungrouped Tabs', 'Untouched Work']);
    expect(stored[1].color).toBe('grey');
    expect(stored[1].tabs).toEqual([{ title: 'PostgreSQL Indexing', url: 'https://postgresql.org/index' }]);
    expect(stored[2]).toEqual(initialGroups[1]);
  });

  it('preserves unrelated groups and replaces targeted group with proposed groups', async () => {
    const plan: ReorganizationPlan = {
      originalGroups: [initialGroups[0]],
      proposedGroups: [
        {
          id: 301,
          date: new Date().toISOString(),
          name: 'Clean Django',
          color: 'purple',
          tabs: [{ title: 'Django Auth', url: 'https://docs.djangoproject.com/auth' }],
        },
      ],
      ungroupedTabs: [],
    };

    const res = await applyReorganization(plan);
    expect(res.success).toBe(true);

    const stored = mockStorage.tabGroups;
    expect(stored.some((g) => g.name === 'Clean Django')).toBe(true);
    expect(stored.some((g) => g.name === 'Untouched Work')).toBe(true);
    expect(stored.some((g) => g.id === 101)).toBe(false); // Original targeted group replaced
  });

  it('strictly preserves tab URLs and titles verbatim without vector pollution', async () => {
    const plan: ReorganizationPlan = {
      originalGroups: [initialGroups[0]],
      proposedGroups: [
        {
          id: 401,
          date: new Date().toISOString(),
          name: 'Target Group',
          tabs: [
            {
              title: 'Django Auth',
              url: 'https://docs.djangoproject.com/auth',
              // @ts-expect-error test illegal property injection
              embedding: new Float32Array(384),
            },
          ],
        },
      ],
      ungroupedTabs: [],
    };

    const res = await applyReorganization(plan);
    expect(res.success).toBe(true);

    const stored = mockStorage.tabGroups;
    for (const group of stored) {
      for (const tab of group.tabs) {
        expect(tab.title).toBeTruthy();
        expect(tab.url).toBeTruthy();
        expect(Object.keys(tab)).toEqual(['title', 'url']);
      }
    }
  });

  it('allows rolling back reorganization using snapshot timestamp', async () => {
    const plan: ReorganizationPlan = {
      originalGroups: [initialGroups[0]],
      proposedGroups: [],
      ungroupedTabs: [],
    };

    const res = await applyReorganization(plan);
    expect(res.success).toBe(true);
    expect(mockStorage.tabGroups).toHaveLength(1); // Only untouched group remains

    const rolledBack = await rollbackReorganization(res.snapshotTimestamp);
    expect(rolledBack).toBe(true);
    expect(mockStorage.tabGroups).toHaveLength(2); // Restored original 2 groups!
  });

  it('refuses to apply when a scanned group changed since the scan', async () => {
    const plan: ReorganizationPlan = {
      originalGroups: [initialGroups[0]],
      proposedGroups: [{ id: 0, date: '', name: 'X', color: 'green', tabs: initialGroups[0].tabs }],
      ungroupedTabs: [],
    };
    // A tab was added to the scanned group while the preview was open.
    await chrome.storage.local.set({
      tabGroups: [{ ...initialGroups[0], tabs: [...initialGroups[0].tabs, { title: 'New', url: 'https://new.com' }] }, initialGroups[1]],
    });

    const res = await applyReorganization(plan);

    expect(res.success).toBe(false);
    expect(res.conflict).toBe(true);
    const stored = (await chrome.storage.local.get('tabGroups')).tabGroups as TabGroup[];
    expect(stored[0].tabs).toHaveLength(3); // untouched
  });

  it('assigns unique ids to proposed groups even when the plan reuses ids', async () => {
    const plan: ReorganizationPlan = {
      originalGroups: [initialGroups[0]],
      proposedGroups: [
        { id: 102, date: '', name: 'A', color: 'green', tabs: [initialGroups[0].tabs[0]] },
        { id: 102, date: '', name: 'B', color: 'blue', tabs: [initialGroups[0].tabs[1]] },
      ],
      ungroupedTabs: [{ title: 'Left', url: 'https://left.com' }],
    };
    const res = await applyReorganization(plan);
    expect(res.success).toBe(true);
    const ids = res.updatedGroups.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(res.updatedGroups.find((g) => g.name === 'Ungrouped Tabs')?.color).toBe('grey');
  });

  it('returns the pre-apply snapshot even if another snapshot is taken right after', async () => {
    const plan: ReorganizationPlan = {
      originalGroups: [initialGroups[0]],
      proposedGroups: [{ id: 0, date: '', name: 'Merged', color: 'green', tabs: initialGroups[0].tabs }],
      ungroupedTabs: [],
    };
    const res = await applyReorganization(plan);
    expect(res.success).toBe(true);

    // e.g. the 6-hourly alarm fires right after applying
    const { createRollingBackup } = await import('../storage');
    await createRollingBackup(true);

    const snapshots = await getRollingBackupSnapshots();
    const used = snapshots.find((s) => s.timestamp === res.snapshotTimestamp)!;
    expect(used.data.tabGroups?.map((g) => g.name)).toEqual(['Unorganized Mess', 'Untouched Work']);
    expect(snapshots[0].timestamp).not.toBe(res.snapshotTimestamp);
  });

  describe('failure paths', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('returns success:false and leaves the library untouched when the write fails', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockStorage.failWritesWith = 'QUOTA_BYTES quota exceeded';
      const plan: ReorganizationPlan = {
        originalGroups: [initialGroups[0]],
        proposedGroups: [{ id: 0, date: '', name: 'Merged', color: 'green', tabs: initialGroups[0].tabs }],
        ungroupedTabs: [],
      };

      const res = await applyReorganization(plan);

      expect(res.success).toBe(false);
      expect(res.error).toMatch(/quota exceeded/i);
      expect(res.updatedGroups).toEqual([]);
      expect(res.snapshotTimestamp).toBe(0);
      expect(mockStorage.tabGroups).toEqual(initialGroups);
      expect(consoleError).toHaveBeenCalled();
    });

    it('treats a scanned group deleted since the scan as a conflict', async () => {
      mockStorage.seed({ tabGroups: [initialGroups[1]] });
      const plan: ReorganizationPlan = {
        originalGroups: [initialGroups[0]],
        proposedGroups: [{ id: 0, date: '', name: 'X', color: 'green', tabs: initialGroups[0].tabs }],
        ungroupedTabs: [],
      };

      const res = await applyReorganization(plan);

      expect(res.success).toBe(false);
      expect(res.conflict).toBe(true);
      expect(res.error).toBe(LIBRARY_CHANGED_ERROR);
      // The deleted tabs are not resurrected.
      expect(mockStorage.tabGroups).toEqual([initialGroups[1]]);
    });

    it('returns false when rolling back to an unknown snapshot timestamp', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

      await expect(rollbackReorganization(123456789)).resolves.toBe(false);
      expect(mockStorage.tabGroups).toEqual(initialGroups);
      expect(consoleError).toHaveBeenCalled();
    });
  });
});
