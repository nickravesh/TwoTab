// =============================================================================
// TwoTab Domain Sorter & Host Clustering Engine
// =============================================================================
// Core capabilities:
// - Multi-part TLD recognition (e.g. .co.uk, .com.au) and hosting platforms
//   whose subdomains are separate sites (e.g. *.github.io, *.vercel.app)
// - Library-wide host & subdomain clustering
// - Safe batch consolidation (move vs. copy) with empty group pruning
// - Auto-organize library wizard with smart thresholding (≥ N tabs)
// - Rolling backup invariant protection
// =============================================================================

import {
  type TabGroup,
  type Tab,
  type TabGroupColor,
  updateLibrary,
  changeLibrary,
  type LibraryUndo,
  removeTabsByRef,
  type RemovedTabsUndo,
  generateUniqueGroupId,
  getFaviconUrl,
} from './storage';

// =============================================================================
// 1. Multi-Part TLD Dictionary & Custom Display Names
// =============================================================================

/**
 * Common multi-part public suffixes / TLDs where the root domain consists of
 * the last 3 dot-separated parts rather than 2.
 */
export const MULTI_PART_TLDS = new Set([
  'co.uk',
  'gov.uk',
  'org.uk',
  'ac.uk',
  'me.uk',
  'net.uk',
  'com.au',
  'net.au',
  'org.au',
  'edu.au',
  'gov.au',
  'co.jp',
  'ne.jp',
  'or.jp',
  'go.jp',
  'ac.jp',
  'co.nz',
  'net.nz',
  'org.nz',
  'govt.nz',
  'com.br',
  'net.br',
  'org.br',
  'co.in',
  'net.in',
  'org.in',
  'gen.in',
  'firm.in',
  'ind.in',
  'com.sg',
  'edu.sg',
  'gov.sg',
  'net.sg',
  'org.sg',
  'co.za',
  'org.za',
  'web.za',
  'com.mx',
  'org.mx',
  'edu.mx',
  'gob.mx',
  'com.tr',
  'org.tr',
  'edu.tr',
  'gov.tr',
  'com.tw',
  'org.tw',
  'edu.tw',
  'gov.tw',
]);

/**
 * Hosting platforms where every subdomain is an independent site owned by a
 * different person (a subset of the Public Suffix List's private section).
 * For these, "alice.github.io" is its own root domain rather than "github.io".
 */
export const HOSTING_PLATFORM_SUFFIXES = new Set([
  'github.io',
  'gitlab.io',
  'pages.dev',
  'vercel.app',
  'netlify.app',
  'web.app',
  'firebaseapp.com',
  'herokuapp.com',
  'onrender.com',
  'fly.dev',
  'glitch.me',
  'replit.app',
  'repl.co',
  'appspot.com',
  'azurewebsites.net',
  'blogspot.com',
  'wordpress.com',
  'substack.com',
  'tumblr.com',
  'medium.com',
  'neocities.org',
  'readthedocs.io',
  'notion.site',
  'webflow.io',
  'wixsite.com',
  'carrd.co',
  'bitbucket.io',
]);

/**
 * Root domain of a hostname (no scheme, no port). Handles multi-part TLDs and
 * hosting-platform suffixes; IP addresses and single labels are returned as-is.
 */
export function getRootDomain(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const parts = host.split('.');
  if (parts.length <= 2) return host;

  const lastTwo = parts.slice(-2).join('.');
  if (HOSTING_PLATFORM_SUFFIXES.has(lastTwo)) return parts.slice(-3).join('.');
  if (MULTI_PART_TLDS.has(lastTwo)) return parts.slice(-3).join('.');
  return lastTwo;
}

/**
 * Recognized prominent platforms with custom branding names and default color hues.
 */
export const BRANDED_DOMAINS: Record<string, { name: string; color: TabGroupColor }> = {
  'github.com': { name: 'GitHub', color: 'purple' },
  'gitlab.com': { name: 'GitLab', color: 'orange' },
  'youtube.com': { name: 'YouTube', color: 'red' },
  'google.com': { name: 'Google', color: 'blue' },
  'reddit.com': { name: 'Reddit', color: 'orange' },
  'stackoverflow.com': { name: 'Stack Overflow', color: 'orange' },
  'wikipedia.org': { name: 'Wikipedia', color: 'grey' },
  'amazon.com': { name: 'Amazon', color: 'yellow' },
  'twitter.com': { name: 'X / Twitter', color: 'cyan' },
  'x.com': { name: 'X / Twitter', color: 'cyan' },
  'medium.com': { name: 'Medium', color: 'green' },
  'linkedin.com': { name: 'LinkedIn', color: 'blue' },
  'notion.so': { name: 'Notion', color: 'grey' },
  'figma.com': { name: 'Figma', color: 'purple' },
  'slack.com': { name: 'Slack', color: 'purple' },
  'discord.com': { name: 'Discord', color: 'purple' },
  'nytimes.com': { name: 'The New York Times', color: 'grey' },
  'bbc.com': { name: 'BBC', color: 'red' },
  'bbc.co.uk': { name: 'BBC', color: 'red' },
  'instagram.com': { name: 'Instagram', color: 'pink' },
  'pinterest.com': { name: 'Pinterest', color: 'red' },
};

// =============================================================================
// 2. Types & Interfaces
// =============================================================================

export interface DomainTabInstance {
  groupId: number;
  groupName: string;
  groupDate: string;
  groupColor?: string;
  tabIndex: number;
  title: string;
  url: string;
}

export interface SubdomainBreakdown {
  subdomain: string;
  count: number;
}

export interface DomainCluster {
  id: string; // Deterministic collision-free alphanumeric ID
  rootDomain: string; // e.g. "github.com"
  displayName: string; // e.g. "GitHub"
  faviconUrl: string;
  totalTabs: number;
  groupsCount: number;
  subdomains: SubdomainBreakdown[];
  instances: DomainTabInstance[];
  suggestedColor: TabGroupColor;
}

export interface DomainOrganizerSummary {
  totalDomains: number;
  totalTabs: number;
  scatteredDomainsCount: number; // Domains saved across ≥ 2 groups
  topDomain: { domain: string; displayName: string; count: number } | null;
}

export interface DomainClusterOptions {
  groupBySubdomain?: boolean;
  minTabsFilter?: number;
}

// =============================================================================
// 3. Fast 64-Bit Deterministic Hash (cyrb53)
// =============================================================================

export function hashString(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c64e6d;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// =============================================================================
// 4. Domain & Host Normalization Utilities
// =============================================================================

/**
 * Extracts normalized root domain, full hostname, and human-friendly display name.
 * Correctly accounts for multi-part TLDs (e.g. .co.uk, .com.au) and strips www./m.
 */
export function extractDomainInfo(url: string): {
  rootDomain: string;
  hostname: string;
  displayName: string;
  suggestedColor: TabGroupColor;
} | null {
  if (!url || typeof url !== 'string') return null;

  let raw = url.trim();
  if (!raw) return null;

  // If no scheme/protocol is present (e.g. "github.com/repo"), prepend https://
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
    raw = 'https://' + raw;
  }

  try {
    const parsed = new URL(raw);

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }

    let hostname = parsed.hostname.toLowerCase().trim();
    if (!hostname) return null;

    // Handle localhost and IP addresses
    if (
      hostname === 'localhost' ||
      /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname) ||
      hostname.includes(':')
    ) {
      return {
        rootDomain: hostname,
        hostname,
        displayName: hostname === 'localhost' ? 'Localhost' : `Network Host (${hostname})`,
        suggestedColor: 'grey',
      };
    }

    // Strip common mobile and web prefixes
    let cleanHost = hostname;
    if (cleanHost.startsWith('www.')) cleanHost = cleanHost.slice(4);
    else if (cleanHost.startsWith('m.')) cleanHost = cleanHost.slice(2);
    else if (cleanHost.startsWith('mobile.')) cleanHost = cleanHost.slice(7);

    const parts = cleanHost.split('.');
    if (parts.length <= 1) {
      return {
        rootDomain: cleanHost,
        hostname: cleanHost,
        displayName: cleanHost.charAt(0).toUpperCase() + cleanHost.slice(1),
        suggestedColor: 'blue',
      };
    }

    // Multi-part TLDs ("example.co.uk") and hosting platforms ("alice.github.io")
    const rootDomain = getRootDomain(cleanHost);

    // Look up branded display name
    let displayName = '';
    let suggestedColor: TabGroupColor = 'blue';

    if (BRANDED_DOMAINS[rootDomain]) {
      displayName = BRANDED_DOMAINS[rootDomain].name;
      suggestedColor = BRANDED_DOMAINS[rootDomain].color;
    } else {
      // Capitalize first part of root domain (e.g. "anthropic.com" -> "Anthropic")
      const mainName = rootDomain.split('.')[0];
      displayName = mainName.charAt(0).toUpperCase() + mainName.slice(1);
    }

    return {
      rootDomain,
      hostname: cleanHost,
      displayName,
      suggestedColor,
    };
  } catch {
    return null;
  }
}

/**
 * Favicon for a domain, served locally by Chrome (see getFaviconUrl).
 */
export function getDomainFaviconUrl(domain: string, size = 32): string {
  if (
    domain.startsWith('chrome:') ||
    domain.startsWith('edge:') ||
    domain.startsWith('about:') ||
    domain === 'local-files'
  ) {
    return '';
  }
  return getFaviconUrl(domain, size);
}

// =============================================================================
// 5. Library Clustering & Aggregation
// =============================================================================

/**
 * Aggregates all tabs across groups into domain clusters.
 */
export function getLibraryDomainClusters(
  groups: TabGroup[],
  options: DomainClusterOptions = {}
): DomainCluster[] {
  if (!Array.isArray(groups) || groups.length === 0) return [];

  const { groupBySubdomain = false, minTabsFilter = 1 } = options;

  // Map of clusterKey -> cluster data
  const clusterMap = new Map<
    string,
    {
      rootDomain: string;
      displayName: string;
      suggestedColor: TabGroupColor;
      subdomainCounts: Map<string, number>;
      instances: DomainTabInstance[];
      groupIds: Set<number>;
    }
  >();

  for (const group of groups) {
    if (!group || !Array.isArray(group.tabs)) continue;

    const groupDate = group.date || new Date().toISOString();

    for (let tabIndex = 0; tabIndex < group.tabs.length; tabIndex++) {
      const tab = group.tabs[tabIndex];
      if (!tab || !tab.url) continue;

      const domainInfo = extractDomainInfo(tab.url);
      if (!domainInfo) continue;

      // Group key depends on subdomain toggle
      const clusterKey = groupBySubdomain ? domainInfo.hostname : domainInfo.rootDomain;

      let cluster = clusterMap.get(clusterKey);
      if (!cluster) {
        cluster = {
          rootDomain: domainInfo.rootDomain,
          displayName: groupBySubdomain ? domainInfo.hostname : domainInfo.displayName,
          suggestedColor: domainInfo.suggestedColor,
          subdomainCounts: new Map<string, number>(),
          instances: [],
          groupIds: new Set<number>(),
        };
        clusterMap.set(clusterKey, cluster);
      }

      cluster.instances.push({
        groupId: group.id,
        groupName: group.name || 'Untitled Collection',
        groupDate,
        groupColor: group.color,
        tabIndex,
        title: tab.title?.trim() || domainInfo.hostname,
        url: tab.url.trim(),
      });

      cluster.groupIds.add(group.id);

      // Subdomain breakdown
      const sub = domainInfo.hostname;
      cluster.subdomainCounts.set(sub, (cluster.subdomainCounts.get(sub) || 0) + 1);
    }
  }

  // Convert map to DomainCluster array
  const result: DomainCluster[] = [];

  for (const [key, cluster] of clusterMap.entries()) {
    if (cluster.instances.length < minTabsFilter) continue;

    const subdomains: SubdomainBreakdown[] = Array.from(cluster.subdomainCounts.entries())
      .map(([subdomain, count]) => ({ subdomain, count }))
      .sort((a, b) => b.count - a.count);

    result.push({
      id: `domain_${hashString(key)}`,
      rootDomain: key,
      displayName: cluster.displayName,
      faviconUrl: getDomainFaviconUrl(cluster.rootDomain),
      totalTabs: cluster.instances.length,
      groupsCount: cluster.groupIds.size,
      subdomains,
      instances: cluster.instances,
      suggestedColor: cluster.suggestedColor,
    });
  }

  // Sort by totalTabs descending by default
  return result.sort((a, b) => b.totalTabs - a.totalTabs);
}

/**
 * Computes top-level domain summary statistics.
 */
export function getDomainOrganizerSummary(
  clusters: DomainCluster[],
  totalTabsScanned: number
): DomainOrganizerSummary {
  const scatteredDomainsCount = clusters.filter((c) => c.groupsCount >= 2).length;

  const topDomain =
    clusters.length > 0
      ? {
          domain: clusters[0].rootDomain,
          displayName: clusters[0].displayName,
          count: clusters[0].totalTabs,
        }
      : null;

  return {
    totalDomains: clusters.length,
    totalTabs: totalTabsScanned,
    scatteredDomainsCount,
    topDomain,
  };
}

// =============================================================================
// 6. Safe Batch Actions with Rolling Backup Safeguards
// =============================================================================

export interface ConsolidateOptions {
  mode: 'move' | 'copy';
  targetGroupId?: number;
  targetGroupName?: string;
  targetGroupColor?: TabGroupColor;
}

const toRef = (inst: DomainTabInstance) => ({ groupId: inst.groupId, tabIndex: inst.tabIndex, url: inst.url });

/**
 * Consolidates all tabs belonging to a domain into a collection (new or existing).
 * - 'move': removes the tabs from their original groups and prunes empty groups.
 * - 'copy': adds the tabs to the collection and leaves original groups untouched.
 * Identical URLs are added once. Runs on fresh storage, verifies each tab by
 * URL and snapshots first.
 */
export async function consolidateDomain(
  domain: string,
  instances: DomainTabInstance[],
  options: ConsolidateOptions
): Promise<{
  newGroupId: number;
  affectedGroupsCount: number;
  consolidatedCount: number;
  prunedGroupsCount: number;
  undo?: LibraryUndo;
}> {
  const empty = { newGroupId: 0, affectedGroupsCount: 0, consolidatedCount: 0, prunedGroupsCount: 0 };
  if (!instances || instances.length === 0) return empty;

  const { mode, targetGroupId, targetGroupName, targetGroupColor } = options;

  const seenUrls = new Set<string>();
  const consolidatedTabs: Tab[] = [];
  for (const inst of instances) {
    if (!seenUrls.has(inst.url)) {
      seenUrls.add(inst.url);
      consolidatedTabs.push({ title: inst.title, url: inst.url });
    }
  }

  const domainInfo = extractDomainInfo(instances[0].url);
  const fallbackName = domainInfo?.displayName || domain;

  const outcome = await changeLibrary(({ tabGroups, archivedGroups }) => {
    const existingTarget = targetGroupId ? tabGroups.find((g) => g.id === targetGroupId) : undefined;
    if (targetGroupId && !existingTarget) return null; // target vanished: do nothing

    // Remove moved tabs from their sources (never from the destination itself)
    let working = tabGroups;
    let prunedGroupsCount = 0;
    const sourceRefs = instances.filter((i) => i.groupId !== targetGroupId).map(toRef);
    if (mode === 'move') {
      const removal = removeTabsByRef(working, sourceRefs);
      working = removal.groups;
      prunedGroupsCount = removal.prunedGroupIds.length;
    }
    const affectedGroupsCount = new Set(instances.map((i) => i.groupId)).size;

    if (existingTarget) {
      const existingUrls = new Set(existingTarget.tabs.map((t) => t.url));
      const tabsToAppend = consolidatedTabs.filter((t) => !existingUrls.has(t.url));
      const next = working.map((g) => (g.id === existingTarget.id ? { ...g, tabs: [...g.tabs, ...tabsToAppend] } : g));
      return {
        next: { tabGroups: next },
        result: { newGroupId: existingTarget.id, affectedGroupsCount, consolidatedCount: tabsToAppend.length, prunedGroupsCount },
      };
    }

    const newGroupId = generateUniqueGroupId([...tabGroups, ...archivedGroups].map((g) => g.id));
    const newGroup: TabGroup = {
      id: newGroupId,
      name: targetGroupName?.trim() || `${fallbackName} Collection`,
      date: new Date().toISOString(),
      color: targetGroupColor || domainInfo?.suggestedColor || 'blue',
      tabs: consolidatedTabs,
    };
    return {
      next: { tabGroups: [newGroup, ...working] },
      result: { newGroupId, affectedGroupsCount, consolidatedCount: consolidatedTabs.length, prunedGroupsCount },
    };
  });

  return outcome ?? empty;
}

/**
 * Deletes one tab (verified by URL) from its group and prunes the group if it
 * becomes empty. Snapshots first.
 */
export async function deleteSingleTabInstance(
  groupId: number,
  tabIndex: number,
  url: string
): Promise<{ success: boolean; remainingTabsCount: number; undo?: RemovedTabsUndo }> {
  const outcome = await updateLibrary(({ tabGroups }) => {
    const result = removeTabsByRef(tabGroups, [{ groupId, tabIndex, url }]);
    if (result.removedCount === 0) return null;
    const remaining = result.groups.find((g) => g.id === groupId)?.tabs.length ?? 0;
    return { next: { tabGroups: result.groups }, result: { success: true, remainingTabsCount: remaining, undo: result.undo } };
  }, { snapshot: true });

  return outcome ?? { success: false, remainingTabsCount: 0 };
}

export interface AutoOrganizeOptions {
  minTabsThreshold?: number; // Minimum unique tabs to qualify for a dedicated group (default: 3)
  miscGroupName?: string;
  miscGroupColor?: TabGroupColor;
}

export interface AutoOrganizePlanGroup {
  name: string;
  color: TabGroupColor;
  /** Newest save date among the groups the tabs came from (keeps ages meaningful). */
  date: string;
  tabs: Tab[];
  rootDomain: string | null; // null for the miscellaneous group
}

export interface AutoOrganizePlan {
  groups: AutoOrganizePlanGroup[];
  totalTabs: number;
  /** Exact duplicate URLs that will be merged into one tab. */
  duplicatesRemoved: number;
  domainGroupsCount: number;
  miscTabsCount: number;
}

/**
 * Pure planner for "Auto-Organize Library". The preview and the action both
 * use it, so what the dialog shows is exactly what gets written.
 */
export function planAutoOrganize(groups: TabGroup[], options: AutoOrganizeOptions = {}): AutoOrganizePlan {
  const { minTabsThreshold = 3, miscGroupName = 'Miscellaneous & Single Links', miscGroupColor = 'grey' } = options;

  const buckets = new Map<string, {
    rootDomain: string;
    displayName: string;
    suggestedColor: TabGroupColor;
    tabs: Tab[];
    seenUrls: Set<string>;
    latest: number;
  }>();

  let totalTabs = 0;
  let duplicatesRemoved = 0;

  for (const group of groups) {
    const groupTime = new Date(group.date).getTime();
    for (const t of group.tabs || []) {
      if (!t || !t.url) continue;
      totalTabs++;
      const info = extractDomainInfo(t.url);
      const key = info?.rootDomain || 'other';
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          rootDomain: key,
          displayName: info?.displayName || 'Web Pages',
          suggestedColor: info?.suggestedColor || 'blue',
          tabs: [],
          seenUrls: new Set(),
          latest: 0,
        };
        buckets.set(key, bucket);
      }
      const url = t.url.trim();
      if (bucket.seenUrls.has(url)) {
        duplicatesRemoved++;
        continue;
      }
      bucket.seenUrls.add(url);
      bucket.tabs.push({ title: t.title?.trim() || url, url });
      if (Number.isFinite(groupTime)) bucket.latest = Math.max(bucket.latest, groupTime);
    }
  }

  const planned: AutoOrganizePlanGroup[] = [];
  const misc: Tab[] = [];
  let miscLatest = 0;
  const sorted = Array.from(buckets.values()).sort((a, b) => b.tabs.length - a.tabs.length);
  const toIso = (ms: number) => new Date(ms > 0 ? ms : Date.now()).toISOString();

  for (const bucket of sorted) {
    if (bucket.rootDomain !== 'other' && bucket.tabs.length >= minTabsThreshold) {
      planned.push({
        name: `${bucket.displayName} (${bucket.rootDomain})`,
        color: bucket.suggestedColor,
        date: toIso(bucket.latest),
        tabs: bucket.tabs,
        rootDomain: bucket.rootDomain,
      });
    } else {
      misc.push(...bucket.tabs);
      miscLatest = Math.max(miscLatest, bucket.latest);
    }
  }

  const domainGroupsCount = planned.length;
  if (misc.length > 0) {
    planned.push({ name: miscGroupName, color: miscGroupColor, date: toIso(miscLatest), tabs: misc, rootDomain: null });
  }

  return { groups: planned, totalTabs, duplicatesRemoved, domainGroupsCount, miscTabsCount: misc.length };
}

/**
 * Rebuilds the ACTIVE library as domain collections (see planAutoOrganize).
 * Existing group names and colors are replaced; each new group keeps the
 * newest save date of the tabs it contains. Snapshots first.
 */
export async function autoOrganizeLibraryByDomain(
  options: AutoOrganizeOptions = {}
): Promise<{
  createdGroupsCount: number;
  organizedTabsCount: number;
  duplicatesRemoved: number;
  undo?: LibraryUndo;
}> {
  const empty = { createdGroupsCount: 0, organizedTabsCount: 0, duplicatesRemoved: 0 };

  const outcome = await changeLibrary(({ tabGroups, archivedGroups }) => {
    if (tabGroups.length === 0) return null;
    const plan = planAutoOrganize(tabGroups, options);
    if (plan.groups.length === 0) return null;

    const taken = new Set([...tabGroups, ...archivedGroups].map((g) => g.id));
    const next: TabGroup[] = plan.groups.map((g) => {
      const id = generateUniqueGroupId(taken);
      taken.add(id);
      return { id, name: g.name, date: g.date, color: g.color, tabs: g.tabs };
    });

    return {
      next: { tabGroups: next },
      result: {
        createdGroupsCount: next.length,
        organizedTabsCount: plan.totalTabs - plan.duplicatesRemoved,
        duplicatesRemoved: plan.duplicatesRemoved,
      },
    };
  });

  return outcome ?? empty;
}

/**
 * Permanently deletes all tabs of a domain across the active groups (each tab
 * verified by URL). Prunes empty groups. Snapshots first.
 */
export async function deleteDomainTabs(
  instances: DomainTabInstance[]
): Promise<{
  deletedCount: number;
  cleanedGroupsCount: number;
  undo?: RemovedTabsUndo;
}> {
  const empty = { deletedCount: 0, cleanedGroupsCount: 0 };
  if (!instances || instances.length === 0) return empty;

  const outcome = await updateLibrary(({ tabGroups }) => {
    const result = removeTabsByRef(tabGroups, instances.map(toRef));
    if (result.removedCount === 0) return null;
    return {
      next: { tabGroups: result.groups },
      result: { deletedCount: result.removedCount, cleanedGroupsCount: result.prunedGroupIds.length, undo: result.undo },
    };
  }, { snapshot: true });

  return outcome ?? empty;
}
