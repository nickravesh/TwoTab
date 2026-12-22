// =============================================================================
// Notices — results the popup shows the next time it opens
// =============================================================================
// Saves and restores close the popup (Chrome closes it as soon as another tab or
// window takes focus), and menu and shortcut saves have no page at all. The
// background leaves the result here, and the popup shows it once. Kept in
// session storage: it is about what just happened, not something to remember.
// =============================================================================

const NOTICE_KEY = 'twotab_notice';
/** A result older than this no longer explains anything. */
export const NOTICE_MAX_AGE_MS = 10 * 60 * 1000;

export interface Notice {
  text: string;
  type: 'success' | 'error';
  at: number;
}

export async function leaveNotice(text: string, type: Notice['type']): Promise<void> {
  try {
    await chrome.storage.session.set({ [NOTICE_KEY]: { text, type, at: Date.now() } });
  } catch (e) {
    console.warn('[TwoTab] Could not leave a notice:', e);
  }
}

/** Reads and removes the waiting notice, or returns null when there is none (or it is old). */
export async function takeNotice(): Promise<Notice | null> {
  try {
    const notice = (await chrome.storage.session.get(NOTICE_KEY))[NOTICE_KEY] as Notice | undefined;
    if (!notice) return null;
    await chrome.storage.session.remove(NOTICE_KEY);
    return typeof notice.text === 'string' && Date.now() - notice.at < NOTICE_MAX_AGE_MS ? notice : null;
  } catch (e) {
    console.warn('[TwoTab] Could not read the waiting notice:', e);
    return null;
  }
}
