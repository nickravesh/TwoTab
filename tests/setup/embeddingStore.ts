// Every test starts with an empty embedding store (in memory: happy-dom has
// no IndexedDB), so stored embeddings never leak from one test to another.
import { beforeEach } from 'vitest';
import { createMemoryBackend, setEmbeddingBackendForTests } from '@/lib/semantic/embeddingStore';

beforeEach(() => {
  setEmbeddingBackendForTests(createMemoryBackend());
});
