import { test, expect } from './fixtures';

/**
 * The embedding store's IndexedDB backend, in Chrome on the extension's own
 * origin (unit tests run it in memory: happy-dom has no IndexedDB). The module
 * is bundled on the fly and run in the dashboard page.
 */
test('stores, reuses, prunes and clears embeddings in IndexedDB', async ({ openExtensionPage }) => {
  const { rolldown } = await import('rolldown');
  const bundle = await rolldown({ input: 'src/lib/semantic/embeddingStore.ts', logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'iife', name: 'EmbeddingStore' });
  const code = output[0].code;

  const page = await openExtensionPage('tabs.html');
  const result = await page.evaluate(`(async () => {
    ${code}
    const S = EmbeddingStore;
    const vec = (seed) => Float32Array.from({ length: 384 }, (_, i) => Math.sin(seed + i));
    const out = {};

    let calls = 0;
    const compute = async (missing) => { calls += missing.length; return missing.map((_, i) => vec(i + 1)); };
    const first = await S.resolveEmbeddings(['a', 'b', 'a'], compute);
    const second = await S.resolveEmbeddings(['b', 'a', 'c'], compute);
    out.computed = [first.computed, second.computed, calls];
    out.sameVector = Array.from(second.embeddings[1]).every((x, i) => x === first.embeddings[0][i]);
    out.count = await S.countStoredEmbeddings();

    // A new page load (fresh connection) still finds them.
    const fresh = S.createIndexedDbBackend();
    out.persisted = (await fresh.getMany(['a', 'c', 'zzz'])).map((v) => (v ? v.length : null));
    out.format = await fresh.getFormat();

    out.pruned = await S.pruneStoredEmbeddings(['a']);
    out.afterPrune = (await fresh.allKeys()).sort();

    await S.clearEmbeddingStore();
    out.afterClear = await S.countStoredEmbeddings();
    return out;
  })()`);

  expect(result).toEqual({
    computed: [2, 1, 3],
    sameVector: true,
    count: 3,
    persisted: [384, 384, null],
    format: expect.stringContaining('all-MiniLM-L6-v2'),
    pruned: 2,
    afterPrune: ['a'],
    afterClear: 0,
  });
});
