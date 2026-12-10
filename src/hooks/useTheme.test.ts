import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useTheme } from './useTheme';
import { THEME_STORAGE_KEY, DEFAULT_THEME_MODE } from '@/lib/theme';
import { installChromeMock, type ChromeMock } from '../../tests/helpers/chromeMock';

type ViewTransition = { finished: Promise<void> };

describe('useTheme Hook & View Transition Ripple Architecture', () => {
  let mock: ChromeMock;
  let mediaQueryListeners: Array<() => void> = [];
  let prefersDark = true;
  let prefersReducedMotion = false;
  const html = document.documentElement;

  /** Installs document.startViewTransition for this test (removed in afterEach). */
  function installViewTransition(transition: Partial<ViewTransition> & { readyError?: Error } = {}) {
    const startViewTransition = vi.fn((cb: () => void) => {
      cb();
      return {
        // Created on demand so a rejection exists only once the hook can handle it.
        ready: transition.readyError ? Promise.reject(transition.readyError) : Promise.resolve(),
        finished: transition.finished ?? new Promise<void>(() => {}),
      };
    });
    Object.defineProperty(document, 'startViewTransition', {
      value: startViewTransition,
      configurable: true,
      writable: true,
    });
    return startViewTransition;
  }

  /** Installs documentElement.animate (or removes it with `null`) for this test. */
  function installAnimate(impl: ((...args: any[]) => any) | null) {
    Object.defineProperty(html, 'animate', { value: impl ?? undefined, configurable: true, writable: true });
  }

  /** An animate() stub that records its arguments and exposes onfinish. */
  function recordingAnimate() {
    const calls: { keyframes: any; options: any }[] = [];
    let onfinish: (() => void) | null = null;
    const animate = vi.fn((keyframes: any, options: any) => {
      calls.push({ keyframes, options });
      return {
        set onfinish(fn: () => void) {
          onfinish = fn;
        },
      };
    });
    installAnimate(animate);
    return { animate, calls, finish: () => onfinish?.() };
  }

  async function settledHook() {
    const hook = renderHook(() => useTheme());
    await act(async () => {
      await Promise.resolve();
    });
    return hook;
  }

  const emitThemeChange = (newValue: unknown, area = 'local') =>
    act(() => {
      mock.onChanged.emit({ [THEME_STORAGE_KEY]: { oldValue: 'midnight', newValue } }, area);
    });

  beforeEach(() => {
    mediaQueryListeners = [];
    prefersDark = true;
    prefersReducedMotion = false;
    localStorage.clear();
    html.className = '';
    html.removeAttribute('data-theme');
    html.style.colorScheme = '';
    document.body.innerHTML = '';

    mock = installChromeMock();

    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
      const base = {
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      };
      if (query.includes('prefers-color-scheme: dark')) {
        return {
          ...base,
          matches: prefersDark,
          addEventListener: vi.fn((_: string, fn: () => void) => mediaQueryListeners.push(fn)),
          removeEventListener: vi.fn((_: string, fn: () => void) => {
            mediaQueryListeners = mediaQueryListeners.filter((l) => l !== fn);
          }),
        } as unknown as MediaQueryList;
      }
      if (query.includes('prefers-reduced-motion')) {
        return { ...base, matches: prefersReducedMotion } as unknown as MediaQueryList;
      }
      return { ...base, matches: false } as unknown as MediaQueryList;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    // Remove own-property overrides so later tests see happy-dom's defaults.
    delete (document as { startViewTransition?: unknown }).startViewTransition;
    delete (html as { animate?: unknown }).animate;
    html.className = '';
    html.removeAttribute('data-theme');
    localStorage.clear();
  });

  it('initializes with default theme mode when storage is empty', async () => {
    expect(DEFAULT_THEME_MODE).toBe('midnight');
    const { result } = await settledHook();

    expect(result.current.themeMode).toBe('midnight');
    expect(result.current.resolvedTheme).toBe('dark');
    expect(html.classList.contains('dark')).toBe(true);
    expect(html.getAttribute('data-theme')).toBe('midnight');
  });

  it('restores the stored theme mode from chrome storage when localStorage is empty', async () => {
    mock.local.seed({ [THEME_STORAGE_KEY]: 'obsidian' });

    const { result } = renderHook(() => useTheme());
    await waitFor(() => expect(result.current.themeMode).toBe('obsidian'));

    expect(result.current.resolvedTheme).toBe('dark');
    expect(html.getAttribute('data-theme')).toBe('obsidian');
    // The DOM cache is warmed for zero-flash boots.
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('obsidian');
  });

  it('restores the stored theme mode synchronously from localStorage', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'paper');
    const { result } = renderHook(() => useTheme());
    expect(result.current.themeMode).toBe('paper');
    expect(result.current.resolvedTheme).toBe('light');
  });

  it('updates theme mode and persists to both storage engines', async () => {
    const { result } = await settledHook();

    await act(async () => {
      await result.current.setThemeMode('paper');
    });

    expect(result.current.themeMode).toBe('paper');
    expect(result.current.resolvedTheme).toBe('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('paper');
    expect(mock.local.data[THEME_STORAGE_KEY]).toBe('paper');
    expect(html.classList.contains('dark')).toBe(false);
    expect(html.style.colorScheme).toBe('light');
    expect(html.getAttribute('data-theme')).toBe('paper');
  });

  it('cycles theme mode sequentially through toggleTheme', async () => {
    const { result } = await settledHook();

    await act(async () => {
      await result.current.setThemeMode('dark');
    });
    expect(result.current.themeMode).toBe('dark');

    await act(async () => {
      result.current.toggleTheme();
    });
    expect(result.current.themeMode).toBe('light');

    await act(async () => {
      result.current.toggleTheme();
    });
    expect(result.current.themeMode).toBe('system');

    await act(async () => {
      result.current.toggleTheme();
    });
    expect(result.current.themeMode).toBe('dark');
    expect(mock.local.data[THEME_STORAGE_KEY]).toBe('dark');
  });

  describe('circular reveal', () => {
    it('animates a 1000ms clip-path ripple from the click point and cleans up when done', async () => {
      let resolveFinished: () => void = () => {};
      const finished = new Promise<void>((r) => {
        resolveFinished = r;
      });
      const startViewTransition = installViewTransition({ finished });
      const anim = recordingAnimate();

      const { result } = await settledHook();
      await act(async () => {
        await result.current.setThemeMode('nord', { clientX: 200, clientY: 150 });
      });

      expect(startViewTransition).toHaveBeenCalledTimes(1);
      expect(result.current.themeMode).toBe('nord');
      expect(html.getAttribute('data-theme')).toBe('nord');

      const endRadius = Math.hypot(
        Math.max(200, window.innerWidth - 200),
        Math.max(150, window.innerHeight - 150)
      );
      expect(anim.calls).toHaveLength(1);
      expect(anim.calls[0].keyframes).toEqual({
        clipPath: ['circle(0px at 200px 150px)', `circle(${endRadius}px at 200px 150px)`],
      });
      expect(anim.calls[0].options).toEqual({
        duration: 1000,
        easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
        pseudoElement: '::view-transition-new(root)',
      });

      // Child transitions stay disabled until the ripple ends.
      expect(html.classList.contains('theme-transitioning')).toBe(true);

      await act(async () => {
        anim.finish();
        resolveFinished();
        await finished;
      });
      expect(html.classList.contains('theme-transitioning')).toBe(false);
    });

    it('pins the ripple origin to the icon inside the clicked element (currentTarget)', async () => {
      installViewTransition();
      const anim = recordingAnimate();

      const button = document.createElement('button');
      button.innerHTML = '<span>label</span><svg></svg>';
      document.body.appendChild(button);
      vi.spyOn(button.querySelector('svg')!, 'getBoundingClientRect').mockReturnValue({
        left: 10,
        top: 20,
        width: 30,
        height: 40,
      } as DOMRect);

      const { result } = await settledHook();
      await act(async () => {
        await result.current.setThemeMode('ocean', { currentTarget: button, clientX: 999, clientY: 999 } as any);
      });

      // Centre of the svg (25, 40), not the pointer coordinates.
      expect(anim.calls[0].keyframes.clipPath[0]).toBe('circle(0px at 25px 40px)');
    });

    it('falls back to the header theme button when no event is given', async () => {
      installViewTransition();
      const anim = recordingAnimate();

      const themeBtn = document.createElement('button');
      themeBtn.title = 'Theme: Midnight';
      document.body.appendChild(themeBtn);
      vi.spyOn(themeBtn, 'getBoundingClientRect').mockReturnValue({
        left: 100,
        top: 8,
        width: 32,
        height: 32,
      } as DOMRect);

      const { result } = await settledHook();
      await act(async () => {
        await result.current.setThemeMode('ocean');
      });

      expect(anim.calls[0].keyframes.clipPath[0]).toBe('circle(0px at 116px 24px)');
    });

    it('falls back to the top-right corner when there is no event and no theme button', async () => {
      installViewTransition();
      const anim = recordingAnimate();

      const { result } = await settledHook();
      await act(async () => {
        await result.current.setThemeMode('ocean');
      });

      expect(anim.calls[0].keyframes.clipPath[0]).toBe(`circle(0px at ${window.innerWidth - 60}px 40px)`);
    });

    it('removes theme-transitioning when the transition `ready` promise rejects', async () => {
      installViewTransition({ readyError: new Error('aborted') });
      const anim = recordingAnimate();

      const { result } = await settledHook();
      await act(async () => {
        await result.current.setThemeMode('rose');
      });

      expect(anim.animate).not.toHaveBeenCalled();
      expect(html.classList.contains('theme-transitioning')).toBe(false);
      // The theme itself was still applied.
      expect(html.getAttribute('data-theme')).toBe('rose');
    });

    it('removes theme-transitioning right away when element.animate is unsupported', async () => {
      installViewTransition(); // `finished` never settles
      installAnimate(null);

      const { result } = await settledHook();
      await act(async () => {
        await result.current.setThemeMode('frost');
      });

      expect(html.classList.contains('theme-transitioning')).toBe(false);
      expect(html.getAttribute('data-theme')).toBe('frost');
    });

    it('bypasses startViewTransition when user prefers-reduced-motion', async () => {
      prefersReducedMotion = true;
      const startViewTransition = installViewTransition();

      const { result } = await settledHook();
      await act(async () => {
        await result.current.setThemeMode('amber');
      });

      expect(startViewTransition).not.toHaveBeenCalled();
      expect(result.current.themeMode).toBe('amber');
      expect(html.getAttribute('data-theme')).toBe('amber');
      expect(html.classList.contains('theme-transitioning')).toBe(false);
    });
  });

  describe('cross-context sync (chrome.storage.onChanged)', () => {
    it('ignores storage sync events during an active theme transition', async () => {
      const { result } = await settledHook();

      // A non-default mode, so "unchanged" cannot be confused with the default.
      await act(async () => {
        await result.current.setThemeMode('ocean');
      });
      expect(result.current.themeMode).toBe('ocean');

      html.classList.add('theme-transitioning');
      emitThemeChange('paper');

      expect(result.current.themeMode).toBe('ocean');
      expect(html.getAttribute('data-theme')).toBe('ocean');

      html.classList.remove('theme-transitioning');
      emitThemeChange('paper');

      expect(result.current.themeMode).toBe('paper');
      expect(result.current.resolvedTheme).toBe('light');
      expect(html.getAttribute('data-theme')).toBe('paper');
    });

    it('ignores invalid values and changes from storage areas other than local', async () => {
      const { result } = await settledHook();
      await act(async () => {
        await result.current.setThemeMode('ocean');
      });

      emitThemeChange('not-a-theme');
      emitThemeChange(undefined);
      emitThemeChange('paper', 'sync');
      emitThemeChange('paper', 'session');

      expect(result.current.themeMode).toBe('ocean');
      expect(html.getAttribute('data-theme')).toBe('ocean');
    });

    it('applies a real write from another context end to end', async () => {
      const { result } = await settledHook();
      await act(async () => {
        await chrome.storage.local.set({ [THEME_STORAGE_KEY]: 'nord' });
      });
      expect(result.current.themeMode).toBe('nord');
      expect(html.getAttribute('data-theme')).toBe('nord');
    });
  });

  it('reacts dynamically to OS color scheme changes when in system mode', async () => {
    mock.local.seed({ [THEME_STORAGE_KEY]: 'system' });
    localStorage.setItem(THEME_STORAGE_KEY, 'system');

    const { result } = await settledHook();
    expect(result.current.themeMode).toBe('system');
    expect(result.current.resolvedTheme).toBe('dark');

    prefersDark = false;
    await act(async () => {
      for (const listener of mediaQueryListeners) listener();
    });

    await waitFor(() => {
      expect(result.current.resolvedTheme).toBe('light');
    });
    expect(html.classList.contains('dark')).toBe(false);
    expect(html.style.colorScheme).toBe('light');
  });

  it('ignores OS color scheme changes when not in system mode', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'ocean');
    const { result } = await settledHook();

    prefersDark = false;
    await act(async () => {
      for (const listener of mediaQueryListeners) listener();
      await Promise.resolve();
    });

    expect(result.current.resolvedTheme).toBe('dark');
    expect(html.getAttribute('data-theme')).toBe('ocean');
  });

  it('removes its storage and media listeners on unmount', async () => {
    const { unmount } = await settledHook();
    expect(mock.onChanged.listeners).toHaveLength(1);
    expect(mediaQueryListeners).toHaveLength(1);

    unmount();

    expect(mock.onChanged.listeners).toHaveLength(0);
    expect(mediaQueryListeners).toHaveLength(0);
  });
});
