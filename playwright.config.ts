import { defineConfig } from '@playwright/test';

// Browser tests for behaviour that only a real Chrome can show: the built
// extension (.output/chrome-mv3) is loaded unpacked into Playwright's Chromium.
// Run with `npm run test:e2e`; they are kept out of `npm test` (Vitest)
// because they need a build and a browser.
export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.e2e.ts',
  // Each test launches its own browser profile, so they can run in parallel.
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    trace: 'retain-on-failure',
  },
});
