// Guards the design-token architecture (AGENTS.md §3): UI colours come from the
// semantic HSL tokens in tailwind.css, so every theme can restyle them. A raw
// Tailwind palette class (text-blue-400, bg-orange-600…) ignores the theme and
// usually needs a dark: twin, so new ones fail here.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const SRC = join(ROOT, 'src');

const PALETTE =
  'red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone';
const UTILITY =
  'bg|text|border|border-[trblxy]|ring|ring-offset|outline|fill|stroke|from|via|to|divide|decoration|shadow|accent|caret|placeholder';
const RAW_PALETTE_CLASS = new RegExp(
  String.raw`(?<![\w-])(?:[a-z0-9-]+:)*(?:${UTILITY})-(?:${PALETTE})-\d{2,3}(?:\/\d+)?(?![\w-])`,
  'g',
);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** The custom properties declared in one `[data-theme="…"]` block. */
function themeBlocks(css: string): Map<string, Set<string>> {
  const blocks = new Map<string, Set<string>>();
  const blockRe = /\[data-theme="([\w-]+)"\]\s*\{([^}]*)\}/g;
  for (const match of css.matchAll(blockRe)) {
    // Selector lists such as `.dark, [data-theme="midnight"] {` still match.
    // Override blocks (the OLED variant) add to the theme's base palette.
    const vars = blocks.get(match[1]) ?? new Set<string>();
    for (const m of match[2].matchAll(/--([\w-]+)\s*:/g)) vars.add(m[1]);
    blocks.set(match[1], vars);
  }
  return blocks;
}

describe('design tokens', () => {
  it('the pattern recognises raw palette classes and leaves semantic ones alone', () => {
    const find = (s: string) => s.match(RAW_PALETTE_CLASS) ?? [];
    expect(find('text-blue-400 dark:bg-purple-500/10 hover:border-orange-600')).toEqual([
      'text-blue-400',
      'dark:bg-purple-500/10',
      'hover:border-orange-600',
    ]);
    expect(find('text-info bg-archive/15 border-highlight/30 text-muted-foreground bg-destructive/10')).toEqual([]);
  });

  it('no component uses raw Tailwind palette colours', () => {
    const offenders = sourceFiles(SRC).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, i) =>
          (line.match(RAW_PALETTE_CLASS) ?? []).map((cls) => `${relative(ROOT, file)}:${i + 1}  ${cls}`),
        ),
    );
    // Use a semantic token instead (text-info, bg-archive/15, border-highlight/30…),
    // or add one to src/assets/tailwind.css and tailwind.config.js for every theme.
    expect(offenders).toEqual([]);
  });

  it('solid warning surfaces use their own text colour, never white', () => {
    // White on the warning colour is only 2.0–2.8:1.
    const whiteOnWarning = /(?<![\w-])bg-warning(?![\w/-])[^"'`]*(?<![\w-])text-white|(?<![\w-])text-white[^"'`]*(?<![\w-])bg-warning(?![\w/-])/;
    expect(whiteOnWarning.test('h-6 bg-warning hover:bg-warning/90 text-white')).toBe(true);
    const offenders = sourceFiles(SRC).filter((file) => whiteOnWarning.test(readFileSync(file, 'utf8')));
    expect(offenders.map((file) => relative(ROOT, file))).toEqual([]);
  });

  describe('text contrast (WCAG AA, 4.5:1)', () => {
    type Rgb = [number, number, number];
    const parse = (value: string): Rgb => {
      const [h, s, l] = value.split(' ').map((x) => parseFloat(x));
      const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
      const f = (n: number) => l / 100 - a * Math.max(-1, Math.min(((n + h / 30) % 12) - 3, 9 - ((n + h / 30) % 12), 1));
      return [f(0), f(8), f(4)];
    };
    const luminance = (c: Rgb) => {
      const [r, g, b] = c.map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: Rgb, b: Rgb) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const tint = (base: Rgb, top: Rgb, alpha: number) => base.map((b, i) => top[i] * alpha + b * (1 - alpha)) as Rgb;

    const css = readFileSync(join(SRC, 'assets', 'tailwind.css'), 'utf8');
    const themes = [...css.matchAll(/\[data-theme="(\w+)"\] \{([^}]*)\}/g)]
      .map(([, name, body]) => ({
        name,
        color: Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([\d.]+ [\d.]+% [\d.]+%)/g)].map((m) => [m[1], parse(m[2])])) as Record<string, Rgb>,
      }))
      .filter((t) => t.color.primary);

    it('covers all nine themes', () => expect(themes).toHaveLength(9));

    it.each(themes)('$name', ({ color }) => {
      const surfaces = [color.card, color.background, color.popover, color.muted];
      const failures: string[] = [];
      const check = (what: string, text: Rgb, backgrounds: Rgb[]) => {
        const worst = Math.min(...backgrounds.map((b) => contrast(text, b)));
        if (worst < 4.5) failures.push(`${what}: ${worst.toFixed(2)}`);
      };
      check('muted text', color['muted-foreground'], surfaces);
      for (const hue of ['primary', 'destructive', 'success', 'warning', 'info', 'archive', 'highlight']) {
        // Also on the hue's own tint, as in "bg-primary/15 text-primary" (Restore) and its hover state.
        const tints = [color.card, color.background].flatMap((b) => [tint(b, color[hue], 0.1), tint(b, color[hue], hue === 'primary' ? 0.25 : 0.15)]);
        check(`text-${hue}`, color[`${hue}-text`], [...surfaces, ...tints]);
      }
      for (const fill of ['primary', 'destructive', 'success', 'warning', 'info', 'archive']) {
        check(`text on bg-${fill}`, color[`${fill}-foreground`], [color[fill]]);
      }
      expect(failures).toEqual([]);
    });

    it('muted text is never faded further', () => {
      const faded = sourceFiles(SRC).flatMap((file) => readFileSync(file, 'utf8').match(/(?<![\w-])text-muted-foreground\/\d+/g) ?? []);
      expect(faded).toEqual([]);
    });
  });

  it('text sizes are rem steps, so UI Scale reaches all of them, and none is below 11px at Standard', () => {
    const fixed = sourceFiles(SRC)
      .filter((file) => file.endsWith('.tsx'))
      .flatMap((file) => (readFileSync(file, 'utf8').match(/\btext-\[[\d.]+(?:px|rem|em)\]/g) ?? []).map((cls) => `${relative(ROOT, file)}  ${cls}`));
    expect(fixed).toEqual([]);
    const config = readFileSync(join(ROOT, 'tailwind.config.js'), 'utf8');
    const smallest = Number(config.match(/'2xs': \['([\d.]+)rem'/)![1]);
    expect(smallest * 14).toBeGreaterThanOrEqual(11);
  });

  it('every theme defines every status and category token', () => {
    const css = readFileSync(join(SRC, 'assets', 'tailwind.css'), 'utf8');
    const blocks = themeBlocks(css);
    expect(blocks.size).toBeGreaterThanOrEqual(9);

    const required = ['success', 'warning', 'info', 'archive', 'highlight', 'destructive'].flatMap((t) => [
      t,
      `${t}-foreground`,
    ]);
    for (const [theme, vars] of blocks) {
      const missing = required.filter((name) => !vars.has(name));
      expect({ theme, missing }).toEqual({ theme, missing: [] });
    }
  });

  it('every token the Tailwind config maps to is declared in the light theme', () => {
    const config = readFileSync(join(ROOT, 'tailwind.config.js'), 'utf8');
    const css = readFileSync(join(SRC, 'assets', 'tailwind.css'), 'utf8');
    const light = themeBlocks(css).get('light');
    expect(light).toBeDefined();
    const referenced = [...config.matchAll(/var\(--([\w-]+)\)/g)]
      .map((m) => m[1])
      .filter((name) => !name.startsWith('radix-')); // set at runtime by Radix
    const missing = [...new Set(referenced)].filter((name) => !light!.has(name));
    expect(missing).toEqual([]);
  });
});
