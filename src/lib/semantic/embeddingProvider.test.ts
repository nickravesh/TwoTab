import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  SemanticEmbeddingProvider,
  getEmbeddingProvider,
  checkBrowserModelCache,
  deleteCachedModel,
  deleteLegacyModelWeights,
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
    // Distinct lengths so every position is identifiable: x=1, yy=2, zzz=3.
    await provider.generateEmbeddings(['x']);
    expect(calledWith).toEqual(['x']);

    const results = await provider.generateEmbeddings(['x', 'yy', 'x', 'zzz']);
    // Only the uncached texts reach the inference engine, in order.
    expect(calledWith).toEqual(['yy', 'zzz']);
    expect(results.map((v) => v[0])).toEqual([1, 2, 1, 3]);
    // The repeated cached text returns the very same vector.
    expect(results[2]).toBe(results[0]);
  });

  it('checkBrowserModelCache returns false when the Cache API is absent', async () => {
    vi.stubGlobal('caches', undefined);
    await expect(checkBrowserModelCache()).resolves.toBe(false);
  });

  it('checkBrowserModelCache returns false when the Cache API throws', async () => {
    vi.stubGlobal('caches', {
      keys: () => Promise.reject(new Error('SecurityError')),
      open: () => Promise.reject(new Error('unreachable')),
    });
    await expect(checkBrowserModelCache()).resolves.toBe(false);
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
  vi.stubGlobal('caches', {
    keys: async () => Object.keys(map),
    open: async (name: string) => map[name],
  });
}

/**
 * Minimal Worker double. By default it acknowledges INIT; set `initReply`
 * to make INIT fail or stay silent. EMBED/DISPOSE are held for the test.
 */
class FakeWorker {
  static last: FakeWorker | null = null;
  static created = 0;
  static initReply: 'success' | 'error' | 'silent' = 'success';
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: any) => void) | null = null;
  messages: any[] = [];
  terminated = false;
  constructor() {
    FakeWorker.last = this;
    FakeWorker.created++;
  }
  postMessage(msg: any) {
    this.messages.push(msg);
    if (msg.type === 'INIT' && FakeWorker.initReply !== 'silent') {
      const data =
        FakeWorker.initReply === 'success'
          ? { id: msg.id, type: 'INIT_SUCCESS' }
          : { id: msg.id, type: 'ERROR', error: 'model download failed' };
      queueMicrotask(() => this.onmessage?.({ data } as MessageEvent));
    }
  }
  /** Simulates a reply from the worker thread. */
  reply(data: Record<string, unknown>) {
    this.onmessage?.({ data } as MessageEvent);
  }
  terminate() {
    this.terminated = true;
  }
}

describe('Embedding provider audit remediation', () => {
  beforeEach(() => {
    FakeWorker.last = null;
    FakeWorker.created = 0;
    FakeWorker.initReply = 'success';
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('caches', undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('fails to initialize, instead of returning empty vectors, when Web Workers are unavailable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('Worker', undefined);
    const p = new SemanticEmbeddingProvider();

    await expect(p.initialize()).rejects.toThrow('Web Workers are not available');
    expect(p.getState()).toBe('error');
    await expect(p.generateEmbeddings(['hello'])).rejects.toThrow('Provider is not ready');
  });

  it('counts the model as cached only when the quantised weights it uses are present', async () => {
    const base = 'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/';
    installCaches({ 'transformers-cache': new FakeCache([`${base}tokenizer.json`]) });
    expect(await checkBrowserModelCache()).toBe(false);

    // The fp32 weights of earlier versions do not count: using the model
    // would download new weights, so consent must be asked again.
    installCaches({ 'transformers-cache': new FakeCache([`${base}onnx/model.onnx`]) });
    expect(await checkBrowserModelCache()).toBe(false);

    installCaches({ 'transformers-cache': new FakeCache([`${base}onnx/model_quantized.onnx`]) });
    expect(await checkBrowserModelCache()).toBe(true);
  });

  it('deleteLegacyModelWeights removes only the old fp32 weights of this model', async () => {
    const base = 'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/';
    const cache = new FakeCache([
      `${base}onnx/model.onnx`,
      `${base}onnx/model_quantized.onnx`,
      `${base}config.json`,
      'https://huggingface.co/Other/model/resolve/main/onnx/model.onnx',
    ]);
    installCaches({ 'transformers-cache': cache });

    expect(await deleteLegacyModelWeights()).toBe(1);
    expect(cache.entries.map((e) => e.url)).toEqual([
      `${base}onnx/model_quantized.onnx`,
      `${base}config.json`,
      'https://huggingface.co/Other/model/resolve/main/onnx/model.onnx',
    ]);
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

  it('sends INIT with the extension ort/ base URL and resolves to ready', async () => {
    vi.stubGlobal('chrome', { runtime: { getURL: (path: string) => `chrome-extension://abc/${path}` } });
    const p = new SemanticEmbeddingProvider();
    await p.initialize();

    expect(FakeWorker.last?.messages).toEqual([
      { id: 1, type: 'INIT', payload: { wasmBaseUrl: 'chrome-extension://abc/ort/' } },
    ]);
    expect(p.getState()).toBe('ready');
  });

  it('forwards worker PROGRESS messages to the onProgress callback of generateEmbeddings', async () => {
    const p = new SemanticEmbeddingProvider();
    await p.initialize();
    const worker = FakeWorker.last!;
    const progressSpy = vi.fn();

    const pending = p.generateEmbeddings(['alpha', 'beta'], progressSpy);
    const embedMsg = worker.messages.find((m) => m.type === 'EMBED');
    expect(embedMsg.payload).toEqual({ texts: ['alpha', 'beta'] });

    const progress = { status: 'embedding', loaded: 1, total: 2, progress: 50 };
    worker.reply({ type: 'PROGRESS', payload: progress });
    expect(progressSpy).toHaveBeenCalledTimes(1);
    expect(progressSpy).toHaveBeenCalledWith(progress);

    const vectors = [new Float32Array(384).fill(0.1), new Float32Array(384).fill(0.2)];
    worker.reply({ id: embedMsg.id, type: 'EMBED_SUCCESS', payload: { embeddings: vectors } });
    await expect(pending).resolves.toEqual(vectors);
  });

  it('rejects the pending request when the worker replies with ERROR', async () => {
    const p = new SemanticEmbeddingProvider();
    await p.initialize();
    const worker = FakeWorker.last!;

    const pending = p.generateEmbeddings(['hello']);
    const embedMsg = worker.messages.find((m) => m.type === 'EMBED');
    worker.reply({ id: embedMsg.id, type: 'ERROR', error: 'inference exploded' });

    await expect(pending).rejects.toThrow('inference exploded');
    // A failed request does not poison the cache.
    expect(p.getCacheSize()).toBe(0);
  });

  it('sets the state to error and rejects pending requests when the worker throws (onerror)', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const p = new SemanticEmbeddingProvider();
    await p.initialize();
    const worker = FakeWorker.last!;

    const pending = p.generateEmbeddings(['hello']);
    worker.onerror?.({ message: 'WASM trap' });

    await expect(pending).rejects.toThrow('WASM trap');
    expect(p.getState()).toBe('error');
    expect(consoleError).toHaveBeenCalled();
  });

  it('resets after an INIT failure so a retry can succeed', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    FakeWorker.initReply = 'error';
    const p = new SemanticEmbeddingProvider();

    await expect(p.initialize()).rejects.toThrow('model download failed');
    expect(p.getState()).toBe('error');
    expect(consoleError).toHaveBeenCalled();

    FakeWorker.initReply = 'success';
    await expect(p.initialize()).resolves.toBeUndefined();
    expect(p.getState()).toBe('ready');
    // The retry reused the same worker and sent a second INIT.
    expect(FakeWorker.created).toBe(1);
    expect(FakeWorker.last?.messages.filter((m) => m.type === 'INIT')).toHaveLength(2);
  });

  it('de-duplicates concurrent initialize() calls into a single INIT message', async () => {
    FakeWorker.initReply = 'silent';
    const p = new SemanticEmbeddingProvider();

    const first = p.initialize();
    const second = p.initialize();
    // Let isModelCached() resolve and the INIT message be posted.
    await vi.waitFor(() => expect(FakeWorker.last?.messages).toHaveLength(1));

    const worker = FakeWorker.last!;
    const init = worker.messages[0];
    expect(init.type).toBe('INIT');
    worker.reply({ id: init.id, type: 'INIT_SUCCESS' });

    await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined]);
    expect(FakeWorker.created).toBe(1);
    expect(worker.messages.filter((m) => m.type === 'INIT')).toHaveLength(1);
    expect(p.getState()).toBe('ready');
  });
});
