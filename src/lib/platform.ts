/** True on macOS, where shortcuts use ⌘ instead of Ctrl. */
export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const hinted = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform;
  return /mac/i.test(hinted || navigator.platform || '');
}

/** How a "⌘ or Ctrl" shortcut is written on this computer: "⌘K" or "Ctrl+K". */
export function shortcutLabel(key: string): string {
  return isMacPlatform() ? `⌘${key}` : `Ctrl+${key}`;
}
