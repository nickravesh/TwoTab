import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installChromeMock, type MemoryStorageArea } from '../../../tests/helpers/chromeMock';
import {
  applyReorganization,
  planReorganization,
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
    };

    const res = await applyReorganization(plan);
    expect(res.success).toBe(true);
    expect(res.snapshotTimestamp).toBeGreaterThan(0);

    const snapshots = await getRollingBackupSnapshots();
    const used = snapshots.find((snap) => snap.timestamp === res.snapshotTimestamp);
    // Original 2 groups preserved in the snapshot used for Undo
    expect(used?.data.tabGroups).toEqual(initialGroups);

    // The new group takes the scanned group's place. The tab it did not take
    // stays in its own collection (same id, name, date and color), and the
    // unrelated group follows untouched.
    const stored = mockStorage.tabGroups;
    expect(stored.map((g) => g.name)).toEqual(['Django Group', 'Unorganized Mess', 'Untouched Work']);
    expect(stored[1]).toEqual({ ...initialGroups[0], tabs: [{ title: 'PostgreSQL Indexing', url: 'https://postgresql.org/index' }] });
    expect(stored[2]).toEqual(initialGroups[1]);
    expect(stored.some((g) => g.name === 'Ungrouped Tabs')).toBe(false);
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
          tabs: initialGroups[0].tabs,
        },
      ],
    };

    const res = await applyReorganization(plan);
    expect(res.success).toBe(true);

    const stored = mockStorage.tabGroups;
    expect(stored.some((g) => g.name === 'Clean Django')).toBe(true);
    expect(stored.some((g) => g.name === 'Untouched Work')).toBe(true);
    expect(stored.some((g) => g.id === 101)).toBe(false); // emptied, so removed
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
      proposedGroups: [{ id: 0, date: '', name: 'All', color: 'green', tabs: initialGroups[0].tabs }],
    };

    const res = await applyReorganization(plan);
    expect(res.success).toBe(true);
    expect(mockStorage.tabGroups.map((g) => g.name)).toEqual(['All', 'Untouched Work']);

    const rolledBack = await rollbackReorganization(res.snapshotTimestamp);
    expect(rolledBack).toBe(true);
    expect(mockStorage.tabGroups).toEqual(initialGroups);
  });

  it('writes nothing when no group is proposed', async () => {
    const before = mockStorage.writeCount;
    const res = await applyReorganization({ originalGroups: [initialGroups[0]], proposedGroups: [] });

    expect(res.success).toBe(false);
    expect(res.conflict).toBeFalsy();
    expect(mockStorage.writeCount).toBe(before);
    expect(mockStorage.tabGroups).toEqual(initialGroups);
  });

  it('dates a new group with the newest date of the collections its tabs came from', async () => {
    const res = await applyReorganization({
      originalGroups: initialGroups,
      proposedGroups: [
        // date in the plan is ignored when the tabs have a source
        { id: 0, date: '2030-01-01T00:00:00Z', name: 'Mixed', color: 'green', tabs: [initialGroups[0].tabs[0], initialGroups[1].tabs[0]] },
        { id: 0, date: '', name: 'Old only', color: 'blue', tabs: [initialGroups[0].tabs[1]] },
      ],
    });

    expect(res.success).toBe(true);
    const byName = new Map(mockStorage.tabGroups.map((g) => [g.name, g]));
    expect(byName.get('Mixed')!.date).toBe(new Date(initialGroups[1].date).toISOString());
    expect(byName.get('Old only')!.date).toBe(new Date(initialGroups[0].date).toISOString());
  });

  it('refuses to apply when a scanned group changed since the scan', async () => {
    const plan: ReorganizationPlan = {
      originalGroups: [initialGroups[0]],
      proposedGroups: [{ id: 0, date: '', name: 'X', color: 'green', tabs: initialGroups[0].tabs }],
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
    };
    const res = await applyReorganization(plan);
    expect(res.success).toBe(true);
    const ids = res.updatedGroups.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(102); // the untouched group keeps its id
  });

  it('returns the pre-apply snapshot even if another snapshot is taken right after', async () => {
    const plan: ReorganizationPlan = {
      originalGroups: [initialGroups[0]],
      proposedGroups: [{ id: 0, date: '', name: 'Merged', color: 'green', tabs: initialGroups[0].tabs }],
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

  describe('planReorganization', () => {
    const t = (n: number) => ({ title: `T${n}`, url: `https://x.com/${n}` });
    const groupA: TabGroup = { id: 1, date: '2025-01-01T00:00:00.000Z', name: 'Window Group', tabs: [t(1), t(2), t(3)] };
    const groupB: TabGroup = { id: 2, date: '2026-03-01T00:00:00.000Z', name: 'Trip', color: 'red', tabs: [t(4), t(1)] };

    it('keeps every unplaced tab in its own collection, in order', () => {
      const { topicGroups, keptGroups } = planReorganization([groupA, groupB], [
        { id: 0, date: '', name: 'Topic', tabs: [t(2), t(4)] },
      ]);
      expect(topicGroups.map((g) => g.tabs)).toEqual([[t(2), t(4)]]);
      expect(keptGroups).toEqual([
        { ...groupA, tabs: [t(1), t(3)] },
        { ...groupB, tabs: [t(1)] },
      ]);
    });

    it('claims duplicate tabs one copy at a time, first collection first', () => {
      const { topicGroups, keptGroups } = planReorganization([groupA, groupB], [
        { id: 0, date: '', name: 'Topic', tabs: [t(1), t(3)] },
      ]);
      // The copy of T1 in A is taken; B keeps its own copy.
      expect(keptGroups).toEqual([
        { ...groupA, tabs: [t(2)] },
        { ...groupB, tabs: [t(4), t(1)] },
      ]);
      expect(topicGroups[0].date).toBe(groupA.date);
    });

    it('drops collections left empty, and never loses or duplicates a tab', () => {
      const proposals = [
        { id: 0, date: '', name: 'P', tabs: [t(1), t(2), t(3)] },
        { id: 0, date: '', name: 'Q', tabs: [t(4), t(1)] },
      ];
      const { topicGroups, keptGroups } = planReorganization([groupA, groupB], proposals);
      expect(keptGroups).toEqual([]);
      const out = [...topicGroups, ...keptGroups].flatMap((g) => g.tabs).map((x) => x.url).sort();
      const inp = [groupA, groupB].flatMap((g) => g.tabs).map((x) => x.url).sort();
      expect(out).toEqual(inp);
      expect(topicGroups[1].date).toBe(groupB.date);
    });

    it('skips empty proposals and falls back to now when no source date is valid', () => {
      const bad: TabGroup = { id: 3, date: 'not a date', tabs: [t(9)] };
      const { topicGroups } = planReorganization([bad], [
        { id: 0, date: '', name: 'Empty', tabs: [] },
        { id: 0, date: '', name: 'One', tabs: [t(9)] },
      ], '2026-12-10T00:00:00.000Z');
      expect(topicGroups.map((g) => [g.name, g.date])).toEqual([['One', '2026-12-10T00:00:00.000Z']]);
    });
  });
});
