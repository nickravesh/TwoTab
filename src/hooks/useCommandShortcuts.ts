import { useEffect, useState } from 'react';

/** Keyboard command ids declared in wxt.config.ts (manifest `commands`). */
export type SaveCommandId = 'save-window' | 'save-all-windows' | 'save-active-tab';

export type CommandShortcuts = Record<SaveCommandId, string>;

export const EMPTY_SHORTCUTS: CommandShortcuts = {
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

    const load = () => {
      new Promise<chrome.commands.Command[]>((resolve) => chrome.commands.getAll(resolve))
        .then((commands) => {
          if (cancelled || !Array.isArray(commands)) return;
          const next: CommandShortcuts = { ...EMPTY_SHORTCUTS };
          for (const command of commands) {
            if (command.name && command.name in next) {
              next[command.name as SaveCommandId] = command.shortcut || '';
            }
          }
          setShortcuts((prev) =>
            (Object.keys(next) as SaveCommandId[]).every((k) => prev[k] === next[k]) ? prev : next
          );
        })
        .catch(() => {
          /* Shortcut hints are optional; ignore failures. */
        });
    };

    load();
    // Keys are chosen on chrome://extensions/shortcuts in another tab. Reload
    // the bindings when the user comes back so the hints are never stale.
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    window.addEventListener('focus', load);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      window.removeEventListener('focus', load);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled]);

  return shortcuts;
}
