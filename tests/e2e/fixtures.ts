import { test as base, chromium, expect, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const EXTENSION_PATH = fileURLToPath(new URL('../../.output/chrome-mv3', import.meta.url));

/** Origin served for the pages the tests open and save; never leaves the machine. */
export const TEST_ORIGIN = 'https://e2e.twotab.test';

interface ExtensionFixtures {
  context: BrowserContext;
  serviceWorker: Worker;
  extensionId: string;
  /** Opens an extension page (e.g. "tabs.html") in a new tab. */
  openExtensionPage: (path: string) => Promise<Page>;
  /** Opens a tab on TEST_ORIGIN with the given path, served locally. */
  openWebPage: (path: string) => Promise<Page>;
}

export const test = base.extend<ExtensionFixtures>({
  context: async ({}, use) => {
    if (!existsSync(`${EXTENSION_PATH}/manifest.json`)) {
      throw new Error('No build at .output/chrome-mv3. Run `npm run build` first (npm run test:e2e does).');
    }
    // A fresh, temporary profile per test: the extension sees a first install.
    // Extensions need the full Chromium build ("chromium" channel), not the
    // headless shell; headless still works with it.
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
    });
    await context.route(`${TEST_ORIGIN}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><title>E2E ${path}</title><h1>${path}</h1>`,
      });
    });
    await use(context);
    await context.close();
  },

  serviceWorker: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await use(worker);
  },

  extensionId: async ({ serviceWorker }, use) => {
    await use(new URL(serviceWorker.url()).host);
  },

  openExtensionPage: async ({ context, extensionId }, use) => {
    await use(async (path) => {
      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/${path}`);
      return page;
    });
  },

  openWebPage: async ({ context }, use) => {
    await use(async (path) => {
      const page = await context.newPage();
      await page.goto(`${TEST_ORIGIN}${path}`);
      return page;
    });
  },
});

export { expect };
