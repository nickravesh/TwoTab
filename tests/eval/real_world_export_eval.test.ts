import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { normalizeTab } from '@/lib/semantic/normalization';
import { clusterTabs } from '@/lib/semantic/clustering';
import { MODEL_DTYPE } from '@/lib/semantic/constants';
import { getOrComputeRealEmbeddings } from './embeddings';
import type { Tab } from '@/lib/storage';

/**
 * The export to evaluate: $TWOTAB_EXPORT, or the newest twotab-export-*.json
 * in the project root (gitignored, never committed).
 */
function findExportFile(): string | null {
  const fromEnv = process.env.TWOTAB_EXPORT;
  if (fromEnv) return fs.existsSync(fromEnv) ? path.resolve(fromEnv) : null;
  const candidates = fs
    .readdirSync(process.cwd())
    .filter((f) => /^twotab-export-.*\.json$/.test(f))
    .sort();
  return candidates.length > 0 ? path.resolve(process.cwd(), candidates[candidates.length - 1]) : null;
}

/**
 * Real-data evaluation. Runs only via `npm run eval` (see vitest.config.ts).
 * The checks below are broad sanity bars; quality is measured on the labelled
 * sample library (labelled_library_eval.test.ts) and by reading the topics
 * printed here.
 */
describe('Real-World Tab Export Baseline Evaluation', () => {
  it('runs complete real-world export (1,679 tabs) through production pipeline', async (ctx) => {
    const exportPath = findExportFile();
    if (!exportPath) {
      ctx.skip();
      return;
    }
    const raw = JSON.parse(fs.readFileSync(exportPath, 'utf-8'));
    const allTabs: Tab[] = raw.tabGroups.flatMap((g: any) => g.tabs);

    console.log(`[Eval] Total tabs to group: ${allTabs.length}`);

    // Step 1: Normalization & Prompts
    const normalizedMetas = allTabs.map((t) => normalizeTab(t));
    const prompts = normalizedMetas.map((m) => m.semanticPrompt);
    const lowInfoCount = normalizedMetas.filter((m) => m.isLowInformation).length;
    console.log(`[Eval] Low-information tabs quarantined: ${lowInfoCount} (${Math.round((lowInfoCount / allTabs.length) * 100)}%)`);

    // Step 2: Embeddings
    // One cache per weights type, so fp32 and q8 vectors are never mixed.
    const cacheFile = path.resolve(process.cwd(), `.cache/real_world_embeddings_cache.${MODEL_DTYPE}.json`);
    const embeddings = await getOrComputeRealEmbeddings(prompts, cacheFile);

    // Step 3: Production Complete-Linkage Clustering & Conceptual Naming
    const items = allTabs.map((tab, idx) => ({
      tab,
      embedding: embeddings[idx],
    }));

    const startTime = Date.now();
    const clusteringResult = clusterTabs(items);
    const elapsedMs = Date.now() - startTime;

    console.log(`[Eval] Clustering completed in ${elapsedMs}ms`);

    // Calculate detailed statistics
    let totalTabsInGroups = 0;
    const groupSizes: number[] = [];
    for (const c of clusteringResult.clusters) {
      totalTabsInGroups += c.tabs.length;
      groupSizes.push(c.tabs.length);
    }

    const evalReport = {
      timestamp: new Date().toISOString(),
      totalInputTabs: allTabs.length,
      quarantinedLowInfoTabs: lowInfoCount,
      totalGeneratedGroups: clusteringResult.clusters.length,
      totalGroupedTabs: totalTabsInGroups,
      totalUngroupedTabs: clusteringResult.ungroupedTabs.length,
      averageGroupSize: clusteringResult.clusters.length > 0 ? (totalTabsInGroups / clusteringResult.clusters.length).toFixed(1) : 0,
      groupSizes: groupSizes.sort((a, b) => b - a),
      clusteringElapsedMs: elapsedMs,
      clusters: clusteringResult.clusters.map((c) => ({
        name: c.name,
        color: c.color,
        tabCount: c.tabs.length,
        metrics: c.metrics,
        tabs: c.tabs.map((t) => ({ title: t.title, url: t.url })),
      })),
      ungroupedTabsSample: clusteringResult.ungroupedTabs.slice(0, 50).map((t) => ({ title: t.title, url: t.url })),
    };

    const outDir = path.resolve(process.cwd(), 'eval_results');
    if (!fs.existsSync(outDir)) {
      fs.mkdirSync(outDir, { recursive: true });
    }
    const reportPath = path.resolve(outDir, 'optimized_grouping.json');
    fs.writeFileSync(reportPath, JSON.stringify(evalReport, null, 2));
    console.log(`[Eval] Saved full evaluation report to ${reportPath}`);

    // Load baseline report if present for side-by-side comparison
    const baselinePath = path.resolve(outDir, 'baseline_grouping.json');
    let baselineData: any = null;
    if (fs.existsSync(baselinePath)) {
      try {
        baselineData = JSON.parse(fs.readFileSync(baselinePath, 'utf-8'));
      } catch {
        // baseline not available
      }
    }

    console.log('\n======================================================');
    console.log('REAL-WORLD PIPELINE: BEFORE vs AFTER COMPARISON');
    console.log('======================================================');
    if (baselineData) {
      console.log(`Metric                     | Baseline (V2) | Optimized (V3)`);
      console.log(`---------------------------+---------------+---------------`);
      console.log(`Total Input Tabs           | ${String(baselineData.totalInputTabs).padEnd(13)} | ${String(evalReport.totalInputTabs).padEnd(13)}`);
      console.log(`Low-Info Quarantined Tabs  | ${String(baselineData.quarantinedLowInfoTabs).padEnd(13)} | ${String(evalReport.quarantinedLowInfoTabs).padEnd(13)}`);
      console.log(`Generated Groups           | ${String(baselineData.totalGeneratedGroups).padEnd(13)} | ${String(evalReport.totalGeneratedGroups).padEnd(13)}`);
      console.log(`Total Grouped Tabs         | ${String(baselineData.totalGroupedTabs).padEnd(13)} | ${String(evalReport.totalGroupedTabs).padEnd(13)}`);
      console.log(`Total Ungrouped Tabs       | ${String(baselineData.totalUngroupedTabs).padEnd(13)} | ${String(evalReport.totalUngroupedTabs).padEnd(13)}`);
      console.log(`Average Group Size         | ${String(baselineData.averageGroupSize).padEnd(13)} | ${String(evalReport.averageGroupSize).padEnd(13)}`);
      console.log(`Clustering Elapsed Time    | ${(baselineData.clusteringElapsedMs + 'ms').padEnd(13)} | ${(evalReport.clusteringElapsedMs + 'ms').padEnd(13)}`);
    } else {
      console.log(`Generated Groups:   ${evalReport.totalGeneratedGroups}`);
      console.log(`Grouped Tabs:       ${evalReport.totalGroupedTabs}`);
      console.log(`Average Group Size: ${evalReport.averageGroupSize}`);
    }

    console.log('\nTop 25 Group Names & Sizes (Optimized):');
    for (const g of evalReport.clusters.slice(0, 25)) {
      console.log(`  - [${g.tabCount} tabs] "${g.name}" (minSim: ${g.metrics?.minPairwiseSimilarity?.toFixed(2)}, meanSim: ${g.metrics?.meanPairwiseSimilarity?.toFixed(2)}, domainDiv: ${g.metrics?.domainDiversity?.toFixed(2)})`);
    }

    // Sanity checks for the topic engine. The export is the maintainer's own
    // library, so these are broad: inspect the printed topics for quality.
    expect(clusteringResult.clusters.length).toBeGreaterThan(0);
    const informative = normalizedMetas.filter((m) => !m.isLowInformation).length;
    // Most informative tabs find a topic (the old engine placed about 25%).
    expect(totalTabsInGroups / informative).toBeGreaterThanOrEqual(0.6);
    // No catch-all topic.
    const largest = Math.max(...groupSizes);
    expect(largest / allTabs.length).toBeLessThan(0.1);
    // Fast enough to re-cluster when the granularity changes.
    expect(elapsedMs).toBeLessThan(20_000);
    const suggestions = clusteringResult.suggestions ?? [];
    console.log(`[Eval] Needs a look: ${suggestions.length} suggestions`);
  }, 180000);
});
