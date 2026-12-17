// Step 1 of the README showcase: photographs the real, built extension.
// Writes PNGs and a meta.json of element positions to .cache/showcase/raw,
// which render.mjs then places into the scenes.
//
//   npm run build && node scripts/showcase/capture.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { CACHE, ensureFavicons, launch, seed } from './browser.mjs';
import { archived, library, savedWindow, unsortedLibrary } from './library.mjs';

const RAW = `${CACHE}/raw`;
mkdirSync(RAW, { recursive: true });

/** Dark scenes use the default theme; light scenes use its light twin. */
export const MODES = { dark: 'midnight', light: 'light' };
export const PALETTES = ['midnight', 'light', 'nord', 'rose', 'amber', 'frost', 'ocean', 'paper', 'obsidian'];

// The dashboard as the hero shows it: sidebar folded to its rail, so the
// collections get the room.
const DASH = { width: 1040, height: 660 };
const PREFS = { sidebarCollapsed: true };

const fetched = await ensureFavicons();
if (fetched) console.log(`Cached ${fetched} favicons.`);

const { context, url } = await launch(DASH);
const page = await context.newPage();
const meta = {};

const box = async (locator) => {
  const b = await locator.boundingBox();
  if (!b) throw new Error(`No box for ${locator}`);
  return { x: b.x, y: b.y, width: b.width, height: b.height };
};
const settle = () => page.waitForTimeout(900);
const setTheme = async (theme) => {
  // A storage change re-themes open pages without the ripple, keeping the
  // layout identical between shots.
  await page.evaluate((t) => {
    localStorage.setItem('twotab_theme_mode', t);
    return chrome.storage.local.set({ twotab_theme_mode: t });
  }, theme);
  await settle();
};
const shoot = (name, clip) => page.screenshot({ path: `${RAW}/${name}.png`, ...(clip ? { clip } : {}) });

async function open(path, viewport, groups) {
  await page.setViewportSize(viewport);
  await page.goto(url(path));
  await page.evaluate(() => localStorage.setItem('twotab_sidebar_collapsed', 'true'));
  await seed(page, { groups, archivedGroups: archived(), prefs: PREFS });
  await page.reload();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(1600);
}

// 1. The dashboard right after Save Window, in every theme (hero + ripple).
await open('tabs.html', DASH, [savedWindow(), ...library()]);
meta.dashboard = {
  viewport: DASH,
  card: await box(page.locator('[data-group-id]').first()),
  restore: await box(page.getByRole('button', { name: 'Restore', exact: true }).first()),
  theme: await box(page.getByTitle(/^Theme:/)),
};
for (const palette of PALETTES) {
  await setTheme(palette);
  await shoot(`dashboard-${palette}`);
}

// 2. The popup, before the save.
const POPUP = { width: 360, height: 580 };
await open('popup.html', POPUP, library());
const popupBody = await box(page.locator('body > *').first());
meta.popup = {
  size: { width: popupBody.width, height: popupBody.height },
  save: await box(page.getByRole('button', { name: /^Save Window/ }).first()),
};
for (const [mode, theme] of Object.entries(MODES)) {
  await setTheme(theme);
  await shoot(`popup-${mode}`, popupBody);
}

// 3. The Inspector, open on the Kyoto collection.
const WIDE = { width: 1280, height: 800 };
await open('tabs.html', WIDE, [savedWindow(), ...library()]);
await page.getByTitle('Open collection').nth(1).click();
await page.waitForTimeout(900);
meta.inspector = { viewport: WIDE, dialog: await box(page.getByRole('dialog').first()) };
for (const [mode, theme] of Object.entries(MODES)) {
  await setTheme(theme);
  await shoot(`inspector-${mode}`);
}

// 4. Intelligent Grouping, reviewing two unsorted windows. The model is
// served from node_modules, so this runs offline.
await open('tabs.html', WIDE, unsortedLibrary());
await page.getByRole('button', { name: 'Group Intelligently' }).click();
await page.getByRole('button', { name: 'Organize' }).click();
await page.getByRole('button', { name: 'Download & Enable' }).click();
await page.getByRole('button', { name: /^Apply Grouping/ }).waitFor({ timeout: 120_000 });
await page.waitForTimeout(1200);
meta.grouping = { viewport: WIDE, dialog: await box(page.getByRole('dialog').last()) };
for (const [mode, theme] of Object.entries(MODES)) {
  await setTheme(theme);
  await shoot(`grouping-${mode}`);
}

writeFileSync(`${RAW}/meta.json`, JSON.stringify(meta, null, 2));
await context.close();
console.log(`Captured to ${RAW}`);
