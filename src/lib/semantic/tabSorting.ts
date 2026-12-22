// =============================================================================
// TwoTab Intelligent Tab Grouping — Sorting new tabs into existing collections
// =============================================================================
// After a window is saved, its tabs often belong in collections the user
// already has. For each tab of the collections being sorted, this finds the
// existing collection it is most similar to (the tab against the collection's
// centroid, both centred per writing system as in clustering) and proposes
// moving it there when the match is close enough. Nothing is moved here: the
// proposal is shown for review, and applyTabMoves() carries out what the
// user kept.
// =============================================================================

import type { Tab, TabGroup } from '../storage';
import { normalizeTab } from './normalization';
import { centreEmbeddings, computeClusterCentroid, detectWritingSystem } from './clustering';
import { hasAutomaticName } from './scope';

/**
 * chrome.storage.local key: the time (ms) up to which saved collections count
 * as sorted. Collections saved later, still with an automatic name, are "new".
 */
export const SORTED_THROUGH_KEY = 'twotab_sorted_through';

/** chrome.storage.local key: true once the user answered the offer with "Not now". */
export const SORT_OFFER_DECLINED_KEY = 'twotab_sort_offer_declined';

/** A tab joins a collection from this similarity (centred cosine to its centroid). */
export const SORT_MIN_SCORE = 0.3;
/** Collections with fewer tabs are too small to say what they are about. */
export const SORT_MIN_DESTINATION_TABS = 2;

/** A collection with the embedding of each of its tabs, in order. */
export interface CollectionWithEmbeddings {
  group: TabGroup;
  embeddings: Float32Array[];
}

/** One proposed move: the tab at `tabIndex` of `fromGroupId` into `toGroupId`. */
export interface TabMove {
  fromGroupId: number;
  tabIndex: number;
  tab: Tab;
  toGroupId: number;
  score: number;
}

export interface SortProposal {
  /** Best match first within each destination; destinations by name. */
  moves: TabMove[];
  /** Tabs that fit no collection well enough; they stay where they are. */
  staying: Array<{ fromGroupId: number; tabIndex: number; tab: Tab }>;
}

const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  for (let d = 0; d < a.length; d++) s += a[d] * b[d];
  return s;
}

/**
 * Proposes moving tabs of `sources` into `destinations` (which must not
 * include the sources). Low-information tabs ("New Tab", bare home pages)
 * always stay.
 */
export function proposeTabMoves(
  sources: CollectionWithEmbeddings[],
  destinations: CollectionWithEmbeddings[],
  minScore: number = SORT_MIN_SCORE
): SortProposal {
  const sourceIds = new Set(sources.map((s) => s.group.id));
  const targets = destinations.filter(
    (d) => !sourceIds.has(d.group.id) && d.group.tabs.length >= SORT_MIN_DESTINATION_TABS
  );

  // Centre every tab involved together, as clustering does.
  const tabs: Tab[] = [];
  const vectors: Float32Array[] = [];
  for (const c of [...sources, ...targets]) {
    c.group.tabs.forEach((tab, i) => {
      tabs.push(tab);
      vectors.push(c.embeddings[i]);
    });
  }
  const metas = tabs.map((t) => normalizeTab(t));
  const centred = centreEmbeddings(
    vectors,
    metas.map((m, i) => detectWritingSystem(m.cleanTitle || tabs[i].title || ''))
  );

  let offset = sources.reduce((n, s) => n + s.group.tabs.length, 0);
  const centroids = targets.map((t) => {
    const centroid = computeClusterCentroid(centred.slice(offset, offset + t.group.tabs.length));
    offset += t.group.tabs.length;
    return centroid;
  });

  const moves: TabMove[] = [];
  const staying: SortProposal['staying'] = [];
  let position = 0;
  for (const source of sources) {
    source.group.tabs.forEach((tab, tabIndex) => {
      const i = position++;
      let best = -1;
      let bestScore = -Infinity;
      if (!metas[i].isLowInformation) {
        centroids.forEach((c, t) => {
          const s = dot(centred[i], c);
          if (s > bestScore) {
            bestScore = s;
            best = t;
          }
        });
      }
      if (best >= 0 && bestScore >= minScore) {
        moves.push({ fromGroupId: source.group.id, tabIndex, tab, toGroupId: targets[best].group.id, score: bestScore });
      } else {
        staying.push({ fromGroupId: source.group.id, tabIndex, tab });
      }
    });
  }

  const nameOf = new Map(targets.map((t) => [t.group.id, t.group.name || '']));
  moves.sort(
    (a, b) =>
      (nameOf.get(a.toGroupId) ?? '').localeCompare(nameOf.get(b.toGroupId) ?? '') ||
      a.toGroupId - b.toGroupId ||
      b.score - a.score
  );
  return { moves, staying };
}

/**
 * Moves tabs between collections of the active list. Each move is checked
 * against the current library: a tab is found at its index when it still has
 * the same URL, otherwise as the first unmoved tab of that collection with
 * that URL; a move whose tab or destination is gone is skipped. Moved tabs are
 * appended to their destination; a collection left empty is removed.
 */
export function applyTabMoves(
  groups: TabGroup[],
  moves: Array<Pick<TabMove, 'fromGroupId' | 'tabIndex' | 'tab' | 'toGroupId'>>
): { groups: TabGroup[]; moved: number; skipped: number } {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const taken = new Map<number, Set<number>>();
  const incoming = new Map<number, Tab[]>();
  let moved = 0;

  for (const move of moves) {
    const from = byId.get(move.fromGroupId);
    const to = byId.get(move.toGroupId);
    if (!from || !to || from.id === to.id) continue;
    const used = taken.get(from.id) ?? new Set<number>();
    let index =
      !used.has(move.tabIndex) && from.tabs[move.tabIndex]?.url === move.tab.url ? move.tabIndex : -1;
    if (index === -1) index = from.tabs.findIndex((t, i) => !used.has(i) && t.url === move.tab.url);
    if (index === -1) continue;
    used.add(index);
    taken.set(from.id, used);
    const list = incoming.get(to.id) ?? [];
    list.push(from.tabs[index]);
    incoming.set(to.id, list);
    moved++;
  }

  const next: TabGroup[] = [];
  for (const group of groups) {
    const removed = taken.get(group.id);
    const added = incoming.get(group.id);
    if (!removed && !added) {
      next.push(group);
      continue;
    }
    const tabs = [...group.tabs.filter((_, i) => !removed?.has(i)), ...(added ?? [])];
    if (tabs.length > 0) next.push({ ...group, tabs });
  }
  return { groups: next, moved, skipped: moves.length - moved };
}

/** Collections saved after `sortedThrough` that still have an automatic name ("Window Group"). */
export function unsortedCollections(groups: TabGroup[], sortedThrough: number): TabGroup[] {
  return groups.filter((g) => {
    const saved = Date.parse(g.date);
    return g.tabs.length > 0 && hasAutomaticName(g) && Number.isFinite(saved) && saved > sortedThrough;
  });
}

/** Where sorted tabs can go: the user's named collections, other than the sources. */
export function sortDestinations(groups: TabGroup[], sources: TabGroup[]): TabGroup[] {
  const sourceIds = new Set(sources.map((g) => g.id));
  return groups.filter(
    (g) => !sourceIds.has(g.id) && !hasAutomaticName(g) && g.tabs.length >= SORT_MIN_DESTINATION_TABS
  );
}

/**
 * Reads the "sorted through" time. The first time, it starts now, so the
 * collections the user already has never count as new.
 */
export async function getSortedThrough(): Promise<number> {
  const data = await chrome.storage.local.get(SORTED_THROUGH_KEY);
  const value = data[SORTED_THROUGH_KEY];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const now = Date.now();
  await chrome.storage.local.set({ [SORTED_THROUGH_KEY]: now });
  return now;
}

/** Marks every collection saved so far as sorted. */
export async function markSortedThrough(time: number = Date.now()): Promise<void> {
  await chrome.storage.local.set({ [SORTED_THROUGH_KEY]: time });
}

/** True when the user has said "Not now" since they last sorted: the next offer can then be turned off in place. */
export async function wasSortOfferDeclined(): Promise<boolean> {
  return (await chrome.storage.local.get(SORT_OFFER_DECLINED_KEY))[SORT_OFFER_DECLINED_KEY] === true;
}

export async function setSortOfferDeclined(declined: boolean): Promise<void> {
  await chrome.storage.local.set({ [SORT_OFFER_DECLINED_KEY]: declined });
}
