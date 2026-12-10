import { defineConfig, configDefaults } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const srcDir = fileURLToPath(new URL('./src', import.meta.url));

// The real-data evaluation (tests/eval) needs a local export file, may
// download the embedding model and writes reports to eval_results/. It is
// not a unit test, so it only runs through `npm run eval`.
const runEval = process.env.TWOTAB_EVAL === '1';

export default defineConfig({
  test: {
    environment: 'happy-dom',
    globals: true,
    // Undo vi.stubGlobal() (e.g. installChromeMock) after every test so
    // globals cannot leak between tests.
    unstubGlobals: true,
    // Fails the suite on a nested storageQueue.enqueue() (a deadlock).
    setupFiles: ['tests/setup/storageQueueGuard.ts', 'tests/setup/embeddingStore.ts'],
    include: runEval ? ['tests/eval/**/*.test.{ts,tsx}'] : configDefaults.include,
    exclude: runEval ? configDefaults.exclude : [...configDefaults.exclude, 'tests/eval/**'],
    testTimeout: runEval ? 600_000 : configDefaults.testTimeout,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/**/__tests__/**', 'src/entrypoints/*/main.tsx'],
      reporter: ['text-summary', 'html'],
    },
  },
  resolve: {
    alias: {
      '@': srcDir,
      '~': srcDir,
    },
  },
});
