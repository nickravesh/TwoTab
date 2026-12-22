import { describe, it, expect } from 'vitest';
import { collectionName, hasAutomaticName } from './collectionName';
import { filterAndSortTabGroups, type TabGroup } from './storage';

const tabs = (...urls: string[]) => urls.map((u) => ({ title: `Title of ${u}`, url: `https://${u}` }));

describe('collectionName', () => {
  it("keeps the user's own name", () => {
    expect(collectionName({ name: ' Kyoto in April ', tabs: tabs('a.com') })).toBe('Kyoto in April');
  });

  it('describes an unnamed collection by its websites, most tabs first', () => {
    expect(collectionName({ tabs: tabs('github.com/a', 'youtube.com/1', 'youtube.com/2') })).toBe('YouTube & GitHub');
    expect(collectionName({ tabs: tabs('a.com', 'github.com/1', 'github.com/2', 'b.org', 'c.net') })).toBe('GitHub, A & 2 more');
    expect(collectionName({ tabs: tabs('github.com/1', 'github.com/2') })).toBe('GitHub');
  });

  it('uses the title of a single tab, and a plain name when there is no website', () => {
    expect(collectionName({ tabs: tabs('a.com') })).toBe('Title of a.com');
    expect(collectionName({ tabs: [{ title: 'A', url: 'file:///a.pdf' }, { title: 'B', url: 'file:///b.pdf' }] })).toBe('Saved Collection');
    expect(collectionName({ tabs: [] })).toBe('Saved Collection');
  });

  it('treats the automatic names of earlier versions as no name', () => {
    for (const name of ['Window Group', 'Imported Tabs', 'Imported Group 3', 'Selected Tabs (4)', 'Saved Collection', '  ', undefined]) {
      expect(hasAutomaticName({ name })).toBe(true);
      expect(collectionName({ name, tabs: tabs('github.com/1', 'github.com/2') })).toBe('GitHub');
    }
    expect(hasAutomaticName({ name: 'Selected papers' })).toBe(false);
  });

  it('a searched card keeps the name of the whole collection', () => {
    const group: TabGroup = { id: 1, date: '2026-01-01', tabs: tabs('github.com/1', 'github.com/2', 'news.com/kyoto') };
    expect(filterAndSortTabGroups([group], [], 'kyoto')[0]).toMatchObject({ name: 'GitHub & News', tabs: [group.tabs[2]] });
  });
});
