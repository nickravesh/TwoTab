import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  EMBEDDING_FORMAT,
  createMemoryBackend,
  setEmbeddingBackendForTests,
  loadStoredEmbeddings,
  storeEmbeddings,
  pruneStoredEmbeddings,
  countStoredEmbeddings,
  clearEmbeddingStore,
  resolveEmbeddings,
  EMBEDDING_CHUNK_SIZE,
  type EmbeddingBackend,
} from './embeddingStore';

const vec = (seed: number) => Float32Array.from({ length: 384 }, (_, i) => Math.sin(seed * 31 + i));

describe('embedding store', () => {
  let backend: EmbeddingBackend;
  beforeEach(() => {
    backend = createMemoryBackend();
    setEmbeddingBackendForTests(backend);
  });
  afterEach(() => setEmbeddingBackendForTests(null));

  it('stores and reads embeddings by prompt', async () => {
    await storeEmbeddings([
      ['python docs', vec(1)],
      ['bread recipe', vec(2)],
    ]);
    const found = await loadStoredEmbeddings(['bread recipe', 'unknown', 'python docs']);
    expect([...found.keys()].sort()).toEqual(['bread recipe', 'python docs']);
    expect(found.get('python docs')).toEqual(vec(1));
    expect(await countStoredEmbeddings()).toBe(2);
  });

  it('ignores vectors of the wrong size or with invalid numbers', async () => {
    await storeEmbeddings([
      ['short', new Float32Array(10)],
      ['nan', Float32Array.from({ length: 384 }, () => NaN)],
    ]);
    expect(await countStoredEmbeddings()).toBe(0);
  });

  it('drops embeddings stored for another model', async () => {
    await backend.setFormat('some-other-model|fp32|384');
    await backend.putMany([['old', vec(1)]]);
    expect((await loadStoredEmbeddings(['old'])).size).toBe(0);
    expect(await backend.getFormat()).toBe(EMBEDDING_FORMAT);
    expect(await backend.allKeys()).toEqual([]);
  });

  it('prunes tabs that are no longer in the library', async () => {
    await storeEmbeddings([
      ['kept', vec(1)],
      ['gone', vec(2)],
    ]);
    expect(await pruneStoredEmbeddings(['kept', 'new'])).toBe(1);
    expect(await backend.allKeys()).toEqual(['kept']);
  });

  it('is emptied by clearEmbeddingStore', async () => {
    await storeEmbeddings([['a', vec(1)]]);
    await clearEmbeddingStore();
    expect(await countStoredEmbeddings()).toBe(0);
  });

  it('degrades to "nothing stored" when the backend fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failing: EmbeddingBackend = {
      ...createMemoryBackend(),
      getFormat: () => Promise.reject(new Error('IndexedDB is unavailable')),
    };
    setEmbeddingBackendForTests(failing);
    expect((await loadStoredEmbeddings(['a'])).size).toBe(0);
    await expect(storeEmbeddings([['a', vec(1)]])).resolves.toBeUndefined();
    expect(await pruneStoredEmbeddings([])).toBe(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  describe('resolveEmbeddings', () => {
    it('computes only what is missing, each distinct prompt once, and stores it', async () => {
      await storeEmbeddings([['known', vec(1)]]);
      const compute = vi.fn(async (missing: string[]) => missing.map((_, i) => vec(10 + i)));
      const { embeddings, computed } = await resolveEmbeddings(['new a', 'known', 'new b', 'new a'], compute);

      expect(compute).toHaveBeenCalledWith(['new a', 'new b'], { done: 0, total: 2 });
      expect(computed).toBe(2);
      expect(embeddings).toEqual([vec(10), vec(1), vec(11), vec(10)]);
      expect((await backend.allKeys()).sort()).toEqual(['known', 'new a', 'new b']);
    });

    it('does not call the model when everything is stored', async () => {
      await storeEmbeddings([
        ['a', vec(1)],
        ['b', vec(2)],
      ]);
      const compute = vi.fn();
      const { embeddings, computed } = await resolveEmbeddings(['b', 'a'], compute);
      expect(compute).not.toHaveBeenCalled();
      expect(computed).toBe(0);
      expect(embeddings).toEqual([vec(2), vec(1)]);
    });

    it('stores the work in chunks, so a run cancelled part-way continues where it stopped', async () => {
      const prompts = Array.from({ length: EMBEDDING_CHUNK_SIZE * 2 + 5 }, (_, i) => `tab ${i}`);
      const compute = vi.fn(async (chunk: string[], { done }: { done: number; total: number }) => {
        if (done >= EMBEDDING_CHUNK_SIZE * 2) throw new Error('cancelled');
        return chunk.map((_, i) => vec(done + i + 1));
      });
      await expect(resolveEmbeddings(prompts, compute)).rejects.toThrow('cancelled');
      expect(await countStoredEmbeddings()).toBe(EMBEDDING_CHUNK_SIZE * 2);

      const rest = vi.fn(async (chunk: string[]) => chunk.map((_, i) => vec(i + 1)));
      expect((await resolveEmbeddings(prompts, rest)).computed).toBe(5);
      expect(rest).toHaveBeenCalledTimes(1);
      expect(rest.mock.calls[0]).toEqual([prompts.slice(-5), { done: 0, total: 5 }]);
    });

    it('passes on a failure of the model and stores nothing', async () => {
      await expect(resolveEmbeddings(['a'], () => Promise.reject(new Error('cancelled')))).rejects.toThrow('cancelled');
      await expect(resolveEmbeddings(['a'], async () => [])).rejects.toThrow(/wrong number/);
      expect(await countStoredEmbeddings()).toBe(0);
    });
  });
});
