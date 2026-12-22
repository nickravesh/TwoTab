/**
 * Every bulk action hands back a record that puts the library exactly as it
 * was. One table, so a new action is one more row.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { installChromeMock, type ChromeMock } from '../../tests/helpers/chromeMock';
import {
  archiveGroup,
  deleteGroupFromAnyList,
  restoreRemovedTabs,
  unarchiveGroup,
  undoLibraryChange,
  type LibraryUndo,
  type RemovedTabsUndo,
  type TabGroup,
} from './storage';
import { cleanAllDuplicates, findDuplicateClusters, mergeGroups } from './deduplication';
import { getLibraryDomainClusters, autoOrganizeLibraryByDomain, consolidateDomain, deleteDomainTabs } from './domainOrganizer';
import { archiveStaleGroups, consolidateStaleFragments, deleteStaleGroups } from './staleTabs';
import { purgeBrokenLinks, quarantineBrokenLinks } from './linkHealth';

const group = (id: number, day: number, urls: string[], extra: Partial<TabGroup> = {}): TabGroup => ({
  id,
  date: `2026-01-0${day}T00:00:00.000Z`,
  name: `Group ${id}`,
  tabs: urls.map((u) => ({ title: `Title of ${u}`, url: `https://${u}` })),
  ...extra,
});
const ACTIVE = [
  group(1, 1, ['github.com/a', 'github.com/b', 'news.com/x']),
  group(2, 2, ['github.com/a', 'docs.com/y'], { color: 'blue' }),
  group(3, 3, ['github.com/c']),
];
const ARCHIVED = [group(9, 4, ['old.com/z'])];
const githubTabs = () => getLibraryDomainClusters(ACTIVE).find((c) => c.rootDomain === 'github.com')!.instances;

type Undoable = { undo?: LibraryUndo | RemovedTabsUndo } | null;
const ACTIONS: Array<[string, () => Promise<Undoable>]> = [
  ['Delete collection', async () => ({ undo: (await deleteGroupFromAnyList(2))! })],
  ['Archive', async () => ({ undo: (await archiveGroup(1))! })],
  ['Unarchive', async () => ({ undo: (await unarchiveGroup(9))! })],
  ['Clean All duplicates', () => cleanAllDuplicates('keep_oldest', findDuplicateClusters(ACTIVE))],
  ['Merge collections', () => mergeGroups(2, 1)],
  ['Consolidate a site (move)', () => consolidateDomain('github.com', githubTabs(), { mode: 'move', targetGroupName: 'GitHub' })],
  ['Consolidate into an existing collection', () => consolidateDomain('github.com', githubTabs(), { mode: 'move', targetGroupId: 2 })],
  ['Auto-Organize', () => autoOrganizeLibraryByDomain()],
  ["Delete a site's tabs", () => deleteDomainTabs(githubTabs())],
  ['Archive stale collections', () => archiveStaleGroups([1, 3])],
  ['Bundle small collections', () => consolidateStaleFragments([2, 3])],
  ['Delete stale collections', () => deleteStaleGroups([1, 2, 3])],
  ['Move broken links to the Archive', () => quarantineBrokenLinks(['https://github.com/a', 'https://github.com/c'])],
  ['Delete broken links', () => purgeBrokenLinks(['https://github.com/a', 'https://github.com/c'])],
];

describe('Undo after a bulk action', () => {
  let mock: ChromeMock;
  beforeEach(() => {
    mock = installChromeMock({ local: { tabGroups: ACTIVE, archivedGroups: ARCHIVED } });
  });

  it.each(ACTIONS)('%s: puts everything back, and keeps a window saved meanwhile', async (_name, run) => {
    const undo = (await run())!.undo!;
    expect([mock.local.tabGroups, mock.local.archivedGroups]).not.toEqual([ACTIVE, ARCHIVED]);

    const saved = group(50, 5, ['saved-meanwhile.com']);
    mock.local.seed({ tabGroups: [...mock.local.tabGroups, saved] });
    if ('changes' in undo) await undoLibraryChange(undo);
    else await restoreRemovedTabs(undo);

    const byId = (list: TabGroup[]) => [...list].sort((a, b) => a.id - b.id);
    expect(byId(mock.local.tabGroups)).toEqual([...ACTIVE, saved]);
    expect(mock.local.archivedGroups).toEqual(ARCHIVED);
  });
});
