// =============================================================================
// TwoTab Intelligent Tab Grouping — Semantic Embedding Provider
// =============================================================================
// Features:
// 1. Lazy-loading singleton provider for Xenova/all-MiniLM-L6-v2 (FP32 ONNX)
// 2. Offloads inference to dedicated Web Worker (src/workers/embedding.worker.ts)
// 3. Transparent progress reporting during on-demand download & initialization
// 4. In-memory embedding cache (per dashboard page) to avoid recomputation
// 5. Inference is local: tab text never leaves the device. The only network
//    access is the one-time model download from huggingface.co by
//    Transformers.js (cached in CacheStorage "transformers-cache").
//    Note: the 24 h scan cache (scanCache.ts) does persist embeddings in
//    chrome.storage.local so results can be reopened without re-running.
// 6. Watchdog: a worker that stops responding fails the request instead of
//    leaving the UI waiting forever; cancellation rejects pending requests.
// =============================================================================

import type {
  EmbeddingProviderState,
  ModelDownloadProgress,
  IEmbeddingProvider,
} from './types';

import { MODEL_ID, MODEL_WEIGHTS_FILE, LEGACY_MODEL_WEIGHTS_FILE } from './constants';

export { MODEL_ID };
const MODEL_CACHE_MARKER = 'all-MiniLM-L6-v2';
/** True when `url` is the `file` (e.g. "onnx/model.onnx") of this model. */
const isWeightsUrl = (url: string, file: string) =>
  url.includes(MODEL_CACHE_MARKER) && url.split('?')[0].endsWith(`/${file}`);

/** A worker that sends no message for this long is treated as hung. */
export const WORKER_INACTIVITY_TIMEOUT_MS = 120_000;
/** How long terminate() waits for the worker to dispose the model cleanly. */
const DISPOSE_GRACE_MS = 1_500;

export class EmbeddingCancelledError extends Error {
  constructor() {
    super('Intelligent grouping was cancelled.');
    this.name = 'EmbeddingCancelledError';
  }
}

function isModelCacheName(name: string): boolean {
  return name.includes('transformers') || name.includes('huggingface');
}

/**
 * True only when the weights the extension uses (`MODEL_WEIGHTS_FILE`) are in
 * CacheStorage. Config or tokenizer files alone (e.g. from an interrupted
 * first download) do not count, and neither do the fp32 weights of earlier
 * versions: using the model would download new weights, so consent is asked
 * again in those cases.
 */
export async function checkBrowserModelCache(weightsFile = MODEL_WEIGHTS_FILE): Promise<boolean> {
  if (typeof caches === 'undefined') {
    return false;
  }
  try {
    const keys = await caches.keys();
    for (const key of keys) {
      if (!isModelCacheName(key)) continue;
      const cache = await caches.open(key);
      const reqs = await cache.keys();
      if (reqs.some((req) => isWeightsUrl(req.url, weightsFile))) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Deletes every cached file of the model from CacheStorage (the user's way to
 * revoke the download). Returns the number of removed entries.
 */
export async function deleteCachedModel(modelName = MODEL_CACHE_MARKER): Promise<number> {
  if (typeof caches === 'undefined') return 0;
  let removed = 0;
  const keys = await caches.keys();
  for (const key of keys) {
    if (!isModelCacheName(key)) continue;
    const cache = await caches.open(key);
    for (const req of await cache.keys()) {
      if (req.url.includes(modelName) && (await cache.delete(req))) removed++;
    }
  }
  return removed;
}

/**
 * Removes the fp32 weights (~90 MB) that earlier versions downloaded, once the
 * quantised model is in use. Returns the number of removed entries.
 */
export async function deleteLegacyModelWeights(): Promise<number> {
  if (typeof caches === 'undefined') return 0;
  let removed = 0;
  try {
    for (const key of await caches.keys()) {
      if (!isModelCacheName(key)) continue;
      const cache = await caches.open(key);
      for (const req of await cache.keys()) {
        if (isWeightsUrl(req.url, LEGACY_MODEL_WEIGHTS_FILE) && (await cache.delete(req))) removed++;
      }
    }
  } catch (err) {
    console.warn('[TwoTab AI] Could not remove the old model weights:', err);
  }
  return removed;
}

export class SemanticEmbeddingProvider implements IEmbeddingProvider {
  private state: EmbeddingProviderState = 'unavailable';
  private worker: Worker | null = null;
  private messageCounter = 0;
  private pendingRequests = new Map<
    number,
    { resolve: (data: any) => void; reject: (err: any) => void }
  >();
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  // Keyed by the full prompt text (a short hash could collide and return the
  // wrong vector).
  private inMemoryCache = new Map<string, Float32Array>();
  private onProgressCallback: ((progress: ModelDownloadProgress) => void) | null = null;
  private initPromise: Promise<void> | null = null;

  // Custom inference engine override (primarily for unit testing without workers)
  private testInferenceEngine: ((texts: string[]) => Promise<Float32Array[]>) | null = null;

  public getState(): EmbeddingProviderState {
    return this.state;
  }

  public getCacheSize(): number {
    return this.inMemoryCache.size;
  }

  public clearCache(): void {
    this.inMemoryCache.clear();
  }

  public setTestInferenceEngine(
    engine: ((texts: string[]) => Promise<Float32Array[]>) | null
  ): void {
    this.testInferenceEngine = engine;
  }

  public async isModelCached(): Promise<boolean> {
    return checkBrowserModelCache();
  }

  public async initialize(
    onProgress?: (progress: ModelDownloadProgress) => void
  ): Promise<void> {
    if (this.state === 'ready') {
      return;
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    this.onProgressCallback = onProgress || null;

    this.initPromise = (async () => {
      try {
        const cached = await this.isModelCached();
        this.state = cached ? 'loading' : 'downloading';

        if (this.testInferenceEngine) {
          // If a test inference engine is provided, complete immediately
          this.state = 'ready';
          return;
        }

        // The model runs in a Web Worker. Without one there is no way to
        // compute real embeddings, so fail instead of pretending to be ready.
        if (typeof Worker === 'undefined') {
          throw new Error('[TwoTab AI] Web Workers are not available, so the model cannot run.');
        }

        // Initialize Web Worker using modern ESM worker syntax
        if (!this.worker) {
          this.worker = new Worker(
            new URL('../../workers/embedding.worker.ts', import.meta.url),
            { type: 'module' }
          );

          this.worker.onmessage = (event: MessageEvent) => {
            const { id, type, payload, error } = event.data;
            this.armWatchdog();

            if (type === 'PROGRESS') {
              this.onProgressCallback?.(payload);
              return;
            }

            if (id !== undefined && this.pendingRequests.has(id)) {
              const { resolve, reject } = this.pendingRequests.get(id)!;
              this.pendingRequests.delete(id);

              if (type === 'ERROR') {
                reject(new Error(error || 'Worker error'));
              } else {
                resolve(payload);
              }
            }
            if (this.pendingRequests.size === 0) this.clearWatchdog();
          };

          this.worker.onerror = (err) => {
            console.error('[TwoTab AI] Worker execution error:', err);
            this.state = 'error';
            this.rejectAllPending(new Error(err.message || 'Worker thread execution error'));
          };
        }

        // Send INIT command to worker with extension base URL for local WASM assets
        const wasmBaseUrl =
          typeof chrome !== 'undefined' && chrome.runtime?.getURL
            ? chrome.runtime.getURL('ort/')
            : undefined;

        await this.postWorkerMessage('INIT', { wasmBaseUrl });
        this.state = 'ready';
        console.log('[TwoTab AI] Model pipeline successfully initialized.');
        // The new weights are loaded, so the old fp32 copy is no longer needed.
        void deleteLegacyModelWeights();
      } catch (err: any) {
        this.state = 'error';
        this.initPromise = null;
        console.error('[TwoTab AI] Initialization failed:', err);
        throw err;
      }
    })();

    return this.initPromise;
  }

  public async generateEmbeddings(
    texts: string[],
    onProgress?: (progress: ModelDownloadProgress) => void
  ): Promise<Float32Array[]> {
    if (this.state !== 'ready') {
      throw new Error(`[TwoTab AI] Provider is not ready. Current state: ${this.state}`);
    }

    if (onProgress) {
      this.onProgressCallback = onProgress;
    }

    if (!texts || texts.length === 0) {
      return [];
    }

    // Identify which texts are already cached vs need model inference
    const results: Float32Array[] = new Array(texts.length);
    const uncachedIndices: number[] = [];
    const uncachedTexts: string[] = [];

    for (let i = 0; i < texts.length; i++) {
      const cachedVec = this.inMemoryCache.get(texts[i]);
      if (cachedVec) {
        results[i] = cachedVec;
      } else {
        uncachedIndices.push(i);
        uncachedTexts.push(texts[i]);
      }
    }

    // If all embeddings were cached in-memory, return immediately
    if (uncachedTexts.length === 0) {
      return results;
    }

    let generated: Float32Array[] = [];

    if (this.testInferenceEngine) {
      generated = await this.testInferenceEngine(uncachedTexts);
    } else {
      // postWorkerMessage rejects when no worker is running.
      const res = await this.postWorkerMessage('EMBED', { texts: uncachedTexts });
      generated = res.embeddings;
    }

    // Store new embeddings in-memory and fill results array
    for (let j = 0; j < uncachedTexts.length; j++) {
      const originalIdx = uncachedIndices[j];
      const vec = generated[j];
      this.inMemoryCache.set(uncachedTexts[j], vec);
      results[originalIdx] = vec;
    }

    return results;
  }

  /**
   * Stops the worker. Pending initialize()/generateEmbeddings() calls reject
   * with EmbeddingCancelledError, and the worker is terminated even if it does
   * not answer the DISPOSE request.
   */
  public async terminate(): Promise<void> {
    const worker = this.worker;
    this.rejectAllPending(new EmbeddingCancelledError());
    // Detach synchronously so a run started during the dispose grace period
    // creates a fresh worker instead of reusing the one being shut down.
    this.worker = null;
    this.initPromise = null;
    this.state = 'unavailable';
    this.inMemoryCache.clear();
    if (worker) {
      // The old worker's replies must not touch the new worker's requests.
      worker.onmessage = null;
      worker.onerror = null;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, DISPOSE_GRACE_MS);
        worker.onmessage = (event: MessageEvent) => {
          if (event.data?.type === 'DISPOSE_SUCCESS') {
            clearTimeout(timer);
            resolve();
          }
        };
        try {
          worker.postMessage({ id: -1, type: 'DISPOSE', payload: {} });
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
      worker.terminate();
    }
    console.log('[TwoTab AI] Model provider terminated.');
  }

  private rejectAllPending(error: Error): void {
    const pending = [...this.pendingRequests.values()];
    this.pendingRequests.clear();
    this.clearWatchdog();
    pending.forEach(({ reject }) => reject(error));
  }

  private clearWatchdog(): void {
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog = null;
  }

  /** (Re)starts the inactivity timer while requests are pending. */
  private armWatchdog(): void {
    this.clearWatchdog();
    if (this.pendingRequests.size === 0) return;
    this.watchdog = setTimeout(() => {
      console.error('[TwoTab AI] Worker stopped responding; aborting.');
      this.state = 'error';
      this.initPromise = null;
      const worker = this.worker;
      this.worker = null;
      this.rejectAllPending(
        new Error('The local AI model stopped responding. Check your connection if the model is still downloading, then try again.')
      );
      worker?.terminate();
    }, WORKER_INACTIVITY_TIMEOUT_MS);
  }

  private postWorkerMessage(type: string, payload: any): Promise<any> {
    if (!this.worker) {
      return Promise.reject(new Error('[TwoTab AI] Worker is not active'));
    }

    const id = ++this.messageCounter;
    return new Promise((resolve, reject) => {
      this.pendingRequests.set(id, { resolve, reject });
      this.armWatchdog();
      this.worker!.postMessage({ id, type, payload });
    });
  }
}

// Global lazy singleton instance
let providerInstance: SemanticEmbeddingProvider | null = null;

export function getEmbeddingProvider(): SemanticEmbeddingProvider {
  if (!providerInstance) {
    providerInstance = new SemanticEmbeddingProvider();
  }
  return providerInstance;
}
