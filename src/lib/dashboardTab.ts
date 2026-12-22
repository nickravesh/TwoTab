/** Shows the dashboard: switches to it when it is already open, otherwise opens it. */
export async function openDashboard(): Promise<void> {
  const url = chrome.runtime.getURL('/tabs.html');
  const [open] = await chrome.tabs.query({ url });
  if (open?.id === undefined) {
    await chrome.tabs.create({ url });
    return;
  }
  await chrome.tabs.update(open.id, { active: true });
  if (open.windowId !== undefined) await chrome.windows.update(open.windowId, { focused: true });
}
