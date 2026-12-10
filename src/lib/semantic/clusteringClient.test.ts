import { describe, it, expect, vi, afterEach } from 'vitest';
import { clusterTabsInBackground, ClusteringCancelledError, type ClusterRequest } from './clusteringClient';
import { clusterTabs } from './clustering';
import { REFERENCE_MEAN_LATIN } from './referenceVectors';
import { topicEmbedding } from '../../../tests/helpers/vectors';

const item = (title: string, topic: string | null, extra: Record<string, unknown> = {}) => ({
  tab: { title, url: `https://example.com/${encodeURIComponent(title)}`, ...extra },
  embedding: topicEmbedding(title, topic, REFERENCE_MEAN_LATIN),
});

const ITEMS = [
  item('Python asyncio guide', 'python', { favIconUrl: 'data:image/png;base64,AAAA' }),
  item('Python typing hints', 'python'),
  item('Python packaging basics', 'python'),
  item('Sourdough starter feeding', 'bread'),
  item('Bread hydration calculator', 'bread'),
  item('Bread shaping video', 'bread'),
  item('Parking permit renewal', null),
];

/**
 * Runs the real worker module on this thread, with cloning like a real worker.
 * 'fail': the worker cannot start. 'crash': clustering throws inside it.
 * 'slow': progress arrives, but the result never does.
 */
async function installFakeWorker(behaviour: 'work' | 'fail' | 'crash' | 'slow' = 'work') {
  const posted: unknown[] = [];
  vi.spyOn(self, 'postMessage').mockImplementation((message: unknown) => {
    posted.push(message);
  });
  await import('../../workers/clustering.worker');
  const handler = self.onmessage as (event: MessageEvent) => void;
  const instances: FakeWorker[] = [];

  class FakeWorker {
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror: ((event: ErrorEvent) => void) | null = null;
    terminated = false;
    requests: ClusterRequest[] = [];
    constructor() {
      instances.push(this);
    }
    postMessage(request: ClusterRequest) {
      this.requests.push(request);
      setTimeout(() => {
        if (behaviour === 'fail') {
          this.onerror?.({ message: 'Failed to load worker script' } as ErrorEvent);
          return;
        }
        posted.length = 0;
        const data = structuredClone(request);
        if (behaviour === 'crash') data.embeddings = null as never;
        handler({ data } as MessageEvent);
        const messages = behaviour === 'slow' ? posted.slice(0, 3).filter((m: any) => m.kind === 'progress') : [...posted];
        // Deliver one message per task, as a real worker would; a terminated
        // worker delivers nothing more.
        messages.forEach((message, i) =>
          setTimeout(() => {
            if (!this.terminated) this.onmessage?.({ data: structuredClone(message) } as MessageEvent);
          }, i)
        );
      }, 0);
    }
    terminate() {
      this.terminated = true;
    }
  }
  vi.stubGlobal('Worker', FakeWorker);
  return instances;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('clusterTabsInBackground', () => {
  it('groups on this thread when no worker is available, with the same result', async () => {
    expect(typeof Worker).toBe('undefined');
    expect(await clusterTabsInBackground(ITEMS)).toEqual(clusterTabs(ITEMS));
  });

  it('returns an empty result for no tabs', async () => {
    expect(await clusterTabsInBackground([])).toEqual({ clusters: [], ungroupedTabs: [], suggestions: [] });
  });

  it('groups in a worker and gives back the caller’s own tab objects', async () => {
    const workers = await installFakeWorker();
    const result = await clusterTabsInBackground(ITEMS, { similarityThreshold: 0.2 });
    const expected = clusterTabs(ITEMS, { similarityThreshold: 0.2 });

    expect(workers).toHaveLength(1);
    expect(workers[0].terminated).toBe(true);
    // Only titles and URLs are sent, not favicons or other tab data.
    expect(workers[0].requests[0].tabs[0]).toEqual({ title: ITEMS[0].tab.title, url: ITEMS[0].tab.url });
    expect(workers[0].requests[0].options).toEqual({ similarityThreshold: 0.2 });

    expect(result.clusters).toHaveLength(2);
    expect(result.clusters.map((c) => [c.id, c.name, c.color])).toEqual(expected.clusters.map((c) => [c.id, c.name, c.color]));
    for (const [i, cluster] of result.clusters.entries()) {
      cluster.tabs.forEach((tab, j) => expect(tab).toBe(expected.clusters[i].tabs[j]));
    }
    expect(result.ungroupedTabs).toHaveLength(1);
    expect(result.ungroupedTabs[0]).toBe(ITEMS[6].tab);
    expect(result.suggestions).toEqual(expected.suggestions);
  });

  it('passes progress on, ending at 100%', async () => {
    await installFakeWorker();
    const seen: number[] = [];
    await clusterTabsInBackground(ITEMS, undefined, { onProgress: (f) => seen.push(f) });
    expect(seen.length).toBeGreaterThan(1);
    expect(seen[seen.length - 1]).toBe(1);
  });

  it('stops the worker when cancelled', async () => {
    const workers = await installFakeWorker('slow');
    const controller = new AbortController();
    const run = clusterTabsInBackground(ITEMS, undefined, {
      signal: controller.signal,
      onProgress: () => controller.abort(),
    });
    await expect(run).rejects.toBeInstanceOf(ClusteringCancelledError);
    expect(workers[0].terminated).toBe(true);
  });

  it('does not start when already cancelled', async () => {
    const workers = await installFakeWorker();
    const controller = new AbortController();
    controller.abort();
    await expect(clusterTabsInBackground(ITEMS, undefined, { signal: controller.signal })).rejects.toBeInstanceOf(
      ClusteringCancelledError
    );
    expect(workers).toHaveLength(0);
  });

  it('reports a failure inside clustering instead of running it again on the page', async () => {
    const workers = await installFakeWorker('crash');
    await expect(clusterTabsInBackground(ITEMS)).rejects.toThrow();
    expect(workers[0].terminated).toBe(true);
  });

  it('falls back to this thread when the worker fails', async () => {
    const workers = await installFakeWorker('fail');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await clusterTabsInBackground(ITEMS);
    expect(workers[0].terminated).toBe(true);
    expect(warn).toHaveBeenCalled();
    expect(result).toEqual(clusterTabs(ITEMS));
  });
});
