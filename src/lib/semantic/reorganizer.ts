// =============================================================================
// TwoTab Intelligent Tab Grouping — Storage Safety & Reorganization Engine
// =============================================================================
// Features:
// 1. One queued storage operation: rolling snapshot + fresh read + write
// 2. Refuses to apply when the scanned groups changed since the scan, so
//    tabs added or removed meanwhile are never silently lost or resurrected
// 3. Only {title, url} reach storage (no embeddings or internal fields)
// 4. Unique ids for every new group
// 5. Rollback to the pre-apply snapshot (rollbackReorganization)
// =============================================================================

import {
  type TabGroup,
  type Tab,
  restoreFromRollingBackup,
  getRollingBackupSnapshots,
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

/** Message shown when the library changed between scan and apply. */
export const LIBRARY_CHANGED_ERROR =
  'Your saved tabs changed since this scan. Re-scan to include the latest changes; nothing was modified.';

/**
 * Applies an Intelligent Grouping plan.
 *
 * In one storage-queue operation it:
 * 1. Checks that every scanned group still exists with the same tabs.
 *    If not, nothing is written and `{ success: false, conflict: true }` is
 *    returned (the UI asks the user to re-scan).
 * 2. Takes a rolling snapshot of the current library.
 * 3. Replaces the scanned groups with the proposed groups (plus an
 *    "Ungrouped Tabs" group for leftovers) at the position of the first
 *    scanned group; groups not part of the scan are kept as they are.
 */
export async function applyReorganization(
  plan: ReorganizationPlan
): Promise<ReorganizationResult> {
  let conflict = false;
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

      const originalIds = new Set(plan.originalGroups.map((g) => g.id));
      const taken = new Set([...tabGroups, ...archivedGroups].map((g) => g.id));
      const nextId = () => {
        const id = generateUniqueGroupId(taken);
        taken.add(id);
        return id;
      };
      const now = new Date().toISOString();

      const proposed: TabGroup[] = plan.proposedGroups
        .filter((g) => g.tabs && g.tabs.length > 0)
        .map((g) => sanitizeTabGroup({ ...g, id: nextId(), date: g.date || now }));
      if (plan.ungroupedTabs && plan.ungroupedTabs.length > 0) {
        proposed.push(
          sanitizeTabGroup({ id: nextId(), date: now, name: 'Ungrouped Tabs', color: 'grey', tabs: plan.ungroupedTabs })
        );
      }

      const next: TabGroup[] = [];
      let inserted = false;
      for (const group of tabGroups) {
        if (originalIds.has(group.id)) {
          if (!inserted) {
            next.push(...proposed);
            inserted = true;
          }
        } else {
          next.push(group);
        }
      }
      if (!inserted) next.push(...proposed);

      return { next: { tabGroups: next }, result: next };
    }, { snapshot: true });

    if (!finalGroups) {
      return {
        success: false,
        snapshotTimestamp: 0,
        updatedGroups: [],
        conflict,
        error: conflict ? LIBRARY_CHANGED_ERROR : 'Nothing to apply.',
      };
    }

    // The newest snapshot holds the pre-apply library.
    const snapshots = await getRollingBackupSnapshots();
    const snapshotTimestamp = snapshots.length > 0 ? snapshots[0].timestamp : 0;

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
