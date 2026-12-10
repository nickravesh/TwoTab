import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { pipeline, env } from '@huggingface/transformers';
import { normalizeTab, hashString } from '@/lib/semantic/normalization';
import { clusterTabs } from '@/lib/semantic/clustering';
import { MODEL_ID, MODEL_DTYPE } from '@/lib/semantic/constants';
import type { Tab } from '@/lib/storage';

// Configure offline model loading
env.allowLocalModels = false;

interface CachedEmbedding {
  prompt: string;
  vector: number[];
}

export async function getOrComputeRealEmbeddings(
  prompts: string[],
  cacheFilePath: string,
  onProgress?: (done: number, total: number) => void
): Promise<Float32Array[]> {
  const cacheDir = path.dirname(cacheFilePath);
  if (!fs.existsSync(cacheDir)) {
    fs.mkdirSync(cacheDir, { recursive: true });
  }

  let cache: Record<string, CachedEmbedding> = {};
  if (fs.existsSync(cacheFilePath)) {
    try {
      cache = JSON.parse(fs.readFileSync(cacheFilePath, 'utf-8'));
    } catch {
      cache = {};
    }
  }

  const hashes = prompts.map((p) => hashString(p));
  const missingIndices: number[] = [];

  for (let i = 0; i < prompts.length; i++) {
    const h = hashes[i];
    if (!cache[h] || !cache[h].vector || cache[h].vector.length !== 384) {
      missingIndices.push(i);
    }
  }

  if (missingIndices.length > 0) {
    console.log(`[Eval] Need to compute embeddings for ${missingIndices.length} prompts (${prompts.length - missingIndices.length} cached)...`);
    // The same model and weights as the extension.
    const extractor = await pipeline('feature-extraction', MODEL_ID, {
      dtype: MODEL_DTYPE,
    });

    let doneCount = prompts.length - missingIndices.length;
    for (let m = 0; m < missingIndices.length; m++) {
      const idx = missingIndices[m];
      const p = prompts[idx];
      const h = hashes[idx];

      const output = await extractor(p, { pooling: 'mean', normalize: true });
      const flat = Array.from(output.data.slice(0, 384)) as number[];
      cache[h] = { prompt: p, vector: flat };

      if (output && typeof (output as any).dispose === 'function') {
        (output as any).dispose();
      }

      doneCount++;
      if (m % 100 === 0 || m === missingIndices.length - 1) {
        onProgress?.(doneCount, prompts.length);
        console.log(`[Eval] Progress: ${doneCount} / ${prompts.length} (${Math.round((doneCount / prompts.length) * 100)}%)`);
      }
    }

    fs.writeFileSync(cacheFilePath, JSON.stringify(cache));
    console.log(`[Eval] Saved updated embeddings cache to ${cacheFilePath}`);
  } else {
    console.log(`[Eval] All ${prompts.length} embeddings loaded from cache.`);
  }

  return hashes.map((h) => new Float32Array(cache[h].vector));
}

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
 * The quality assertions below are tuned to the maintainer's own export:
 * on another library, treat failures as signals to inspect, not as bugs.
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
    const clusteringResult = clusterTabs(items, {
      similarityThreshold: 0.70,
      minimumGroupSize: 2,
    });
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

    // Quality assertions
    expect(clusteringResult.clusters.length).toBeGreaterThan(0);

    // 1. Defragmentation assertion: Hermes Agent is consolidated into a single group >= 10 tabs
    const hermesGroups = clusteringResult.clusters.filter((c) => c.name.toLowerCase() === 'hermes agent');
    expect(hermesGroups).toHaveLength(1);
    expect(hermesGroups[0].tabs.length).toBeGreaterThanOrEqual(10);

    // 2. Multi-domain grab-bag rejection: Ctb cluster disbanded
    const ctbGroup = clusteringResult.clusters.find((c) => c.name.toLowerCase() === 'ctb');
    expect(ctbGroup).toBeUndefined();

    // 3. Generic page-type quarantine: Pricing cluster disbanded
    const pricingGroup = clusteringResult.clusters.find((c) => c.name.toLowerCase() === 'pricing');
    expect(pricingGroup).toBeUndefined();

    // 4. Canonical naming, checked only when the export contains these groups.
    const annasGroup = clusteringResult.clusters.find((c) => c.name.toLowerCase().includes('anna'));
    if (annasGroup) {
      expect(annasGroup.name).toBe("Anna's Archive");
    }
    const appleGroup = clusteringResult.clusters.find((c) => c.name.toLowerCase().includes('apple id'));
    if (appleGroup) {
      expect(appleGroup.name).not.toBe('Apple ID Without');
      expect(appleGroup.name).toBe('Apple ID');
    }
  }, 180000);
});
