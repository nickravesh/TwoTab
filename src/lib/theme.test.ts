import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import {
  THEME_STORAGE_KEY,
  DEFAULT_THEME_MODE,
  THEME_PALETTES,
  VALID_MODES,
  getStoredThemeMode,
  setStoredThemeMode,
  resolveTheme,
  resolvePalette,
  applyThemeToDOM,
} from './theme';
import { installChromeMock, type ChromeMock } from '../../tests/helpers/chromeMock';

/** Makes window.matchMedia report the given OS color-scheme preference. */
const preferDark = (dark: boolean) =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: dark && query.includes('dark'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as unknown as MediaQueryList
  );

describe('TwoTab Theme Engine Unit Tests', () => {
  let mock: ChromeMock;
  const root = () => document.documentElement;

  beforeEach(() => {
    mock = installChromeMock();
    root().classList.remove('dark');
    root().removeAttribute('data-theme');
    root().style.colorScheme = '';
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    root().classList.remove('dark');
    root().removeAttribute('data-theme');
    root().style.colorScheme = '';
    localStorage.clear();
  });

  // ---------------------------------------------------------------------------
  // 1. Theme Resolution & Palettes
  // ---------------------------------------------------------------------------
  it('resolveTheme: resolves dark palette modes to "dark"', () => {
    expect(resolveTheme('dark')).toBe('dark');
    expect(resolveTheme('midnight')).toBe('dark');
    expect(resolveTheme('obsidian')).toBe('dark');
    expect(resolveTheme('nord')).toBe('dark');
    expect(resolveTheme('ocean')).toBe('dark');
    expect(resolveTheme('amber')).toBe('dark');
  });

  it('resolveTheme: resolves light palette modes to "light"', () => {
    expect(resolveTheme('light')).toBe('light');
    expect(resolveTheme('paper')).toBe('light');
    expect(resolveTheme('frost')).toBe('light');
    expect(resolveTheme('rose')).toBe('light');
  });

  it('resolvePalette: maps legacy and specific theme modes to valid palettes', () => {
    expect(resolvePalette('dark')).toBe('midnight');
    expect(resolvePalette('midnight')).toBe('midnight');
    expect(resolvePalette('obsidian')).toBe('obsidian');
    expect(resolvePalette('nord')).toBe('nord');
    expect(resolvePalette('ocean')).toBe('ocean');
    expect(resolvePalette('amber')).toBe('amber');
    expect(resolvePalette('light')).toBe('light');
    expect(resolvePalette('paper')).toBe('paper');
    expect(resolvePalette('frost')).toBe('frost');
    expect(resolvePalette('rose')).toBe('rose');
  });

  it('resolveTheme: "system" follows a dark OS preference', () => {
    preferDark(true);
    expect(resolveTheme('system')).toBe('dark');
    expect(resolvePalette('system')).toBe('midnight');
  });

  it('resolveTheme: "system" follows a light OS preference', () => {
    preferDark(false);
    expect(resolveTheme('system')).toBe('light');
    expect(resolvePalette('system')).toBe('light');
  });

  it('THEME_PALETTES: defines 9 curated palettes with complete metadata', () => {
    expect(THEME_PALETTES.map((p) => p.id).sort()).toEqual(
      ['amber', 'frost', 'light', 'midnight', 'nord', 'obsidian', 'ocean', 'paper', 'rose']
    );
    for (const p of THEME_PALETTES) {
      expect(p.name).toBeTruthy();
      expect(p.description).toBeTruthy();
      expect(p.bgHex).toMatch(/^#[0-9a-f]{6}$/i);
      expect(p.accentHex).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  // ---------------------------------------------------------------------------
  // 2. DOM Class, Attribute, and Style Application (real happy-dom document)
  // ---------------------------------------------------------------------------
  it('applyThemeToDOM: adds "dark" class, sets data-theme, and sets color-scheme for dark mode', () => {
    const resolved = applyThemeToDOM('obsidian');
    expect(resolved).toBe('dark');
    expect(root().classList.contains('dark')).toBe(true);
    expect(root().style.colorScheme).toBe('dark');
    expect(root().getAttribute('data-theme')).toBe('obsidian');
  });

  it('applyThemeToDOM: removes "dark" class and sets data-theme for light mode', () => {
    root().classList.add('dark');
    root().style.colorScheme = 'dark';

    const resolved = applyThemeToDOM('paper');
    expect(resolved).toBe('light');
    expect(root().classList.contains('dark')).toBe(false);
    expect(root().style.colorScheme).toBe('light');
    expect(root().getAttribute('data-theme')).toBe('paper');
  });

  it('applyThemeToDOM("system") applies the palette matching the OS preference', () => {
    preferDark(false);
    expect(applyThemeToDOM('system')).toBe('light');
    expect(root().getAttribute('data-theme')).toBe('light');
    expect(root().classList.contains('dark')).toBe(false);

    preferDark(true);
    expect(applyThemeToDOM('system')).toBe('dark');
    expect(root().getAttribute('data-theme')).toBe('midnight');
    expect(root().classList.contains('dark')).toBe(true);
  });

  it('applyThemeToDOM caches the mode (not the resolved palette) in localStorage', () => {
    preferDark(true);
    applyThemeToDOM('system');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('system');
    applyThemeToDOM('rose');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('rose');
  });

  // ---------------------------------------------------------------------------
  // 3. Storage Persistence
  // ---------------------------------------------------------------------------
  it('getStoredThemeMode: returns the default if nothing is stored', async () => {
    expect(await getStoredThemeMode()).toBe(DEFAULT_THEME_MODE);
  });

  it('setStoredThemeMode: writes both stores and getStoredThemeMode retrieves it', async () => {
    await setStoredThemeMode('ocean');
    expect(mock.local.data[THEME_STORAGE_KEY]).toBe('ocean');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('ocean');
    expect(await getStoredThemeMode()).toBe('ocean');

    await setStoredThemeMode('system');
    expect(mock.local.data[THEME_STORAGE_KEY]).toBe('system');
    expect(await getStoredThemeMode()).toBe('system');
  });

  it('getStoredThemeMode: reads chrome.storage when the localStorage cache is empty', async () => {
    mock.local.seed({ [THEME_STORAGE_KEY]: 'frost' });
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(await getStoredThemeMode()).toBe('frost');
  });

  it('getStoredThemeMode: prefers the localStorage cache over chrome.storage', async () => {
    mock.local.seed({ [THEME_STORAGE_KEY]: 'frost' });
    localStorage.setItem(THEME_STORAGE_KEY, 'amber');
    expect(await getStoredThemeMode()).toBe('amber');
  });

  it('getStoredThemeMode: an invalid cached mode falls through to chrome.storage', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'neon-pink');
    mock.local.seed({ [THEME_STORAGE_KEY]: 'nord' });
    expect(await getStoredThemeMode()).toBe('nord');
  });

  it('getStoredThemeMode: invalid cached and stored modes fall back to the default', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'neon-pink');
    mock.local.seed({ [THEME_STORAGE_KEY]: 42 });
    expect(await getStoredThemeMode()).toBe(DEFAULT_THEME_MODE);
  });

  it('getStoredThemeMode: a failed chrome.storage read falls back to the default', async () => {
    mock.chrome.storage.local.get = vi.fn(() => Promise.reject(new Error('IO error')));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await getStoredThemeMode()).toBe(DEFAULT_THEME_MODE);
    expect(errorSpy).toHaveBeenCalled();
  });

  it('VALID_MODES covers system, dark and every palette', () => {
    expect([...VALID_MODES].sort()).toEqual(['dark', 'system', ...THEME_PALETTES.map((p) => p.id)].sort());
  });
});

describe('pre-paint theme bootstrap (public/theme-init.js)', () => {
  it('lists exactly the dark palettes from THEME_PALETTES', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { THEME_PALETTES } = await import('./theme');
    const source = fs.readFileSync(path.resolve(process.cwd(), 'public/theme-init.js'), 'utf8');
    const match = source.match(/DARK_PALETTES\s*=\s*\[([^\]]*)\]/);
    expect(match).not.toBeNull();
    const listed = match![1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean).sort();
    const expected = THEME_PALETTES.filter((p) => p.category === 'dark').map((p) => p.id).sort();
    expect(listed).toEqual(expected);
  });

  it('is referenced as an external script, never inline (MV3 CSP)', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    for (const page of ['src/entrypoints/popup/index.html', 'src/entrypoints/tabs/index.html']) {
      const html = fs.readFileSync(path.resolve(process.cwd(), page), 'utf8');
      expect(html).toContain('<script src="/theme-init.js"></script>');
      expect(html).not.toMatch(/<script>\s*\(function/);
    }
  });
});
