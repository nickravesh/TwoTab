/** Address fragment that opens the dashboard at Settings, on the import box. */
export const IMPORT_HASH = '#import';
/** The same, on the list of backups. */
export const BACKUPS_HASH = '#backups';

/**
 * Shows the dashboard: switches to it when it is already open, otherwise opens
 * it. `hash` picks a place in it, such as IMPORT_HASH.
 */
export async function openDashboard(hash = ''): Promise<void> {
  const url = chrome.runtime.getURL('/tabs.html');
  const [open] = await chrome.tabs.query({ url });
  if (open?.id === undefined) {
    await chrome.tabs.create({ url: url + hash });
    return;
  }
  // Changing only the fragment keeps the page as it is.
  await chrome.tabs.update(open.id, hash ? { active: true, url: url + hash } : { active: true });
  if (open.windowId !== undefined) await chrome.windows.update(open.windowId, { focused: true });
}
