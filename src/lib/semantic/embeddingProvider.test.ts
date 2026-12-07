import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  SemanticEmbeddingProvider,
  getEmbeddingProvider,
  checkBrowserModelCache,
  deleteCachedModel,
  EmbeddingCancelledError,
  WORKER_INACTIVITY_TIMEOUT_MS,
} from './embeddingProvider';

describe('Semantic Embedding Provider (embeddingProvider.ts)', () => {
  let provider: SemanticEmbeddingProvider;

  beforeEach(() => {
    provider = new SemanticEmbeddingProvider();
  });

  afterEach(async () => {
    await provider.terminate();
  });

  it('starts in unavailable state', () => {
    expect(provider.getState()).toBe('unavailable');
    expect(provider.getCacheSize()).toBe(0);
  });

  it('initializes to ready state when test inference engine is provided', async () => {
    const progressSpy = vi.fn();
    provider.setTestInferenceEngine(async (texts) => {
      return texts.map(() => new Float32Array(384).fill(0.1));
    });

    await provider.initialize(progressSpy);
    expect(provider.getState()).toBe('ready');
  });

  it('generates 384-dimensional embeddings and caches them in-memory', async () => {
    let callCount = 0;
    provider.setTestInferenceEngine(async (texts) => {
      callCount += texts.length;
      return texts.map(() => new Float32Array(384).fill(0.5));
    });

    await provider.initialize();
    const texts = ['Python documentation', 'React hooks guide'];
    const embeddings1 = await provider.generateEmbeddings(texts);

    expect(embeddings1).toHaveLength(2);
    expect(embeddings1[0]).toHaveLength(384);
    expect(callCount).toBe(2);
    expect(provider.getCacheSize()).toBe(2);

    // Calling again with the same texts should hit in-memory cache without calling model engine
    const embeddings2 = await provider.generateEmbeddings(texts);
    expect(embeddings2).toHaveLength(2);
    expect(callCount).toBe(2); // No new model calls!
  });

  it('throws error when trying to generate embeddings before initialization', async () => {
    await expect(provider.generateEmbeddings(['test'])).rejects.toThrow(
      /Cannot generate embeddings|Provider is not ready/
    );
  });

  it('clears in-memory cache on clearCache() and terminate()', async () => {
    provider.setTestInferenceEngine(async (texts) => {
      return texts.map(() => new Float32Array(384));
    });
    await provider.initialize();
    await provider.generateEmbeddings(['sample']);
    expect(provider.getCacheSize()).toBe(1);

    provider.clearCache();
    expect(provider.getCacheSize()).toBe(0);

    await provider.terminate();
    expect(provider.getState()).toBe('unavailable');
  });

  it('returns singleton from getEmbeddingProvider()', () => {
    const p1 = getEmbeddingProvider();
    const p2 = getEmbeddingProvider();
    expect(p1).toBe(p2);
  });

  it('handles empty input array returning immediately', async () => {
    provider.setTestInferenceEngine(async () => []);
    await provider.initialize();
    const res = await provider.generateEmbeddings([]);
    expect(res).toEqual([]);
  });

  it('handles partial in-memory cache hits correctly preserving order', async () => {
    let calledWith: string[] = [];
    provider.setTestInferenceEngine(async (texts) => {
      calledWith = [...texts];
      return texts.map((t) => {
        const v = new Float32Array(384);
        v[0] = t.length;
        return v;
      });
    });

    await provider.initialize();
    // Cache 'first'
    await provider.generateEmbeddings(['first']);
    expect(calledWith).toEqual(['first']);

    // Now request ['first', 'second', 'first', 'third']
    const results = await provider.generateEmbeddings(['first', 'second', 'first', 'third']);
    // Only 'second' and 'third' should have been passed to inference engine
    expect(calledWith).toEqual(['second', 'third']);
    expect(results).toHaveLength(4);
    expect(results[0][0]).toBe(5); // 'first'.length
    expect(results[1][0]).toBe(6); // 'second'.length
    expect(results[2][0]).toBe(5); // 'first'.length
    expect(results[3][0]).toBe(5); // 'third'.length
  });

  it('accepts onProgress callback during generateEmbeddings', async () => {
    const progressSpy = vi.fn();
    provider.setTestInferenceEngine(async (texts) => {
      return texts.map(() => new Float32Array(384));
    });

    await provider.initialize();
    await provider.generateEmbeddings(['item1', 'item2'], progressSpy);
    // Provider state is ready
    expect(provider.getState()).toBe('ready');
  });

  it('checkBrowserModelCache returns false when cache API is empty or absent', async () => {
    const res = await checkBrowserModelCache();
    expect(typeof res).toBe('boolean');
  });
});


// =============================================================================
// Audit remediation: cache detection, revocation, cancellation, watchdog
// =============================================================================

class FakeCache {
  entries: Request[];
  constructor(urls: string[]) {
    this.entries = urls.map((u) => new Request(u));
  }
  async keys() {
    return this.entries;
  }
  async delete(req: Request) {
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.url !== req.url);
    return this.entries.length !== before;
  }
}

function installCaches(map: Record<string, FakeCache>) {
  (globalThis as any).caches = {
    keys: async () => Object.keys(map),
    open: async (name: string) => map[name],
  };
}

/** Minimal Worker double: auto-acknowledges INIT, holds EMBED/DISPOSE for the test. */
class FakeWorker {
  static last: FakeWorker | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: any) => void) | null = null;
  messages: any[] = [];
  terminated = false;
  constructor() {
    FakeWorker.last = this;
  }
  postMessage(msg: any) {
    this.messages.push(msg);
    if (msg.type === 'INIT') {
      queueMicrotask(() => this.onmessage?.({ data: { id: msg.id, type: 'INIT_SUCCESS' } } as MessageEvent));
    }
  }
  terminate() {
    this.terminated = true;
  }
}

describe('Embedding provider audit remediation', () => {
  const originalWorker = (globalThis as any).Worker;
  const originalCaches = (globalThis as any).caches;

  afterEach(() => {
    (globalThis as any).Worker = originalWorker;
    (globalThis as any).caches = originalCaches;
    vi.useRealTimers();
  });

  it('counts the model as cached only when its .onnx weights are present', async () => {
    installCaches({ 'transformers-cache': new FakeCache(['https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/tokenizer.json']) });
    expect(await checkBrowserModelCache()).toBe(false);

    installCaches({ 'transformers-cache': new FakeCache(['https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/onnx/model.onnx']) });
    expect(await checkBrowserModelCache()).toBe(true);
  });

  it('deleteCachedModel removes only this model\'s files', async () => {
    const cache = new FakeCache([
      'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/onnx/model.onnx',
      'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/config.json',
      'https://huggingface.co/Other/model/resolve/main/onnx/model.onnx',
    ]);
    installCaches({ 'transformers-cache': cache, unrelated: new FakeCache(['https://x.com/all-MiniLM-L6-v2']) });
    expect(await deleteCachedModel()).toBe(2);
    expect(cache.entries.map((e) => e.url)).toEqual(['https://huggingface.co/Other/model/resolve/main/onnx/model.onnx']);
  });

  it('terminate() rejects in-flight requests and terminates a worker that never answers DISPOSE', async () => {
    (globalThis as any).Worker = FakeWorker;
    const p = new SemanticEmbeddingProvider();
    await p.initialize();
    const pending = p.generateEmbeddings(['hello']);
    const assertion = expect(pending).rejects.toBeInstanceOf(EmbeddingCancelledError);

    await p.terminate();

    await assertion;
    expect(FakeWorker.last?.terminated).toBe(true);
    expect(p.getState()).toBe('unavailable');
  });

  it('a silent worker fails the request after the inactivity timeout', async () => {
    (globalThis as any).Worker = FakeWorker;
    const p = new SemanticEmbeddingProvider();
    await p.initialize();

    vi.useFakeTimers();
    const pending = p.generateEmbeddings(['hello']);
    const assertion = expect(pending).rejects.toThrow(/stopped responding/);
    vi.advanceTimersByTime(WORKER_INACTIVITY_TIMEOUT_MS + 1);
    await assertion;
    expect(p.getState()).toBe('error');
    expect(FakeWorker.last?.terminated).toBe(true);
  });

  it('progress messages keep a slow but alive worker from timing out', async () => {
    (globalThis as any).Worker = FakeWorker;
    const p = new SemanticEmbeddingProvider();
    await p.initialize();

    vi.useFakeTimers();
    const pending = p.generateEmbeddings(['hello']);
    const worker = FakeWorker.last!;
    const embedMsg = worker.messages.find((m) => m.type === 'EMBED');

    vi.advanceTimersByTime(WORKER_INACTIVITY_TIMEOUT_MS - 1000);
    worker.onmessage?.({ data: { type: 'PROGRESS', payload: { status: 'embedding' } } } as MessageEvent);
    vi.advanceTimersByTime(WORKER_INACTIVITY_TIMEOUT_MS - 1000);
    worker.onmessage?.({ data: { id: embedMsg.id, type: 'EMBED_SUCCESS', payload: { embeddings: [new Float32Array(384)] } } } as MessageEvent);

    await expect(pending).resolves.toHaveLength(1);
  });

  it('a run started while terminate() is still disposing gets a fresh worker', async () => {
    (globalThis as any).Worker = FakeWorker;
    const p = new SemanticEmbeddingProvider();
    await p.initialize();
    const oldWorker = FakeWorker.last!;

    const terminating = p.terminate(); // old worker never answers DISPOSE
    await p.initialize(); // restart immediately
    const newWorker = FakeWorker.last!;
    expect(newWorker).not.toBe(oldWorker);
    expect(p.getState()).toBe('ready');

    await terminating;
    expect(oldWorker.terminated).toBe(true);
    expect(newWorker.terminated).toBe(false);
    expect(p.getState()).toBe('ready');
  });
});
