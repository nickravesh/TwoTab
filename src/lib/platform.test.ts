import { describe, it, expect, vi, afterEach } from 'vitest';
import { isMacPlatform, shortcutLabel } from './platform';

describe('shortcutLabel', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['macOS', undefined, '⌘K'],
    ['Windows', undefined, 'Ctrl+K'],
    ['Linux', undefined, 'Ctrl+K'],
    [undefined, 'MacIntel', '⌘K'],
    [undefined, 'Win32', 'Ctrl+K'],
    ['', 'Linux x86_64', 'Ctrl+K'],
  ])('hint %s, platform %s → %s', (hint, platform, label) => {
    vi.stubGlobal('navigator', { userAgentData: hint === undefined ? undefined : { platform: hint }, platform });
    expect(shortcutLabel('K')).toBe(label);
    expect(isMacPlatform()).toBe(label.startsWith('⌘'));
  });
});
