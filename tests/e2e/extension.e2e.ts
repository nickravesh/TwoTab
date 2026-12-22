// Checks that need a real Chrome (see docs/known_issues.md, "Needs
// verification in a real browser"). The unit and DOM tests cover the logic;
// these confirm the browser behaviour it relies on.
import type { TabGroup } from '../../src/lib/storage';
import { expect, test, TEST_ORIGIN } from './fixtures';

const STORAGE_LOCK_NAME = 'twotab-storage-write'; // src/lib/storage.ts

test.describe('keyboard commands', () => {
  // Playwright's key presses bypass Chrome's shortcut handling, so the live
  // bindings are the reliable check that nothing is reserved.
  test('a fresh install binds no keys, so Alt+Shift+W/E/S stay free', async ({ openExtensionPage }) => {
    const page = await openExtensionPage('tabs.html');
    const commands = await page.evaluate(() => chrome.commands.getAll());

    const saveCommands = commands.filter((c) => c.name?.startsWith('save-'));
    expect(saveCommands.map((c) => c.name).sort()).toEqual(['save-active-tab', 'save-all-windows', 'save-window']);
    for (const command of saveCommands) {
      expect(command.shortcut, `${command.name} should have no key`).toBe('');
    }
  });
});

test.describe('storage write queue', () => {
  test('a write from a page and a save in the background both survive', async ({ openExtensionPage, openWebPage }) => {
    await openWebPage('/one');
    await openWebPage('/two');
    const dashboard = await openExtensionPage('tabs.html');
    await dashboard.waitForLoadState('networkidle');

    const pageGroup: TabGroup = {
      id: 1,
      date: new Date().toISOString(),
      name: 'Written by the dashboard',
      tabs: [{ title: 'Sentinel', url: `${TEST_ORIGIN}/sentinel` }],
    };

    // The dashboard holds the shared write lock across a slow read-modify-write
    // while the service worker saves the open tabs. Without a lock shared by
    // both contexts, one of the two writes would overwrite the other.
    const saveResult = await dashboard.evaluate(
      async ({ lockName, group }) => {
        const pageWrite = navigator.locks.request(lockName, async () => {
          const { tabGroups = [] } = await chrome.storage.local.get('tabGroups');
          await new Promise((resolve) => setTimeout(resolve, 500));
          await chrome.storage.local.set({ tabGroups: [group, ...(tabGroups as unknown[])] });
        });
        const save = chrome.runtime.sendMessage({ action: 'saveAllWindows' });
        const [, result] = await Promise.all([pageWrite, save]);
        return result;
      },
      { lockName: STORAGE_LOCK_NAME, group: pageGroup },
    );
    expect(saveResult).toMatchObject({ status: 'success' });

    const groups = (await dashboard.evaluate(() => chrome.storage.local.get('tabGroups'))).tabGroups as TabGroup[];
    const urls = groups.flatMap((g) => g.tabs.map((t) => t.url));
    expect(urls).toContain(`${TEST_ORIGIN}/sentinel`);
    expect(urls).toEqual(expect.arrayContaining([`${TEST_ORIGIN}/one`, `${TEST_ORIGIN}/two`]));
  });
});

test.describe('Chrome tab groups', () => {
  test('Save Window makes a collection of each group, with its name and colour', async ({ openExtensionPage, openWebPage }) => {
    for (const path of ['/work-1', '/work-2', '/shop', '/loose']) await openWebPage(path);
    const dashboard = await openExtensionPage('tabs.html');
    await dashboard.evaluate(async (origin) => {
      const idsOf = async (...paths: string[]) => {
        const tabs = await chrome.tabs.query({ currentWindow: true });
        return paths.map((path) => tabs.find((t) => t.url === origin + path)!.id!) as [number, ...number[]];
      };
      const work = await chrome.tabs.group({ tabIds: await idsOf('/work-1', '/work-2') });
      await chrome.tabGroups.update(work, { title: 'Work', color: 'blue' });
      const untitled = await chrome.tabs.group({ tabIds: await idsOf('/shop') });
      await chrome.tabGroups.update(untitled, { color: 'pink' });
    }, TEST_ORIGIN);

    await dashboard.getByRole('button', { name: 'Save Window', exact: true }).first().click();
    await expect(dashboard.getByText('Saved 4 tabs in 3 collections')).toBeVisible();
    await expect(dashboard.getByRole('button', { name: /^Open Work/ })).toBeVisible();

    const groups = (await dashboard.evaluate(() => chrome.storage.local.get('tabGroups'))).tabGroups as TabGroup[];
    const saved = groups.map((g) => ({ name: g.name, color: g.color, paths: g.tabs.map((t) => t.url.replace(TEST_ORIGIN, '')) }));
    expect(saved).toHaveLength(3);
    expect(saved).toContainEqual({ name: 'Work', color: 'blue', paths: ['/work-1', '/work-2'] });
    expect(saved).toContainEqual({ name: undefined, color: 'pink', paths: ['/shop'] });
    expect(saved).toContainEqual({ name: undefined, color: undefined, paths: ['/loose'] });
    const open = await dashboard.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url));
    expect(open.filter((url) => url?.startsWith(TEST_ORIGIN))).toEqual([]);
    if (process.env.SHOT) await dashboard.screenshot({ path: process.env.SHOT });
  });
});

test.describe('theme', () => {
  for (const page of ['tabs.html', 'popup.html']) {
    test(`${page} applies a dark theme before the first paint`, async ({ context, openExtensionPage }) => {
      const setup = await openExtensionPage('tabs.html');
      await setup.evaluate(() => localStorage.setItem('twotab_theme_mode', 'midnight'));

      // Records the theme at the moment <body> is created: before that, nothing
      // can be painted, and the React app has not run yet.
      await context.addInitScript(() => {
        const record = () => {
          const root = document.documentElement;
          (window as unknown as { themeAtBody: unknown }).themeAtBody = {
            theme: root.getAttribute('data-theme'),
            dark: root.classList.contains('dark'),
          };
        };
        new MutationObserver((_, observer) => {
          if (document.body) {
            record();
            observer.disconnect();
          }
        }).observe(document, { childList: true, subtree: true });
      });

      const target = await openExtensionPage(page);
      const themeAtBody = await target.evaluate(() => (window as unknown as { themeAtBody: unknown }).themeAtBody);
      expect(themeAtBody).toEqual({ theme: 'midnight', dark: true });
    });
  }
});

test.describe('favicons', () => {
  test("Chrome's _favicon endpoint serves icons to extension pages", async ({ openExtensionPage }) => {
    const page = await openExtensionPage('tabs.html');
    const result = await page.evaluate(async (origin) => {
      const url = chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(`${origin}/x`)}&size=32`);
      const response = await fetch(url);
      // Chrome sends no content type here, so decode it to prove it is an image.
      const bitmap = await createImageBitmap(await response.blob());
      return { ok: response.ok, width: bitmap.width };
    }, TEST_ORIGIN);
    expect(result.ok).toBe(true);
    expect(result.width).toBeGreaterThan(0);
  });

  test('saved tabs show their favicons in the dashboard', async ({ openExtensionPage, openWebPage }) => {
    await openWebPage('/favicon-a');
    const dashboard = await openExtensionPage('tabs.html');
    await dashboard.evaluate(() => chrome.runtime.sendMessage({ action: 'saveAllWindows' }));
    await dashboard.reload();

    const icons = dashboard.locator('img[src*="/_favicon/"]');
    await expect(icons.first()).toBeVisible();
    const loaded = await icons.evaluateAll((imgs) =>
      (imgs as HTMLImageElement[]).map((img) => img.complete && img.naturalWidth > 0),
    );
    expect(loaded.length).toBeGreaterThan(0);
    expect(loaded.every(Boolean)).toBe(true);
  });
});

test.describe('ONNX Runtime files', () => {
  test('ship once and compile from the extension origin without web-accessible resources', async ({ openExtensionPage }) => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const root = resolve('.output/chrome-mv3');
    const wasmFiles = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('.wasm'));
    // One copy only: the bundled asset the embedding worker points at.
    expect(wasmFiles).toHaveLength(1);
    expect(wasmFiles[0]).toMatch(/^assets\/ort-wasm-simd-threaded\.asyncify-[\w-]+\.wasm$/);
    const worker = readdirSync(resolve(root, 'assets')).find((f) => /^embedding\.worker-.*\.js$/.test(f));
    expect(worker, 'the build should contain the embedding worker').toBeTruthy();
    const workerSource = readFileSync(resolve(root, 'assets', worker!), 'utf8');
    expect(workerSource).toContain(`/${wasmFiles[0]}`);

    const page = await openExtensionPage('tabs.html');
    const result = await page.evaluate(async (path) => {
      const wasm = await fetch(chrome.runtime.getURL(path));
      // Compiling needs 'wasm-unsafe-eval' in the extension CSP.
      const module = await WebAssembly.compile(await wasm.arrayBuffer());
      return { wasm: wasm.ok, exports: WebAssembly.Module.exports(module).length };
    }, wasmFiles[0]);
    expect(result.wasm).toBe(true);
    expect(result.exports).toBeGreaterThan(0);
  });
});

test.describe('clustering worker', () => {
  test('starts from the extension origin and groups tabs off the page thread', async ({ openExtensionPage }) => {
    const { readdirSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const file = readdirSync(resolve('.output/chrome-mv3/assets')).find((f) => /^clustering\.worker-.*\.js$/.test(f));
    expect(file, 'the build should contain the clustering worker').toBeTruthy();

    const page = await openExtensionPage('tabs.html');
    const result = await page.evaluate(async (path) => {
      // Two topics of three tabs, as unit vectors in their own directions.
      const vec = (dim: number, jitter: number) => {
        const v = new Float32Array(384);
        v[dim] = 1;
        v[100 + jitter] = 0.3;
        const n = Math.hypot(...v);
        return v.map((x) => x / n);
      };
      const titles = ['Python asyncio', 'Python typing', 'Python packaging', 'Bread starter', 'Bread flour', 'Bread oven'];
      const worker = new Worker(chrome.runtime.getURL(path), { type: 'module' });
      const progress: number[] = [];
      const response = await new Promise<any>((resolve, reject) => {
        worker.onmessage = (e) => {
          if (e.data.kind === 'progress') progress.push(e.data.fraction);
          else resolve(e.data);
        };
        worker.onerror = (e) => reject(new Error(e.message || 'worker failed to start'));
        worker.postMessage({
          tabs: titles.map((title, i) => ({ title, url: `https://example.com/${i}` })),
          embeddings: titles.map((_, i) => vec(i < 3 ? 0 : 1, i)),
        });
      });
      worker.terminate();
      return { ...response, progress };
    }, `assets/${file}`);

    expect(result.kind).toBe('done');
    expect(result.progress.at(-1)).toBe(1);
    expect(result.clusters.map((c: { tabIndices: number[] }) => c.tabIndices.sort())).toEqual([
      [0, 1, 2],
      [3, 4, 5],
    ]);
    expect(result.clusters.map((c: { name: string }) => c.name)).toEqual(['Python', 'Bread']);
  });
});

test.describe('narrow windows', () => {
  test('the header never overflows, the title and Save Window stay visible, and cards get fewer columns', async ({ openExtensionPage, serviceWorker }) => {
    await serviceWorker.evaluate(async () => {
      const tabs = [{ title: 'A tab', url: 'https://example.com/a' }];
      const date = new Date().toISOString();
      await chrome.storage.local.set({
        tabGroups: Array.from({ length: 6 }, (_, i) => ({ id: i + 1, name: `Collection ${i + 1}`, date, tabs })),
      });
    });
    const page = await openExtensionPage('tabs.html');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByText('Collection 1').waitFor();

    for (const width of [1440, 1024, 800, 700]) {
      await page.setViewportSize({ width, height: 800 });
      await expect
        .poll(async () => page.evaluate(() => {
          const header = document.querySelector('header')!;
          return header.scrollWidth <= header.clientWidth + 1;
        }), { message: `header fits at ${width}px` })
        .toBe(true);
      await expect
        .poll(async () => page.evaluate(() => {
          // Either fully shown, or deliberately visible to screen readers only.
          const title = document.querySelector('header h2')!;
          return title.classList.contains('sr-only') || title.scrollWidth <= title.clientWidth;
        }), { message: `page title not cut off at ${width}px` })
        .toBe(true);
      const save = page.getByRole('button', { name: /Save Window/ }).first();
      const box = (await save.boundingBox())!;
      expect(box.x + box.width, `Save Window visible at ${width}px`).toBeLessThanOrEqual(width);
      // Cards never get narrower than the minimum width (280 px) the grid allows.
      await expect
        .poll(async () => page.evaluate(() => document.querySelector('[data-group-id]')!.getBoundingClientRect().width), {
          message: `card width at ${width}px`,
        })
        .toBeGreaterThanOrEqual(280);
    }
  });
});

