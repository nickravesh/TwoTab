import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { APP_VERSION, getAppVersion } from './version';
import { installChromeMock } from '../../tests/helpers/chromeMock';

const packageVersion = (JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as { version: string }).version;

describe('APP_VERSION', () => {
  it('matches the version in package.json', () => {
    expect(APP_VERSION).toBe(packageVersion);
  });
});

describe('getAppVersion', () => {
  it('prefers the version from the extension manifest', () => {
    installChromeMock({ manifest: { version: '9.8.7' } });
    expect(getAppVersion()).toBe('v9.8.7');
  });

  it('falls back to APP_VERSION when getManifest throws', () => {
    const mock = installChromeMock();
    mock.chrome.runtime.getManifest = vi.fn(() => {
      throw new Error('Extension context invalidated');
    });
    expect(getAppVersion()).toBe(`v${APP_VERSION}`);
  });

  it('falls back to APP_VERSION when the manifest has no version', () => {
    const mock = installChromeMock();
    mock.chrome.runtime.getManifest = vi.fn(() => ({ manifest_version: 3, name: 'TwoTab' }));
    expect(getAppVersion()).toBe(`v${APP_VERSION}`);
  });

  it('falls back to APP_VERSION outside an extension (no chrome global)', () => {
    vi.stubGlobal('chrome', undefined);
    expect(getAppVersion()).toBe(`v${APP_VERSION}`);
  });
});
