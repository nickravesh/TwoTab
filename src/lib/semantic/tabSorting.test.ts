import { describe, it, expect } from 'vitest';
import {
  proposeTabMoves,
  applyTabMoves,
  unsortedCollections,
  sortDestinations,
  getSortedThrough,
  markSortedThrough,
  SORTED_THROUGH_KEY,
  SORT_MIN_SCORE,
} from './tabSorting';
import { installChromeMock } from '../../../tests/helpers/chromeMock';
import { topicEmbedding } from '../../../tests/helpers/vectors';
import { REFERENCE_MEAN_LATIN } from './referenceVectors';
import type { Tab, TabGroup } from '../storage';

const tab = (title: string, path = title.toLowerCase().replace(/\W+/g, '-')): Tab => ({
  title,
  url: `https://example.com/${path}`,
});
const group = (id: number, name: string, tabs: Tab[]): TabGroup => ({ id, name, date: '2026-01-01T00:00:00.000Z', tabs });
const withEmbeddings = (g: TabGroup, topics: string[]) => ({
  group: g,
  embeddings: g.tabs.map((t, i) => topicEmbedding(t.title, topics[i], REFERENCE_MEAN_LATIN)),
});

const python = group(10, 'Python', [tab('Python decorators'), tab('Python asyncio'), tab('Python typing')]);
const baking = group(11, 'Baking', [tab('Sourdough starter'), tab('Rye bread'), tab('Croissant dough')]);
const destinations = [withEmbeddings(python, ['python', 'python', 'python']), withEmbeddings(baking, ['baking', 'baking', 'baking'])];

describe('proposeTabMoves', () => {
  it('proposes each new tab for the collection it fits, and leaves the rest', () => {
    const saved = group(1, 'Window Group', [tab('Python dataclasses'), tab('Electricity bill'), tab('Focaccia recipe')]);
    const { moves, staying } = proposeTabMoves([withEmbeddings(saved, ['python', 'bills', 'baking'])], destinations);

    expect(moves.map((m) => [m.tab.title, m.toGroupId])).toEqual([
      ['Focaccia recipe', 11], // destinations by name: Baking before Python
      ['Python dataclasses', 10],
    ]);
    expect(moves.every((m) => m.fromGroupId === 1 && m.score >= SORT_MIN_SCORE)).toBe(true);
    expect(moves.find((m) => m.tab.title === 'Focaccia recipe')!.tabIndex).toBe(2);
    expect(staying.map((s) => s.tab.title)).toEqual(['Electricity bill']);
  });

  it('never proposes a collection being sorted, or one too small to judge', () => {
    const saved = group(1, 'Window Group', [tab('Python generators'), tab('Python wheels')]);
    const tiny = group(12, 'One tab', [tab('Python packaging')]);
    const { moves } = proposeTabMoves(
      [withEmbeddings(saved, ['python', 'python'])],
      [withEmbeddings(saved, ['python', 'python']), withEmbeddings(tiny, ['python'])]
    );
    expect(moves).toEqual([]);
  });

  it('leaves low-information tabs where they are', () => {
    const saved = group(1, 'Window Group', [{ title: 'New Tab', url: 'chrome://newtab/' }]);
    const { moves, staying } = proposeTabMoves([withEmbeddings(saved, ['python'])], destinations);
    expect(moves).toEqual([]);
    expect(staying).toHaveLength(1);
  });
});

describe('applyTabMoves', () => {
  const library = () => [
    group(1, 'Window Group', [tab('A'), tab('B'), tab('C')]),
    group(10, 'Python', [tab('P1')]),
    group(11, 'Baking', [tab('K1')]),
  ];

  it('moves tabs to the end of their destination and removes a collection left empty', () => {
    const groups = library();
    const result = applyTabMoves(groups, [
      { fromGroupId: 1, tabIndex: 0, tab: tab('A'), toGroupId: 10 },
      { fromGroupId: 1, tabIndex: 2, tab: tab('C'), toGroupId: 11 },
    ]);
    expect(result.moved).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.groups.map((g) => [g.id, g.tabs.map((t) => t.title)])).toEqual([
      [1, ['B']],
      [10, ['P1', 'A']],
      [11, ['K1', 'C']],
    ]);

    const emptied = applyTabMoves(result.groups, [{ fromGroupId: 1, tabIndex: 0, tab: tab('B'), toGroupId: 10 }]);
    expect(emptied.groups.map((g) => g.id)).toEqual([10, 11]);
  });

  it('finds a tab that moved within its collection, and skips moves that no longer apply', () => {
    const groups = library();
    groups[0].tabs = [tab('B'), tab('A'), tab('C')]; // reordered since the proposal
    const result = applyTabMoves(groups, [
      { fromGroupId: 1, tabIndex: 0, tab: tab('A'), toGroupId: 10 }, // found at index 1
      { fromGroupId: 1, tabIndex: 2, tab: tab('Gone'), toGroupId: 10 }, // tab removed
      { fromGroupId: 1, tabIndex: 2, tab: tab('C'), toGroupId: 99 }, // destination deleted
      { fromGroupId: 1, tabIndex: 1, tab: tab('A'), toGroupId: 10 }, // the same tab twice
    ]);
    expect(result.moved).toBe(1);
    expect(result.skipped).toBe(3);
    expect(result.groups[0].tabs.map((t) => t.title)).toEqual(['B', 'C']);
    expect(result.groups[1].tabs.map((t) => t.title)).toEqual(['P1', 'A']);
  });
});

describe('which collections are new, and where tabs can go', () => {
  const at = (iso: string, name: string, tabs = [tab('X'), tab('Y')]) => ({ ...group(0, name, tabs), date: iso });
  const lib = [
    { ...at('2026-03-02T10:00:00Z', 'Window Group'), id: 1 },
    { ...at('2026-03-01T10:00:00Z', 'Window Group 2'), id: 2 }, // saved before the marker
    { ...at('2026-03-02T11:00:00Z', 'Reading'), id: 3 }, // named by the user
    { ...at('2026-03-02T12:00:00Z', 'Window Group', []), id: 4 }, // empty
    { ...at('2026-01-01T00:00:00Z', 'Python', [tab('P')]), id: 5 }, // too small
    { ...at('2026-01-01T00:00:00Z', 'Recipes'), id: 6 },
  ];

  it('counts unnamed collections saved after the marker as new', () => {
    expect(unsortedCollections(lib, Date.parse('2026-03-02T00:00:00Z')).map((g) => g.id)).toEqual([1]);
  });

  it('sorts only into named collections big enough to judge', () => {
    const sources = unsortedCollections(lib, Date.parse('2026-03-02T00:00:00Z'));
    expect(sortDestinations(lib, sources).map((g) => g.id)).toEqual([3, 6]);
  });

  it('starts the marker at the first read, so existing collections never count as new', async () => {
    const mock = installChromeMock({ local: {} });
    const first = await getSortedThrough();
    expect(mock.local.data[SORTED_THROUGH_KEY]).toBe(first);
    expect(await getSortedThrough()).toBe(first);
    await markSortedThrough(first + 5);
    expect(await getSortedThrough()).toBe(first + 5);
  });
});
