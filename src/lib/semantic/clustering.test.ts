import { describe, it, expect } from 'vitest';
import { clusterTabs, computeClusterCentroid } from './clustering';
import type { Tab } from '../storage';
import { l2Normalize } from './similarity';
import { generateDeterministicEmbedding, generateControlledVectorPair } from '../../../tests/helpers/vectors';
import { PYTHON_TABS, RECIPES_TABS, MACHINE_LEARNING_TABS } from '../../../tests/helpers/fixtures';

describe('Deterministic Clustering Engine (clustering.ts)', () => {
  const makeVector = (angleDeg: number): Float32Array => {
    const rad = (angleDeg * Math.PI) / 180;
    const v = new Float32Array(384);
    v[0] = Math.cos(rad);
    v[1] = Math.sin(rad);
    return l2Normalize(v);
  };

  it('handles empty input array', () => {
    const res = clusterTabs([]);
    expect(res.clusters).toEqual([]);
    expect(res.ungroupedTabs).toEqual([]);
  });

  it('handles single tab: leaves it in ungroupedTabs with default minSize = 2', () => {
    const tab: Tab = { title: 'Solo Tab', url: 'https://solo.com' };
    const res = clusterTabs([{ tab, embedding: makeVector(0) }]);
    expect(res.clusters).toHaveLength(0);
    expect(res.ungroupedTabs).toHaveLength(1);
    expect(res.ungroupedTabs[0]).toEqual(tab);
  });

  it('clusters related tabs with similarity >= 0.70', () => {
    // 0 deg and 30 deg -> cos(30 deg) = 0.866 >= 0.70
    const tab1: Tab = { title: 'Django Auth', url: 'https://django.org/auth' };
    const tab2: Tab = { title: 'Django JWT', url: 'https://django.org/jwt' };

    const items = [
      { tab: tab1, embedding: makeVector(0) },
      { tab: tab2, embedding: makeVector(30) },
    ];

    const res = clusterTabs(items, { similarityThreshold: 0.70 });
    expect(res.clusters).toHaveLength(1);
    expect(res.clusters[0].tabs).toHaveLength(2);
    expect(res.ungroupedTabs).toHaveLength(0);
  });

  it('strictly prevents transitive chaining (A ~ B ~ C where A !~ C)', () => {
    // A at 0 deg, B at 35 deg, C at 75 deg.
    // sim(A,B) = cos 35 = 0.82 and sim(B,C) = cos 40 = 0.77 are both >= 0.70,
    // but sim(A,C) = cos 75 = 0.26. A and B merge first; C cannot join.
    const tabA: Tab = { title: 'Topic A', url: 'https://a.com' };
    const tabB: Tab = { title: 'Topic B', url: 'https://b.com' };
    const tabC: Tab = { title: 'Topic C', url: 'https://c.com' };

    const items = [
      { tab: tabA, embedding: makeVector(0) },
      { tab: tabB, embedding: makeVector(35) },
      { tab: tabC, embedding: makeVector(75) },
    ];

    const res = clusterTabs(items, { similarityThreshold: 0.70 });
    expect(res.clusters).toHaveLength(1);
    expect(res.clusters[0].tabs).toEqual([tabA, tabB]);
    expect(res.ungroupedTabs).toEqual([tabC]);
  });

  it('separates two distinct topics into two separate clusters', () => {
    // Group 1 (Python): 0 deg and 20 deg (sim 0.94)
    // Group 2 (Music): 100 deg and 110 deg (sim 0.98)
    // Cross-similarity: ~0.17 < 0.70
    const items = [
      { tab: { title: 'Python Tutorial', url: 'https://python.org' }, embedding: makeVector(0) },
      { tab: { title: 'Python Docs', url: 'https://docs.python.org' }, embedding: makeVector(20) },
      { tab: { title: 'Radiohead Spotify', url: 'https://spotify.com/radiohead' }, embedding: makeVector(100) },
      { tab: { title: 'Radiohead Discography', url: 'https://discogs.com/radiohead' }, embedding: makeVector(110) },
    ];

    const res = clusterTabs(items, { similarityThreshold: 0.70 });
    expect(res.clusters).toHaveLength(2);
    expect(res.clusters[0].tabs).toHaveLength(2);
    expect(res.clusters[1].tabs).toHaveLength(2);
    expect(res.ungroupedTabs).toHaveLength(0);
  });

  it('respects configurable minimumGroupSize and similarityThreshold', () => {
    const items = [
      { tab: { title: 'Tab 1', url: 'https://t1.com' }, embedding: makeVector(0) },
      { tab: { title: 'Tab 2', url: 'https://t2.com' }, embedding: makeVector(30) },
    ];

    // High threshold 0.95 -> cos(30 deg) = 0.866 < 0.95 -> no cluster
    const resHigh = clusterTabs(items, { similarityThreshold: 0.95 });
    expect(resHigh.clusters).toHaveLength(0);
    expect(resHigh.ungroupedTabs).toHaveLength(2);

    // minSize = 3 -> only 2 items -> no cluster
    const resMinSize = clusterTabs(items, { similarityThreshold: 0.70, minimumGroupSize: 3 });
    expect(resMinSize.clusters).toHaveLength(0);
    expect(resMinSize.ungroupedTabs).toHaveLength(2);
  });

  describe('Cluster Centroid & Vector Math', () => {
    it('computes L2-normalized cluster centroid accurately', () => {
      const v0 = makeVector(0);
      const v60 = makeVector(60);
      const centroid = computeClusterCentroid([v0, v60]);

      expect(centroid.length).toBe(384);
      // Normalized sum of (1,0) and (0.5, 0.866) -> angle is 30 deg
      const expected30 = makeVector(30);
      expect(Math.abs(centroid[0] - expected30[0])).toBeLessThan(1e-4);
      expect(Math.abs(centroid[1] - expected30[1])).toBeLessThan(1e-4);
    });

    it('handles empty embeddings array gracefully', () => {
      const centroid = computeClusterCentroid([]);
      expect(centroid.length).toBe(0);
    });
  });

  describe('Two-Tier Semantic Information Quality (SIQ) Clustering', () => {
    it('isolates generic platform tabs into a fallback platform group without contaminating informative topic clusters', () => {
      // Informative Topic 1: Life is Strange (angle 0, 15 deg -> sim 0.96)
      const lis1: Tab = {
        title: "Life is Strange: Max's Mixtape | Side B Folk Mix",
        url: 'https://youtube.com/watch?v=lis1',
      };
      const lis2: Tab = {
        title: "Life is Strange: Max's Mixtape | Side A Folk Mix",
        url: 'https://youtube.com/watch?v=lis2',
      };

      // Informative Topic 2: The Last of Us (angle 80, 90 deg -> sim 0.98)
      const tlou1: Tab = {
        title: 'The Last of Us Part 1 Walkthrough',
        url: 'https://youtube.com/watch?v=tlou1',
      };
      const tlou2: Tab = {
        title: 'The Last of Us Remastered Review',
        url: 'https://youtube.com/watch?v=tlou2',
      };

      // Low-Information / Platform tabs: generic YouTube homepages (angle 180)
      const ytHome1: Tab = { title: 'YouTube', url: 'https://www.youtube.com/' };
      const ytHome2: Tab = { title: 'YouTube', url: 'https://www.youtube.com/' };
      const ytHome3: Tab = { title: 'Trending - YouTube', url: 'https://www.youtube.com/feed/trending' };

      // Informative singleton: Sourdough baking (angle 270)
      const sourdough: Tab = {
        title: 'Artisan Sourdough Bread Masterclass',
        url: 'https://youtube.com/watch?v=bread',
      };

      const items = [
        { tab: lis1, embedding: makeVector(0) },
        { tab: lis2, embedding: makeVector(15) },
        { tab: tlou1, embedding: makeVector(80) },
        { tab: tlou2, embedding: makeVector(90) },
        { tab: ytHome1, embedding: makeVector(180) },
        { tab: ytHome2, embedding: makeVector(185) },
        { tab: ytHome3, embedding: makeVector(190) },
        { tab: sourdough, embedding: makeVector(270) },
      ];

      const result = clusterTabs(items, { similarityThreshold: 0.70 });

      // Expect exactly 2 topic clusters:
      // 1. Life is Strange (2 tabs)
      // 2. The Last of Us (2 tabs)
      // Low-information YouTube platform homepages/trending tabs are NOT forced into a platform group;
      // they remain safely in ungroupedTabs alongside the sourdough singleton.
      expect(result.clusters).toHaveLength(2);

      const clusterNames = result.clusters.map((c) => c.name);
      expect(clusterNames).toContain('Life is Strange Music');
      expect(clusterNames).toContain('The Last of Us');
      expect(clusterNames).not.toContain('YouTube');

      // The 3 generic YouTube tabs + sourdough singleton remain safely in ungroupedTabs
      expect(result.ungroupedTabs).toHaveLength(4);
      expect(result.ungroupedTabs.map((t) => t.title)).toContain('Artisan Sourdough Bread Masterclass');
    });

    it('leaves multiple generic low-information tabs ungrouped rather than creating artificial domain buckets', () => {
      const items = [
        { tab: { title: 'Instagram', url: 'https://instagram.com/' }, embedding: makeVector(0) },
        { tab: { title: 'Instagram', url: 'https://instagram.com/' }, embedding: makeVector(10) },
      ];

      const res = clusterTabs(items, { similarityThreshold: 0.70 });
      // Pure platform homepages lack semantic evidence and must not create an artificial domain group
      expect(res.clusters).toHaveLength(0);
      expect(res.ungroupedTabs).toHaveLength(2);
    });

    it('leaves single low-information tab in ungroupedTabs when it does not meet minSize', () => {
      const items = [
        { tab: { title: 'ChatGPT', url: 'https://chatgpt.com/' }, embedding: makeVector(0) },
      ];

      const res = clusterTabs(items, { similarityThreshold: 0.70, minimumGroupSize: 2 });
      expect(res.clusters).toHaveLength(0);
      expect(res.ungroupedTabs).toHaveLength(1);
      expect(res.ungroupedTabs[0].title).toBe('ChatGPT');
    });

    // The regression tests below place the unrelated tabs close to each other
    // (within 10-15 degrees, cosine >= 0.96), so complete linkage alone WOULD
    // merge them. Only the grab-bag quarantine (no shared phrase on a
    // multi-topic platform) and the low-information tier keep them apart.

    it('Maktabkhooneh regression: unrelated courses that embed close together do not form a course bucket', () => {
      // 2 Networking & OSI tabs (0, 10 deg -> sim 0.98)
      const osi1: Tab = {
        title: 'آموزش مفاهیم شبکه و مدل OSI | مکتب‌خونه',
        url: 'https://maktabkhooneh.org/course/networking-fundamentals/',
      };
      const osi2: Tab = {
        title: 'دوره آموزش معماری شبکه و لایه های OSI | مکتب‌خونه',
        url: 'https://maktabkhooneh.org/course/osi-architecture/',
      };

      // Unrelated courses on the same platform, embedded close to each other
      // (60, 65, 70 deg -> pairwise sim >= 0.98) but far from the OSI pair.
      const git: Tab = {
        title: 'آموزش گیت و گیت هاب | مکتب‌خونه',
        url: 'https://maktabkhooneh.org/course/git-github/',
      };
      const scrum: Tab = {
        title: 'آموزش اسکرام و اجایل | مکتب‌خونه',
        url: 'https://maktabkhooneh.org/course/scrum-agile/',
      };
      const marketing: Tab = {
        title: 'آموزش تحلیل بازاریابی دیجیتال | مکتب‌خونه',
        url: 'https://maktabkhooneh.org/course/digital-marketing/',
      };

      const items = [
        { tab: osi1, embedding: makeVector(0) },
        { tab: osi2, embedding: makeVector(10) },
        { tab: git, embedding: makeVector(60) },
        { tab: scrum, embedding: makeVector(65) },
        { tab: marketing, embedding: makeVector(70) },
      ];

      const res = clusterTabs(items, { similarityThreshold: 0.70 });

      // Exactly 1 cluster formed: the 2 networking/OSI tabs
      expect(res.clusters).toHaveLength(1);
      expect(res.clusters[0].tabs).toEqual([osi1, osi2]);
      expect(res.clusters[0].name).toBe('شبکه OSI');

      // The three unrelated courses share no topic phrase, so they stay ungrouped.
      expect(res.ungroupedTabs).toEqual([git, scrum, marketing]);
    });

    it('Pinterest regression: unrelated pins do not form a "Pin" bucket and a boilerplate pin never joins the entity cluster', () => {
      // 2 coherent Ellie Williams pins (0, 10 deg)
      const ellie1: Tab = {
        title: 'Pin on Ellie Williams',
        url: 'https://www.pinterest.com/pin/111/',
      };
      const ellie2: Tab = {
        title: 'Ellie Williams Character Art | Pinterest',
        url: 'https://www.pinterest.com/pin/222/',
      };

      // A boilerplate pin embedded right next to the Ellie pins (5 deg).
      const quickSaves: Tab = {
        title: 'Quick Saves',
        url: 'https://www.pinterest.com/pin/555/',
      };

      // Two unrelated pins embedded close to each other (60, 65 deg).
      const pinMusic: Tab = {
        title: 'Pin on music aesthetic',
        url: 'https://www.pinterest.com/pin/333/',
      };
      const pinWallpapers: Tab = {
        title: 'Backgrounds & wallpapers',
        url: 'https://www.pinterest.com/pin/444/',
      };

      const items = [
        { tab: ellie1, embedding: makeVector(0) },
        { tab: ellie2, embedding: makeVector(10) },
        { tab: quickSaves, embedding: makeVector(5) },
        { tab: pinMusic, embedding: makeVector(60) },
        { tab: pinWallpapers, embedding: makeVector(65) },
      ];

      const res = clusterTabs(items, { similarityThreshold: 0.70 });

      // Only the 2 coherent Ellie Williams pins form a group
      expect(res.clusters).toHaveLength(1);
      expect(res.clusters[0].name).toBe('Ellie Williams');
      expect(res.clusters[0].tabs).toEqual([ellie1, ellie2]);

      // Unrelated pins are disbanded (quarantine); the boilerplate pin is
      // low-information and is returned after the informative leftovers.
      expect(res.ungroupedTabs).toEqual([pinMusic, pinWallpapers, quickSaves]);
    });

    it('Multi-topic platform: an unrelated video next to a real pair is not absorbed into it', () => {
      const items = [
        { tab: { title: 'Claude Code hooks tutorial - YouTube', url: 'https://www.youtube.com/watch?v=a1' }, embedding: makeVector(0) },
        { tab: { title: 'Claude Code subagents explained - YouTube', url: 'https://www.youtube.com/watch?v=a2' }, embedding: makeVector(4) },
        { tab: { title: 'Best budget VPN setup for travel - YouTube', url: 'https://www.youtube.com/watch?v=a3' }, embedding: makeVector(8) },
      ];

      const res = clusterTabs(items);
      expect(res.clusters).toHaveLength(1);
      expect(res.clusters[0].name).toBe('Claude Code');
      expect(res.clusters[0].tabs).toEqual([items[0].tab, items[1].tab]);
      expect(res.ungroupedTabs).toEqual([items[2].tab]);
    });

    it('Digikala regression: products sharing only the generic word "مدل" (model) are not grouped', () => {
      const items = [
        { tab: { title: 'مشخصات، قیمت و خرید اسپرسوساز دلونگی مدل EC685', url: 'https://www.digikala.com/product/dkp-101/delonghi-coffee' }, embedding: makeVector(0) },
        { tab: { title: 'مشخصات، قیمت و خرید ماوس بی سیم باسئوس مدل F01B', url: 'https://www.digikala.com/product/dkp-102/baseus' }, embedding: makeVector(3) },
        { tab: { title: 'مشخصات، قیمت و خرید چوب لباسی چوبی ایکیا', url: 'https://www.digikala.com/product/dkp-103/ikea-hanger' }, embedding: makeVector(5) },
        { tab: { title: 'فروشگاه اینترنتی دیجی‌کالا', url: 'https://www.digikala.com/' }, embedding: makeVector(10) },
      ];

      const res = clusterTabs(items);
      expect(res.clusters).toEqual([]);
      expect(res.ungroupedTabs).toHaveLength(4);
    });

    it('YouTube regression: does NOT bucket unrelated videos (VPN, Claude, MasterDNS) into "YouTube" even when they embed close together', () => {
      // 4 unrelated YouTube videos within 15 degrees (pairwise sim >= 0.96)
      const nipo: Tab = { title: 'NipoVPN Setup and Configuration - YouTube', url: 'https://youtube.com/watch?v=1' };
      const claude: Tab = { title: 'Claude 3.7 System Prompt Optimization - YouTube', url: 'https://youtube.com/watch?v=2' };
      const dns: Tab = { title: 'MasterDNS Server Tutorial - YouTube', url: 'https://youtube.com/watch?v=3' };
      const vercel: Tab = { title: 'Vercel XHTTP Edge Functions - YouTube', url: 'https://youtube.com/watch?v=4' };

      const items = [
        { tab: nipo, embedding: makeVector(0) },
        { tab: claude, embedding: makeVector(5) },
        { tab: dns, embedding: makeVector(10) },
        { tab: vercel, embedding: makeVector(15) },
      ];

      const res = clusterTabs(items, { similarityThreshold: 0.70 });

      expect(res.clusters).toHaveLength(0);
      expect(res.ungroupedTabs).toEqual([nipo, claude, dns, vercel]);
    });
  });

  describe('Boundaries & Determinism', () => {
    const pythonItems = (count: number) =>
      PYTHON_TABS.slice(0, count).map((tab) => ({
        tab,
        embedding: generateDeterministicEmbedding(tab.title, { topic: 'python' }),
      }));

    it('leaves a lone off-topic tab ungrouped instead of creating an "Other" group', () => {
      const lone = RECIPES_TABS[0];
      const items = [
        ...pythonItems(3),
        { tab: lone, embedding: generateDeterministicEmbedding(lone.title, { topic: 'recipes' }) },
      ];

      const res = clusterTabs(items, { similarityThreshold: 0.70, minimumGroupSize: 2 });

      expect(res.clusters).toHaveLength(1);
      expect(res.clusters[0].name).toBe('Python');
      expect(res.clusters[0].tabs).toEqual(PYTHON_TABS.slice(0, 3));
      expect(res.ungroupedTabs).toEqual([lone]);
    });

    it('produces identical clusters, names and ids across repeated runs', () => {
      const items = [
        ...pythonItems(3),
        ...MACHINE_LEARNING_TABS.slice(0, 3).map((tab) => ({
          tab,
          embedding: generateDeterministicEmbedding(tab.title, { topic: 'machine_learning' }),
        })),
      ];

      const first = clusterTabs(items, { similarityThreshold: 0.70 });
      const summarize = (r: typeof first) => ({
        clusters: r.clusters.map((c) => ({ id: c.id, name: c.name, urls: c.tabs.map((t) => t.url) })),
        ungrouped: r.ungroupedTabs.map((t) => t.url),
      });

      // Production result: the two Hugging Face pages group; the lone
      // pytorch.org page shares no phrase with them and is pruned as a
      // single-domain outlier.
      expect(summarize(first)).toEqual({
        clusters: [
          { id: 'semantic-group-1-0', name: 'Python', urls: PYTHON_TABS.slice(0, 3).map((t) => t.url) },
          { id: 'semantic-group-2-3', name: 'Hugging Face', urls: MACHINE_LEARNING_TABS.slice(0, 2).map((t) => t.url) },
        ],
        ungrouped: [MACHINE_LEARNING_TABS[2].url],
      });

      for (let run = 0; run < 20; run++) {
        expect(summarize(clusterTabs(items, { similarityThreshold: 0.70 }))).toEqual(summarize(first));
      }
    });

    it('groups identical embeddings into one cluster with coherence 1.0', () => {
      const vec = generateDeterministicEmbedding('Identical Tab');
      const items = Array.from({ length: 10 }, (_, i) => ({
        tab: { title: 'Identical Tab', url: `https://example.com/item-${i}` },
        embedding: vec,
      }));

      const res = clusterTabs(items);
      expect(res.clusters).toHaveLength(1);
      expect(res.clusters[0].tabs).toEqual(items.map((i) => i.tab));
      expect(res.clusters[0].coherenceScore).toBeCloseTo(1.0, 6);
    });

    it('leaves mutually orthogonal tabs ungrouped', () => {
      const items = Array.from({ length: 4 }, (_, i) => {
        const v = new Float32Array(384);
        v[i] = 1.0;
        return { tab: { title: `Orthogonal Tab ${i}`, url: `https://example.com/ortho-${i}` }, embedding: v };
      });

      const res = clusterTabs(items, { similarityThreshold: 0.70 });
      expect(res.clusters).toHaveLength(0);
      expect(res.ungroupedTabs).toEqual(items.map((i) => i.tab));
    });

    it('requires minimumGroupSize tabs: 4 tabs stay ungrouped at size 5, 5 tabs group', () => {
      const four = clusterTabs(pythonItems(4), { minimumGroupSize: 5 });
      expect(four.clusters).toHaveLength(0);
      expect(four.ungroupedTabs).toEqual(PYTHON_TABS.slice(0, 4));

      const five = clusterTabs(pythonItems(5), { minimumGroupSize: 5 });
      expect(five.clusters).toHaveLength(1);
      expect(five.clusters[0].tabs).toEqual(PYTHON_TABS.slice(0, 5));
    });

    it('allows a singleton cluster when minimumGroupSize is 1', () => {
      const tab: Tab = { title: 'Lone Tab', url: 'https://lone.com' };
      const res = clusterTabs([{ tab, embedding: generateDeterministicEmbedding('Lone Tab') }], {
        minimumGroupSize: 1,
      });
      expect(res.clusters).toHaveLength(1);
      expect(res.clusters[0].tabs).toEqual([tab]);
      expect(res.ungroupedTabs).toEqual([]);
    });

    it('splits a ring (A-B-C-D) into its two tight pairs under complete linkage', () => {
      // A=0, B=35, C=80, D=115 deg: sim(A,B) = sim(C,D) = cos 35 = 0.82,
      // sim(B,C) = cos 45 = 0.71, but sim(A,C) = 0.17, so no 3-tab cluster.
      const tabs = ['a', 'b', 'c', 'd'].map((x) => ({ title: `Node ${x.toUpperCase()}`, url: `https://ring.com/${x}` }));
      const angles = [0, 35, 80, 115];
      const res = clusterTabs(tabs.map((tab, i) => ({ tab, embedding: makeVector(angles[i]) })), {
        similarityThreshold: 0.70,
      });

      expect(res.clusters.map((c) => c.tabs)).toEqual([
        [tabs[0], tabs[1]],
        [tabs[2], tabs[3]],
      ]);
      expect(res.ungroupedTabs).toEqual([]);
    });

    it('reports coherenceScore as the mean pairwise similarity', () => {
      const [u, v] = generateControlledVectorPair(0.8);
      const res = clusterTabs([
        { tab: { title: 'Pair 1', url: 'https://p.com/1' }, embedding: u },
        { tab: { title: 'Pair 2', url: 'https://p.com/2' }, embedding: v },
      ]);
      expect(res.clusters).toHaveLength(1);
      expect(res.clusters[0].coherenceScore).toBeCloseTo(0.8, 6);
      expect(res.clusters[0].metrics?.minPairwiseSimilarity).toBeCloseTo(0.8, 6);
    });

    it('returns the original Tab objects and deterministic ids', () => {
      const res = clusterTabs(pythonItems(2));
      expect(res.clusters).toHaveLength(1);
      expect(res.clusters[0].id).toBe('semantic-group-1-0');
      expect(res.clusters[0].tabs[0]).toBe(PYTHON_TABS[0]);
      expect(res.clusters[0].tabs[1]).toBe(PYTHON_TABS[1]);
    });

    it('restores exact duplicates (same clean URL and title) into the group of their first copy', () => {
      const first: Tab = { title: 'Rust Ownership and Borrowing Explained', url: 'https://doc.rust-lang.org/book/ch04-01.html' };
      const second: Tab = { title: 'Rust Ownership Rules and Lifetimes', url: 'https://doc.rust-lang.org/book/ch10-03.html' };
      // Same page with a tracking parameter: identical once normalized. Its
      // embedding is deliberately far away; dedup must ignore it.
      const duplicate: Tab = { ...first, url: `${first.url}?utm_source=newsletter` };

      const items = [
        { tab: first, embedding: makeVector(0) },
        { tab: second, embedding: makeVector(10) },
        { tab: duplicate, embedding: makeVector(80) },
      ];

      const res = clusterTabs(items);
      expect(res.clusters).toHaveLength(1);
      expect(res.clusters[0].tabs).toEqual([first, duplicate, second]);
      expect(res.ungroupedTabs).toEqual([]);

      // Without dedup the far-away copy is clustered on its own embedding.
      const noDedup = clusterTabs(items, { deduplicateTabs: false });
      expect(noDedup.clusters).toHaveLength(1);
      expect(noDedup.clusters[0].tabs).toEqual([first, second]);
      expect(noDedup.ungroupedTabs).toEqual([duplicate]);
    });
  });

  describe('Second-Stage Merge', () => {
    // Two pairs of the same multi-word concept. Within a pair sim = cos 10.
    // Across the pairs the minimum is below the 0.70 HAC threshold, so complete
    // linkage keeps them apart and only the second stage can join them.
    const hermesTitles = [
      'Hermes Agent Setup Guide',
      'Hermes Agent Configuration Reference',
      'Hermes Agent Benchmark Results',
      'Hermes Agent Release Notes',
    ];
    const hermesItems = (angles: number[]) =>
      hermesTitles.map((title, i) => ({
        tab: { title, url: `https://hermes-agent.dev/docs/${i}` },
        embedding: makeVector(angles[i]),
      }));

    it('merges fragments with an identical multi-word name when cross-similarity is sufficient', () => {
      // Pairs at (0, 10) and (45, 55): centroid sim = cos 45 = 0.71 (>= 0.65),
      // cross mean = 0.70 (>= 0.58), cross min = cos 55 = 0.57 (>= 0.45).
      const items = hermesItems([0, 10, 45, 55]);

      const merged = clusterTabs(items, { similarityThreshold: 0.70 });
      expect(merged.clusters).toHaveLength(1);
      expect(merged.clusters[0].name).toBe('Hermes Agent');
      expect(merged.clusters[0].tabs.map((t) => t.title).sort()).toEqual([...hermesTitles].sort());
      // Coherence is recomputed over the merged members.
      expect(merged.clusters[0].coherenceScore).toBeLessThan(0.85);
      expect(merged.clusters[0].metrics?.minPairwiseSimilarity).toBeCloseTo(Math.cos((55 * Math.PI) / 180), 5);

      const unmerged = clusterTabs(items, { similarityThreshold: 0.70, enableSecondStageMerge: false });
      expect(unmerged.clusters.map((c) => c.name)).toEqual(['Hermes Agent', 'Hermes Agent']);
      expect(unmerged.clusters.map((c) => c.tabs.length)).toEqual([2, 2]);
    });

    it('does not merge same-name fragments whose cross-cluster minimum is too low', () => {
      // Pairs at (0, 10) and (60, 70): cross min = cos 70 = 0.34 < 0.45.
      const res = clusterTabs(hermesItems([0, 10, 60, 70]), { similarityThreshold: 0.70 });
      expect(res.clusters.map((c) => c.name)).toEqual(['Hermes Agent', 'Hermes Agent']);
      expect(res.clusters.map((c) => c.tabs.map((t) => t.title))).toEqual([
        hermesTitles.slice(0, 2),
        hermesTitles.slice(2, 4),
      ]);
    });

    it('holds same-name single-word fragments to the strict bar', () => {
      // Same geometry as the Hermes case (centroid sim cos 45 = 0.71), which
      // passes the multi-word bar (0.65) but not the strict bar (0.80) that
      // applies to a single-word name such as "Node".
      const titles = ['Node streams tutorial', 'Node worker threads', 'Node event loop deep dive', 'Node buffer handling'];
      const angles = [0, 10, 45, 55];
      const items = titles.map((title, i) => ({
        tab: { title, url: `https://example${i}.com/node/${i}` },
        embedding: makeVector(angles[i]),
      }));

      const res = clusterTabs(items, { similarityThreshold: 0.70 });
      expect(res.clusters.map((c) => c.name)).toEqual(['Node', 'Node']);
      expect(res.clusters.map((c) => c.tabs.map((t) => t.title))).toEqual([titles.slice(0, 2), titles.slice(2, 4)]);
    });

    it('merges fragments whose different names share a canonical entity', () => {
      const titles = [
        'Docker Compose Networking Guide',
        'Docker Compose Volumes Guide',
        'Docker Swarm Services Overview',
        'Docker Swarm Scaling Overview',
      ];
      // Pairs at (0, 10) and (40, 50): HAC cross min = cos 50 = 0.64 < 0.70;
      // compatible-topic bar: centroid 0.77 >= 0.68, mean 0.76 >= 0.58, min >= 0.45.
      const angles = [0, 10, 40, 50];
      const items = titles.map((title, i) => ({
        tab: { title, url: `https://docs.docker.com/${i}` },
        embedding: makeVector(angles[i]),
      }));

      const unmerged = clusterTabs(items, { enableSecondStageMerge: false });
      expect(unmerged.clusters.map((c) => c.name)).toEqual(['Docker Compose', 'Docker Swarm']);

      const merged = clusterTabs(items);
      expect(merged.clusters).toHaveLength(1);
      expect(merged.clusters[0].tabs.map((t) => t.title).sort()).toEqual([...titles].sort());
    });
  });

  describe('Multi-Domain Outlier Pruning & Partitioning', () => {
    it('prunes a single-domain outlier that shares no phrase with the rest of the cluster', () => {
      const rsc1: Tab = { title: 'React Server Components Guide', url: 'https://react.dev/a' };
      const rsc2: Tab = { title: 'React Server Components Patterns', url: 'https://react.dev/b' };
      const outlier: Tab = { title: 'Sourdough Starter Basics', url: 'https://cooking.example.com/x' };
      // All three within 10 deg: complete linkage merges them.
      const items = [
        { tab: rsc1, embedding: makeVector(0) },
        { tab: rsc2, embedding: makeVector(5) },
        { tab: outlier, embedding: makeVector(10) },
      ];

      const res = clusterTabs(items);
      expect(res.clusters).toHaveLength(1);
      expect(res.clusters[0].name).toBe('React Server Components');
      expect(res.clusters[0].tabs).toEqual([rsc1, rsc2]);
      expect(res.ungroupedTabs).toEqual([outlier]);
    });

    it('disbands the cluster when pruning leaves fewer than minimumGroupSize tabs', () => {
      const rsc1: Tab = { title: 'React Server Components Guide', url: 'https://react.dev/a' };
      const rsc2: Tab = { title: 'React Server Components Patterns', url: 'https://react.dev/b' };
      const outlier: Tab = { title: 'Sourdough Starter Basics', url: 'https://cooking.example.com/x' };
      const items = [
        { tab: rsc1, embedding: makeVector(0) },
        { tab: rsc2, embedding: makeVector(5) },
        { tab: outlier, embedding: makeVector(10) },
      ];

      const res = clusterTabs(items, { minimumGroupSize: 3 });
      expect(res.clusters).toHaveLength(0);
      expect(res.ungroupedTabs).toEqual([outlier, rsc1, rsc2]);
    });

    it('keeps a single-domain tab that shares a phrase with tabs on other domains', () => {
      const rsc1: Tab = { title: 'React Server Components Guide', url: 'https://react.dev/a' };
      const rsc2: Tab = { title: 'React Server Components Patterns', url: 'https://react.dev/b' };
      const next: Tab = { title: 'React Server Components in Next.js', url: 'https://nextjs.org/docs/rsc' };
      const items = [
        { tab: rsc1, embedding: makeVector(0) },
        { tab: rsc2, embedding: makeVector(5) },
        { tab: next, embedding: makeVector(10) },
      ];

      const res = clusterTabs(items);
      expect(res.clusters).toHaveLength(1);
      expect(res.clusters[0].tabs).toEqual([rsc1, rsc2, next]);
      expect(res.ungroupedTabs).toEqual([]);
    });

    const rustTokioTabs: Tab[] = [
      { title: 'Rust Ownership Borrowing Guide', url: 'https://doc.rust-lang.org/a' },
      { title: 'Rust Ownership Lifetimes Guide', url: 'https://doc.rust-lang.org/b' },
      { title: 'Tokio Async Runtime Tutorial', url: 'https://tokio.rs/a' },
      { title: 'Tokio Async Tasks Tutorial', url: 'https://tokio.rs/b' },
    ];

    it('partitions a loosely coherent multi-domain cluster with no cross-domain phrase by domain', () => {
      // 0, 5, 35, 40 deg: complete linkage merges all four (min sim cos 40 =
      // 0.77), but min pairwise < 0.85 and no phrase spans both domains.
      const angles = [0, 5, 35, 40];
      const res = clusterTabs(rustTokioTabs.map((tab, i) => ({ tab, embedding: makeVector(angles[i]) })));

      expect(res.clusters.map((c) => c.name)).toEqual(['Rust Ownership', 'Tokio Async']);
      expect(res.clusters.map((c) => c.tabs)).toEqual([rustTokioTabs.slice(0, 2), rustTokioTabs.slice(2, 4)]);
      expect(res.ungroupedTabs).toEqual([]);
    });

    it('does not partition a multi-domain cluster whose minimum pairwise similarity is >= 0.85', () => {
      // 0, 3, 6, 9 deg: min sim = cos 9 = 0.99.
      const angles = [0, 3, 6, 9];
      const res = clusterTabs(rustTokioTabs.map((tab, i) => ({ tab, embedding: makeVector(angles[i]) })));

      expect(res.clusters).toHaveLength(1);
      expect(res.clusters[0].tabs).toEqual(rustTokioTabs);
    });
  });
});
