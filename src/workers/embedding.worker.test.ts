import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// The worker imports Transformers.js at module level. Replace it with a mock
// whose `env` has the shape the worker touches (flags + backends.onnx.wasm).
vi.mock('@huggingface/transformers', () => ({
  pipeline: vi.fn(),
  env: {
    allowLocalModels: true,
    useBrowserCache: false,
    useWasmCache: true,
    backends: { onnx: { wasm: {} } },
  },
}));

type WorkerMessage = { id?: number; type: string; payload?: any; error?: string };
type Handler = (event: { data: WorkerMessage }) => Promise<void>;

/** A fake model output: `values` are padded with a marker beyond 384 dims. */
function fakeOutput(fill: number, length = 400) {
  const data = new Float32Array(length).fill(fill);
  data.fill(-1, 384); // values past 384 must be sliced off
  return { data, dispose: vi.fn() };
}

describe('Embedding worker (embedding.worker.ts)', () => {
  let posted: WorkerMessage[];
  let pipelineMock: ReturnType<typeof vi.fn>;
  let env: any;
  let handler: Handler;

  /** Loads a fresh copy of the worker (it keeps the pipeline in module state). */
  async function loadWorker() {
    vi.resetModules();
    const transformers = await import('@huggingface/transformers');
    pipelineMock = transformers.pipeline as unknown as ReturnType<typeof vi.fn>;
    env = transformers.env;
    // The mocked module object survives resetModules: reset it to pristine.
    pipelineMock.mockReset();
    Object.assign(env, {
      allowLocalModels: true,
      useBrowserCache: false,
      useWasmCache: true,
      backends: { onnx: { wasm: {} } },
    });
    await import('./embedding.worker');
    handler = self.onmessage as unknown as Handler;
  }

  const send = (id: number | undefined, type: string, payload?: unknown) =>
    handler({ data: { id, type, payload } as WorkerMessage });

  /** Installs `extractor` as the loaded pipeline and runs INIT. */
  async function initWith(extractor: unknown) {
    pipelineMock.mockResolvedValue(extractor);
    await send(1, 'INIT', { wasmBaseUrl: 'chrome-extension://abc/ort/' });
    posted.length = 0;
  }

  beforeEach(async () => {
    posted = [];
    vi.spyOn(self, 'postMessage').mockImplementation(((msg: WorkerMessage) => {
      posted.push(msg);
    }) as typeof self.postMessage);
    vi.stubGlobal('chrome', {
      runtime: { getURL: vi.fn((path: string) => `chrome-extension://from-runtime/${path}`) },
    });
    await loadWorker();
  });

  afterEach(() => {
    self.onmessage = null;
    vi.restoreAllMocks();
  });

  it('configures Transformers.js for MV3 at import time', () => {
    expect(env.allowLocalModels).toBe(false);
    expect(env.useBrowserCache).toBe(true);
    expect(env.useWasmCache).toBe(false);
    expect(typeof handler).toBe('function');
  });

  describe('INIT', () => {
    it('uses payload.wasmBaseUrl, adds a trailing slash, and pins single-threaded WASM', async () => {
      pipelineMock.mockResolvedValue(vi.fn());
      await send(7, 'INIT', { wasmBaseUrl: 'chrome-extension://abc/ort' });

      expect(env.backends.onnx.wasm).toEqual({
        wasmPaths: {
          mjs: 'chrome-extension://abc/ort/ort-wasm-simd-threaded.asyncify.mjs',
          wasm: 'chrome-extension://abc/ort/ort-wasm-simd-threaded.asyncify.wasm',
        },
        numThreads: 1,
        proxy: false,
      });
      expect(chrome.runtime.getURL).not.toHaveBeenCalled();
      expect(posted).toEqual([{ id: 7, type: 'INIT_SUCCESS' }]);
    });

    it("falls back to chrome.runtime.getURL('ort/') without a payload URL", async () => {
      pipelineMock.mockResolvedValue(vi.fn());
      await send(2, 'INIT', {});

      expect(chrome.runtime.getURL).toHaveBeenCalledWith('ort/');
      expect(env.backends.onnx.wasm.wasmPaths).toEqual({
        mjs: 'chrome-extension://from-runtime/ort/ort-wasm-simd-threaded.asyncify.mjs',
        wasm: 'chrome-extension://from-runtime/ort/ort-wasm-simd-threaded.asyncify.wasm',
      });
    });

    it('still pins numThreads/proxy and creates missing backend objects when no URL is available', async () => {
      vi.stubGlobal('chrome', undefined);
      env.backends.onnx = undefined;
      pipelineMock.mockResolvedValue(vi.fn());

      await send(3, 'INIT', {});

      expect(env.backends.onnx.wasm).toEqual({ numThreads: 1, proxy: false });
      expect(posted).toEqual([{ id: 3, type: 'INIT_SUCCESS' }]);
    });

    it('loads the 8-bit quantised MiniLM feature-extraction pipeline once and reports download progress', async () => {
      pipelineMock.mockImplementation(async (_task: string, _model: string, options: any) => {
        options.progress_callback({ status: 'progress', file: 'onnx/model.onnx', progress: 42 });
        return vi.fn();
      });

      await send(1, 'INIT', { wasmBaseUrl: 'chrome-extension://abc/ort/' });
      await send(2, 'INIT', { wasmBaseUrl: 'chrome-extension://abc/ort/' });

      expect(pipelineMock).toHaveBeenCalledTimes(1);
      expect(pipelineMock).toHaveBeenCalledWith('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
        dtype: 'q8',
        progress_callback: expect.any(Function),
      });
      expect(posted).toEqual([
        { type: 'PROGRESS', payload: { status: 'progress', file: 'onnx/model.onnx', progress: 42 } },
        { id: 1, type: 'INIT_SUCCESS' },
        { id: 2, type: 'INIT_SUCCESS' },
      ]);
    });

    it('posts ERROR with the message when the pipeline fails to load', async () => {
      pipelineMock.mockRejectedValue(new Error('Failed to fetch model.onnx'));

      await send(4, 'INIT', {});

      expect(posted).toEqual([{ id: 4, type: 'ERROR', error: 'Failed to fetch model.onnx' }]);
    });

    it('lets a later INIT retry after a failed load', async () => {
      pipelineMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(vi.fn());

      await send(1, 'INIT', {});
      await send(2, 'INIT', {});

      expect(pipelineMock).toHaveBeenCalledTimes(2);
      expect(posted).toEqual([
        { id: 1, type: 'ERROR', error: 'offline' },
        { id: 2, type: 'INIT_SUCCESS' },
      ]);
    });
  });

  describe('EMBED', () => {
    it('errors before INIT', async () => {
      await send(5, 'EMBED', { texts: ['hello'] });
      expect(posted).toEqual([
        { id: 5, type: 'ERROR', error: '[TwoTab AI] Model pipeline is not initialized' },
      ]);
    });

    it('returns an empty list for empty input without calling the model', async () => {
      const extractor = vi.fn();
      await initWith(extractor);

      await send(6, 'EMBED', { texts: [] });

      expect(extractor).not.toHaveBeenCalled();
      expect(posted).toEqual([{ id: 6, type: 'EMBED_SUCCESS', payload: { embeddings: [] } }]);
    });

    it('embeds each text with mean pooling, slices to 384 dims, disposes tensors and reports progress', async () => {
      const outputs = [fakeOutput(0.25), fakeOutput(0.5)];
      const extractor = vi.fn().mockResolvedValueOnce(outputs[0]).mockResolvedValueOnce(outputs[1]);
      await initWith(extractor);

      await send(8, 'EMBED', { texts: ['  Python docs  ', 'React hooks'] });

      expect(extractor.mock.calls).toEqual([
        ['Python docs', { pooling: 'mean', normalize: true }],
        ['React hooks', { pooling: 'mean', normalize: true }],
      ]);
      expect(outputs[0].dispose).toHaveBeenCalledTimes(1);
      expect(outputs[1].dispose).toHaveBeenCalledTimes(1);

      expect(posted.slice(0, 2)).toEqual([
        { type: 'PROGRESS', payload: { status: 'embedding', loaded: 1, total: 2, progress: 50 } },
        { type: 'PROGRESS', payload: { status: 'embedding', loaded: 2, total: 2, progress: 100 } },
      ]);
      const done = posted[2];
      expect(posted).toHaveLength(3);
      expect(done.id).toBe(8);
      expect(done.type).toBe('EMBED_SUCCESS');
      const embeddings = done.payload.embeddings as Float32Array[];
      expect(embeddings).toHaveLength(2);
      expect(embeddings[0]).toBeInstanceOf(Float32Array);
      expect(embeddings[0]).toHaveLength(384);
      expect(embeddings[0].every((x) => x === 0.25)).toBe(true);
      expect(embeddings[1].every((x) => x === 0.5)).toBe(true);
    });

    it("sends 'Untitled' for blank texts", async () => {
      const extractor = vi.fn().mockResolvedValue(fakeOutput(0.1));
      await initWith(extractor);

      await send(9, 'EMBED', { texts: ['   ', ''] });

      expect(extractor.mock.calls.map((c) => c[0])).toEqual(['Untitled', 'Untitled']);
    });

    it('retries a failed item once with the text truncated to 120 characters', async () => {
      const longText = 'x'.repeat(500);
      const fallback = fakeOutput(0.75);
      const extractor = vi.fn().mockRejectedValueOnce(new Error('SafeIntOnOverflow')).mockResolvedValueOnce(fallback);
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      await initWith(extractor);

      await send(10, 'EMBED', { texts: [longText] });

      expect(extractor).toHaveBeenCalledTimes(2);
      expect(extractor.mock.calls[0][0]).toBe(longText);
      expect(extractor.mock.calls[1][0]).toBe('x'.repeat(120));
      expect(fallback.dispose).toHaveBeenCalledTimes(1);
      expect(consoleWarn).toHaveBeenCalledTimes(1);
      const done = posted.find((m) => m.type === 'EMBED_SUCCESS');
      expect(done?.id).toBe(10);
      expect((done?.payload.embeddings as Float32Array[])[0].every((x) => x === 0.75)).toBe(true);
    });

    it('posts ERROR when the truncated retry also fails', async () => {
      const extractor = vi.fn().mockRejectedValueOnce(new Error('first')).mockRejectedValueOnce(new Error('second'));
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await initWith(extractor);

      await send(11, 'EMBED', { texts: ['hello'] });

      expect(posted).toEqual([{ id: 11, type: 'ERROR', error: 'second' }]);
    });
  });

  describe('DISPOSE', () => {
    it('disposes the pipeline, acknowledges, and later EMBED calls fail until re-INIT', async () => {
      const extractor = Object.assign(vi.fn(), { dispose: vi.fn().mockResolvedValue(undefined) });
      await initWith(extractor);

      await send(-1, 'DISPOSE', {});
      expect(extractor.dispose).toHaveBeenCalledTimes(1);
      expect(posted).toEqual([{ id: -1, type: 'DISPOSE_SUCCESS' }]);

      posted.length = 0;
      await send(12, 'EMBED', { texts: ['hello'] });
      expect(extractor).not.toHaveBeenCalled();
      expect(posted).toEqual([
        { id: 12, type: 'ERROR', error: '[TwoTab AI] Model pipeline is not initialized' },
      ]);
    });

    it('acknowledges DISPOSE when nothing was loaded', async () => {
      await send(-1, 'DISPOSE', {});
      expect(posted).toEqual([{ id: -1, type: 'DISPOSE_SUCCESS' }]);
    });
  });
});
