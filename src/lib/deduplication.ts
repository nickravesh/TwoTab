/**
 * TwoTab Smart Duplicate & Mirror Cleaner Engine
 * 
 * Provides 4-tier URL normalization, duplicate cluster detection,
 * group-level Jaccard similarity matrices, and safe batch deduplication
 * with automatic rolling backup protection.
 */

import { type TabGroup, updateLibrary, removeTabsByRef, type TabRef, type RemovedTabsUndo, changeLibrary, SINGLE_REMOVAL_REASON, type LibraryUndo } from './storage';
import { collectionName } from './collectionName';

// =============================================================================
// 1. Tracking Parameters & Mirror Normalization Constants
// =============================================================================

/**
 * Universal marketing and analytics query parameter blocklist.
 * Strips tracking noise while strictly preserving functional parameters
 * (e.g. search query `q`, pagination `page`, video IDs `v`, issue `id`).
 */
export const TRACKING_PARAM_PATTERNS = new Set([
  // Google / Marketing Analytics
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'utm_name',
  'utm_reader',
  'utm_place',
  'utm_pubreferrer',
  'utm_swu',
  'gclid',
  'gclsrc',
  'gbraid',
  'wbraid',
  '_ga',
  '_gl',

  // Social Networks
  'fbclid',
  'igshid',
  'twclid',
  'si', // YouTube / Spotify share identifier
  'feature', // YouTube share feature parameter
  'ref',
  'ref_src',
  'ref_url',
  'source',
  'sharing',
  'recipient',

  // Email / CRM Tracking
  'mc_cid',
  'mc_eid',
  'vero_id',
  'vero_conv',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
  'wickedid',
  'yclid',

  // Generic Session / Click IDs & Ads
  'session_id',
  'tracking_code',
  'tracking_id',
  'click_id',
  'msclkid',

  // Amazon & E-commerce Noise
  'qid',
  'sprefix',
  'crid',
  'sr',
  'dib',
  'dib_tag',
  'th',
  'psc',
]);

/**
 * Generic page titles that must not trigger Tier 4 fuzzy title clustering
 * across different URLs.
 */
export const GENERIC_TITLES = new Set([
  'home',
  'homepage',
  'login',
  'log in',
  'sign in',
  'signin',
  'signup',
  'sign up',
  'dashboard',
  'welcome',
  'index',
  '404 not found',
  '404',
  'page not found',
  'error',
  'untitled',
  'untitled page',
  'search',
  'search results',
  'loading',
  'about',
  'contact',
  'terms of service',
  'privacy policy',
]);

// =============================================================================
// 2. Types & Interfaces
// =============================================================================

export type DeduplicationStrategy = 'keep_oldest' | 'keep_newest' | 'keep_largest';

export type DuplicateMatchType = 'exact' | 'canonical' | 'fuzzy_title';

export interface NormalizationOptions {
  stripTracking?: boolean;
  stripHash?: boolean;
  normalizeMirrors?: boolean;
  stripTrailingSlash?: boolean;
  clusterFuzzyTitles?: boolean;
}

export interface DuplicateInstance {
  groupId: number;
  groupName: string;
  groupDate: string;
  groupColor?: string;
  tabIndex: number;
  originalUrl: string;
  originalTitle: string;
  isOldest: boolean;
  isNewest: boolean;
}

export interface DuplicateCluster {
  id: string;
  canonicalUrl: string;
  representativeTitle: string;
  matchType: DuplicateMatchType;
  instances: DuplicateInstance[];
  totalCopies: number;
  estimatedMemoryBytes: number;
}

export interface DuplicateGroupPair {
  groupA: { id: number; name: string; date: string; tabCount: number; color?: string };
  groupB: { id: number; name: string; date: string; tabCount: number; color?: string };
  similarityScore: number; // Jaccard Index (0.0 to 1.0)
  sharedTabsCount: number;
  totalUniqueTabsCount: number;
  sharedTabs: { title: string; url: string }[];
}

export interface DeduplicationSummary {
  totalTabsScanned: number;
  totalDuplicateTabs: number;
  uniqueClustersCount: number;
  exactMatchesCount: number;
  canonicalMatchesCount: number;
  fuzzyTitleMatchesCount: number;
  duplicateGroupsCount: number;
  estimatedMemorySavedBytes: number;
}

// =============================================================================
// 3. Normalization Engine
// =============================================================================

/**
 * Mobile hosts that serve the same pages as their desktop host. Only listed
 * sites are collapsed: a generic "m." rule could merge unrelated services.
 */
const MOBILE_MIRROR_HOSTS: Record<string, string> = {
  'm.youtube.com': 'youtube.com',
  'm.facebook.com': 'facebook.com',
  'm.reddit.com': 'reddit.com',
  'm.imdb.com': 'imdb.com',
  'm.twitch.tv': 'twitch.tv',
  'm.ebay.com': 'ebay.com',
  'mobile.twitter.com': 'x.com',
  'mobile.x.com': 'x.com',
  'twitter.com': 'x.com',
  'm.wikipedia.org': 'wikipedia.org',
};

/**
 * True for fragments that identify app state rather than an in-page anchor,
 * e.g. Gmail "#inbox/FMfc...", hash routers "#/settings" or "#!/page".
 * Those must be kept, or different pages collapse into one "duplicate".
 */
export function isRoutingFragment(hash: string): boolean {
  if (!hash || hash === '#') return false;
  const body = hash.startsWith('#') ? hash.slice(1) : hash;
  return body.startsWith('/') || body.startsWith('!') || body.includes('/');
}

/**
 * Normalizes a URL for duplicate detection:
 * 1. Protocol normalization (http -> https; default ports are dropped by URL)
 * 2. Hostname canonicalization (lowercase, strip `www.`, known mobile mirrors,
 *    `*.m.wikipedia.org`)
 * 3. Domain mirror resolution (youtu.be -> youtube.com/watch?v=ID, Amazon /dp/ASIN)
 * 4. Tracking parameter sanitization (utm_* and the TRACKING_PARAM_PATTERNS list)
 * 5. Fragment removal (unless it is an app route) and trailing-slash removal
 */
export function normalizeUrl(rawUrl: string, options: NormalizationOptions = {}): string {
  const {
    stripTracking = true,
    stripHash = true,
    normalizeMirrors = true,
    stripTrailingSlash = true,
  } = options;

  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  try {
    const parsed = new URL(trimmed);

    // Only process standard web protocols
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return trimmed;
    }

    // Protocol normalization
    parsed.protocol = 'https:';

    // Hostname canonicalization
    let host = parsed.hostname.toLowerCase();

    // Strip default www prefix
    if (host.startsWith('www.')) {
      host = host.slice(4);
    }

    // Tier 3: Mirror & Mobile Subdomain Resolution
    if (normalizeMirrors) {
      // Mobile Wikipedia (e.g. en.m.wikipedia.org -> en.wikipedia.org)
      if (host.endsWith('.m.wikipedia.org')) {
        host = host.replace('.m.wikipedia.org', '.wikipedia.org');
      }

      // Known mobile mirrors and Twitter -> X
      host = MOBILE_MIRROR_HOSTS[host] ?? host;

      // YouTube Shortener (youtu.be/VIDEO_ID -> youtube.com/watch?v=VIDEO_ID)
      if (host === 'youtu.be') {
        const videoId = parsed.pathname.replace(/^\/+/, '').split('/')[0];
        if (videoId) {
          host = 'youtube.com';
          parsed.pathname = '/watch';
          parsed.searchParams.set('v', videoId);
        }
      }

      // Amazon Canonicalization: strip slug before /dp/ASIN and clean product query parameters
      if (host.includes('amazon.')) {
        const dpMatch = parsed.pathname.match(/\/dp\/([A-Za-z0-9]{10})/i);
        if (dpMatch) {
          parsed.pathname = `/dp/${dpMatch[1].toUpperCase()}`;
          parsed.searchParams.delete('keywords');
        }
      }
    }

    parsed.hostname = host;
    // Default ports (:80 / :443) are already dropped by the URL parser when
    // the protocol is set to https; non-default ports are kept on purpose.

    // Tier 2: Tracking Query Parameter Sanitization
    if (stripTracking) {
      const keysToDelete: string[] = [];
      parsed.searchParams.forEach((_val, key) => {
        const lowerKey = key.toLowerCase();
        if (TRACKING_PARAM_PATTERNS.has(lowerKey) || lowerKey.startsWith('utm_')) {
          keysToDelete.push(key);
        }
      });
      for (const k of keysToDelete) {
        parsed.searchParams.delete(k);
      }

      // Special YouTube cleanup: remove video playback time timestamp 't' if standalone
      if (host === 'youtube.com' && parsed.pathname === '/watch') {
        parsed.searchParams.delete('t');
        parsed.searchParams.delete('feature');
        parsed.searchParams.delete('si');
      }
    }

    // Sort remaining query params for deterministic string comparison
    parsed.searchParams.sort();

    // Strip in-page anchors, but keep app-route fragments (#inbox/..., #/...)
    if (stripHash && !isRoutingFragment(parsed.hash)) {
      parsed.hash = '';
    }

    // Strip trailing slashes from the PATH (the root path "/" is kept), so
    // "/a/?q=1" and "/a?q=1" normalize identically.
    if (stripTrailingSlash && parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    }

    return parsed.toString();
  } catch {
    // If URL parsing fails, return clean trimmed fallback
    return trimmed;
  }
}

/**
 * Normalizes a page title by trimming whitespace, lowercasing, and removing
 * common suffix branding (e.g. " - YouTube", " | GitHub", " - Wikipedia").
 */
export function normalizeTitle(title: string): string {
  if (!title) return '';
  return title
    .trim()
    .toLowerCase()
    .replace(/\s*[-–—|•]\s*(youtube|github|wikipedia|reddit|medium|twitter|x|amazon|stackoverflow)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// =============================================================================
// 4. Duplicate Detection Engine
// =============================================================================

/**
 * Fast 64-bit deterministic hash (cyrb53) producing collision-free alphanumeric IDs
 */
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

/**
 * Scans all tab groups and clusters identical or canonical duplicate tabs.
 */
export function findDuplicateClusters(
  groups: TabGroup[],
  options: NormalizationOptions = {}
): DuplicateCluster[] {
  if (!Array.isArray(groups) || groups.length === 0) return [];

  // Map of canonicalKey -> Array of raw instances
  const clusterMap = new Map<string, {
    canonicalUrl: string;
    representativeTitle: string;
    matchType: DuplicateMatchType;
    instances: DuplicateInstance[];
  }>();

  // Helper map to detect exact matches vs canonical matches
  const exactUrlMap = new Map<string, number>();

  for (const group of groups) {
    if (!group || !Array.isArray(group.tabs)) continue;

    const groupDate = group.date || new Date().toISOString();

    for (let tabIndex = 0; tabIndex < group.tabs.length; tabIndex++) {
      const tab = group.tabs[tabIndex];
      if (!tab || !tab.url) continue;

      const rawUrl = tab.url.trim();
      const rawTitle = tab.title?.trim() || rawUrl;

      // Track exact occurrences
      exactUrlMap.set(rawUrl, (exactUrlMap.get(rawUrl) || 0) + 1);

      // Compute normalized canonical key
      const canonicalKey = normalizeUrl(rawUrl, options);
      if (!canonicalKey) continue;

      const existing = clusterMap.get(canonicalKey);

      const instance: DuplicateInstance = {
        groupId: group.id,
        groupName: collectionName(group),
        groupDate,
        groupColor: group.color,
        tabIndex,
        originalUrl: rawUrl,
        originalTitle: rawTitle,
        isOldest: false,
        isNewest: false,
      };

      if (!existing) {
        clusterMap.set(canonicalKey, {
          canonicalUrl: canonicalKey,
          representativeTitle: rawTitle,
          matchType: 'canonical', // Will refine below
          instances: [instance],
        });
      } else {
        existing.instances.push(instance);
        // Prefer longer/more descriptive titles as the representative title
        if (rawTitle.length > existing.representativeTitle.length && !rawTitle.startsWith('http')) {
          existing.representativeTitle = rawTitle;
        }
      }
    }
  }

  // Filter down to clusters with 2 or more copies
  const duplicateClusters: DuplicateCluster[] = [];

  for (const [canonicalKey, cluster] of clusterMap.entries()) {
    if (cluster.instances.length < 2) continue;

    // Sort instances chronologically by groupDate (oldest first)
    cluster.instances.sort((a, b) => {
      const dateA = new Date(a.groupDate).getTime() || 0;
      const dateB = new Date(b.groupDate).getTime() || 0;
      return dateA - dateB;
    });

    // Mark oldest and newest flags
    cluster.instances[0].isOldest = true;
    cluster.instances[cluster.instances.length - 1].isNewest = true;

    // Determine match type:
    // If every instance has the exact same raw URL string -> 'exact'
    const firstUrl = cluster.instances[0].originalUrl;
    const isExact = cluster.instances.every((inst) => inst.originalUrl === firstUrl);

    const matchType: DuplicateMatchType = isExact ? 'exact' : 'canonical';

    // Average estimated RAM per tab in Chrome is ~35MB
    const estimatedMemoryBytes = (cluster.instances.length - 1) * 35 * 1024 * 1024;

    duplicateClusters.push({
      id: `cluster_${hashString(canonicalKey)}`,
      canonicalUrl: cluster.canonicalUrl,
      representativeTitle: cluster.representativeTitle,
      matchType,
      instances: cluster.instances,
      totalCopies: cluster.instances.length,
      estimatedMemoryBytes,
    });
  }

  // Tier 4: Fuzzy Title & Domain Clustering for remaining single tabs
  const { clusterFuzzyTitles = true } = options;

  if (clusterFuzzyTitles) {
    const unclusteredInstances: DuplicateInstance[] = [];
    for (const cluster of clusterMap.values()) {
      if (cluster.instances.length === 1) {
        unclusteredInstances.push(cluster.instances[0]);
      }
    }

    const titleClusterMap = new Map<string, DuplicateInstance[]>();

    for (const inst of unclusteredInstances) {
      const normTitle = normalizeTitle(inst.originalTitle);
      if (!normTitle || normTitle.length < 5 || GENERIC_TITLES.has(normTitle)) {
        continue;
      }

      try {
        const parsed = new URL(inst.originalUrl);
        let host = parsed.hostname.toLowerCase();
        if (host.startsWith('www.')) host = host.slice(4);

        const key = `${host}:::${normTitle}`;
        const existing = titleClusterMap.get(key);
        if (!existing) {
          titleClusterMap.set(key, [inst]);
        } else {
          existing.push(inst);
        }
      } catch {
        // Skip unparseable URLs
      }
    }

    for (const [key, instances] of titleClusterMap.entries()) {
      if (instances.length < 2) continue;

      instances.sort((a, b) => {
        const dateA = new Date(a.groupDate).getTime() || 0;
        const dateB = new Date(b.groupDate).getTime() || 0;
        return dateA - dateB;
      });

      instances[0].isOldest = true;
      instances[instances.length - 1].isNewest = true;

      const representativeTitle = instances.reduce(
        (longest, curr) => (curr.originalTitle.length > longest.length ? curr.originalTitle : longest),
        instances[0].originalTitle
      );

      const [host] = key.split(':::');
      const estimatedMemoryBytes = (instances.length - 1) * 35 * 1024 * 1024;

      duplicateClusters.push({
        id: `title_cluster_${hashString(key)}`,
        canonicalUrl: `https://${host}/* [Title Mirror]`,
        representativeTitle,
        matchType: 'fuzzy_title',
        instances,
        totalCopies: instances.length,
        estimatedMemoryBytes,
      });
    }
  }

  // Sort clusters by number of duplicate copies descending (highest impact first)
  return duplicateClusters.sort((a, b) => b.totalCopies - a.totalCopies);
}

/**
 * Calculates Jaccard Similarity Index across all pairs of tab groups to find
 * duplicate or near-duplicate groups (> threshold overlap).
 * 
 * Jaccard Index = |GroupA ∩ GroupB| / |GroupA ∪ GroupB|
 */
export function findDuplicateGroups(
  groups: TabGroup[],
  similarityThreshold = 0.7
): DuplicateGroupPair[] {
  if (!Array.isArray(groups) || groups.length < 2) return [];

  const groupPairs: DuplicateGroupPair[] = [];

  // Precompute normalized URL sets for each group
  const groupUrlSets = groups.map((g) => {
    const urls = (g.tabs || []).map((t) => normalizeUrl(t.url)).filter(Boolean);
    return {
      group: g,
      urlSet: new Set(urls),
      rawTabs: g.tabs || [],
    };
  });

  for (let i = 0; i < groupUrlSets.length; i++) {
    for (let j = i + 1; j < groupUrlSets.length; j++) {
      const setA = groupUrlSets[i].urlSet;
      const setB = groupUrlSets[j].urlSet;

      if (setA.size === 0 || setB.size === 0) continue;

      // Calculate intersection
      let sharedCount = 0;
      const sharedTabs: { title: string; url: string }[] = [];

      for (const url of setA) {
        if (setB.has(url)) {
          sharedCount++;
          const matchingTab = groupUrlSets[i].rawTabs.find((t) => normalizeUrl(t.url) === url);
          if (matchingTab) {
            sharedTabs.push({ title: matchingTab.title || url, url: matchingTab.url });
          }
        }
      }

      // Calculate union: |A| + |B| - |A ∩ B|
      const unionCount = setA.size + setB.size - sharedCount;
      if (unionCount === 0) continue;

      const jaccardScore = sharedCount / unionCount;

      if (jaccardScore >= similarityThreshold && sharedCount > 0) {
        groupPairs.push({
          groupA: {
            id: groupUrlSets[i].group.id,
            name: collectionName(groupUrlSets[i].group),
            date: groupUrlSets[i].group.date || new Date().toISOString(),
            tabCount: groupUrlSets[i].rawTabs.length,
            color: groupUrlSets[i].group.color,
          },
          groupB: {
            id: groupUrlSets[j].group.id,
            name: collectionName(groupUrlSets[j].group),
            date: groupUrlSets[j].group.date || new Date().toISOString(),
            tabCount: groupUrlSets[j].rawTabs.length,
            color: groupUrlSets[j].group.color,
          },
          similarityScore: Number(jaccardScore.toFixed(2)),
          sharedTabsCount: sharedCount,
          totalUniqueTabsCount: unionCount,
          sharedTabs,
        });
      }
    }
  }

  // Sort by highest similarity score first
  return groupPairs.sort((a, b) => b.similarityScore - a.similarityScore);
}

/**
 * Calculates a summary of duplicates across the entire library.
 */
export function getDeduplicationSummary(
  groups: TabGroup[],
  clusters: DuplicateCluster[],
  groupPairs: DuplicateGroupPair[]
): DeduplicationSummary {
  const totalTabsScanned = groups.reduce((acc, g) => acc + (g.tabs?.length || 0), 0);
  const totalDuplicateTabs = clusters.reduce((acc, c) => acc + (c.totalCopies - 1), 0);
  const exactMatchesCount = clusters.filter((c) => c.matchType === 'exact').length;
  const canonicalMatchesCount = clusters.filter((c) => c.matchType === 'canonical').length;
  const fuzzyTitleMatchesCount = clusters.filter((c) => c.matchType === 'fuzzy_title').length;

  const estimatedMemorySavedBytes = totalDuplicateTabs * 35 * 1024 * 1024;

  return {
    totalTabsScanned,
    totalDuplicateTabs,
    uniqueClustersCount: clusters.length,
    exactMatchesCount,
    canonicalMatchesCount,
    fuzzyTitleMatchesCount,
    duplicateGroupsCount: groupPairs.length,
    estimatedMemorySavedBytes,
  };
}

// =============================================================================
// 5. Safe Batch Mutation Actions with Rolling Backup Protection
// =============================================================================

/** Picks the instance to keep in a cluster for a strategy. */
export function pickInstanceToKeep(
  cluster: DuplicateCluster,
  strategy: DeduplicationStrategy,
  groupSizes: Map<number, number>
): DuplicateInstance {
  if (strategy === 'keep_newest') return cluster.instances[cluster.instances.length - 1];
  if (strategy === 'keep_largest') {
    // Stable sort: ties keep chronological order, so the oldest wins.
    return [...cluster.instances].sort(
      (a, b) => (groupSizes.get(b.groupId) || 0) - (groupSizes.get(a.groupId) || 0)
    )[0];
  }
  return cluster.instances[0];
}

/**
 * Cleans the given duplicate clusters according to the selected strategy:
 * - 'keep_oldest': keeps the copy in the group saved first.
 * - 'keep_newest': keeps the copy in the most recently saved group.
 * - 'keep_largest': keeps the copy in the group with the most tabs.
 *
 * Callers decide which clusters to clean (the UI passes the visible,
 * filter-respecting list). Runs on fresh storage inside the storage queue,
 * snapshots first, verifies every tab by URL before removing it (so stale
 * analysis can never delete the wrong tab) and prunes empty groups.
 */
export async function cleanAllDuplicates(
  strategy: DeduplicationStrategy,
  clusters: DuplicateCluster[]
): Promise<{ removedCount: number; cleanedGroupsCount: number; undo?: RemovedTabsUndo }> {
  const empty = { removedCount: 0, cleanedGroupsCount: 0 };
  if (!clusters || clusters.length === 0) return empty;

  const outcome = await updateLibrary(({ tabGroups }) => {
    const groupSizes = new Map(tabGroups.map((g) => [g.id, g.tabs.length]));
    const refs: TabRef[] = [];
    for (const cluster of clusters) {
      if (cluster.instances.length < 2) continue;
      const keep = pickInstanceToKeep(cluster, strategy, groupSizes);
      for (const inst of cluster.instances) {
        if (inst !== keep) refs.push({ groupId: inst.groupId, tabIndex: inst.tabIndex, url: inst.originalUrl });
      }
    }
    const result = removeTabsByRef(tabGroups, refs);
    if (result.removedCount === 0) return null;
    return {
      next: { tabGroups: result.groups },
      result: { removedCount: result.removedCount, cleanedGroupsCount: result.prunedGroupIds.length, undo: result.undo },
    };
  }, { snapshot: 'Before cleaning duplicates' });

  return outcome ?? empty;
}

/**
 * Removes specific duplicate instances selected by the user. Each instance is
 * matched by index when it still holds the same URL, otherwise by URL.
 */
export async function removeSpecificInstances(
  instancesToRemove: TabRef[]
): Promise<{ removedCount: number; undo?: RemovedTabsUndo }> {
  if (!instancesToRemove || instancesToRemove.length === 0) return { removedCount: 0 };

  const outcome = await updateLibrary(({ tabGroups }) => {
    const result = removeTabsByRef(tabGroups, instancesToRemove);
    if (result.removedCount === 0) return null;
    return { next: { tabGroups: result.groups }, result: { removedCount: result.removedCount, undo: result.undo } };
  }, { snapshot: SINGLE_REMOVAL_REASON });

  return outcome ?? { removedCount: 0 };
}

/**
 * Merges the source group into the target group (skipping tabs whose
 * normalized URL is already in the target) and deletes the source group.
 */
export async function mergeGroups(
  sourceGroupId: number,
  targetGroupId: number
): Promise<{ mergedCount: number; undo: LibraryUndo } | null> {
  if (sourceGroupId === targetGroupId) return null;

  return changeLibrary('Before merging collections', ({ tabGroups }) => {
    const sourceGroup = tabGroups.find((g) => g.id === sourceGroupId);
    const targetGroup = tabGroups.find((g) => g.id === targetGroupId);
    if (!sourceGroup || !targetGroup) return null;

    const targetUrlSet = new Set(targetGroup.tabs.map((t) => normalizeUrl(t.url)));
    const mergedTabs = [...targetGroup.tabs];
    let mergedCount = 0;
    for (const tab of sourceGroup.tabs) {
      const normUrl = normalizeUrl(tab.url);
      if (!targetUrlSet.has(normUrl)) {
        targetUrlSet.add(normUrl);
        mergedTabs.push(tab);
        mergedCount++;
      }
    }

    const next = tabGroups
      .filter((g) => g.id !== sourceGroupId)
      .map((g) => (g.id === targetGroupId ? { ...g, tabs: mergedTabs } : g));
    return { next: { tabGroups: next }, result: { mergedCount } };
  });
}
