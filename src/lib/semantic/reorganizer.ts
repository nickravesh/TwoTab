// =============================================================================
// TwoTab Intelligent Tab Grouping — Storage Safety & Reorganization Engine
// =============================================================================
// Features:
// 1. One queued storage operation: rolling snapshot + fresh read + write
// 2. Refuses to apply when the scanned groups changed since the scan, so
//    tabs added or removed meanwhile are never silently lost or resurrected
// 3. Tabs that were not placed stay in their own collections
// 4. New groups keep the newest date of the collections their tabs came from
// 5. Only {title, url} reach storage (no embeddings or internal fields)
// 6. Unique ids for every new group
// 7. Rollback to the pre-apply snapshot (rollbackReorganization)
// =============================================================================

import {
  type TabGroup,
  type Tab,
  restoreFromRollingBackup,
  updateLibrary,
  generateUniqueGroupId,
} from '../storage';

import type { ReorganizationPlan, ReorganizationResult } from './types';

/**
 * Sanitizes a Tab object to ensure strict adherence to TwoTab schema
 * and eliminate any possibility of storing raw embeddings or tensors.
 */
function sanitizeTab(tab: Tab): Tab {
  return {
    title: String(tab.title || ''),
    url: String(tab.url || ''),
  };
}

/**
 * Sanitizes a TabGroup object, stripping any internal or extraneous properties.
 */
function sanitizeTabGroup(group: TabGroup): TabGroup {
  return {
    id: group.id,
    date: group.date || new Date().toISOString(),
    name: group.name,
    color: group.color,
    tabs: (group.tabs || []).map(sanitizeTab),
  };
}

const tabsSignature = (tabs: Tab[] | undefined) => JSON.stringify((tabs || []).map((t) => [t.url, t.title]));
const tabKey = (tab: Tab) => `${tab.url}\u0000${tab.title}`;

/** Message shown when the library changed between scan and apply. */
export const LIBRARY_CHANGED_ERROR =
  'Your saved tabs changed since this scan. Re-scan to include the latest changes; nothing was modified.';

/** The newest valid date among `dates`, or `fallback` when none is valid. */
function newestDate(dates: string[], fallback: string): string {
  let best = -Infinity;
  for (const d of dates) {
    const t = Date.parse(d);
    if (Number.isFinite(t) && t > best) best = t;
  }
  return Number.isFinite(best) ? new Date(best).toISOString() : fallback;
}

export interface ReorganizationLayout {
  /** The new topic groups, each dated with the newest date of the collections its tabs came from. */
  topicGroups: TabGroup[];
  /**
   * Every scanned collection, keeping its id, name, date and color, with only
   * the tabs that were not placed in a topic group. Empty ones are dropped.
   */
  keptGroups: TabGroup[];
}

/**
 * Pure planning step of `applyReorganization`.
 *
 * Each tab of a proposed group is matched to one occurrence in the scanned
 * collections (same URL and title, first unclaimed occurrence first), so
 * duplicates are handled one copy at a time. Every scanned tab that no
 * proposed group claims stays where it was: Intelligent Grouping never moves
 * a tab it could not place.
 */
export function planReorganization(
  scannedGroups: TabGroup[],
  proposedGroups: TabGroup[],
  now: string = new Date().toISOString()
): ReorganizationLayout {
  // key -> unclaimed occurrences, in library order
  const occurrences = new Map<string, Array<{ group: number; index: number }>>();
  scannedGroups.forEach((group, g) =>
    (group.tabs || []).forEach((tab, index) => {
      const key = tabKey(tab);
      const list = occurrences.get(key);
      if (list) list.push({ group: g, index });
      else occurrences.set(key, [{ group: g, index }]);
    })
  );

  const claimed = scannedGroups.map(() => new Set<number>());
  const topicGroups: TabGroup[] = [];
  for (const proposal of proposedGroups) {
    const tabs = (proposal.tabs || []).filter((t) => t && t.url);
    if (tabs.length === 0) continue;
    const sourceDates: string[] = [];
    for (const tab of tabs) {
      const occurrence = occurrences.get(tabKey(tab))?.shift();
      if (occurrence) {
        claimed[occurrence.group].add(occurrence.index);
        sourceDates.push(scannedGroups[occurrence.group].date);
      }
    }
    topicGroups.push({ ...proposal, tabs, date: newestDate(sourceDates, proposal.date || now) });
  }

  const keptGroups = scannedGroups
    .map((group, g) => ({ ...group, tabs: (group.tabs || []).filter((_, i) => !claimed[g].has(i)) }))
    .filter((group) => group.tabs.length > 0);

  return { topicGroups, keptGroups };
}

/**
 * Applies an Intelligent Grouping plan.
 *
 * In one storage-queue operation it:
 * 1. Checks that every scanned group still exists with the same tabs.
 *    If not, nothing is written and `{ success: false, conflict: true }` is
 *    returned (the UI asks the user to re-scan).
 * 2. Takes a rolling snapshot of the current library.
 * 3. Inserts the proposed groups where the first scanned group was. The tabs
 *    they take are removed from the scanned collections; every other tab stays
 *    in its collection, which keeps its id, name, date and position (it is
 *    removed only if nothing is left in it). Collections that were not part of
 *    the scan are untouched.
 */
export async function applyReorganization(
  plan: ReorganizationPlan
): Promise<ReorganizationResult> {
  let conflict = false;
  let snapshotTimestamp = 0;
  try {
    const finalGroups = await updateLibrary(({ tabGroups, archivedGroups }) => {
      const currentById = new Map(tabGroups.map((g) => [g.id, g]));
      const unchanged = plan.originalGroups.every((original) => {
        const current = currentById.get(original.id);
        return !!current && tabsSignature(current.tabs) === tabsSignature(original.tabs);
      });
      if (!unchanged) {
        conflict = true;
        return null;
      }

      const scannedIds = new Set(plan.originalGroups.map((g) => g.id));
      // The stored copies, in library order (identical tabs, checked above).
      const scanned = tabGroups.filter((g) => scannedIds.has(g.id));
      const { topicGroups, keptGroups } = planReorganization(scanned, plan.proposedGroups);
      if (topicGroups.length === 0) return null;

      const taken = new Set([...tabGroups, ...archivedGroups].map((g) => g.id));
      const nextId = () => {
        const id = generateUniqueGroupId(taken);
        taken.add(id);
        return id;
      };
      const proposed = topicGroups.map((g) => sanitizeTabGroup({ ...g, id: nextId() }));
      const keptById = new Map(keptGroups.map((g) => [g.id, g]));

      const next: TabGroup[] = [];
      let inserted = false;
      for (const group of tabGroups) {
        if (!scannedIds.has(group.id)) {
          next.push(group);
          continue;
        }
        if (!inserted) {
          next.push(...proposed);
          inserted = true;
        }
        const kept = keptById.get(group.id);
        if (kept) next.push(kept);
      }

      return { next: { tabGroups: next }, result: next };
    }, { snapshot: true, onSnapshot: (ts) => (snapshotTimestamp = ts) });

    if (!finalGroups) {
      return {
        success: false,
        snapshotTimestamp: 0,
        updatedGroups: [],
        conflict,
        error: conflict ? LIBRARY_CHANGED_ERROR : 'Nothing to apply: no groups were proposed.',
      };
    }

    // snapshotTimestamp was captured inside the lock, so a later auto-backup
    // cannot make Undo restore the post-apply state.
    return { success: true, snapshotTimestamp, updatedGroups: finalGroups };
  } catch (err: any) {
    console.error('[TwoTab AI] Reorganization failed:', err);
    return {
      success: false,
      snapshotTimestamp: 0,
      updatedGroups: [],
      error: err?.message || String(err),
    };
  }
}

/**
 * Rolls back a reorganization to the state captured at snapshotTimestamp.
 */
export async function rollbackReorganization(
  snapshotTimestamp: number
): Promise<boolean> {
  try {
    const success = await restoreFromRollingBackup(snapshotTimestamp);
    if (success) {
      console.log(`[TwoTab AI] Successfully rolled back to snapshot ${snapshotTimestamp}`);
    } else {
      console.error(`[TwoTab AI] Failed to restore snapshot ${snapshotTimestamp}`);
    }
    return success;
  } catch (err) {
    console.error('[TwoTab AI] Rollback exception:', err);
    return false;
  }
}
