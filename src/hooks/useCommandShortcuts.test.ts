import { describe, it, expect, afterEach, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useCommandShortcuts } from './useCommandShortcuts';

describe('useCommandShortcuts', () => {
  afterEach(() => {
    delete (globalThis as any).chrome;
  });

  it('returns empty hints when chrome.commands is unavailable', () => {
    (globalThis as any).chrome = {};
    const { result } = renderHook(() => useCommandShortcuts());
    expect(result.current).toEqual({ 'save-window': '', 'save-all-windows': '', 'save-active-tab': '' });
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
    (globalThis as any).chrome = { commands: { getAll } };

    const { result } = renderHook(() => useCommandShortcuts());
    await waitFor(() => expect(result.current['save-window']).toBe('Alt+Shift+W'));
    expect(result.current).toEqual({
      'save-window': 'Alt+Shift+W',
      'save-all-windows': '',
      'save-active-tab': '⌥⇧S',
    });
  });
});
