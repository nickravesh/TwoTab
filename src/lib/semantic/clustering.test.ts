import { describe, it, expect } from 'vitest';
import {
  clusterTabs,
  computeClusterCentroid,
  averageLinkageClusters,
  centreEmbeddings,
  detectWritingSystem,
} from './clustering';
import { normalizeTab } from './normalization';
import { REFERENCE_MEAN_ARABIC } from './referenceVectors';
import type { Tab } from '../storage';
import { l2Normalize } from './similarity';
import { mulberry32 } from '../../../tests/helpers/vectors';

// Small dimension: no reference vector applies, so centring only shrinks
// towards zero and the geometry below is easy to reason about.
const DIM = 64;

function basis(k: number, dims = DIM): Float32Array {
  const v = new Float32Array(dims);
  v[k] = 1;
  return v;
}

/** A unit vector along `topic`, with a little deterministic jitter. */
function topicVec(topic: number, seed: number, jitter = 0.15, dims = DIM): Float32Array {
  const rand = mulberry32(seed + 1);
  const v = basis(topic, dims);
  for (let d = 0; d < dims; d++) v[d] += jitter * (rand() * 2 - 1);
  return l2Normalize(v);
}

function mix(parts: Array<[number, Float32Array]>): Float32Array {
  const v = new Float32Array(parts[0][1].length);
  for (const [w, p] of parts) for (let d = 0; d < v.length; d++) v[d] += w * p[d];
  return l2Normalize(v);
}

const tab = (title: string, url: string): Tab => ({ title, url });

function topicItems(topic: number, titles: string[], host: string, seed0 = topic * 100) {
  return titles.map((title, i) => ({
    tab: tab(title, `https://${host}/${topic}/${i}`),
    embedding: topicVec(topic, seed0 + i),
  }));
}

const PYTHON = ['Python asyncio guide', 'Python list comprehension', 'Python packaging basics', 'Python typing hints'];
const BAKING = ['Sourdough bread recipe', 'Bread flour hydration', 'Bread baking steam oven', 'Bread starter feeding'];

describe('clusterTabs (topic engine)', () => {
  it('returns an empty result for no tabs', () => {
    expect(clusterTabs([])).toEqual({ clusters: [], ungroupedTabs: [], suggestions: [] });
  });

  it('needs at least three different tabs for a topic by default', () => {
    const two = topicItems(1, PYTHON.slice(0, 2), 'docs.example.org');
    const r = clusterTabs(two);
    expect(r.clusters).toHaveLength(0);
    expect(r.ungroupedTabs.map((t) => t.title)).toEqual(PYTHON.slice(0, 2));
  });

  it('separates two topics and keeps the original tab objects', () => {
    const items = [...topicItems(1, PYTHON, 'docs.example.org'), ...topicItems(2, BAKING, 'kitchen.example.com')];
    const r = clusterTabs(items);
    expect(r.clusters).toHaveLength(2);
    const titles = r.clusters.map((c) => c.tabs.map((t) => t.title).sort());
    expect(titles).toContainEqual([...PYTHON].sort());
    expect(titles).toContainEqual([...BAKING].sort());
    expect(r.ungroupedTabs).toHaveLength(0);
    for (const c of r.clusters) for (const t of c.tabs) expect(items.some((i) => i.tab === t)).toBe(true);
  });

  it('groups a topic across different sites', () => {
    const items = PYTHON.map((title, i) => ({
      tab: tab(title, `https://site${i}.example.net/article`),
      embedding: topicVec(3, i),
    }));
    expect(clusterTabs(items).clusters).toHaveLength(1);
  });

  it('names topics after their distinctive keyword', () => {
    const items = [...topicItems(1, PYTHON, 'docs.example.org'), ...topicItems(2, BAKING, 'kitchen.example.com')];
    const names = clusterTabs(items).clusters.map((c) => c.name).sort();
    expect(names).toEqual(['Bread', 'Python']);
  });

  it('leaves an unrelated tab where it is', () => {
    const items = [
      ...topicItems(1, PYTHON, 'docs.example.org'),
      { tab: tab('Parking permit renewal form', 'https://city.example.gov/permit'), embedding: topicVec(9, 1) },
    ];
    const r = clusterTabs(items);
    expect(r.clusters).toHaveLength(1);
    expect(r.ungroupedTabs.map((t) => t.title)).toEqual(['Parking permit renewal form']);
    expect(r.suggestions).toEqual([]);
  });

  it('suggests a topic for a tab close to its centre but not close enough to join', () => {
    // Members spread around e0 (pairwise ~0.31); the lone tab averages under
    // the threshold with them (~0.19) but is close to their centre (~0.22).
    const spread = [10, 11, 12, 13].map((k) => mix([[1, basis(0)], [1.5, basis(k)]]));
    const items = spread.map((embedding, i) => ({ tab: tab(PYTHON[i], `https://docs.example.org/${i}`), embedding }));
    const near = mix([[0.35, basis(0)], [Math.sqrt(1 - 0.35 ** 2), basis(20)]]);
    const lone = tab('Python debugger tips', 'https://blog.example.com/pdb');
    const copy = { ...lone };
    items.push({ tab: lone, embedding: near }, { tab: copy, embedding: near });

    const r = clusterTabs(items);
    expect(r.clusters).toHaveLength(1);
    expect(r.ungroupedTabs).toEqual([lone, copy]);
    expect(r.suggestions).toHaveLength(2);
    for (const s of r.suggestions!) {
      expect(s).toMatchObject({ url: lone.url, title: lone.title, clusterId: r.clusters[0].id });
      expect(s.score).toBeGreaterThanOrEqual(0.2);
    }
  });

  it('never places low-information tabs, even with a matching embedding', () => {
    const yt = tab('YouTube', 'https://www.youtube.com/');
    expect(normalizeTab(yt).isLowInformation).toBe(true);
    const items = [...topicItems(1, PYTHON, 'docs.example.org'), { tab: yt, embedding: topicVec(1, 77) }];
    const r = clusterTabs(items);
    expect(r.clusters[0].tabs).not.toContain(yt);
    expect(r.ungroupedTabs).toEqual([yt]);
    expect(r.suggestions).toEqual([]);
  });

  it('places exact duplicates with their first copy without counting them towards the size', () => {
    const items = topicItems(1, PYTHON.slice(0, 2), 'docs.example.org');
    const dup = { tab: { ...items[0].tab }, embedding: items[0].embedding };
    expect(clusterTabs([...items, dup]).clusters).toHaveLength(0);

    const three = [...topicItems(1, PYTHON.slice(0, 3), 'docs.example.org')];
    const copy = { tab: { ...three[1].tab }, embedding: three[1].embedding };
    const r = clusterTabs([...three, copy]);
    expect(r.clusters).toHaveLength(1);
    expect(r.clusters[0].tabs).toEqual([three[0].tab, three[1].tab, copy.tab, three[2].tab]);
  });

  it('respects minimumGroupSize and the threshold', () => {
    const items = topicItems(1, PYTHON.slice(0, 2), 'docs.example.org');
    expect(clusterTabs(items, { minimumGroupSize: 2 }).clusters).toHaveLength(1);

    // Two topics ~0.3 apart once centred: one topic at 0.25, two at 0.5.
    const a = [1, 2, 3].map((s) => mix([[1, topicVec(1, s, 0.05)], [0.8, basis(5)]]));
    const b = [4, 5, 6].map((s) => mix([[1, topicVec(2, s, 0.05)], [0.8, basis(5)]]));
    const mixed = [...a, ...b].map((embedding, i) => ({ tab: tab(`Tab ${i}`, `https://x.example.com/${i}`), embedding }));
    expect(clusterTabs(mixed, { similarityThreshold: 0.25 }).clusters).toHaveLength(1);
    expect(clusterTabs(mixed, { similarityThreshold: 0.5 }).clusters).toHaveLength(2);
  });

  it('is deterministic: same topics, names, ids and colours', () => {
    const items = [
      ...topicItems(1, PYTHON, 'docs.example.org'),
      ...topicItems(2, BAKING, 'kitchen.example.com'),
      { tab: tab('Weather this week', 'https://weather.example.com'), embedding: topicVec(7, 3) },
    ];
    const a = clusterTabs(items);
    const b = clusterTabs(items);
    expect(b).toEqual(a);
    expect(a.clusters.map((c) => c.id)).toEqual(['semantic-group-1-0', 'semantic-group-2-4']);
  });

  it('orders topics by size and reports metrics', () => {
    const items = [...topicItems(1, PYTHON.slice(0, 3), 'docs.example.org'), ...topicItems(2, BAKING, 'kitchen.example.com')];
    const r = clusterTabs(items);
    expect(r.clusters.map((c) => c.tabs.length)).toEqual([4, 3]);
    for (const c of r.clusters) {
      expect(c.coherenceScore).toBeGreaterThan(0.5);
      expect(c.metrics?.minPairwiseSimilarity).toBeLessThanOrEqual(c.metrics!.meanPairwiseSimilarity);
    }
  });

  it('gives a topic from one branded site its colour, and others palette colours in turn', () => {
    const videos = topicItems(1, ['Bread video one', 'Bread video two', 'Bread video three'], 'www.youtube.com');
    const docs = topicItems(2, PYTHON, 'docs.example.org');
    const notes = topicItems(3, ['Garden notes one', 'Garden notes two', 'Garden notes three'], 'garden.example.net');
    const r = clusterTabs([...docs, ...videos, ...notes]);
    const byFirst = (title: string) => r.clusters.find((c) => c.tabs.some((t) => t.title === title))!;
    expect(byFirst('Bread video one').color).toBe('red'); // YouTube
    expect(byFirst(PYTHON[0]).color).toBe('blue'); // rank 1
    expect(byFirst('Garden notes one').color).toBe('green'); // rank 3
  });

  it('reports its progress, ending at 100%', () => {
    const items = [...topicItems(1, PYTHON, 'docs.example.org'), ...topicItems(2, BAKING, 'kitchen.example.com')];
    const seen: number[] = [];
    clusterTabs(items, undefined, (f) => seen.push(f));
    expect(seen.length).toBeGreaterThan(1);
    expect(seen[seen.length - 1]).toBe(1);
    expect(seen.every((f) => f >= 0 && f <= 1)).toBe(true);
  });

  it('keeps one window of a single topic together (small selections are barely centred)', () => {
    const items = topicItems(4, ['Japan rail pass', 'Kyoto temples guide', 'Tokyo hotels', 'Osaka street food', 'Japan visa'], 'travel.example.com');
    const r = clusterTabs(items);
    expect(r.clusters).toHaveLength(1);
    expect(r.clusters[0].tabs).toHaveLength(5);
  });
});

describe('Centring per writing system', () => {
  it('separates topics that share only their script, using the shipped reference', () => {
    // Persian tabs embed close to each other whatever their topic: model that
    // as a strong shared component along the Arabic-script reference.
    const script = l2Normalize(Float32Array.from(REFERENCE_MEAN_ARABIC));
    const orth = (k: number) => {
      const e = basis(k, 384);
      const p = e[k] * script[k];
      const v = new Float32Array(384);
      for (let d = 0; d < 384; d++) v[d] = e[d] - p * script[d];
      return l2Normalize(v);
    };
    const persian = (topic: number, seed: number) => {
      const t = orth(topic);
      const v = new Float32Array(384);
      for (let d = 0; d < 384; d++) v[d] = 0.8 * script[d] + 0.6 * t[d] + 0.01 * Math.sin(seed * 13 + d);
      return l2Normalize(v);
    };
    const items = [
      ...[1, 2, 3].map((s) => ({ tab: tab(`دستور پخت نان ${s}`, `https://ashpazi.example.ir/${s}`), embedding: persian(40, s) })),
      ...[4, 5, 6].map((s) => ({ tab: tab(`آموزش پایتون جلسه ${s}`, `https://academy.example.ir/${s}`), embedding: persian(41, s) })),
    ];
    // Uncentred, the two Persian topics look alike (cosine ~0.64).
    expect(items[0].embedding.reduce((s, x, d) => s + x * items[3].embedding[d], 0)).toBeGreaterThan(0.6);
    const r = clusterTabs(items);
    expect(r.clusters).toHaveLength(2);
    expect(r.clusters.map((c) => c.tabs.length)).toEqual([3, 3]);
  });

  it('centres each writing system on its own mean', () => {
    const a = [l2Normalize(Float32Array.from([1, 1, 0, 0])), l2Normalize(Float32Array.from([1, -1, 0, 0]))];
    const b = [l2Normalize(Float32Array.from([0, 0, 1, 1])), l2Normalize(Float32Array.from([0, 0, 1, -1]))];
    const out = centreEmbeddings([...a, ...b], ['latin', 'latin', 'arabic', 'arabic'], 0);
    expect(Array.from(out[0])).toEqual([0, 1, 0, 0]);
    expect(Array.from(out[1])).toEqual([0, -1, 0, 0]);
    expect(Array.from(out[2])).toEqual([0, 0, 0, 1]);
    expect(Array.from(out[3])).toEqual([0, 0, 0, -1]);
  });

  it('shrinks the mean towards the reference (zero here) by the prior weight', () => {
    const v = [l2Normalize(Float32Array.from([1, 1, 0])), l2Normalize(Float32Array.from([1, -1, 0]))];
    // Mean (0.707, 0, 0); with weight 2 it becomes half of that.
    const out = centreEmbeddings(v, ['latin', 'latin'], 2);
    const expected = l2Normalize(Float32Array.from([Math.SQRT1_2 / 2, Math.SQRT1_2, 0]));
    expect(out[0][0]).toBeCloseTo(expected[0], 5);
    expect(out[0][1]).toBeCloseTo(expected[1], 5);
  });
});

describe('detectWritingSystem', () => {
  it.each([
    ['Python asyncio guide', 'latin'],
    ['Receta de tortilla de patatas', 'latin'],
    ['طرز تهیه قورمه سبزی', 'arabic'],
    ['آلبوم موسیقی KID A اثری از Radiohead', 'arabic'],
    ['After Midnight – 1 Hour Persian Jazz Fusion | برای شب - YouTube', 'latin'],
    ['Как приготовить борщ', 'cyrillic'],
    ['東京の観光ガイド', 'cjk'],
    ['', 'latin'],
    ['12345 !!!', 'latin'],
  ])('%s → %s', (text, expected) => {
    expect(detectWritingSystem(text)).toBe(expected);
  });
});

describe('averageLinkageClusters', () => {
  /** Greedy average linkage, O(n³): the reference the fast version must match. */
  function bruteForce(vectors: Float32Array[], threshold: number): number[][] {
    let groups = vectors.map((_, i) => [i]);
    const sim = (a: number[], b: number[]) => {
      let s = 0;
      for (const i of a) for (const j of b) s += vectors[i].reduce((acc, x, d) => acc + x * vectors[j][d], 0);
      return s / (a.length * b.length);
    };
    for (;;) {
      let best = -Infinity;
      let pair: [number, number] | null = null;
      for (let i = 0; i < groups.length; i++)
        for (let j = i + 1; j < groups.length; j++) {
          const s = sim(groups[i], groups[j]);
          if (s > best) {
            best = s;
            pair = [i, j];
          }
        }
      if (!pair || best < threshold) break;
      const merged = [...groups[pair[0]], ...groups[pair[1]]].sort((x, y) => x - y);
      groups = groups.filter((_, k) => k !== pair![0] && k !== pair![1]);
      groups.push(merged);
    }
    return groups.sort((x, y) => x[0] - y[0]);
  }

  it('matches brute-force average linkage on random data', () => {
    for (const [n, seed, threshold] of [
      [5, 1, 0.1],
      [12, 2, 0.2],
      [25, 3, 0.05],
      [40, 4, 0.15],
    ] as const) {
      const rand = mulberry32(seed);
      // A few loose topics so there is real structure to find.
      const centres = [0, 1, 2, 3].map(() => Float32Array.from({ length: 16 }, () => rand() * 2 - 1));
      const vectors = Array.from({ length: n }, (_, i) =>
        l2Normalize(Float32Array.from(centres[i % 4], (x) => x + 0.9 * (rand() * 2 - 1)))
      );
      expect(averageLinkageClusters(vectors, threshold)).toEqual(bruteForce(vectors, threshold));
    }
  });

  it('gives the same groups without the pair matrix (used for large libraries)', () => {
    for (const [n, seed, threshold] of [
      [12, 2, 0.2],
      [40, 4, 0.15],
      [120, 5, 0.1],
      [300, 6, 0.2],
    ] as const) {
      const rand = mulberry32(seed);
      const centres = Array.from({ length: 8 }, () => Float32Array.from({ length: 24 }, () => rand() * 2 - 1));
      const vectors = Array.from({ length: n }, (_, i) =>
        l2Normalize(Float32Array.from(centres[i % 8], (x) => x + 0.9 * (rand() * 2 - 1)))
      );
      expect(averageLinkageClusters(vectors, threshold, { lowMemory: true })).toEqual(
        averageLinkageClusters(vectors, threshold, { lowMemory: false })
      );
    }
    expect(averageLinkageClusters([basis(0), basis(0), basis(1)], 0.5, { lowMemory: true })).toEqual([[0, 1], [2]]);
  });

  it.each([false, true])('reports progress up to 100%% (lowMemory: %s)', (lowMemory) => {
    const rand = mulberry32(9);
    const vectors = Array.from({ length: 60 }, () => l2Normalize(Float32Array.from({ length: 16 }, () => rand() * 2 - 1)));
    const seen: number[] = [];
    averageLinkageClusters(vectors, 0.2, { lowMemory, onProgress: (f) => seen.push(f) });
    expect(seen.length).toBeGreaterThan(5);
    expect(seen.length).toBeLessThanOrEqual(101); // at most once per percent
    expect(seen.every((f, i) => i === 0 || f > seen[i - 1])).toBe(true);
    expect(seen[seen.length - 1]).toBe(1);
  });

  it('handles 0, 1 and identical vectors', () => {
    expect(averageLinkageClusters([], 0.5)).toEqual([]);
    expect(averageLinkageClusters([basis(0)], 0.5)).toEqual([[0]]);
    expect(averageLinkageClusters([basis(0), basis(0), basis(0)], 0.99)).toEqual([[0, 1, 2]]);
    expect(averageLinkageClusters([basis(0), basis(1), basis(2)], 0.5)).toEqual([[0], [1], [2]]);
  });
});

describe('computeClusterCentroid', () => {
  it('computes the L2-normalised mean', () => {
    const c = computeClusterCentroid([Float32Array.from([1, 0]), Float32Array.from([0, 1])]);
    expect(c[0]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(c[1]).toBeCloseTo(Math.SQRT1_2, 6);
  });

  it('returns an empty vector for no embeddings', () => {
    expect(computeClusterCentroid([])).toHaveLength(0);
  });
});
