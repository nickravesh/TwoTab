// =============================================================================
// TwoTab Intelligent Tab Grouping — On-device embedding store
// =============================================================================
// Keeps the embedding of every tab TwoTab has analysed, so a later run (a
// re-scan, sorting new tabs, search by meaning) only analyses tabs that are
// new. It lives in this extension's IndexedDB, on this device only:
//
// - Keyed by the tab's semantic prompt (normalizeTab().semanticPrompt), so a
//   tab that moves between collections keeps its embedding, and a renamed
//   tab gets a new one.
// - Values are the model's Float32Array vectors, stored exactly.
// - Tagged with the model and weights: embeddings of another model are not
//   comparable, so they are dropped when the format changes.
// - Entries for tabs no longer in the library are pruned after each run that
//   sees the whole library; Clear All Data and Remove model empty it.
//
// Every operation degrades to "nothing stored" when IndexedDB is unavailable
// or fails: the store only saves time, so it must never break a run.
// =============================================================================

import { MODEL_ID, MODEL_DTYPE, EXPECTED_EMBEDDING_DIM } from './constants';

export const EMBEDDING_DB_NAME = 'twotab-embeddings';
const VECTORS = 'vectors';
const META = 'meta';
const FORMAT_KEY = 'format';

/** Embeddings stored under another format are dropped. */
export const EMBEDDING_FORMAT = `${MODEL_ID}|${MODEL_DTYPE}|${EXPECTED_EMBEDDING_DIM}`;

/** The storage underneath; IndexedDB in the extension, memory in unit tests. */
export interface EmbeddingBackend {
  getMany(keys: string[]): Promise<Array<Float32Array | undefined>>;
  putMany(entries: Array<[string, Float32Array]>): Promise<void>;
  allKeys(): Promise<string[]>;
  deleteMany(keys: string[]): Promise<void>;
  clear(): Promise<void>;
  getFormat(): Promise<string | undefined>;
  setFormat(format: string): Promise<void>;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/** The IndexedDB backend. Exported for the browser test. */
export function createIndexedDbBackend(factory: IDBFactory = indexedDB): EmbeddingBackend {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const db = () => {
    if (!dbPromise) {
      dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        const request = factory.open(EMBEDDING_DB_NAME, 1);
        request.onupgradeneeded = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains(VECTORS)) database.createObjectStore(VECTORS);
          if (!database.objectStoreNames.contains(META)) database.createObjectStore(META);
        };
        request.onsuccess = () => {
          const database = request.result;
          // Another page upgrading or deleting the database: let it.
          database.onversionchange = () => {
            database.close();
            dbPromise = null;
          };
          resolve(database);
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('The embedding store is blocked by another TwoTab page'));
      });
      dbPromise.catch(() => {
        dbPromise = null;
      });
    }
    return dbPromise;
  };

  const run = async <T>(
    stores: string[],
    mode: IDBTransactionMode,
    body: (tx: IDBTransaction) => T
  ): Promise<T> => {
    const tx = (await db()).transaction(stores, mode);
    const result = body(tx);
    await transactionDone(tx);
    return result;
  };

  return {
    async getMany(keys) {
      const results: Array<Float32Array | undefined> = new Array(keys.length);
      await run([VECTORS], 'readonly', (tx) => {
        const store = tx.objectStore(VECTORS);
        keys.forEach((key, i) => {
          const request = store.get(key);
          request.onsuccess = () => {
            const value = request.result;
            results[i] = value instanceof Float32Array ? value : undefined;
          };
        });
      });
      return results;
    },
    async putMany(entries) {
      await run([VECTORS], 'readwrite', (tx) => {
        const store = tx.objectStore(VECTORS);
        for (const [key, vector] of entries) store.put(vector, key);
      });
    },
    async allKeys() {
      const tx = (await db()).transaction([VECTORS], 'readonly');
      const keys = await requestResult(tx.objectStore(VECTORS).getAllKeys());
      return keys.filter((k): k is string => typeof k === 'string');
    },
    async deleteMany(keys) {
      await run([VECTORS], 'readwrite', (tx) => {
        const store = tx.objectStore(VECTORS);
        for (const key of keys) store.delete(key);
      });
    },
    async clear() {
      // Clearing (not deleting the database) works while other pages have it open.
      await run([VECTORS, META], 'readwrite', (tx) => {
        tx.objectStore(VECTORS).clear();
        tx.objectStore(META).clear();
      });
    },
    async getFormat() {
      const tx = (await db()).transaction([META], 'readonly');
      const value = await requestResult(tx.objectStore(META).get(FORMAT_KEY));
      return typeof value === 'string' ? value : undefined;
    },
    async setFormat(format) {
      await run([META], 'readwrite', (tx) => {
        tx.objectStore(META).put(format, FORMAT_KEY);
      });
    },
  };
}

/** A backend in memory, for tests and where IndexedDB is missing. */
export function createMemoryBackend(): EmbeddingBackend {
  const vectors = new Map<string, Float32Array>();
  let format: string | undefined;
  return {
    async getMany(keys) {
      return keys.map((k) => vectors.get(k));
    },
    async putMany(entries) {
      for (const [k, v] of entries) vectors.set(k, v);
    },
    async allKeys() {
      return [...vectors.keys()];
    },
    async deleteMany(keys) {
      for (const k of keys) vectors.delete(k);
    },
    async clear() {
      vectors.clear();
      format = undefined;
    },
    async getFormat() {
      return format;
    },
    async setFormat(f) {
      format = f;
    },
  };
}

let backend: EmbeddingBackend | null = null;
let formatChecked: Promise<void> | null = null;

function getBackend(): EmbeddingBackend {
  if (!backend) backend = typeof indexedDB === 'undefined' ? createMemoryBackend() : createIndexedDbBackend();
  return backend;
}

/** Replaces the backend (tests). Pass null to go back to the default. */
export function setEmbeddingBackendForTests(next: EmbeddingBackend | null): void {
  backend = next;
  formatChecked = null;
}

/** Drops everything stored by another model or format, once per page. */
async function ready(): Promise<EmbeddingBackend> {
  const store = getBackend();
  if (!formatChecked) {
    formatChecked = (async () => {
      if ((await store.getFormat()) !== EMBEDDING_FORMAT) {
        await store.clear();
        await store.setFormat(EMBEDDING_FORMAT);
      }
    })();
    formatChecked.catch(() => {
      formatChecked = null;
    });
  }
  await formatChecked;
  return store;
}

const isUsable = (v: Float32Array | undefined): v is Float32Array =>
  !!v && v.length === EXPECTED_EMBEDDING_DIM && v.every(Number.isFinite);

/** The stored embeddings among `prompts`; missing ones are absent from the map. */
export async function loadStoredEmbeddings(prompts: string[]): Promise<Map<string, Float32Array>> {
  const found = new Map<string, Float32Array>();
  const unique = [...new Set(prompts)];
  if (unique.length === 0) return found;
  try {
    const store = await ready();
    const vectors = await store.getMany(unique);
    unique.forEach((p, i) => {
      const v = vectors[i];
      if (isUsable(v)) found.set(p, v);
    });
  } catch (err) {
    console.warn('[TwoTab AI] Could not read stored embeddings:', err);
  }
  return found;
}

/** Stores embeddings (best effort). */
export async function storeEmbeddings(entries: Iterable<[string, Float32Array]>): Promise<void> {
  const list = [...entries].filter(([, v]) => isUsable(v));
  if (list.length === 0) return;
  try {
    await (await ready()).putMany(list);
  } catch (err) {
    console.warn('[TwoTab AI] Could not store embeddings:', err);
  }
}

/**
 * Removes stored embeddings whose prompt is not in `keep` (every tab of the
 * library). Returns how many were removed.
 */
export async function pruneStoredEmbeddings(keep: Iterable<string>): Promise<number> {
  try {
    const store = await ready();
    const wanted = new Set(keep);
    const stale = (await store.allKeys()).filter((k) => !wanted.has(k));
    if (stale.length > 0) await store.deleteMany(stale);
    return stale.length;
  } catch (err) {
    console.warn('[TwoTab AI] Could not prune stored embeddings:', err);
    return 0;
  }
}

/** How many embeddings are stored. */
export async function countStoredEmbeddings(): Promise<number> {
  try {
    return (await (await ready()).allKeys()).length;
  } catch {
    return 0;
  }
}

/**
 * Empties the store (Clear All Data, Remove model). Unlike the other
 * operations it rejects on failure, so the caller can report it.
 */
export async function clearEmbeddingStore(): Promise<void> {
  await getBackend().clear();
  formatChecked = null;
}

/** Tabs analysed between two saves. Cancelling loses at most this much work. */
export const EMBEDDING_CHUNK_SIZE = 128;

/**
 * The embedding of every prompt, in order. Stored ones are reused; the rest
 * are computed by `computeMissing`, each distinct prompt once, in chunks that
 * are stored as they finish. A run that is cancelled or fails part-way so
 * continues where it stopped the next time. `computeMissing` is not called when
 * nothing is missing, so the model need not even be loaded.
 */
export async function resolveEmbeddings(
  prompts: string[],
  computeMissing: (chunk: string[], progress: { done: number; total: number }) => Promise<Float32Array[]>
): Promise<{ embeddings: Float32Array[]; computed: number }> {
  const known = await loadStoredEmbeddings(prompts);
  const missing = [...new Set(prompts.filter((p) => !known.has(p)))];
  for (let done = 0; done < missing.length; done += EMBEDDING_CHUNK_SIZE) {
    const chunk = missing.slice(done, done + EMBEDDING_CHUNK_SIZE);
    const vectors = await computeMissing(chunk, { done, total: missing.length });
    if (vectors.length !== chunk.length) throw new Error('The model returned the wrong number of embeddings');
    const fresh: Array<[string, Float32Array]> = chunk.map((p, i) => [p, vectors[i]]);
    for (const [p, v] of fresh) known.set(p, v);
    await storeEmbeddings(fresh);
  }
  return { embeddings: prompts.map((p) => known.get(p)!), computed: missing.length };
}
