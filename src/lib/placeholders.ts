// =============================================================================
// Placeholder tabs that an update closed
// =============================================================================
// A large restore opens most tabs as placeholders (dormant.html), which are
// TwoTab's own pages. When TwoTab is updated or reloaded, Chrome closes every
// page it owns. An unvisited placeholder is not in the browser history, and with
// "Remove from TwoTab" it is no longer in a collection either, so the tab would
// be gone for good. The background keeps a list of the open placeholders; after
// an update, the ones that disappeared go back into the library.
// =============================================================================

import { appendTabGroup, getArchivedGroups, getGroups, safeStorageSet, unwrapDormantTitle, unwrapDormantUrl, type Tab } from './storage';

export const OPEN_PLACEHOLDERS_KEY = 'twotab_open_placeholders';

/** The pages behind placeholder tabs among `tabs`. */
export function placeholdersAmong(tabs: Array<Pick<chrome.tabs.Tab, 'url' | 'title'>>): Tab[] {
  return tabs.flatMap((t) => {
    const url = unwrapDormantUrl(t.url);
    return t.url && url !== t.url ? [{ url, title: unwrapDormantTitle(t.title, t.url) || url }] : [];
  });
}

export async function readOpenPlaceholders(): Promise<Tab[]> {
  const stored = (await chrome.storage.local.get(OPEN_PLACEHOLDERS_KEY))[OPEN_PLACEHOLDERS_KEY];
  return Array.isArray(stored) ? stored.filter((t): t is Tab => typeof t?.url === 'string') : [];
}

export async function saveOpenPlaceholders(tabs: Tab[]): Promise<void> {
  await safeStorageSet({ [OPEN_PLACEHOLDERS_KEY]: tabs });
}

/**
 * Puts placeholders that an update closed into a new collection. Skips pages
 * that are still open, and pages still saved in a collection.
 * Returns how many tabs were recovered.
 */
export async function recoverLostPlaceholders(before: Tab[], openTabs: Array<Pick<chrome.tabs.Tab, 'url'>>): Promise<number> {
  if (before.length === 0) return 0;
  const safe = new Set(openTabs.map((t) => unwrapDormantUrl(t.url)));
  for (const group of [...(await getGroups()), ...(await getArchivedGroups())]) {
    for (const tab of group.tabs) safe.add(tab.url);
  }
  const lost = before.filter((t) => !safe.has(t.url));
  if (lost.length === 0) return 0;

  const now = new Date();
  await appendTabGroup({
    id: now.getTime(),
    date: now.toISOString(),
    name: `Unopened tabs from before the update (${now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })})`,
    tabs: lost,
  });
  return lost.length;
}
