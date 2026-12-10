import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { normalizeTab } from '@/lib/semantic/normalization';
import { clusterTabs, detectWritingSystem } from '@/lib/semantic/clustering';
import { MODEL_DTYPE, GRANULARITY_LEVELS, DEFAULT_SIMILARITY_THRESHOLD } from '@/lib/semantic/constants';
import { REFERENCE_MEAN_LATIN, REFERENCE_MEAN_ARABIC } from '@/lib/semantic/referenceVectors';
import { l2Normalize } from '@/lib/semantic/similarity';
import type { ClusteringResult } from '@/lib/semantic/types';
import type { Tab } from '@/lib/storage';
import { getOrComputeRealEmbeddings } from './embeddings';
import { proposeTabMoves, SORT_MIN_SCORE } from '@/lib/semantic/tabSorting';
import { MeaningIndex, meaningQueryPrompt, MEANING_SEARCH_MIN_SCORE } from '@/lib/semantic/meaningSearch';

/**
 * Measures Intelligent Grouping on an invented, labelled library
 * (tests/eval/fixtures/labelled_library.json): 16 topics, noise tabs that fit
 * no topic, and titles in Persian, Spanish and German. No real user's data.
 *
 * Runs only via `npm run eval`, with the extension's own model in Node.
 */

interface LabelledTab {
  title: string;
  url: string;
  topic: string | null;
  lang: string;
}

const NOISE = '-';

interface Scores {
  topics: number;
  precision: number;
  coverage: number;
  completeness: number;
  noisePlaced: number;
  suggested: number;
  suggestionAccuracy: number;
}

/**
 * - precision: share of placed tabs whose label is their topic's majority label
 *   (noise placed anywhere counts as wrong);
 * - coverage: share of labelled tabs placed in a topic;
 * - completeness: per label, the share of its tabs in its biggest topic (mean);
 * - noisePlaced: share of noise tabs placed in a topic;
 * - suggestionAccuracy: share of "Needs a look" suggestions naming a topic
 *   whose majority label is the tab's own label.
 */
export function scoreResult(tabs: LabelledTab[], result: ClusteringResult): Scores {
  const labelOf = new Map<string, string>();
  for (const t of tabs) labelOf.set(`${t.url}\u0000${t.title}`, t.topic ?? NOISE);
  const label = (tab: { url: string; title: string }) => labelOf.get(`${tab.url}\u0000${tab.title}`) ?? NOISE;

  let placed = 0;
  let correct = 0;
  let placedReal = 0;
  let placedNoise = 0;
  const majority = new Map<string, string>();
  const perTopicCounts: Array<Map<string, number>> = [];
  for (const c of result.clusters) {
    const counts = new Map<string, number>();
    for (const tab of c.tabs) counts.set(label(tab), (counts.get(label(tab)) ?? 0) + 1);
    perTopicCounts.push(counts);
    const [top] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    majority.set(c.id, top);
    for (const tab of c.tabs) {
      placed++;
      const l = label(tab);
      if (l === NOISE) placedNoise++;
      else {
        placedReal++;
        if (l === top) correct++;
      }
    }
  }

  const labels = [...new Set(tabs.map((t) => t.topic).filter((t): t is string => !!t))];
  const completeness =
    labels.reduce((sum, l) => {
      const total = tabs.filter((t) => t.topic === l).length;
      const best = Math.max(0, ...perTopicCounts.map((c) => c.get(l) ?? 0));
      return sum + best / total;
    }, 0) / labels.length;

  const suggestions = result.suggestions ?? [];
  const goodSuggestions = suggestions.filter((s) => label(s) !== NOISE && majority.get(s.clusterId) === label(s)).length;

  const realTotal = tabs.filter((t) => t.topic).length;
  const noiseTotal = tabs.length - realTotal;
  return {
    topics: result.clusters.length,
    precision: placed ? correct / placed : 0,
    coverage: placedReal / realTotal,
    completeness,
    noisePlaced: noiseTotal ? placedNoise / noiseTotal : 0,
    suggested: suggestions.length,
    suggestionAccuracy: suggestions.length ? goodSuggestions / suggestions.length : 1,
  };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/**
 * Words a good name for each labelled topic contains (whole words, any case).
 * Written for this sample library; a name made of a site name ("Google",
 * "Typescriptlang") matches none of them.
 */
const NAME_WORDS: Record<string, string[]> = {
  python: ['python', 'programming'],
  cooking: ['recipe', 'recipes', 'cooking', 'food', 'baking', 'bread', 'vegetarian', 'pasta', 'curry'],
  japan_trip: ['japan', 'tokyo', 'kyoto', 'travel', 'japanese'],
  investing: ['investing', 'fund', 'funds', 'finance', 'money', 'stock', 'saving', 'budget'],
  running: ['running', 'marathon', 'fitness', 'training', 'run'],
  ml_papers: ['language models', 'machine learning', 'ai', 'artificial intelligence', 'research papers', 'deep learning', 'neural'],
  renovation: ['home improvement', 'diy', 'floor', 'flooring', 'renovation', 'tile', 'paint', 'bathroom'],
  gardening: ['garden', 'gardening', 'plants', 'vegetable', 'grow', 'house plants'],
  piano: ['piano', 'music'],
  photography: ['photography', 'photo', 'camera', 'cameras', 'lens', 'lenses'],
  frontend: ['css', 'react', 'typescript', 'javascript', 'frontend', 'web development', 'html'],
  kubernetes: ['kubernetes', 'devops', 'docker'],
  astronomy: ['astronomy', 'space', 'telescope', 'stars', 'star'],
  boardgames: ['board game', 'board games', 'games'],
  career: ['interview', 'interviews', 'career', 'job', 'resume', 'resumes'],
  spanish: ['spanish', 'language learning'],
};

/** Share of topics (by majority label, noise excluded) with a fitting name. */
export function scoreNames(tabs: LabelledTab[], result: ClusteringResult): { score: number; misses: string[] } {
  const labelOf = new Map<string, string>();
  for (const t of tabs) labelOf.set(`${t.url}\u0000${t.title}`, t.topic ?? NOISE);
  let judged = 0;
  const misses: string[] = [];
  for (const c of result.clusters) {
    const counts = new Map<string, number>();
    for (const tab of c.tabs) {
      const l = labelOf.get(`${tab.url}\u0000${tab.title}`) ?? NOISE;
      counts.set(l, (counts.get(l) ?? 0) + 1);
    }
    const [majority] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (majority === NOISE) continue;
    judged++;
    const name = ` ${c.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
    if (!NAME_WORDS[majority].some((w) => name.includes(` ${w} `))) misses.push(`${c.name} (${majority})`);
  }
  return { score: judged ? 1 - misses.length / judged : 1, misses };
}

describe('Labelled sample library evaluation', () => {
  it('groups the sample library into topics with high precision', async () => {
    const lib = JSON.parse(fs.readFileSync(path.resolve('tests/eval/fixtures/labelled_library.json'), 'utf-8'));
    const tabs: LabelledTab[] = lib.groups.flatMap((g: { tabs: LabelledTab[] }) => g.tabs);
    const metas = tabs.map((t) => normalizeTab({ title: t.title, url: t.url }));
    const embeddings = await getOrComputeRealEmbeddings(
      metas.map((m) => m.semanticPrompt),
      path.resolve(`.cache/labelled_embeddings.${MODEL_DTYPE}.json`)
    );
    const items = tabs.map((t, i) => ({ tab: { title: t.title, url: t.url } as Tab, embedding: embeddings[i] }));

    // 1. The shipped reference vectors still match this model.
    for (const [system, shipped] of [
      ['latin', REFERENCE_MEAN_LATIN],
      ['arabic', REFERENCE_MEAN_ARABIC],
    ] as const) {
      const members = items.filter(
        (_, i) => !metas[i].isLowInformation && detectWritingSystem(metas[i].cleanTitle || tabs[i].title) === system
      );
      const mean = new Array(384).fill(0);
      for (const m of members) {
        const v = l2Normalize(m.embedding);
        for (let d = 0; d < 384; d++) mean[d] += v[d] / members.length;
      }
      const maxDiff = Math.max(...mean.map((x, d) => Math.abs(x - shipped[d])));
      if (maxDiff > 2e-3) {
        console.log(`[Eval] ${system} reference vector is stale (max diff ${maxDiff}). New values:\n${JSON.stringify(mean.map((x) => +x.toFixed(5)))}`);
      }
      expect(maxDiff, `${system} reference vector matches the model`).toBeLessThan(2e-3);
    }

    // 2. Scores at each granularity.
    console.log('\nLevel     | Topics | Precision | Coverage | Completeness | Noise placed | Suggested | Suggestion accuracy');
    const report: Record<string, Scores> = {};
    let nameScore = 0;
    for (const level of GRANULARITY_LEVELS) {
      const start = Date.now();
      const result = clusterTabs(items, { similarityThreshold: level.threshold });
      const s = scoreResult(tabs, result);
      report[level.id] = s;
      console.log(
        `${level.label.padEnd(9)} | ${String(s.topics).padEnd(6)} | ${pct(s.precision).padEnd(9)} | ${pct(s.coverage).padEnd(8)} | ${pct(s.completeness).padEnd(12)} | ${pct(s.noisePlaced).padEnd(12)} | ${String(s.suggested).padEnd(9)} | ${pct(s.suggestionAccuracy)} (${Date.now() - start} ms)`
      );
      if (level.threshold === DEFAULT_SIMILARITY_THRESHOLD) {
        console.log('\nBalanced topics:');
        for (const c of result.clusters) console.log(`  - [${c.tabs.length}] ${c.name}`);
        const names = scoreNames(tabs, result);
        nameScore = names.score;
        console.log(`\nFitting names: ${pct(names.score)}; misses: ${names.misses.join(', ') || 'none'}`);
      }
    }

    // 3. A small selection about one or two topics still groups.
    const small: Record<string, string> = {};
    for (const selection of [['python'], ['japan_trip'], ['piano', 'gardening']]) {
      const picked = items.filter((_, i) => selection.includes(tabs[i].topic ?? ''));
      const r = clusterTabs(picked);
      const placed = r.clusters.reduce((n, c) => n + c.tabs.length, 0);
      small[selection.join('+')] = `${r.clusters.length} topics, ${pct(placed / picked.length)} placed`;
      expect(r.clusters.length, `${selection.join('+')} forms at least one topic per label`).toBeGreaterThanOrEqual(selection.length);
      expect(placed / picked.length).toBeGreaterThanOrEqual(0.5);
    }
    console.log('\nSmall selections:', small);

    const outDir = path.resolve('eval_results');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'labelled_library.json'), JSON.stringify({ report, nameScore, small }, null, 2));

    // Quality bars at the default (Balanced) level.
    const balanced = report.balanced;
    expect(balanced.precision).toBeGreaterThanOrEqual(0.85);
    expect(balanced.coverage).toBeGreaterThanOrEqual(0.65);
    expect(balanced.noisePlaced).toBeLessThanOrEqual(0.25);
    expect(balanced.suggestionAccuracy).toBeGreaterThanOrEqual(0.7);
    expect(nameScore, 'share of topics with a fitting name').toBeGreaterThanOrEqual(0.85);
  }, 600_000);

  it('sorts new tabs into topic collections, and nothing into mixed ones', async () => {
    const lib = JSON.parse(fs.readFileSync(path.resolve('tests/eval/fixtures/labelled_library.json'), 'utf-8'));
    const tabs: LabelledTab[] = lib.groups.flatMap((g: { tabs: LabelledTab[] }) => g.tabs);
    const embeddings = await getOrComputeRealEmbeddings(
      tabs.map((t) => normalizeTab(t).semanticPrompt),
      path.resolve(`.cache/labelled_embeddings.${MODEL_DTYPE}.json`)
    );
    const byTab = new Map(tabs.map((t, i) => [t, embeddings[i]]));
    const topics = [...new Set(tabs.map((t) => t.topic).filter((t): t is string => !!t))];

    // An organised library: 70% of each topic in its own collection. The other
    // 30%, and every tab that fits no topic, were just saved in one window.
    let seed = 7;
    const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    let precision = 0;
    let recall = 0;
    let noiseMoved = 0;
    const runs = 5;
    for (let run = 0; run < runs; run++) {
      const destinations = topics.map((topic, k) => {
        const members = tabs.filter((t) => t.topic === topic).sort(() => random() - 0.5);
        const kept = members.slice(0, Math.ceil(members.length * 0.7));
        return { group: { id: 100 + k, name: topic, date: '', tabs: kept }, embeddings: kept.map((t) => byTab.get(t)!) };
      });
      const kept = new Set(destinations.flatMap((d) => d.group.tabs));
      const fresh = tabs.filter((t) => !kept.has(t));
      const source = { group: { id: 1, name: 'Window Group', date: '', tabs: fresh }, embeddings: fresh.map((t) => byTab.get(t)!) };

      const { moves } = proposeTabMoves([source], destinations);
      const topicOf = (id: number) => destinations.find((d) => d.group.id === id)!.group.name;
      const right = moves.filter((m) => (m.tab as LabelledTab).topic === topicOf(m.toGroupId)).length;
      precision += moves.length ? right / moves.length : 1;
      recall += right / fresh.filter((t) => t.topic).length;
      noiseMoved += moves.filter((m) => !(m.tab as LabelledTab).topic).length / fresh.filter((t) => !t.topic).length;
    }
    precision /= runs;
    recall /= runs;
    noiseMoved /= runs;

    // The sample's own windows mix topics: nothing should be sorted into them.
    const windows = lib.groups
      .map((g: { name: string; tabs: LabelledTab[] }, k: number) => ({
        group: { id: k + 1, name: g.name, date: '', tabs: g.tabs },
        embeddings: g.tabs.map((t) => byTab.get(t)!),
      }))
      .filter((w: { group: { tabs: unknown[] } }) => w.group.tabs.length > 0);
    const mixed = proposeTabMoves([windows[0]], windows.slice(1)).moves.length / windows[0].group.tabs.length;

    console.log(
      `\nSorting new tabs (min score ${SORT_MIN_SCORE}): precision ${pct(precision)}, recall ${pct(recall)}, ` +
        `noise moved ${pct(noiseMoved)}, moved into mixed windows ${pct(mixed)}`
    );
    expect(precision).toBeGreaterThanOrEqual(0.9);
    expect(recall).toBeGreaterThanOrEqual(0.5);
    expect(noiseMoved).toBeLessThanOrEqual(0.05);
    expect(mixed).toBeLessThanOrEqual(0.05);
  }, 600_000);

  it('finds tabs by meaning, mostly relevant ones', async () => {
    const lib = JSON.parse(fs.readFileSync(path.resolve('tests/eval/fixtures/labelled_library.json'), 'utf-8'));
    const tabs: LabelledTab[] = lib.groups.flatMap((g: { tabs: LabelledTab[] }) => g.tabs);
    const prompts = tabs.map((t) => normalizeTab(t).semanticPrompt);
    const embeddings = await getOrComputeRealEmbeddings(prompts, path.resolve(`.cache/labelled_embeddings.${MODEL_DTYPE}.json`));
    // Two plain-language queries per topic, mostly without the tabs' own words.
    const queries: Array<[string, string]> = [
      ['python programming', 'python'], ['pandas dataframe', 'python'],
      ['recipes for dinner', 'cooking'], ['baking bread', 'cooking'],
      ['trip to japan', 'japan_trip'], ['travel itinerary asia', 'japan_trip'],
      ['saving for retirement', 'investing'], ['index funds', 'investing'],
      ['marathon training', 'running'], ['jogging', 'running'],
      ['transformer papers', 'ml_papers'], ['deep learning research', 'ml_papers'],
      ['bathroom renovation', 'renovation'], ['fix my house', 'renovation'],
      ['growing vegetables', 'gardening'], ['plants', 'gardening'],
      ['learn piano', 'piano'], ['classical music sheet', 'piano'],
      ['camera lens', 'photography'], ['taking better photos', 'photography'],
      ['css layout', 'frontend'], ['react hooks', 'frontend'],
      ['kubernetes', 'kubernetes'], ['container orchestration', 'kubernetes'],
      ['stargazing', 'astronomy'], ['planets and galaxies', 'astronomy'],
      ['board games', 'boardgames'], ['family game night', 'boardgames'],
      ['job interview', 'career'], ['resume tips', 'career'],
      ['learn spanish', 'spanish'], ['spanish grammar', 'spanish'],
    ];
    const queryEmbeddings = await getOrComputeRealEmbeddings(
      queries.map(([q]) => meaningQueryPrompt(q)),
      path.resolve(`.cache/labelled_queries.${MODEL_DTYPE}.json`)
    );
    const index = new MeaningIndex(tabs.map((t, i) => ({ key: prompts[i], text: t.title, embedding: embeddings[i] })));
    const topicOf = new Map(tabs.map((t, i) => [prompts[i], t.topic]));

    let precision = 0;
    let recall = 0;
    queries.forEach(([query, topic], j) => {
      const hits = [...index.search(queryEmbeddings[j], query).keys()];
      const relevant = tabs.filter((t) => t.topic === topic).length;
      const good = hits.filter((k) => topicOf.get(k) === topic).length;
      precision += hits.length ? good / hits.length : 1;
      recall += good / relevant;
    });
    precision /= queries.length;
    recall /= queries.length;
    console.log(`Search by meaning (min score ${MEANING_SEARCH_MIN_SCORE}): ${pct(precision)} relevant, ${pct(recall)} of relevant tabs found`);
    expect(precision).toBeGreaterThanOrEqual(0.8);
    expect(recall).toBeGreaterThanOrEqual(0.4);
  }, 600_000);
});
