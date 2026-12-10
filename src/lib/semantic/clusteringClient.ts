// =============================================================================
// TwoTab Intelligent Tab Grouping — Clustering off the main thread
// =============================================================================
// `clusterTabsInBackground` runs `clusterTabs` in a Web Worker
// (src/workers/clustering.worker.ts) so the page stays responsive while a
// large library is grouped. It reports progress, can be cancelled, and the
// result holds the caller's own tab objects.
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

/** Messages from the worker: progress, then the result (tabs by input position) or an error. */
export type ClusterResponse =
  | { kind: 'progress'; fraction: number }
  | {
      kind: 'done';
      clusters: Array<Omit<ClusterGroup, 'tabs'> & { tabIndices: number[] }>;
      ungroupedIndices: number[];
      suggestions: TopicSuggestion[];
    }
  | { kind: 'error'; error: string };

/** Thrown when a run is cancelled through its AbortSignal. */
export class ClusteringCancelledError extends Error {
  constructor() {
    super('Grouping was cancelled.');
    this.name = 'ClusteringCancelledError';
  }
}

export interface BackgroundClusteringHooks {
  /** Fraction of the work done, from 0 to 1. */
  onProgress?: (fraction: number) => void;
  /** Aborting stops the worker at once. */
  signal?: AbortSignal;
}

/** The worker could not run; clustering on this thread is the fallback. */
class WorkerUnavailableError extends Error {}

function runInWorker(
  items: Array<{ tab: Tab; embedding: Float32Array }>,
  options: ClusteringOptions | undefined,
  hooks: BackgroundClusteringHooks
) {
  return new Promise<ClusteringResult>((resolve, reject) => {
    const worker = new Worker(new URL('../../workers/clustering.worker.ts', import.meta.url), { type: 'module' });
    const onAbort = () => {
      finish();
      reject(new ClusteringCancelledError());
    };
    const finish = () => {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      hooks.signal?.removeEventListener('abort', onAbort);
    };
    hooks.signal?.addEventListener('abort', onAbort);
    worker.onmessage = (event: MessageEvent<ClusterResponse>) => {
      const data = event.data;
      if (data.kind === 'progress') {
        hooks.onProgress?.(data.fraction);
        return;
      }
      finish();
      if (data.kind === 'error') {
        // Clustering itself failed: running it again on the page would too.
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
      reject(new WorkerUnavailableError(event.message || 'The clustering worker failed to start.'));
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
  options?: ClusteringOptions,
  hooks: BackgroundClusteringHooks = {}
): Promise<ClusteringResult> {
  if (hooks.signal?.aborted) throw new ClusteringCancelledError();
  if (items.length === 0) return { clusters: [], ungroupedTabs: [], suggestions: [] };
  if (typeof Worker !== 'undefined') {
    try {
      return await runInWorker(items, options, hooks);
    } catch (err) {
      if (!(err instanceof WorkerUnavailableError)) throw err;
      console.warn('[TwoTab AI] Clustering worker unavailable; grouping on the page instead.', err);
    }
  }
  const result = clusterTabs(items, options, hooks.onProgress);
  if (hooks.signal?.aborted) throw new ClusteringCancelledError();
  return result;
}
