// =============================================================================
// TwoTab Intelligent Tab Grouping — Which collections to organize
// =============================================================================
// Intelligent Grouping only reorganizes the collections the user chooses. By
// default it offers the ones that still carry an automatic name (a saved
// window, an import, an earlier run's leftovers), and leaves collections the
// user named alone: a name is a sign the user already organized them.
// =============================================================================

import { hasAutomaticName } from '../collectionName';
import type { TabGroup } from '../storage';

export { hasAutomaticName };

/** The collections selected by default: those with no name of the user's own. */
export function defaultGroupingScope(groups: TabGroup[]): Set<number> {
  return new Set(groups.filter(hasAutomaticName).map((g) => g.id));
}
