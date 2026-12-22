// =============================================================================
// Save report — what a save did, and what it left open and why
// =============================================================================

import { takeNotice } from './notices';

export interface SaveReport {
  status: 'success' | 'no_tabs';
  /** Tabs saved. */
  count: number;
  /** Collections created: one per Chrome tab group, and one per window for its other tabs. */
  collections: number;
  /** Left open because Protect Pinned Tabs is on. */
  pinned: number;
  /** Left open because an extension can't save them (chrome:// and similar). */
  browserPages: number;
  /** The tabs were saved, but closing some of them failed, so they are still open. */
  stillOpen?: boolean;
  /** Windows that could not be saved. Their tabs are untouched. */
  failedWindows?: number;
}

export const emptyReport = (): SaveReport => ({ status: 'no_tabs', count: 0, collections: 0, pinned: 0, browserPages: 0 });

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The report in one or two short sentences, for the dashboard and the popup. */
export function describeSave(report: SaveReport): { text: string; type: 'success' | 'error' } {
  const left = [
    report.pinned > 0 && `${report.pinned} pinned`,
    report.browserPages > 0 && plural(report.browserPages, 'browser page'),
  ].filter(Boolean) as string[];
  const leftOpen = report.pinned + report.browserPages;

  if (report.status !== 'success') {
    const why = leftOpen > 0 ? `${left.join(' and ')} can't be saved` : 'there are no web pages here';
    return { text: `Nothing was saved: ${report.pinned > 0 && report.browserPages === 0 ? 'pinned tabs are protected' : why}.`, type: 'error' };
  }

  const parts = [`Saved ${plural(report.count, 'tab')}${report.collections > 1 ? ` in ${report.collections} collections` : ''}`];
  if (leftOpen > 0) parts.push(`${leftOpen} left open (${left.join(', ')})`);
  if (report.stillOpen) parts.push('Some could not be closed and are still open');
  if (report.failedWindows) parts.push(`${plural(report.failedWindows, 'window')} could not be saved`);
  return { text: parts.join('. '), type: 'success' };
}

/**
 * Asks the background to save, for the popup and the dashboard. Rejects when the
 * save failed. The caller shows the result, so the notice left for the popup is
 * taken away.
 */
export async function requestSave(action: 'saveTabs' | 'saveAllWindows' | 'saveActiveTab'): Promise<SaveReport> {
  const response = await new Promise<(SaveReport | { status: 'error'; message?: string }) | undefined>((resolve, reject) => {
    chrome.runtime.sendMessage({ action }, (res) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(res);
    });
  });
  await takeNotice();
  if (!response) throw new Error('TwoTab did not answer. Try again.');
  if (response.status === 'error') throw new Error(response.message || 'unknown error');
  return response;
}
