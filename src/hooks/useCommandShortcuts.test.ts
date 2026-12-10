import { describe, it, expect, afterEach, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useCommandShortcuts } from './useCommandShortcuts';

const EMPTY = { 'save-window': '', 'save-all-windows': '', 'save-active-tab': '' };

describe('useCommandShortcuts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns empty hints when chrome.commands is unavailable', () => {
    vi.stubGlobal('chrome', {});
    const { result } = renderHook(() => useCommandShortcuts());
    expect(result.current).toEqual(EMPTY);
  });

  it('maps live bindings and leaves unbound commands empty', async () => {
    const getAll = vi.fn((cb: (commands: chrome.commands.Command[]) => void) =>
      cb([
        { name: 'save-window', shortcut: 'Alt+Shift+W' },
        { name: 'save-all-windows', shortcut: '' },
        { name: 'save-active-tab', shortcut: '⌥⇧S' },
        { name: '_execute_action', shortcut: 'Ctrl+Y' },
      ])
    );
    vi.stubGlobal('chrome', { commands: { getAll } });

    const { result } = renderHook(() => useCommandShortcuts());
    await waitFor(() => expect(result.current['save-window']).toBe('Alt+Shift+W'));
    expect(result.current).toEqual({
      'save-window': 'Alt+Shift+W',
      'save-all-windows': '',
      'save-active-tab': '⌥⇧S',
    });
  });

  it('returns empty hints and does not query Chrome while shortcuts are turned off', () => {
    const getAll = vi.fn();
    vi.stubGlobal('chrome', { commands: { getAll } });

    const { result } = renderHook(() => useCommandShortcuts(false));
    expect(result.current).toEqual(EMPTY);
    expect(getAll).not.toHaveBeenCalled();
  });

  it('clears the hints when shortcuts are turned off and reloads them when turned back on', async () => {
    const getAll = vi.fn((cb: (commands: chrome.commands.Command[]) => void) =>
      cb([{ name: 'save-window', shortcut: 'Alt+Shift+W' }])
    );
    vi.stubGlobal('chrome', { commands: { getAll } });

    const { result, rerender } = renderHook(({ enabled }) => useCommandShortcuts(enabled), {
      initialProps: { enabled: true },
    });
    await waitFor(() => expect(result.current['save-window']).toBe('Alt+Shift+W'));

    rerender({ enabled: false });
    expect(result.current).toEqual(EMPTY);

    rerender({ enabled: true });
    await waitFor(() => expect(result.current['save-window']).toBe('Alt+Shift+W'));
    expect(getAll).toHaveBeenCalledTimes(2);
  });

  it('ignores a getAll answer that arrives after unmount (no state update, no warning)', async () => {
    let answer: ((commands: chrome.commands.Command[]) => void) | null = null;
    const getAll = vi.fn((cb: (commands: chrome.commands.Command[]) => void) => {
      answer = cb;
    });
    vi.stubGlobal('chrome', { commands: { getAll } });
    const consoleError = vi.spyOn(console, 'error');
    const consoleWarn = vi.spyOn(console, 'warn');

    let renders = 0;
    const { result, unmount } = renderHook(() => {
      renders++;
      return useCommandShortcuts();
    });
    expect(getAll).toHaveBeenCalledTimes(1);
    expect(answer).not.toBeNull();
    const rendersBeforeUnmount = renders;

    unmount();
    await act(async () => {
      answer!([{ name: 'save-window', shortcut: 'Alt+Shift+W' }]);
      await Promise.resolve();
    });

    expect(renders).toBe(rendersBeforeUnmount);
    expect(result.current).toEqual(EMPTY);
    expect(consoleError).not.toHaveBeenCalled();
    expect(consoleWarn).not.toHaveBeenCalled();
  });
});
