// =============================================================================
// What a collection is called when the user has not named it
// =============================================================================
// A saved window has no name of its own. Storing "Window Group" on every one of
// them made years of saves impossible to tell apart, so the name is worked out
// from the tabs when it is shown: "GitHub, YouTube & 3 more". It follows the
// tabs, and it needs no migration: old automatic names are treated as no name.
// =============================================================================

import { extractDomainInfo } from './siteInfo';
import type { Tab, TabGroup } from './storage';

/**
 * Names TwoTab or an import gave a collection automatically in earlier
 * versions: "Window Group", "Window 1", "Untitled…", "Imported Tabs",
 * "Imported Group 2", "Selected Tabs (4)", "Saved Collection", and "Ungrouped
 * Tabs" (leftovers of early Intelligent Grouping).
 */
const AUTOMATIC_NAME =
  /^(window(\s+group)?(\s*\d+)?|untitled(\s+(group|collection))?|imported\s+(tabs|group)(\s*\d+)?|selected tabs \(\d+\)|ungrouped tabs|saved (tabs|collection))$/i;

/** True when the collection has no name, or only an automatic one. */
export function hasAutomaticName(group: Pick<TabGroup, 'name'>): boolean {
  const name = (group.name ?? '').trim();
  return name === '' || AUTOMATIC_NAME.test(name);
}

const FALLBACK_NAME = 'Saved Collection';

function nameFromTabs(tabs: Tab[]): string {
  if (tabs.length === 1) return tabs[0].title || tabs[0].url || FALLBACK_NAME;
  const sites = new Map<string, number>();
  for (const tab of tabs) {
    const site = extractDomainInfo(tab.url)?.displayName;
    if (site) sites.set(site, (sites.get(site) ?? 0) + 1);
  }
  // Most tabs first; ties keep the order of the window.
  const [first, second, ...others] = [...sites].sort((a, b) => b[1] - a[1]).map(([site]) => site);
  if (!first) return FALLBACK_NAME;
  if (!second) return first;
  return others.length === 0 ? `${first} & ${second}` : `${first}, ${second} & ${others.length} more`;
}

const cache = new WeakMap<Tab[], string>();

/** The name to show for a collection: the user's own, or one that describes its tabs. */
export function collectionName(group: Pick<TabGroup, 'name' | 'tabs'>): string {
  if (!hasAutomaticName(group)) return group.name!.trim();
  const tabs = group.tabs ?? [];
  let name = cache.get(tabs);
  if (name === undefined) {
    name = nameFromTabs(tabs);
    cache.set(tabs, name);
  }
  return name;
}
