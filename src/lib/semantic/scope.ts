// =============================================================================
// TwoTab Intelligent Tab Grouping — Which collections to organize
// =============================================================================
// Intelligent Grouping only reorganizes the collections the user chooses. By
// default it offers the ones that still carry an automatic name (a saved
// window, an import, an earlier run's leftovers), and leaves collections the
// user named alone: a name is a sign the user already organized them.
// =============================================================================

import type { TabGroup } from '../storage';

/**
 * Names TwoTab or an import gives a collection automatically:
 * "Window Group" (a saved window), "Window 1", "Window group 2", "Untitled…",
 * "Imported Tabs" / "Imported Group 2" (imports in earlier versions), and
 * "Ungrouped Tabs" (leftovers of earlier versions of Intelligent Grouping).
 */
const AUTOMATIC_NAME =
  /^(window(\s+group)?(\s*\d+)?|untitled(\s+(group|collection))?|imported\s+(tabs|group)(\s*\d+)?|ungrouped tabs|saved tabs)$/i;

/** True when the collection has no name, or only an automatic one. */
export function hasAutomaticName(group: Pick<TabGroup, 'name'>): boolean {
  const name = (group.name ?? '').trim();
  return name === '' || AUTOMATIC_NAME.test(name);
}

/** The collections selected by default: those with no name of the user's own. */
export function defaultGroupingScope(groups: TabGroup[]): Set<number> {
  return new Set(groups.filter(hasAutomaticName).map((g) => g.id));
}
