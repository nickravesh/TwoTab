// Step 2 of the README showcase: places the captures into the scenes and
// renders them to .github/assets. Animated scenes are stepped frame by frame
// (no real-time playback), so every run produces the same pictures.
//
//   node scripts/showcase/render.mjs            # everything
//   node scripts/showcase/render.mjs hero       # one scene
//   node scripts/showcase/render.mjs hero --at 3.2,4.6   # preview frames
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CACHE } from './browser.mjs';
import { TABS } from './library.mjs';

const root = (p) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const OUT = root('.github/assets');
const ORIGIN = 'https://showcase.twotab.test';
const DIRS = {
  scenes: fileURLToPath(new URL('./scenes', import.meta.url)),
  raw: `${CACHE}/raw`,
  favicons: `${CACHE}/favicons`,
  public: root('public'),
};
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

const args = process.argv.slice(2);
const only = args.filter((a) => !a.startsWith('--') && !/^[\d.,]+$/.test(a));
const atIndex = args.indexOf('--at');
const previewTimes = atIndex >= 0 ? args[atIndex + 1].split(',').map(Number) : null;

if (!existsSync(`${DIRS.raw}/meta.json`)) throw new Error('No captures: run `node scripts/showcase/capture.mjs` first.');
const meta = JSON.parse(readFileSync(`${DIRS.raw}/meta.json`, 'utf8'));
mkdirSync(OUT, { recursive: true });

/**
 * Every visual: the scene file, its size in CSS px (rendered at 2x unless
 * `scale` says otherwise), whether it moves, and which colour modes it has.
 */
const SCENES = {
  hero: { file: 'hero', height: 500, animated: true },
  inspector: {
    file: 'still', height: 470,
    scene: { image: 'inspector', viewport: meta.inspector.viewport, region: meta.inspector.dialog, width: 560, top: 42 },
  },
  grouping: {
    file: 'still', height: 470,
    scene: { image: 'grouping', viewport: meta.grouping.viewport, region: meta.grouping.dialog, width: 920, left: 52, top: 42 },
  },
  themes: { file: 'themes', height: 480, animated: true },
  privacy: { file: 'privacy', width: 400, height: 600, modes: ['light'] },
  social: { file: 'social', width: 640, height: 320, modes: ['dark'] },
  download: { file: 'button', width: 260, height: 72 },
};

const browser = await chromium.launch();

async function openScene(def, mode) {
  const page = await browser.newPage({ viewport: { width: def.width ?? 800, height: def.height }, deviceScaleFactor: def.scale ?? 2 });
  await page.route(`${ORIGIN}/**`, (route) => {
    const [, dir, ...rest] = new URL(route.request().url()).pathname.split('/');
    const file = `${DIRS[dir]}/${decodeURIComponent(rest.join('/'))}`;
    if (!DIRS[dir] || !existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
  });
  await page.addInitScript((data) => { window.SHOWCASE = data; }, {
    mode,
    meta,
    raw: `${ORIGIN}/raw/`,
    favicons: `${ORIGIN}/favicons/`,
    logo: `${ORIGIN}/public/icons/logo.svg`,
    tabs: TABS.window,
    scene: def.scene ?? null,
  });
  page.on('pageerror', (e) => { throw e; });
  await page.goto(`${ORIGIN}/scenes/${def.file}.html`);
  await page.evaluate(() => window.ready);
  return page;
}

const stageClip = (page) => page.locator('[data-clip], .stage').first().boundingBox();
const kb = (file) => `${Math.round(statSync(file).size / 1024)} KB`;

async function renderScene(name, def) {
  const modes = def.modes ?? ['dark', 'light'];
  for (const mode of modes) {
    const page = await openScene(def, mode);
    const out = modes.length > 1 ? `${name}-${mode}` : name;
    const clip = await stageClip(page);
    const shot = (path) => page.screenshot({ path, clip, omitBackground: true });

    if (previewTimes) {
      for (const t of previewTimes) {
        await page.evaluate((t) => window.render(t), t);
        const path = `${CACHE}/preview-${name}-${mode}-${t}.png`;
        await shot(path);
        console.log(path);
      }
      await page.close();
      continue;
    }

    if (!def.animated) {
      const file = `${OUT}/${out}.png`;
      await shot(file);
      console.log(`${file} (${kb(file)})`);
      await page.close();
      continue;
    }

    const { fps, duration, still } = await page.evaluate(() => ({ fps: window.FPS, duration: window.DURATION, still: window.STILL }));
    const frames = `${CACHE}/frames/${name}-${mode}`;
    rmSync(frames, { recursive: true, force: true });
    mkdirSync(frames, { recursive: true });
    const count = Math.round(fps * duration);
    for (let f = 0; f < count; f++) {
      await page.evaluate((t) => window.render(t), f / fps);
      await shot(`${frames}/${String(f).padStart(4, '0')}.png`);
    }
    // A still for people who prefer reduced motion, and for slow connections.
    await page.evaluate((t) => window.render(t), still);
    const png = `${OUT}/${out}.png`;
    await shot(png);

    const webp = `${OUT}/${out}.webp`;
    const list = Array.from({ length: count }, (_, f) => `${frames}/${String(f).padStart(4, '0')}.png`);
    execFileSync('img2webp', ['-loop', '0', '-mixed', '-q', '82', '-m', '6', '-d', String(Math.round(1000 / fps)), ...list, '-o', webp], { stdio: 'ignore' });
    console.log(`${webp} (${kb(webp)}), ${png} (${kb(png)})`);
    await page.close();
  }
}

for (const [name, scene] of Object.entries(SCENES)) {
  if (only.length && !only.includes(name)) continue;
  await renderScene(name, scene);
}
await browser.close();
