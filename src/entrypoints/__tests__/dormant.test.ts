import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest';

/**
 * dormant/main.ts runs at import time: it reads window.location, writes the
 * DOM, and registers wake listeners on document and window. Every test
 * re-imports it, so all of that state is set up per test and torn down in
 * afterEach to keep the tests order-independent.
 */
describe('Dormant Tab Engine (dormant/main.ts)', () => {
  let replaceSpy: MockInstance<(url: string | URL) => void>;
  let docAddListener: MockInstance;
  let winAddListener: MockInstance;
  const originalTitle = document.title;

  /** Navigates the test page to the dormant URL with the given params. */
  function openDormant(params: Record<string, string>) {
    const query = new URLSearchParams(params).toString();
    window.history.replaceState({}, '', `/dormant.html${query ? `?${query}` : ''}`);
  }

  /** Makes the page hidden/unfocused (or visible) until afterEach restores it. */
  function setVisibility(hidden: boolean, focused = !hidden) {
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
    vi.spyOn(document, 'hasFocus').mockReturnValue(focused);
  }

  async function boot() {
    await import('../dormant/main');
  }

  const statusText = () => document.getElementById('statusText')!.textContent ?? '';
  const spinner = () => document.querySelector('.spinner') as HTMLElement;

  beforeEach(() => {
    vi.resetModules();
    document.head.innerHTML = '';
    document.body.innerHTML = `
      <div id="statusText">Loading dormant tab...</div>
      <div class="spinner"></div>
    `;
    vi.stubGlobal('chrome', { runtime: { id: 'twotab-test-extension-id' } });

    // Real navigation would tear down the test page; record it instead.
    replaceSpy = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
    // Track listeners main.ts registers so they can be removed after the test.
    docAddListener = vi.spyOn(document, 'addEventListener');
    winAddListener = vi.spyOn(window, 'addEventListener');
  });

  afterEach(() => {
    for (const [type, listener] of docAddListener.mock.calls) {
      document.removeEventListener(type as string, listener as EventListener);
    }
    for (const [type, listener] of winAddListener.mock.calls) {
      window.removeEventListener(type as string, listener as EventListener);
    }
    vi.restoreAllMocks();
    // Remove the own-property override so the prototype getter applies again.
    delete (document as { hidden?: boolean }).hidden;
    document.title = originalTitle;
    window.history.replaceState({}, '', '/');
  });

  it('has the colours of every theme, and picks the theme before the first paint', () => {
    const html = readFileSync('src/entrypoints/dormant/index.html', 'utf8');
    expect(html).toContain('<script src="/theme-init.js"></script>');
    const blocks = (css: string) =>
      [...css.matchAll(/\[data-theme=["'](\w+)["']\] \{([^}]*)\}/g)].map(
        ([, name, body]) => [name, Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([\d.]+ [\d.]+% [\d.]+%)/g)].map((m) => [m[1], m[2]]))] as const
      );
    const themes = blocks(readFileSync('src/assets/tailwind.css', 'utf8')).filter(([, v]) => v.primary);
    expect(Object.fromEntries(blocks(html))).toEqual(
      Object.fromEntries(
        themes.map(([name, v]) => [
          name,
          { bg: v.background, fg: v.foreground, muted: v['muted-foreground'], accent: v.primary, 'accent-fg': v['primary-foreground'], danger: v['destructive-text'] },
        ])
      )
    );
  });

  it('renders graceful error UI when url param is missing', async () => {
    openDormant({});
    await boot();

    expect(statusText()).toContain('This tab could not be opened');
    expect(statusText()).toContain('Its address is missing or not valid.');
    expect(spinner().style.display).toBe('none');
    expect(document.querySelector('#statusText a')?.getAttribute('href')).toBe('/tabs.html');
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['javascript:', 'javascript:alert(1)'],
    ['javascript: (mixed case, padded)', '  JaVaScRiPt:alert(1)'],
    ['vbscript:', 'vbscript:msgbox(1)'],
    ['data:', 'data:text/html,<script>alert(1)</script>'],
    ['file:', 'file:///etc/passwd'],
  ])('rejects %s URLs: shows the error UI and never navigates', async (_label, url) => {
    setVisibility(false);
    openDormant({ url, title: 'Dangerous' });
    await boot();

    expect(statusText()).toContain('This tab could not be opened');
    expect(spinner().style.display).toBe('none');
    expect(document.querySelector('link[rel="icon"]')).toBeNull();

    // No wake listeners exist for a rejected URL, so interaction cannot navigate either.
    window.dispatchEvent(new Event('click'));
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it('sets document title, creates favicon link, and wakes tab upon visibilitychange', async () => {
    const targetUrl = 'https://developer.mozilla.org/en-US/docs/Web/JavaScript';
    const targetTitle = 'MDN JavaScript Documentation';
    setVisibility(true);
    openDormant({ url: targetUrl, title: targetTitle });

    await boot();

    expect(document.title).toBe(targetTitle);
    const favicon = document.querySelector('link[rel="icon"]') as HTMLLinkElement;
    expect(favicon).not.toBeNull();
    expect(favicon.href).toBe(
      `chrome-extension://twotab-test-extension-id/_favicon/?pageUrl=${encodeURIComponent(targetUrl)}&size=32`
    );
    expect(statusText()).toBe(`Opening ${targetTitle}...`);

    // Not navigated yet because the tab was hidden.
    expect(replaceSpy).not.toHaveBeenCalled();

    // A visibilitychange that still reports hidden does not wake.
    document.dispatchEvent(new Event('visibilitychange'));
    expect(replaceSpy).not.toHaveBeenCalled();

    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));

    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(replaceSpy).toHaveBeenCalledWith(targetUrl);
  });

  it('falls back to the hostname for the title when no title param is given', async () => {
    setVisibility(true);
    openDormant({ url: 'https://news.ycombinator.com/item?id=1' });
    await boot();

    expect(document.title).toBe('news.ycombinator.com');
    // Without a title the status text is left as is.
    expect(statusText()).toBe('Loading dormant tab...');
  });

  it('wakes immediately if document is not hidden upon initial boot', async () => {
    const targetUrl = 'https://github.com/nickravesh/TwoTab';
    setVisibility(false);
    openDormant({ url: targetUrl });

    await boot();

    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(replaceSpy).toHaveBeenCalledWith(targetUrl);
  });

  it('wakes immediately when hidden but focused', async () => {
    setVisibility(true, true);
    openDormant({ url: 'https://example.com/' });
    await boot();

    expect(replaceSpy).toHaveBeenCalledWith('https://example.com/');
  });

  it.each(['focus', 'click', 'touchstart', 'keydown'])('wakes on window %s', async (eventType) => {
    setVisibility(true);
    openDormant({ url: 'https://example.com/page' });
    await boot();
    expect(replaceSpy).not.toHaveBeenCalled();

    window.dispatchEvent(new Event(eventType));

    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(replaceSpy).toHaveBeenCalledWith('https://example.com/page');
  });

  it('navigates only once when several wake events fire (isNavigating guard)', async () => {
    setVisibility(true);
    openDormant({ url: 'https://example.com/once' });
    await boot();

    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('click'));
    window.dispatchEvent(new Event('keydown'));
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));

    expect(replaceSpy).toHaveBeenCalledTimes(1);
  });

  it('says the page did not open, with a direct link when replace throws, and allows a retry', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    replaceSpy.mockImplementationOnce(() => {
      throw new Error('blocked');
    });
    setVisibility(true);
    openDormant({ url: 'https://example.com/fail', title: 'Fail' });
    await boot();

    window.dispatchEvent(new Event('click'));

    expect(statusText()).toContain('This page did not open');
    const link = document.querySelector('#statusText a') as HTMLAnchorElement;
    expect(link.textContent).toBe('Open It Directly');
    expect(link.getAttribute('href')).toBe('https://example.com/fail');
    expect(spinner().style.display).toBe('none');
    expect(consoleError).toHaveBeenCalledWith('[TwoTab] Navigation failed:', expect.any(Error));

    // The guard is released after a failure, so the next interaction retries.
    window.dispatchEvent(new Event('click'));
    expect(replaceSpy).toHaveBeenCalledTimes(2);
  });
});
