// =============================================================================
// TwoTab Intelligent Tab Grouping — Clustering off the main thread
// =============================================================================
// `clusterTabsInBackground` runs `clusterTabs` in a Web Worker
// (src/workers/clustering.worker.ts) so the page stays responsive while a
// large library is grouped. The result holds the caller's own tab objects.
//
// Where no worker can run (tests, or a worker that fails to start), it
// clusters on this thread instead: same result, just without the offload.
// =============================================================================

import type { Tab } from '../storage';
import type { ClusterGroup, ClusteringOptions, ClusteringResult, TopicSuggestion } from './types';
import { clusterTabs } from './clustering';

/** Message to the worker: only what clustering reads. */
export interface ClusterRequest {
  tabs: Array<{ title: string; url: string }>;
  embeddings: Float32Array[];
  options?: ClusteringOptions;
}

/** Message from the worker: tabs are referred to by input position. */
export type ClusterResponse =
  | {
      ok: true;
      clusters: Array<Omit<ClusterGroup, 'tabs'> & { tabIndices: number[] }>;
      ungroupedIndices: number[];
      suggestions: TopicSuggestion[];
    }
  | { ok: false; error: string };

function runInWorker(items: Array<{ tab: Tab; embedding: Float32Array }>, options?: ClusteringOptions) {
  return new Promise<ClusteringResult>((resolve, reject) => {
    const worker = new Worker(new URL('../../workers/clustering.worker.ts', import.meta.url), { type: 'module' });
    const finish = () => {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    };
    worker.onmessage = (event: MessageEvent<ClusterResponse>) => {
      finish();
      const data = event.data;
      if (!data.ok) {
        reject(new Error(data.error));
        return;
      }
      resolve({
        clusters: data.clusters.map(({ tabIndices, ...rest }) => ({
          ...rest,
          tabs: tabIndices.map((i) => items[i].tab),
        })),
        ungroupedTabs: data.ungroupedIndices.map((i) => items[i].tab),
        suggestions: data.suggestions,
      });
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message || 'The clustering worker failed to start.'));
    };
    const request: ClusterRequest = {
      tabs: items.map(({ tab }) => ({ title: tab.title ?? '', url: tab.url ?? '' })),
      embeddings: items.map(({ embedding }) => embedding),
      options,
    };
    worker.postMessage(request);
  });
}

/** Groups tabs into topics without blocking the page. */
export async function clusterTabsInBackground(
  items: Array<{ tab: Tab; embedding: Float32Array }>,
  options?: ClusteringOptions
): Promise<ClusteringResult> {
  if (items.length === 0) return { clusters: [], ungroupedTabs: [], suggestions: [] };
  if (typeof Worker !== 'undefined') {
    try {
      return await runInWorker(items, options);
    } catch (err) {
      console.warn('[TwoTab AI] Clustering worker unavailable; grouping on the page instead.', err);
    }
  }
  return clusterTabs(items, options);
}
