import { describe, it, expect, beforeEach } from 'vitest';
import { removeTabsByRef, restoreRemovedTabs, type TabGroup } from './storage';
import { installChromeMock, type ChromeMock } from '../../tests/helpers/chromeMock';

const tab = (n: string) => ({ title: n.toUpperCase(), url: `https://${n}.com` });
const group = (id: number, names: string[], extra: Partial<TabGroup> = {}): TabGroup => ({
  id,
  name: `Group ${id}`,
  color: 'blue',
  date: '2026-01-01T00:00:00.000Z',
  tabs: names.map(tab),
  ...extra,
});

describe('removeTabsByRef undo record', () => {
  it('records each removed tab with its original index and the group it came from', () => {
    const groups = [group(1, ['a', 'b', 'c']), group(2, ['d'])];
    const res = removeTabsByRef(groups, [
      { groupId: 1, tabIndex: 2, url: 'https://c.com' },
      { groupId: 1, tabIndex: 0, url: 'https://a.com' },
      { groupId: 2, tabIndex: 0, url: 'https://d.com' },
    ]);

    expect(res.undo.groups).toEqual([
      {
        group: { id: 1, name: 'Group 1', color: 'blue', date: '2026-01-01T00:00:00.000Z' },
        position: 0,
        removed: [
          { index: 0, tab: tab('a') },
          { index: 2, tab: tab('c') },
        ],
      },
      {
        group: { id: 2, name: 'Group 2', color: 'blue', date: '2026-01-01T00:00:00.000Z' },
        position: 1,
        removed: [{ index: 0, tab: tab('d') }],
      },
    ]);
  });

  it('records nothing when no ref matches', () => {
    expect(removeTabsByRef([group(1, ['a'])], [{ groupId: 1, url: 'https://zzz.com' }]).undo).toEqual({ groups: [] });
  });
});

describe('restoreRemovedTabs', () => {
  let mock: ChromeMock;
  const seed = (tabGroups: TabGroup[], archivedGroups: TabGroup[] = []) => {
    mock = installChromeMock({ local: { tabGroups, archivedGroups, _backupSnapshots: [] } });
  };
  const remove = (groups: TabGroup[], refs: Parameters<typeof removeTabsByRef>[1]) => {
    const res = removeTabsByRef(groups, refs);
    mock.local.seed({ tabGroups: res.groups });
    return res.undo;
  };

  beforeEach(() => seed([]));

  it('puts tabs back at their original positions', async () => {
    const groups = [group(1, ['a', 'b', 'c', 'd'])];
    seed(groups);
    const undo = remove(groups, [
      { groupId: 1, tabIndex: 1, url: 'https://b.com' },
      { groupId: 1, tabIndex: 3, url: 'https://d.com' },
    ]);
    expect(mock.local.tabGroups[0].tabs.map((t) => t.url)).toEqual(['https://a.com', 'https://c.com']);

    await expect(restoreRemovedTabs(undo)).resolves.toEqual({ restoredCount: 2 });
    expect(mock.local.tabGroups).toEqual(groups);
  });

  it('recreates a group that was deleted because its last tab was removed, at its old position', async () => {
    const groups = [group(1, ['a']), group(2, ['b']), group(3, ['c'])];
    seed(groups);
    const undo = remove(groups, [{ groupId: 2, tabIndex: 0, url: 'https://b.com' }]);
    expect(mock.local.tabGroups.map((g) => g.id)).toEqual([1, 3]);

    await restoreRemovedTabs(undo);
    expect(mock.local.tabGroups).toEqual(groups);
  });

  it('keeps changes made after the delete', async () => {
    const groups = [group(1, ['a', 'b'])];
    seed(groups);
    const undo = remove(groups, [{ groupId: 1, tabIndex: 0, url: 'https://a.com' }]);
    // Meanwhile: a new tab is added to group 1 and a new group is saved.
    mock.local.seed({ tabGroups: [group(9, ['new']), { ...group(1, ['b', 'added']), name: 'Renamed' }] });

    await restoreRemovedTabs(undo);

    expect(mock.local.tabGroups.map((g) => g.id)).toEqual([9, 1]);
    expect(mock.local.tabGroups[1].name).toBe('Renamed');
    expect(mock.local.tabGroups[1].tabs.map((t) => t.url)).toEqual(['https://a.com', 'https://b.com', 'https://added.com']);
  });

  it('restores into the archive when the group was archived in the meantime', async () => {
    const groups = [group(1, ['a', 'b'])];
    seed(groups);
    const undo = remove(groups, [{ groupId: 1, tabIndex: 1, url: 'https://b.com' }]);
    mock.local.seed({ tabGroups: [], archivedGroups: [group(1, ['a'])] });

    await restoreRemovedTabs(undo);

    expect(mock.local.tabGroups).toEqual([]);
    expect(mock.local.archivedGroups[0].tabs.map((t) => t.url)).toEqual(['https://a.com', 'https://b.com']);
  });

  it('appends at the end when the group is shorter than the original index', async () => {
    const groups = [group(1, ['a', 'b', 'c'])];
    seed(groups);
    const undo = remove(groups, [{ groupId: 1, tabIndex: 2, url: 'https://c.com' }]);
    mock.local.seed({ tabGroups: [group(1, [])] });

    await restoreRemovedTabs(undo);
    expect(mock.local.tabGroups[0].tabs.map((t) => t.url)).toEqual(['https://c.com']);
  });

  it('does nothing for an empty undo record', async () => {
    await expect(restoreRemovedTabs({ groups: [] })).resolves.toEqual({ restoredCount: 0 });
    expect(mock.local.writeCount).toBe(0);
  });

  it('rejects, changing nothing, when the write fails', async () => {
    const groups = [group(1, ['a', 'b'])];
    seed(groups);
    const undo = remove(groups, [{ groupId: 1, tabIndex: 0, url: 'https://a.com' }]);
    mock.local.failWritesWith = 'QUOTA_BYTES quota exceeded';

    await expect(restoreRemovedTabs(undo)).rejects.toThrow();
    expect(mock.local.tabGroups[0].tabs.map((t) => t.url)).toEqual(['https://b.com']);
  });
});
