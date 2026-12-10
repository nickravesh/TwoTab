// =============================================================================
// TwoTab Intelligent Tab Grouping — Web Worker for topic clustering
// =============================================================================
// Clustering takes about 2 s for 1,700 tabs and grows with the square of the
// tab count, so it runs here, off the page's main thread.
// Only titles, URLs and embeddings come in. It reports progress while it
// works; the result refers to tabs by their position in the input, and
// clusteringClient.ts puts the original tabs back.
// =============================================================================

import { clusterTabs } from '../lib/semantic/clustering';
import type { ClusterRequest, ClusterResponse } from '../lib/semantic/clusteringClient';
import type { Tab } from '../lib/storage';

self.onmessage = (event: MessageEvent<ClusterRequest>) => {
  const { tabs, embeddings, options } = event.data;
  try {
    const position = new Map<Tab, number>();
    const items = tabs.map((t, i) => {
      const tab: Tab = { title: t.title, url: t.url };
      position.set(tab, i);
      return { tab, embedding: embeddings[i] };
    });
    const progress = (fraction: number) => {
      const message: ClusterResponse = { kind: 'progress', fraction };
      self.postMessage(message);
    };
    const result = clusterTabs(items, options, progress);
    const response: ClusterResponse = {
      kind: 'done',
      clusters: result.clusters.map(({ tabs: members, ...rest }) => ({
        ...rest,
        tabIndices: members.map((t) => position.get(t)!),
      })),
      ungroupedIndices: result.ungroupedTabs.map((t) => position.get(t)!),
      suggestions: result.suggestions ?? [],
    };
    self.postMessage(response);
  } catch (err) {
    const response: ClusterResponse = { kind: 'error', error: err instanceof Error ? err.message : String(err) };
    self.postMessage(response);
  }
};
