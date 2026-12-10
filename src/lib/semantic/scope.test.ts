import { describe, expect, it } from 'vitest';
import { defaultGroupingScope, hasAutomaticName } from './scope';
import type { TabGroup } from '../storage';

describe('grouping scope', () => {
  it.each([undefined, '', '  ', 'Window Group', 'window group', 'Window 1', 'Window group 12', 'Untitled', 'Untitled Collection', 'Imported Tabs', 'Imported Group 2', 'Ungrouped Tabs', 'Saved Tabs'])(
    'treats %j as an automatic name',
    (name) => expect(hasAutomaticName({ name })).toBe(true),
  );

  it.each(['Trading', 'Database Class', 'Window Shopping', 'My window group ideas', 'Windows 11 tips'])(
    'treats %j as a name the user chose',
    (name) => expect(hasAutomaticName({ name })).toBe(false),
  );

  it('selects only collections without a name of the user', () => {
    const g = (id: number, name?: string): TabGroup => ({ id, date: '2026-01-01', name, tabs: [] });
    expect([...defaultGroupingScope([g(1, 'Window Group'), g(2, 'Trading'), g(3), g(4, 'Window 2')])]).toEqual([1, 3, 4]);
  });
});
