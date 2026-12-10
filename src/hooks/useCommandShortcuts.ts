import { useEffect, useState } from 'react';

/** Keyboard command ids declared in wxt.config.ts (manifest `commands`). */
export type SaveCommandId = 'save-window' | 'save-all-windows' | 'save-active-tab';

export type CommandShortcuts = Record<SaveCommandId, string>;

const EMPTY_SHORTCUTS: CommandShortcuts = {
  'save-window': '',
  'save-all-windows': '',
  'save-active-tab': '',
};

/** Where users change extension shortcuts. Must be opened with chrome.tabs.create. */
export const SHORTCUTS_SETTINGS_URL = 'chrome://extensions/shortcuts';

/**
 * Returns the shortcut currently bound to each save command, exactly as Chrome
 * reports it (e.g. "Alt+Shift+W", or "⌥⇧W" on macOS). An empty string means
 * the command has no shortcut, so callers can hide the hint instead of showing
 * a key that does nothing.
 *
 * Pass `enabled = false` when the user has keyboard shortcuts turned off in
 * Settings: the keys then do nothing, so every hint is empty.
 */
export function useCommandShortcuts(enabled = true): CommandShortcuts {
  const [shortcuts, setShortcuts] = useState<CommandShortcuts>(EMPTY_SHORTCUTS);

  useEffect(() => {
    let cancelled = false;
    if (!enabled) {
      setShortcuts(EMPTY_SHORTCUTS);
      return;
    }
    if (typeof chrome === 'undefined' || typeof chrome.commands?.getAll !== 'function') return;

    new Promise<chrome.commands.Command[]>((resolve) => chrome.commands.getAll(resolve))
      .then((commands) => {
        if (cancelled || !Array.isArray(commands)) return;
        const next: CommandShortcuts = { ...EMPTY_SHORTCUTS };
        for (const command of commands) {
          if (command.name && command.name in next) {
            next[command.name as SaveCommandId] = command.shortcut || '';
          }
        }
        setShortcuts(next);
      })
      .catch(() => {
        /* Shortcut hints are optional; ignore failures. */
      });

    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return shortcuts;
}
