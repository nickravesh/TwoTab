// =============================================================================
// TwoTab Intelligent Tab Grouping — Topic Clustering Engine
// =============================================================================
// Groups tabs into broad topics (roughly 3–50 tabs each) from their embeddings:
//
// 1. Low-information tabs (error pages, bare home pages, …) are never placed.
// 2. Exact duplicates (same clean URL and title) are clustered once and follow
//    their first copy.
// 3. Embeddings are centred per writing system. The model rates two texts in
//    the same non-Latin script as similar whatever they are about (Persian
//    titles were about twice as similar to each other as to anything else);
//    subtracting each script's mean removes that shared component. The mean is
//    blended with a reference mean (CENTRING_PRIOR_WEIGHT), so a small
//    selection about a single topic is not centred away.
// 4. Average-linkage agglomerative clustering (nearest-neighbour chain, O(n²))
//    on cosine similarity of the centred vectors, cut at the threshold. Up to
//    PAIR_MATRIX_MAX_TABS tabs it keeps every pair's similarity; above that it
//    keeps one summed vector per group instead (same result, little memory).
//    Groups with fewer than `minimumGroupSize` different tabs are dissolved.
// 5. Every remaining tab stays where it is. When one is close enough to a
//    topic's centre, the topic is offered for it ("Needs a look").
// 6. Topics are named after their most distinctive keywords (topicNaming.ts),
//    or by the phrase-based namer (naming.ts) when no keyword is shared widely.
//
// The result is deterministic: the same input gives the same topics, names
// and ids.
// =============================================================================

import type { Tab, TabGroupColor } from '../storage';
import { BRANDED_DOMAINS } from '../domainOrganizer';
import type {
  ClusterGroup,
  ClusteringResult,
  ClusteringOptions,
  NormalizedTabMetadata,
  ClusterPurityMetrics,
  TopicSuggestion,
} from './types';
import {
  DEFAULT_SIMILARITY_THRESHOLD,
  DEFAULT_MINIMUM_GROUP_SIZE,
  CENTRING_PRIOR_WEIGHT,
  PAIR_MATRIX_MAX_TABS,
} from './constants';
import { computeCosineSimilarity, l2Normalize } from './similarity';
import { normalizeTab } from './normalization';
import { generateGroupName } from './naming';
import { extractTabTerms, keywordNames as nameByKeywords } from './topicNaming';
import { chooseTopicNames, nearestTopicLabels, uniqueTopicNames } from './topicLabelMatch';
import { REFERENCE_MEAN_LATIN, REFERENCE_MEAN_ARABIC } from './referenceVectors';

/**
 * Computes the L2-normalized centroid vector from a collection of embedding vectors.
 */
export function computeClusterCentroid(embeddings: Float32Array[]): Float32Array {
  if (!embeddings || embeddings.length === 0) return new Float32Array(0);
  const dims = embeddings[0].length;
  const centroid = new Float32Array(dims);
  for (const emb of embeddings) {
    for (let d = 0; d < dims; d++) {
      centroid[d] += emb[d];
    }
  }
  const count = embeddings.length;
  for (let d = 0; d < dims; d++) {
    centroid[d] /= count;
  }
  return l2Normalize(centroid);
}

// -----------------------------------------------------------------------------
// Writing systems and centring
// -----------------------------------------------------------------------------

export type WritingSystem = 'latin' | 'arabic' | 'cyrillic' | 'cjk';

/**
 * The writing system of a title: a non-Latin script when at least 30% of its
 * letters are in it (so a Persian title with an English brand name counts as
 * Arabic script), otherwise Latin.
 */
export function detectWritingSystem(text: string): WritingSystem {
  let latin = 0;
  let arabic = 0;
  let cyrillic = 0;
  let cjk = 0;
  for (const ch of text || '') {
    const c = ch.codePointAt(0) ?? 0;
    if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || (c >= 0xc0 && c <= 0x24f)) latin++;
    else if (
      (c >= 0x600 && c <= 0x6ff) ||
      (c >= 0x750 && c <= 0x77f) ||
      (c >= 0xfb50 && c <= 0xfdff) ||
      (c >= 0xfe70 && c <= 0xfeff)
    )
      arabic++;
    else if (c >= 0x400 && c <= 0x4ff) cyrillic++;
    else if ((c >= 0x3040 && c <= 0x30ff) || (c >= 0x3400 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af)) cjk++;
  }
  const total = latin + arabic + cyrillic + cjk;
  if (total === 0) return 'latin';
  const candidates: Array<[WritingSystem, number]> = [
    ['arabic', arabic],
    ['cyrillic', cyrillic],
    ['cjk', cjk],
  ];
  const [best, count] = candidates.reduce((a, b) => (b[1] > a[1] ? b : a));
  return count >= 0.3 * total ? best : 'latin';
}

function referenceMean(system: WritingSystem, dims: number): readonly number[] | null {
  const ref = system === 'arabic' ? REFERENCE_MEAN_ARABIC : REFERENCE_MEAN_LATIN;
  return ref.length === dims ? ref : null;
}

/**
 * Subtracts each writing system's mean embedding and re-normalises.
 * The mean is shrunk towards a reference mean with `priorWeight` tabs' worth
 * of weight (towards zero when no reference fits the dimension).
 */
export function centreEmbeddings(
  embeddings: Float32Array[],
  systems: WritingSystem[],
  priorWeight: number = CENTRING_PRIOR_WEIGHT
): Float32Array[] {
  if (embeddings.length === 0) return [];
  const dims = embeddings[0].length;
  const unit = embeddings.map((e) => l2Normalize(e));
  const bySystem = new Map<WritingSystem, number[]>();
  systems.forEach((s, i) => {
    const list = bySystem.get(s);
    if (list) list.push(i);
    else bySystem.set(s, [i]);
  });

  const out: Float32Array[] = new Array(embeddings.length);
  for (const [system, indices] of bySystem) {
    const mean = new Float64Array(dims);
    for (const i of indices) {
      const v = unit[i];
      for (let d = 0; d < dims; d++) mean[d] += v[d];
    }
    const ref = referenceMean(system, dims);
    if (ref) {
      for (let d = 0; d < dims; d++) mean[d] += priorWeight * ref[d];
    }
    const denominator = indices.length + priorWeight;
    for (let d = 0; d < dims; d++) mean[d] /= denominator;

    for (const i of indices) {
      const v = unit[i];
      const centred = new Float32Array(dims);
      for (let d = 0; d < dims; d++) centred[d] = v[d] - mean[d];
      out[i] = l2Normalize(centred);
    }
  }
  return out;
}

// -----------------------------------------------------------------------------
// Average-linkage clustering (nearest-neighbour chain)
// -----------------------------------------------------------------------------

function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let d = 0; d < a.length; d++) s += a[d] * b[d];
  return s;
}

/** Calls `onProgress` with a fraction in [0, 1], at most once per percent. */
function progressReporter(onProgress?: (fraction: number) => void) {
  let last = -1;
  return (fraction: number) => {
    if (!onProgress) return;
    const pct = Math.floor(Math.min(1, Math.max(0, fraction)) * 100);
    if (pct > last) {
      last = pct;
      onProgress(pct / 100);
    }
  };
}

export interface LinkageOptions {
  /**
   * Keep one summed vector per group instead of every pair's similarity.
   * Default: only above PAIR_MATRIX_MAX_TABS vectors.
   */
  lowMemory?: boolean;
  /** Fraction of the work done, from 0 to 1. */
  onProgress?: (fraction: number) => void;
}

/**
 * Average-linkage clustering of unit vectors by cosine similarity, cut at
 * `threshold`: two groups join while the mean similarity over all their
 * cross pairs is at least the threshold. Returns groups of indices, each
 * sorted ascending, in order of their first index.
 *
 * Uses the nearest-neighbour chain algorithm (O(n²) time). Up to
 * PAIR_MATRIX_MAX_TABS vectors it keeps a condensed similarity matrix
 * (n²/2 floats, about 50 MB at 5,000) and cuts the dendrogram top-down, so
 * rounding cannot split a group whose parent was kept. Above that it uses
 * `lowMemoryAverageLinkage`, which gives the same groups.
 */
export function averageLinkageClusters(
  vectors: Float32Array[],
  threshold: number,
  options?: LinkageOptions
): number[][] {
  const n = vectors.length;
  if (n === 0) return [];
  if (n === 1) return [[0]];
  if (options?.lowMemory ?? n > PAIR_MATRIX_MAX_TABS) {
    return lowMemoryAverageLinkage(vectors, threshold, options?.onProgress);
  }
  const report = progressReporter(options?.onProgress);

  // Condensed upper triangle: (i, j), i < j. Filling it is about half the work.
  const rowStart = new Float64Array(n);
  for (let i = 0; i < n; i++) rowStart[i] = (i * (2 * n - i - 1)) / 2 - i - 1;
  const sims = new Float32Array((n * (n - 1)) / 2);
  const pairs = (n * (n - 1)) / 2;
  let filled = 0;
  for (let i = 0; i < n; i++) {
    const base = rowStart[i];
    for (let j = i + 1; j < n; j++) sims[base + j] = dot(vectors[i], vectors[j]);
    filled += n - 1 - i;
    report((0.5 * filled) / pairs);
  }
  const at = (i: number, j: number) => (i < j ? rowStart[i] + j : rowStart[j] + i);

  const size = new Float64Array(n).fill(1);
  const active = new Uint8Array(n).fill(1);
  // Dendrogram: leaves are 0..n-1, merge k is node n + k.
  const nodeOfSlot = new Int32Array(n);
  for (let i = 0; i < n; i++) nodeOfSlot[i] = i;
  const left: number[] = [];
  const right: number[] = [];
  const height: number[] = [];

  let activeCount = n;
  const chain: number[] = [];
  while (activeCount > 1) {
    if (chain.length === 0) {
      let first = 0;
      while (!active[first]) first++;
      chain.push(first);
    }
    const a = chain[chain.length - 1];
    const prev = chain.length >= 2 ? chain[chain.length - 2] : -1;
    // Ties go to the previous chain element, which guarantees termination.
    let best = prev;
    let bestSim = prev >= 0 ? sims[at(a, prev)] : -Infinity;
    for (let k = 0; k < n; k++) {
      if (!active[k] || k === a) continue;
      const s = sims[at(a, k)];
      // `best < 0`: take any neighbour, even with a NaN similarity.
      if (s > bestSim || best < 0) {
        bestSim = s;
        best = k;
      }
    }

    if (best === prev) {
      chain.pop();
      chain.pop();
      const keep = Math.min(a, prev);
      const drop = Math.max(a, prev);
      const sa = size[keep];
      const sb = size[drop];
      for (let k = 0; k < n; k++) {
        if (!active[k] || k === keep || k === drop) continue;
        sims[at(keep, k)] = (sa * sims[at(keep, k)] + sb * sims[at(drop, k)]) / (sa + sb);
      }
      size[keep] = sa + sb;
      active[drop] = 0;
      activeCount--;
      left.push(nodeOfSlot[keep]);
      right.push(nodeOfSlot[drop]);
      height.push(bestSim);
      nodeOfSlot[keep] = n + left.length - 1;
      report(0.5 + (0.5 * left.length) / (n - 1));
    } else {
      chain.push(best);
    }
  }

  // Cut top-down from the root.
  const groups: number[][] = [];
  const collectLeaves = (node: number, into: number[]) => {
    const stack = [node];
    while (stack.length > 0) {
      const x = stack.pop()!;
      if (x < n) into.push(x);
      else {
        stack.push(left[x - n], right[x - n]);
      }
    }
  };
  const stack = [n + left.length - 1];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node < n) {
      groups.push([node]);
    } else if (height[node - n] >= threshold) {
      const leaves: number[] = [];
      collectLeaves(node, leaves);
      groups.push(leaves.sort((x, y) => x - y));
    } else {
      stack.push(left[node - n], right[node - n]);
    }
  }
  return groups.sort((x, y) => x[0] - y[0]);
}

/**
 * Average linkage without a pair matrix: memory grows with the number of
 * tabs, not its square, so any library fits.
 *
 * - With unit vectors, the average similarity between two groups is the dot
 *   product of their summed vectors divided by both sizes, so a group needs
 *   only its sum.
 * - A group whose nearest neighbour is below the threshold is set aside at
 *   once: merging only averages similarities, so it can never reach the
 *   threshold again, and setting it aside changes no other merge above it.
 *   Most tabs and finished topics leave early, which keeps large runs fast.
 *
 * Gives the same groups as the matrix version (up to floating-point ties).
 */
function lowMemoryAverageLinkage(
  vectors: Float32Array[],
  threshold: number,
  onProgress?: (fraction: number) => void
): number[][] {
  const n = vectors.length;
  const dims = vectors[0].length;
  const report = progressReporter(onProgress);
  const sums = new Float32Array(n * dims);
  vectors.forEach((v, i) => sums.set(v, i * dims));
  const size = new Float64Array(n).fill(1);
  const active = new Uint8Array(n).fill(1);
  const members: number[][] = vectors.map((_, i) => [i]);
  const done: number[] = [];

  const similarity = (a: number, b: number) => {
    const oa = a * dims;
    const ob = b * dims;
    let s = 0;
    for (let d = 0; d < dims; d++) s += sums[oa + d] * sums[ob + d];
    return s / (size[a] * size[b]);
  };

  let remaining = n;
  let next = 0; // lowest index that may still be active
  const chain: number[] = [];
  while (remaining > 0) {
    if (chain.length === 0) {
      while (!active[next]) next++;
      chain.push(next);
    }
    const a = chain[chain.length - 1];
    const prev = chain.length >= 2 ? chain[chain.length - 2] : -1;
    // Ties go to the previous chain element, which guarantees termination.
    let best = prev;
    let bestSim = prev >= 0 ? similarity(a, prev) : -Infinity;
    for (let k = 0; k < n; k++) {
      if (!active[k] || k === a) continue;
      const s = similarity(a, k);
      if (s > bestSim || best < 0) {
        bestSim = s;
        best = k;
      }
    }

    if (best < 0 || !(bestSim >= threshold)) {
      // Nothing is close enough, now or later: this group is final.
      active[a] = 0;
      remaining--;
      done.push(a);
      chain.pop();
    } else if (best === prev) {
      chain.pop();
      chain.pop();
      const keep = Math.min(a, prev);
      const drop = Math.max(a, prev);
      const ok = keep * dims;
      const od = drop * dims;
      for (let d = 0; d < dims; d++) sums[ok + d] += sums[od + d];
      size[keep] += size[drop];
      for (const m of members[drop]) members[keep].push(m);
      members[drop] = [];
      active[drop] = 0;
      remaining--;
    } else {
      chain.push(best);
    }
    report(1 - remaining / n);
  }

  return done.map((i) => members[i].sort((x, y) => x - y)).sort((x, y) => x[0] - y[0]);
}

// -----------------------------------------------------------------------------
// Topic metrics
// -----------------------------------------------------------------------------

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^(www\.|m\.)/, '');
  } catch {
    return '';
  }
}

/** Purity metrics over the model's own (uncentred) similarities. */
function computePurityMetrics(
  embeddings: Float32Array[],
  centroid: Float32Array,
  tabs: Tab[]
): ClusterPurityMetrics {
  const m = embeddings.length;
  const distinctDomains = new Set(tabs.map((t) => hostOf(t.url)).filter(Boolean)).size;
  const domainDiversity = distinctDomains / Math.max(1, tabs.length);
  if (m <= 1) {
    return {
      meanPairwiseSimilarity: 1,
      minPairwiseSimilarity: 1,
      maxSemanticDistance: 0,
      centroidSimilarity: 1,
      domainDiversity,
    };
  }
  let total = 0;
  let min = 1;
  let pairs = 0;
  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      const s = computeCosineSimilarity(embeddings[i], embeddings[j]);
      total += s;
      if (s < min) min = s;
      pairs++;
    }
  }
  let centroidSum = 0;
  for (const e of embeddings) centroidSum += computeCosineSimilarity(e, centroid);
  return {
    meanPairwiseSimilarity: total / pairs,
    minPairwiseSimilarity: min,
    maxSemanticDistance: 1 - min,
    centroidSimilarity: centroidSum / m,
    domainDiversity,
  };
}

/** Colours handed out in turn, so neighbouring topics look different. */
const TOPIC_PALETTE: TabGroupColor[] = ['blue', 'purple', 'green', 'orange', 'pink', 'cyan', 'red', 'yellow'];

/**
 * A topic mostly from one branded site takes the site's colour (YouTube red,
 * GitHub purple); others take the next palette colour by rank.
 */
function topicColor(domains: string[], rank: number): TabGroupColor {
  const counts = new Map<string, number>();
  for (const d of domains) {
    const parts = (d || '').split('.');
    const root = parts.length >= 2 ? parts.slice(-2).join('.') : d;
    const key = BRANDED_DOMAINS[d] ? d : root;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const [domain, count] of counts) {
    if (count * 2 > domains.length && BRANDED_DOMAINS[domain]) return BRANDED_DOMAINS[domain].color;
  }
  return TOPIC_PALETTE[rank % TOPIC_PALETTE.length];
}

// -----------------------------------------------------------------------------
// Public entry point
// -----------------------------------------------------------------------------

interface DistinctItem {
  tab: Tab;
  embedding: Float32Array;
  meta: NormalizedTabMetadata;
  /** Position of the first copy in the input. */
  originalIndex: number;
  /** Later copies of the same page (same clean URL and title). */
  copies: Tab[];
}

/**
 * Groups tabs into topics. See the file header for the method.
 *
 * - `similarityThreshold`: the topic threshold between centred embeddings
 *   (default 0.20; the preview offers 0.15 / 0.20 / 0.25).
 * - `minimumGroupSize`: different tabs a topic needs (default 3).
 * - `onProgress`: fraction of the work done, from 0 to 1.
 */
export function clusterTabs(
  items: Array<{ tab: Tab; embedding: Float32Array }>,
  options?: ClusteringOptions,
  onProgress?: (fraction: number) => void
): ClusteringResult {
  const threshold = options?.similarityThreshold ?? DEFAULT_SIMILARITY_THRESHOLD;
  const minSize = Math.max(1, options?.minimumGroupSize ?? DEFAULT_MINIMUM_GROUP_SIZE);
  const enableTiering = options?.enableInformationTiering !== false;
  const enableDedup = options?.deduplicateTabs !== false;

  if (!items || items.length === 0) {
    return { clusters: [], ungroupedTabs: [], suggestions: [] };
  }

  // 1–2. Tiering and de-duplication.
  const placed = new Set<number>(); // input positions that ended up in a topic
  const distinct: DistinctItem[] = [];
  const byHash = new Map<string, DistinctItem>();
  const copyPositions = new Map<DistinctItem, number[]>();
  items.forEach((item, idx) => {
    const meta = normalizeTab(item.tab);
    if (enableTiering && meta.isLowInformation) return;
    const existing = enableDedup ? byHash.get(meta.hash) : undefined;
    if (existing) {
      existing.copies.push(item.tab);
      copyPositions.get(existing)!.push(idx);
      return;
    }
    const d: DistinctItem = { tab: item.tab, embedding: item.embedding, meta, originalIndex: idx, copies: [] };
    distinct.push(d);
    copyPositions.set(d, [idx]);
    if (enableDedup) byHash.set(meta.hash, d);
  });

  const clusters: ClusterGroup[] = [];
  const suggestions: TopicSuggestion[] = [];

  if (distinct.length >= minSize) {
    // 3. Centring per writing system.
    const systems = distinct.map((d) => detectWritingSystem(d.meta.cleanTitle || d.tab.title || ''));
    const centred = centreEmbeddings(
      distinct.map((d) => d.embedding),
      systems
    );

    // 4. Average linkage, then dissolve groups that are too small.
    // Linkage is nearly all the work; naming the topics is the rest.
    const groups = averageLinkageClusters(centred, threshold, {
      onProgress: onProgress && ((f) => onProgress(0.95 * f)),
    }).filter((g) => g.length >= minSize);
    const keywordNames =
      groups.length > 0
        ? nameByKeywords(
            distinct.map((d) => extractTabTerms(d.meta.cleanTitle || d.tab.title || '', d.meta.domain)),
            groups
          )
        : [];
    const centredCentroids = groups.map((members) => computeClusterCentroid(members.map((i) => centred[i])));
    const chosenNames = chooseTopicNames(
      keywordNames,
      // Only each topic's closest general topic: the next ones are often wrong.
      centredCentroids.map((c) => nearestTopicLabels(c, 1))
    );

    interface Topic {
      members: number[];
      centredCentroid: Float32Array;
      cluster: ClusterGroup;
    }
    const topics: Topic[] = groups.map((members, g) => {
      const tabs: Tab[] = [];
      const metas: NormalizedTabMetadata[] = [];
      const embeddings: Float32Array[] = [];
      for (const i of members) {
        const d = distinct[i];
        tabs.push(d.tab, ...d.copies);
        metas.push(d.meta);
        embeddings.push(d.embedding);
        for (const pos of copyPositions.get(d)!) placed.add(pos);
      }
      const centroid = computeClusterCentroid(embeddings);
      // 6. Naming: shared keywords, or the closest general topic name. The
      // phrase-based namer is slow on large groups, so it only runs when
      // neither fits.
      const name =
        chosenNames[g] ?? generateGroupName(tabs, metas, { clusterCentroid: centroid, tabEmbeddings: embeddings }).name;
      const metrics = computePurityMetrics(embeddings, centroid, tabs);
      return {
        members,
        centredCentroid: centredCentroids[g],
        cluster: {
          id: '',
          name,
          color: 'blue' as TabGroupColor, // set below, once topics are ranked
          tabs,
          coherenceScore: metrics.meanPairwiseSimilarity,
          metrics,
        },
      };
    });

    // Largest topics first; ties by first position in the input.
    topics.sort(
      (a, b) =>
        b.cluster.tabs.length - a.cluster.tabs.length ||
        distinct[a.members[0]].originalIndex - distinct[b.members[0]].originalIndex
    );
    const names = uniqueTopicNames(topics.map((t) => t.cluster.name));
    topics.forEach((t, rank) => {
      t.cluster.name = names[rank];
      t.cluster.id = `semantic-group-${rank + 1}-${distinct[t.members[0]].originalIndex}`;
      t.cluster.color = topicColor(t.members.map((i) => distinct[i].meta.domain), rank);
      clusters.push(t.cluster);
    });

    // 5. Suggestions for informative tabs left out of every topic.
    if (topics.length > 0) {
      const inTopic = new Set<number>();
      for (const t of topics) for (const i of t.members) inTopic.add(i);
      distinct.forEach((d, i) => {
        if (inTopic.has(i)) return;
        let best: Topic | null = null;
        let bestScore = -Infinity;
        for (const t of topics) {
          const s = dot(centred[i], t.centredCentroid);
          if (s > bestScore) {
            bestScore = s;
            best = t;
          }
        }
        if (best && bestScore >= threshold) {
          for (const tab of [d.tab, ...d.copies]) {
            suggestions.push({
              url: tab.url,
              title: tab.title,
              clusterId: best.cluster.id,
              score: bestScore,
            });
          }
        }
      });
      suggestions.sort((a, b) => b.score - a.score);
    }
  }

  const ungroupedTabs = items.filter((_, idx) => !placed.has(idx)).map((item) => item.tab);
  onProgress?.(1);
  return { clusters, ungroupedTabs, suggestions };
}
