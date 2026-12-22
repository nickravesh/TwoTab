import { describe, it, expect } from 'vitest';
import {
  type TabGroup,
  SORT_OPTIONS,
  COLOR_FILTER_ITEMS,
  filterAndSortTabGroups,
  countGroupsByColor,
} from './storage';

describe('Dashboard Filtering & Sorting Engine Unit Tests', () => {
  const mockGroups: TabGroup[] = [
    {
      id: 101,
      name: 'Design System',
      color: 'purple',
      date: '2026-08-15T10:00:00Z',
      tabs: [
        { title: 'Figma UI Kit', url: 'https://figma.com/design' },
        { title: 'Tailwind CSS Docs', url: 'https://tailwindcss.com' },
        { title: 'Radix UI Primitives', url: 'https://radix-ui.com' },
      ],
    },
    {
      id: 102,
      name: 'Backend Research',
      color: 'blue',
      date: '2026-08-10T08:00:00Z',
      tabs: [
        { title: 'PostgreSQL Indexes', url: 'https://postgresql.org/docs' },
        { title: 'Go Concurrency', url: 'https://golang.org/doc' },
      ],
    },
    {
      id: 103,
      name: 'Alpha Project',
      color: 'green',
      date: '2026-08-18T12:00:00Z',
      tabs: [
        { title: 'Repo Alpha', url: 'https://github.com/project/alpha' },
      ],
    },
    {
      id: 104,
      name: 'Zeta Notes',
      color: 'red',
      date: '2026-08-01T04:00:00Z',
      tabs: [
        { title: 'Note 1', url: 'https://notes.com/1' },
        { title: 'Note 2', url: 'https://notes.com/2' },
        { title: 'Note 3', url: 'https://notes.com/3' },
        { title: 'Note 4', url: 'https://notes.com/4' },
      ],
    },
    {
      id: 105,
      name: 'Unorganized Quick Links',
      date: '2026-08-12T15:00:00Z',
      // No color tag (untagged)
      tabs: [
        { title: 'Article A', url: 'https://news.ycombinator.com' },
        { title: 'Article B', url: 'https://lobste.rs' },
      ],
    },
  ];

  describe('Color Tag Multi-Filtering', () => {
    it('returns all groups when no color filter is selected', () => {
      const result = filterAndSortTabGroups(mockGroups, new Set(), '', 'date-desc');
      expect(result.length).toBe(5);
    });

    it('filters by a single color tag correctly', () => {
      const result = filterAndSortTabGroups(mockGroups, new Set(['purple']), '', 'date-desc');
      expect(result.length).toBe(1);
      expect(result[0].name).toBe('Design System');
      expect(result[0].color).toBe('purple');
    });

    it('filters by multiple selected color tags simultaneously', () => {
      const result = filterAndSortTabGroups(mockGroups, new Set(['purple', 'blue']), '', 'date-desc');
      expect(result.length).toBe(2);
      expect(result.map((g) => g.name)).toEqual(['Design System', 'Backend Research']);
    });

    it('filters untagged collections when "none" is selected', () => {
      const result = filterAndSortTabGroups(mockGroups, new Set(['none']), '', 'date-desc');
      expect(result.length).toBe(1);
      expect(result[0].name).toBe('Unorganized Quick Links');
      expect(result[0].color).toBeUndefined();
    });

    it('combines untagged ("none") and tagged selections', () => {
      const result = filterAndSortTabGroups(mockGroups, new Set(['none', 'green']), '', 'date-desc');
      expect(result.length).toBe(2);
      expect(result.map((g) => g.name)).toEqual(['Alpha Project', 'Unorganized Quick Links']);
    });

    it('returns an empty array when no collections match selected color tags', () => {
      const result = filterAndSortTabGroups(mockGroups, new Set(['cyan']), '', 'date-desc');
      expect(result.length).toBe(0);
    });

    it('accepts array representation of filter tags', () => {
      const result = filterAndSortTabGroups(mockGroups, ['red', 'blue'], '', 'date-desc');
      expect(result.length).toBe(2);
      expect(result.map((g) => g.name)).toEqual(['Backend Research', 'Zeta Notes']);
    });

    it('countGroupsByColor counts every collection under its color tag or "none"', () => {
      const counts = countGroupsByColor([
        ...mockGroups,
        { id: 106, date: '2026-08-12', color: 'purple', tabs: [] },
        { id: 107, date: '2026-08-12', tabs: [] },
      ]);

      expect(Object.fromEntries(counts)).toEqual({ purple: 2, blue: 1, green: 1, red: 1, none: 2 });
      expect(counts.has('yellow')).toBe(false);
    });

    it('countGroupsByColor returns an empty map for no collections', () => {
      expect(countGroupsByColor([]).size).toBe(0);
    });
  });

  describe('Sorting Suite', () => {
    it('sorts by date-desc (Newest First)', () => {
      const result = filterAndSortTabGroups(mockGroups, new Set(), '', 'date-desc');
      expect(result.map((g) => g.name)).toEqual([
        'Alpha Project', // Aug 18
        'Design System', // Aug 15
        'Unorganized Quick Links', // Aug 12
        'Backend Research', // Aug 10
        'Zeta Notes', // Aug 01
      ]);
    });

    it('sorts by date-asc (Oldest First)', () => {
      const result = filterAndSortTabGroups(mockGroups, new Set(), '', 'date-asc');
      expect(result.map((g) => g.name)).toEqual([
        'Zeta Notes', // Aug 01
        'Backend Research', // Aug 10
        'Unorganized Quick Links', // Aug 12
        'Design System', // Aug 15
        'Alpha Project', // Aug 18
      ]);
    });

    it('sorts by tabs-desc (Most Tabs First)', () => {
      const result = filterAndSortTabGroups(mockGroups, new Set(), '', 'tabs-desc');
      expect(result.map((g) => g.tabs.length)).toEqual([4, 3, 2, 2, 1]);
      expect(result[0].name).toBe('Zeta Notes');
      expect(result[1].name).toBe('Design System');
    });

    it('sorts by tabs-asc (Fewest Tabs First)', () => {
      const result = filterAndSortTabGroups(mockGroups, new Set(), '', 'tabs-asc');
      expect(result.map((g) => g.tabs.length)).toEqual([1, 2, 2, 3, 4]);
      expect(result[0].name).toBe('Alpha Project');
      expect(result[result.length - 1].name).toBe('Zeta Notes');
    });

    it('sorts by title-asc (Name A → Z)', () => {
      const result = filterAndSortTabGroups(mockGroups, new Set(), '', 'title-asc');
      expect(result.map((g) => g.name)).toEqual([
        'Alpha Project',
        'Backend Research',
        'Design System',
        'Unorganized Quick Links',
        'Zeta Notes',
      ]);
    });

    it('sorts by title-desc (Name Z → A)', () => {
      const result = filterAndSortTabGroups(mockGroups, new Set(), '', 'title-desc');
      expect(result.map((g) => g.name)).toEqual([
        'Zeta Notes',
        'Unorganized Quick Links',
        'Design System',
        'Backend Research',
        'Alpha Project',
      ]);
    });

    it('sorting groups with invalid or missing dates keeps every group', () => {
      const odd: TabGroup[] = [
        { id: 1, date: '2026-01-01T00:00:00Z', tabs: [] },
        { id: 2, date: 'not a date', tabs: [] },
        { id: 3, date: undefined as unknown as string, tabs: [] },
      ];
      for (const sort of ['date-desc', 'date-asc'] as const) {
        const result = filterAndSortTabGroups(odd, new Set(), '', sort);
        expect(result.map((g) => g.id).sort()).toEqual([1, 2, 3]);
      }
    });

    it('still orders valid dates when other groups have invalid ones, treating invalid dates as oldest', () => {
      const mixed: TabGroup[] = [
        { id: 1, date: '2026-01-01T00:00:00Z', tabs: [] },
        { id: 2, date: 'not a date', tabs: [] },
        { id: 3, date: '2026-03-01T00:00:00Z', tabs: [] },
        { id: 4, date: undefined as unknown as string, tabs: [] },
        { id: 5, date: '2026-02-01T00:00:00Z', tabs: [] },
      ];
      const desc = filterAndSortTabGroups(mixed, new Set(), '', 'date-desc').map((g) => g.id);
      expect(desc.slice(0, 3)).toEqual([3, 5, 1]);
      expect(desc.slice(3).sort()).toEqual([2, 4]);

      const asc = filterAndSortTabGroups(mixed, new Set(), '', 'date-asc').map((g) => g.id);
      expect(asc.slice(0, 2).sort()).toEqual([2, 4]);
      expect(asc.slice(2)).toEqual([1, 5, 3]);
    });

    it('unnamed groups sort by name as "Saved Group"', () => {
      const groups: TabGroup[] = [
        { id: 1, name: 'Zulu', date: '2026-01-01', tabs: [] },
        { id: 2, date: '2026-01-01', tabs: [] },
        { id: 3, name: 'Alpha', date: '2026-01-01', tabs: [] },
      ];
      expect(filterAndSortTabGroups(groups, new Set(), '', 'title-asc').map((g) => g.id)).toEqual([3, 2, 1]);
    });

    it('sorts by color tag spectrum order (blue -> green -> red -> purple -> none)', () => {
      const result = filterAndSortTabGroups(mockGroups, new Set(), '', 'color');
      expect(result.map((g) => g.color || 'none')).toEqual([
        'blue',
        'green',
        'red',
        'purple',
        'none',
      ]);
    });
  });

  describe('Combined Search, Color Filtering, and Sorting', () => {
    it('applies search and color filter together with custom sort', () => {
      // Filter for purple and blue, search for 'doc', sort alphabetically
      const result = filterAndSortTabGroups(
        mockGroups,
        new Set(['purple', 'blue']),
        'doc',
        'title-asc'
      );
      // 'Backend Research' matches 'PostgreSQL Indexes' (docs) and 'Go Concurrency' (doc)
      // 'Design System' matches 'Tailwind CSS Docs'
      expect(result.length).toBe(2);
      expect(result.map((g) => g.name)).toEqual(['Backend Research', 'Design System']);
    });

    it('handles search queries matching only group title', () => {
      const result = filterAndSortTabGroups(mockGroups, new Set(), 'zeta', 'date-desc');
      expect(result.length).toBe(1);
      expect(result[0].name).toBe('Zeta Notes');
    });

    describe('regex metacharacters are matched literally', () => {
      const regexGroups: TabGroup[] = [
        { id: 1, name: 'abc', date: '2026-08-18', tabs: [{ title: 'Plain', url: 'https://plain.com' }] },
        { id: 2, name: 'a.c', date: '2026-08-17', tabs: [{ title: 'Dotted', url: 'https://dotted.com' }] },
        { id: 3, name: 'Calls f(x)', date: '2026-08-16', tabs: [{ title: 'Parens', url: 'https://parens.com' }] },
        { id: 4, name: 'Regex [Test] (Special+Chars)', date: '2026-08-15', tabs: [{ title: 'Special? URL* [Docs]', url: 'https://test.com/[path]' }] },
      ];
      const search = (q: string) => filterAndSortTabGroups(regexGroups, new Set(), q, 'date-desc').map((g) => g.name);

      it('"." only matches a literal dot', () => {
        expect(search('a.c')).toEqual(['a.c']);
      });

      it('an unbalanced "(" does not throw and matches literally', () => {
        expect(search('(')).toEqual(['Calls f(x)', 'Regex [Test] (Special+Chars)']);
      });

      it('character classes and quantifiers match literally', () => {
        expect(search('[Test]')).toEqual(['Regex [Test] (Special+Chars)']);
        expect(search('URL*')).toEqual(['Regex [Test] (Special+Chars)']);
        expect(search('.*')).toEqual([]);
      });
    });

    describe('words', () => {
      const docs: TabGroup = {
        id: 900,
        date: '2026-01-01T00:00:00.000Z',
        name: 'Kyoto in April',
        tabs: [
          { title: 'Hooks in React – docs', url: 'https://react.dev/reference' },
          { title: 'Ryokan list', url: 'https://stay.example/ryokan' },
          { title: 'Café guide', url: 'https://fa.wikipedia.org/wiki/%D9%82%D9%87%D9%88%D9%87' },
        ],
      };
      const titles = (query: string) => filterAndSortTabGroups([docs], [], query)[0]?.tabs.map((t) => t.title);

      it('match in any order', () => {
        expect(titles('react hooks')).toEqual(['Hooks in React – docs']);
        expect(titles('react svelte')).toBeUndefined();
      });

      it('can be split between a tab and its collection name', () => {
        expect(titles('kyoto ryokan')).toEqual(['Ryokan list']);
        expect(titles('kyoto april')).toHaveLength(3); // the name alone: the whole collection
      });

      it('match without accents, and inside encoded addresses', () => {
        expect(titles('cafe')).toEqual(['Café guide']);
        expect(titles('قهوه')).toEqual(['Café guide']);
      });
    });

    describe('search scope inside groups', () => {
      it('a tab match narrows the tabs shown inside the matching group', () => {
        const result = filterAndSortTabGroups(mockGroups, new Set(), 'tailwind', 'date-desc');
        expect(result).toHaveLength(1);
        expect(result[0].name).toBe('Design System');
        expect(result[0].tabs).toEqual([{ title: 'Tailwind CSS Docs', url: 'https://tailwindcss.com' }]);
      });

      it('matches tab URLs as well as titles', () => {
        const result = filterAndSortTabGroups(mockGroups, new Set(), 'lobste.rs', 'date-desc');
        expect(result.map((g) => g.name)).toEqual(['Unorganized Quick Links']);
        expect(result[0].tabs.map((t) => t.title)).toEqual(['Article B']);
      });

      it('a group-name match with no tab match keeps all of its tabs', () => {
        const result = filterAndSortTabGroups(mockGroups, new Set(), 'BACKEND', 'date-desc');
        expect(result).toHaveLength(1);
        expect(result[0].tabs).toEqual(mockGroups[1].tabs);
      });

      it('does not mutate the input groups', () => {
        const before = JSON.parse(JSON.stringify(mockGroups));
        filterAndSortTabGroups(mockGroups, new Set(['purple']), 'tailwind', 'title-asc');
        expect(mockGroups).toEqual(before);
      });

      it('a whitespace-only query does not filter anything', () => {
        const result = filterAndSortTabGroups(mockGroups, new Set(), '   \t ', 'date-desc');
        expect(result).toHaveLength(mockGroups.length);
        expect(result.find((g) => g.id === 101)?.tabs).toHaveLength(3);
      });

      it('surrounding whitespace in the query is ignored', () => {
        const result = filterAndSortTabGroups(mockGroups, new Set(), '  zeta  ', 'date-desc');
        expect(result.map((g) => g.name)).toEqual(['Zeta Notes']);
      });
    });
  });

  describe('Constants and Schemas Verification', () => {
    it('SORT_OPTIONS contains all 7 defined sort modes with valid labels and descriptions', () => {
      expect(SORT_OPTIONS.length).toBe(7);
      const ids = SORT_OPTIONS.map((s) => s.id);
      expect(ids).toContain('date-desc');
      expect(ids).toContain('date-asc');
      expect(ids).toContain('tabs-desc');
      expect(ids).toContain('tabs-asc');
      expect(ids).toContain('title-asc');
      expect(ids).toContain('title-desc');
      expect(ids).toContain('color');

      SORT_OPTIONS.forEach((opt) => {
        expect(opt.label).toBeTruthy();
        expect(opt.description).toBeTruthy();
      });
    });

    it('COLOR_FILTER_ITEMS includes all standard 9 palette hues plus untagged ("none")', () => {
      expect(COLOR_FILTER_ITEMS.length).toBe(10);
      const colorIds = COLOR_FILTER_ITEMS.map((c) => c.id);
      expect(colorIds).toEqual([
        'grey',
        'blue',
        'purple',
        'pink',
        'red',
        'orange',
        'yellow',
        'green',
        'cyan',
        'none',
      ]);
    });
  });
});

describe('filterAndSortTabGroups with search by meaning', () => {
  const g = (id: number, name: string, titles: string[], date: string) => ({
    id,
    name,
    date,
    tabs: titles.map((t) => ({ title: t, url: `https://example.com/${encodeURIComponent(t)}` })),
  });
  const groups = [
    g(1, 'Newest', ['Rye bread', 'Perseid meteor shower'], '2026-03-03T00:00:00Z'),
    g(2, 'Middle', ['Telescope buying guide'], '2026-03-02T00:00:00Z'),
    g(3, 'Oldest', ['Stargazing apps'], '2026-03-01T00:00:00Z'),
  ];
  const scores = new Map([
    ['Perseid meteor shower', 0.3],
    ['Telescope buying guide', 0.6],
  ]);
  const meaning = (tab: { title: string }) => scores.get(tab.title);

  it('adds tabs that match by meaning, and ranks collections by their best match', () => {
    const result = filterAndSortTabGroups(groups, new Set(), 'stargazing', 'date-desc', meaning);
    expect(result.map((r) => r.id)).toEqual([3, 2, 1]); // word match (1), then 0.6, then 0.3
    expect(result.find((r) => r.id === 1)!.tabs.map((t) => t.title)).toEqual(['Perseid meteor shower']);
  });

  it('is plain word search without scores', () => {
    const result = filterAndSortTabGroups(groups, new Set(), 'stargazing', 'date-desc');
    expect(result.map((r) => r.id)).toEqual([3]);
  });
});
