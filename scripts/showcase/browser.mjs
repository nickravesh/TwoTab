// Launches the built extension in Playwright's Chromium with the demo library.
// No demo site is ever visited: every demo URL is answered by a local stub page
// whose favicon comes from the cache, so Chrome's own favicon database fills up
// as it would for a real person, and the dashboard shows real site icons. The
// only other request that can leave the machine is the AI model download, when
// node_modules has no copy of it.
import { chromium } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TABS, archived, domains } from './library.mjs';

const root = (p) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
export const EXTENSION = root('.output/chrome-mv3');
export const CACHE = root('.cache/showcase');
const FAVICONS = `${CACHE}/favicons`;
const MODEL = root('node_modules/@huggingface/transformers/.cache/Xenova/all-MiniLM-L6-v2');

/** Fetches each demo domain's favicon once (the only network use). */
export async function ensureFavicons() {
  mkdirSync(FAVICONS, { recursive: true });
  const missing = domains().filter((d) => !existsSync(`${FAVICONS}/${d}.png`));
  for (const domain of missing) {
    // Hosts whose icon lives on another of the owner's domains.
    const source = { 'rust-lang.github.io': 'www.rust-lang.org' }[domain] ?? domain;
    const res = await fetch(`https://www.google.com/s2/favicons?domain=${source}&sz=64`);
    if (!res.ok) throw new Error(`favicon ${domain}: HTTP ${res.status}`);
    writeFileSync(`${FAVICONS}/${domain}.png`, Buffer.from(await res.arrayBuffer()));
  }
  return missing.length;
}

const allTabs = () => [...Object.values(TABS).flat(), ...archived().flatMap((g) => g.tabs.map((t) => [t.title, t.url]))];

/**
 * @param {{ width?: number, height?: number, scale?: number }} [opts]
 */
export async function launch({ width = 1280, height = 800, scale = 2 } = {}) {
  if (!existsSync(`${EXTENSION}/manifest.json`)) throw new Error('No build at .output/chrome-mv3: run `npm run build` first.');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    viewport: { width, height },
    deviceScaleFactor: scale,
    colorScheme: 'dark',
    reducedMotion: 'no-preference',
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`, '--hide-scrollbars'],
  });

  const titles = new Map(allTabs().map(([title, url]) => [url, title]));
  const hosts = new Set(domains());
  await context.route('https://**/*', async (route) => {
    const url = new URL(route.request().url());
    // The AI model: the copy `npm run eval` leaves in node_modules when there
    // is one, otherwise the real download, as the extension itself does it.
    if (url.hostname === 'huggingface.co' || url.hostname.endsWith('.hf.co')) {
      const file = url.pathname.split('/resolve/main/')[1];
      if (file && existsSync(`${MODEL}/${file}`)) return route.fulfill({ body: readFileSync(`${MODEL}/${file}`) });
      return route.continue();
    }
    if (!hosts.has(url.hostname)) return route.abort();
    if (url.pathname === '/__showcase-favicon.png') {
      return route.fulfill({ contentType: 'image/png', body: readFileSync(`${FAVICONS}/${url.hostname}.png`) });
    }
    const title = titles.get(url.href) ?? url.hostname;
    return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><meta charset="utf-8"><title>${title.replace(/</g, '&lt;')}</title><link rel="icon" href="/__showcase-favicon.png"><body style="background:#fff">`,
    });
  });

  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const id = new URL(worker.url()).host;

  // Visit every demo page once so Chrome records its favicon.
  const page = await context.newPage();
  for (const [, url] of allTabs()) {
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForTimeout(60);
  }
  await page.close();

  return { context, id, url: (path) => `chrome-extension://${id}/${path}` };
}

/** Seeds storage and the theme before the extension page renders. */
export async function seed(page, { groups, archivedGroups = [], theme = 'midnight', prefs = {} }) {
  await page.evaluate(
    async ({ groups, archivedGroups, theme, prefs }) => {
      localStorage.setItem('twotab_theme_mode', theme);
      await chrome.storage.local.clear();
      await chrome.storage.local.set({
        tabGroups: groups,
        archivedGroups,
        twotab_theme_mode: theme,
        // Nothing counts as newly saved, so no "Sort new tabs" banner.
        twotab_sorted_through: Date.now() + 864e5,
        twotab_user_preferences: prefs,
      });
    },
    { groups, archivedGroups, theme, prefs },
  );
}
