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
