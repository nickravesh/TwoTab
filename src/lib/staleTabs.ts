// =============================================================================
// TwoTab Stale Tabs & Aging Purifier Engine
// =============================================================================
// Features:
// - Multi-tier age categorization: Fresh (<30d), Aging (30-90d), Stale (90-180d), Ancient (>180d)
// - Abandoned fragment detection (<= 3 tabs dormant for >= 90 days)
// - Non-destructive Cold Storage archiving (moves to archivedGroups with 1-click restore)
// - Bundling small groups into one "Cold Storage Archive" group in the Archive
// - All mutations: fresh storage + rolling snapshot in one queued operation
// - Clean Markdown export for external preservation
// =============================================================================

import {
  type TabGroup,
  type Tab,
  type TabGroupColor,
  updateLibrary,
  changeLibrary,
  SINGLE_REMOVAL_REASON,
  type LibraryUndo,
  removeTabsByRef,
  type RemovedTabsUndo,
  generateUniqueGroupId,
  getSafeDomain,
} from './storage';
import { collectionName } from './collectionName';

export type AgeCategory = 'fresh' | 'aging' | 'stale' | 'ancient';

export interface StaleGroupInfo {
  id: number;
  name: string;
  color: TabGroupColor;
  date: string;
  ageDays: number;
  ageLabel: string;
  category: AgeCategory;
  tabCount: number;
  tabs: Tab[];
  isFragment: boolean;
  topDomains: { domain: string; count: number }[];
}

export interface StaleLibrarySummary {
  totalGroups: number;
  totalTabs: number;
  freshGroupsCount: number;
  freshTabsCount: number;
  agingGroupsCount: number;
  agingTabsCount: number;
  staleGroupsCount: number;
  staleTabsCount: number;
  ancientGroupsCount: number;
  ancientTabsCount: number;
  fragmentsCount: number;
  fragmentTabsCount: number;
  oldestGroupDate: string | null;
  oldestGroupAgeDays: number;
}

export type InactiveTimeHorizon = 30 | 90 | 180 | 365;

export interface InactiveImpactSummary {
  totalActiveGroups: number;
  totalActiveTabs: number;
  matchingInactiveGroups: number;
  matchingInactiveTabs: number;
  remainingActiveGroups: number;
  remainingActiveTabs: number;
  cutoffDate: Date;
  cutoffFormatted: string;
  scatteredSmallGroupsCount: number;
  scatteredSmallTabsCount: number;
}

/**
 * Computes plain-English before & after impact metrics for decluttering.
 */
export function getInactiveImpactSummary(
  tabGroups: TabGroup[],
  thresholdDays: number,
  now: Date = new Date()
): InactiveImpactSummary {
  const cutoffTime = now.getTime() - thresholdDays * 24 * 3600 * 1000;
  const cutoffDate = new Date(cutoffTime);
  const cutoffFormatted = cutoffDate.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  let totalActiveTabs = 0;
  let matchingInactiveGroups = 0;
  let matchingInactiveTabs = 0;
  let scatteredSmallGroupsCount = 0;
  let scatteredSmallTabsCount = 0;

  for (const group of tabGroups) {
    const tabs = Array.isArray(group.tabs) ? group.tabs : [];
    const count = tabs.length;
    totalActiveTabs += count;

    const age = calculateAgeInDays(group.date, now);
    if (age >= thresholdDays) {
      matchingInactiveGroups++;
      matchingInactiveTabs += count;

      if (count <= 2) {
        scatteredSmallGroupsCount++;
        scatteredSmallTabsCount += count;
      }
    }
  }

  return {
    totalActiveGroups: tabGroups.length,
    totalActiveTabs,
    matchingInactiveGroups,
    matchingInactiveTabs,
    remainingActiveGroups: Math.max(0, tabGroups.length - matchingInactiveGroups),
    remainingActiveTabs: Math.max(0, totalActiveTabs - matchingInactiveTabs),
    cutoffDate,
    cutoffFormatted,
    scatteredSmallGroupsCount,
    scatteredSmallTabsCount,
  };
}

/**
 * Calculates the age of a group in days from its ISO date string.
 * Gracefully handles invalid, empty, or future timestamps without throwing.
 */
export function calculateAgeInDays(dateStr?: string, now?: Date): number {
  if (!dateStr || typeof dateStr !== 'string' || dateStr.trim() === '') {
    return 0;
  }

  const parsed = new Date(dateStr).getTime();
  if (Number.isNaN(parsed)) {
    return 0;
  }

  const current = (now ? new Date(now) : new Date()).getTime();
  const delta = current - parsed;
  if (delta < 0) {
    return 0;
  }

  return Math.floor(delta / (1000 * 60 * 60 * 24));
}

/**
 * Categorizes elapsed days into 4 standard age horizons:
 * - Fresh: < 30 days
 * - Aging: 30 - 89 days
 * - Stale: 90 - 179 days
 * - Ancient: >= 180 days
 */
export function categorizeAge(ageDays: number): AgeCategory {
  if (ageDays < 30) return 'fresh';
  if (ageDays < 90) return 'aging';
  if (ageDays < 180) return 'stale';
  return 'ancient';
}

/**
 * Formats elapsed days into human-friendly relative time text.
 */
export function formatAgeLabel(ageDays: number): string {
  if (ageDays <= 0) return 'Today';
  if (ageDays === 1) return '1 day ago';
  if (ageDays < 30) return `${ageDays} days ago`;
  if (ageDays < 60) return '1 month ago';
  if (ageDays < 365) {
    const months = Math.floor(ageDays / 30);
    return `${months} ${months === 1 ? 'month' : 'months'} ago`;
  }
  if (ageDays < 730) return '1 year ago';
  const years = (ageDays / 365).toFixed(1).replace(/\.0$/, '');
  return `${years} years ago`;
}

/**
 * Extracts top domains for a tab group to give users instant visual context.
 */
export function extractTopDomainsFromTabs(
  tabs: Tab[],
  max: number = 3
): { domain: string; count: number }[] {
  if (!tabs || tabs.length === 0) return [];

  const counts = new Map<string, number>();

  for (const tab of tabs) {
    if (!tab || !tab.url) continue;
    const domain = getSafeDomain(tab.url);
    if (domain) {
      counts.set(domain, (counts.get(domain) || 0) + 1);
    }
  }

  return Array.from(counts.entries())
    .map(([domain, count]) => ({ domain, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, max);
}

/**
 * Analyzes the entire active library and generates comprehensive age & staleness intelligence.
 */
export function analyzeStaleLibrary(
  tabGroups: TabGroup[],
  options?: { now?: Date }
): { groups: StaleGroupInfo[]; summary: StaleLibrarySummary } {
  const groups: StaleGroupInfo[] = [];

  let totalTabs = 0;
  let freshGroupsCount = 0;
  let freshTabsCount = 0;
  let agingGroupsCount = 0;
  let agingTabsCount = 0;
  let staleGroupsCount = 0;
  let staleTabsCount = 0;
  let ancientGroupsCount = 0;
  let ancientTabsCount = 0;
  let fragmentsCount = 0;
  let fragmentTabsCount = 0;

  let oldestGroupDate: string | null = null;
  let oldestGroupAgeDays = 0;

  const now = options?.now || new Date();

  for (const group of tabGroups) {
    const tabs = Array.isArray(group.tabs) ? group.tabs : [];
    const tabCount = tabs.length;
    totalTabs += tabCount;

    const ageDays = calculateAgeInDays(group.date, now);
    const category = categorizeAge(ageDays);
    const ageLabel = formatAgeLabel(ageDays);
    const isFragment = tabCount <= 3 && ageDays >= 90;
    const topDomains = extractTopDomainsFromTabs(tabs);

    if (ageDays > oldestGroupAgeDays) {
      oldestGroupAgeDays = ageDays;
      oldestGroupDate = group.date;
    }

    switch (category) {
      case 'fresh':
        freshGroupsCount++;
        freshTabsCount += tabCount;
        break;
      case 'aging':
        agingGroupsCount++;
        agingTabsCount += tabCount;
        break;
      case 'stale':
        staleGroupsCount++;
        staleTabsCount += tabCount;
        break;
      case 'ancient':
        ancientGroupsCount++;
        ancientTabsCount += tabCount;
        break;
    }

    if (isFragment) {
      fragmentsCount++;
      fragmentTabsCount += tabCount;
    }

    groups.push({
      id: group.id,
      name: collectionName(group),
      color: group.color || 'blue',
      date: group.date || '',
      ageDays,
      ageLabel,
      category,
      tabCount,
      tabs,
      isFragment,
      topDomains,
    });
  }

  // Sort groups: oldest first (highest ageDays) by default
  groups.sort((a, b) => b.ageDays - a.ageDays);

  const summary: StaleLibrarySummary = {
    totalGroups: tabGroups.length,
    totalTabs,
    freshGroupsCount,
    freshTabsCount,
    agingGroupsCount,
    agingTabsCount,
    staleGroupsCount,
    staleTabsCount,
    ancientGroupsCount,
    ancientTabsCount,
    fragmentsCount,
    fragmentTabsCount,
    oldestGroupDate,
    oldestGroupAgeDays,
  };

  return { groups, summary };
}

// =============================================================================
// Batch Actions & Storage Mutations
// =============================================================================

/**
 * Moves the given active groups to the Archive in one atomic write, after a
 * rolling snapshot.
 */
export async function archiveStaleGroups(
  groupIds: number[]
): Promise<{ count: number; tabsArchived: number; undo?: LibraryUndo }> {
  const empty = { count: 0, tabsArchived: 0 };
  if (!groupIds || groupIds.length === 0) return empty;
  const idSet = new Set(groupIds);

  const outcome = await changeLibrary('Before archiving old collections', ({ tabGroups, archivedGroups }) => {
    const targets = tabGroups.filter((g) => idSet.has(g.id));
    if (targets.length === 0) return null;
    return {
      next: {
        tabGroups: tabGroups.filter((g) => !idSet.has(g.id)),
        archivedGroups: [...archivedGroups, ...targets],
      },
      result: { count: targets.length, tabsArchived: targets.reduce((sum, g) => sum + g.tabs.length, 0) },
    };
  });

  return outcome ?? empty;
}

/** URL identity for bundling: host is case-insensitive, the path is not. */
function bundleKey(url: string): string {
  try {
    return new URL(url.trim()).href;
  } catch {
    return url.trim();
  }
}

/**
 * Bundles the given small active groups into ONE group placed in the Archive
 * (identical URLs are kept once). The source groups are removed. The bundle
 * keeps the newest save date of its sources so its age stays meaningful.
 */
export async function consolidateStaleFragments(
  groupIds: number[],
  options?: { groupName?: string; groupColor?: TabGroupColor }
): Promise<{ newGroupId: number; consolidatedTabsCount: number; prunedGroupsCount: number; undo?: LibraryUndo }> {
  const empty = { newGroupId: 0, consolidatedTabsCount: 0, prunedGroupsCount: 0 };
  if (!groupIds || groupIds.length === 0) return empty;
  const idSet = new Set(groupIds);

  const outcome = await changeLibrary('Before bundling small collections', ({ tabGroups, archivedGroups }) => {
    const targetGroups = tabGroups.filter((g) => idSet.has(g.id));
    if (targetGroups.length === 0) return null;

    const seen = new Set<string>();
    const consolidatedTabs: Tab[] = [];
    let newest = 0;
    for (const group of targetGroups) {
      const t = new Date(group.date).getTime();
      if (Number.isFinite(t)) newest = Math.max(newest, t);
      for (const tab of group.tabs) {
        if (!tab || !tab.url) continue;
        const key = bundleKey(tab.url);
        if (seen.has(key)) continue;
        seen.add(key);
        consolidatedTabs.push({ title: tab.title?.trim() || tab.url, url: tab.url.trim() });
      }
    }

    const dateStr = new Date().toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
    const newGroupId = generateUniqueGroupId([...tabGroups, ...archivedGroups].map((g) => g.id));
    const bundle: TabGroup = {
      id: newGroupId,
      date: new Date(newest > 0 ? newest : Date.now()).toISOString(),
      name: options?.groupName?.trim() || `Cold Storage Archive (${dateStr})`,
      color: options?.groupColor || 'purple',
      tabs: consolidatedTabs,
    };

    return {
      next: {
        tabGroups: tabGroups.filter((g) => !idSet.has(g.id)),
        archivedGroups: [bundle, ...archivedGroups],
      },
      result: { newGroupId, consolidatedTabsCount: consolidatedTabs.length, prunedGroupsCount: targetGroups.length },
    };
  });

  return outcome ?? empty;
}

/**
 * Permanently deletes the given active groups after a rolling snapshot.
 */
export async function deleteStaleGroups(
  groupIds: number[]
): Promise<{ count: number; tabsDeleted: number; undo?: LibraryUndo }> {
  const empty = { count: 0, tabsDeleted: 0 };
  if (!groupIds || groupIds.length === 0) return empty;
  const idSet = new Set(groupIds);

  const outcome = await changeLibrary('Before deleting old collections', ({ tabGroups }) => {
    const targets = tabGroups.filter((g) => idSet.has(g.id));
    if (targets.length === 0) return null;
    return {
      next: { tabGroups: tabGroups.filter((g) => !idSet.has(g.id)) },
      result: { count: targets.length, tabsDeleted: targets.reduce((sum, g) => sum + g.tabs.length, 0) },
    };
  });

  return outcome ?? empty;
}

/**
 * Deletes one tab (verified by URL, so a stale index cannot remove a
 * different tab) and prunes the group if it becomes empty.
 */
export async function deleteSingleStaleTab(
  groupId: number,
  tabIndex: number,
  url: string
): Promise<{ groupPruned: boolean; remainingTabsCount: number; removed: boolean; undo?: RemovedTabsUndo }> {
  const outcome = await updateLibrary(({ tabGroups }) => {
    const result = removeTabsByRef(tabGroups, [{ groupId, tabIndex, url }]);
    if (result.removedCount === 0) return null;
    const remaining = result.groups.find((g) => g.id === groupId)?.tabs.length ?? 0;
    return {
      next: { tabGroups: result.groups },
      result: { groupPruned: result.prunedGroupIds.includes(groupId), remainingTabsCount: remaining, removed: true, undo: result.undo },
    };
  }, { snapshot: SINGLE_REMOVAL_REASON });

  return outcome ?? { groupPruned: false, remainingTabsCount: 0, removed: false };
}

/** Makes a URL safe inside Markdown link parentheses. */
export function escapeMarkdownUrl(url: string): string {
  return url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/ /g, '%20').replace(/</g, '%3C').replace(/>/g, '%3E');
}

/**
 * Formats a clean, high-readability Markdown document of selected stale collections.
 */
export function exportStaleTabsToMarkdown(groups: StaleGroupInfo[]): string {
  const timestamp = new Date().toLocaleString();
  const totalTabs = groups.reduce((acc, g) => acc + g.tabCount, 0);

  let md = `# TwoTab Dormant Collections Archive\n`;
  md += `*Exported on ${timestamp} — ${groups.length} ${groups.length === 1 ? 'collection' : 'collections'}, ${totalTabs} total tabs*\n\n`;

  for (const group of groups) {
    md += `## ${group.name} (${group.tabCount} ${group.tabCount === 1 ? 'tab' : 'tabs'})\n`;
    md += `*Saved: ${group.date ? new Date(group.date).toLocaleDateString() : 'Unknown'} (${group.ageLabel})*\n\n`;

    for (const tab of group.tabs) {
      const title = tab.title || tab.url;
      md += `- [${title.replace(/[[\]]/g, '')}](${escapeMarkdownUrl(tab.url)})\n`;
    }

    md += `\n`;
  }

  return md;
}
