import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installChromeMock, type ChromeMock } from '../../../tests/helpers/chromeMock';
import {
  computeTabsFingerprint,
  getCachedSemanticScan,
  saveSemanticScanCache,
  clearSemanticScanCache,
  SCAN_CACHE_STORAGE_KEY,
  SCAN_CACHE_TTL_MS,
  SCAN_CACHE_VERSION,
  type CachedSemanticScan,
} from './scanCache';
import type { Tab } from '../storage';
import type { ClusterGroup } from './types';

const HOUR = 60 * 60 * 1000;
const T0 = new Date('2026-06-01T12:00:00.000Z').getTime();

describe('24-Hour Semantic Scan Cache Suite', () => {
  let mock: ChromeMock;

  const mockTabs: Tab[] = [
    { title: 'React Documentation', url: 'https://react.dev' },
    { title: 'Next.js Framework', url: 'https://nextjs.org' },
    { title: 'TypeScript Handbook', url: 'https://www.typescriptlang.org' },
  ];

  const mockClusters: ClusterGroup[] = [
    {
      id: 'c1',
      name: 'Web Frameworks',
      color: 'blue',
      coherenceScore: 0.92,
      tabs: [mockTabs[0], mockTabs[1]],
    },
  ];

  const mockUngrouped: Tab[] = [mockTabs[2]];

  const mockItems = [
    { tab: mockTabs[0], embedding: new Float32Array([0.1, 0.2, 0.3]) },
    { tab: mockTabs[1], embedding: new Float32Array([0.4, 0.5, 0.6]) },
    { tab: mockTabs[2], embedding: new Float32Array([0.7, 0.8, 0.9]) },
  ];

  const save = (targetGroupIds?: number[]) =>
    saveSemanticScanCache({
      tabs: mockTabs,
      clusters: mockClusters,
      ungroupedTabs: mockUngrouped,
      items: mockItems,
      targetGroupIds,
    });

  /** A valid stored entry for `mockTabs`, with optional overrides. */
  const storedEntry = (overrides: Partial<CachedSemanticScan> | Record<string, unknown> = {}) => ({
    version: SCAN_CACHE_VERSION,
    timestamp: T0,
    tabsFingerprint: computeTabsFingerprint(mockTabs),
    clusters: mockClusters,
    ungroupedTabs: mockUngrouped,
    serializedItems: [],
    ...overrides,
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    mock = installChromeMock();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('computes deterministic, order-independent fingerprints for tabs', () => {
    const fpA = computeTabsFingerprint([mockTabs[0], mockTabs[1], mockTabs[2]]);
    const fpB = computeTabsFingerprint([mockTabs[2], mockTabs[0], mockTabs[1]]);

    expect(fpA).toBe(fpB);
    expect(fpA).toMatch(/^[0-9a-f]{8}-[0-9a-f]{8}-3$/);
    expect(computeTabsFingerprint([])).toBe('empty');
  });

  it('detects tab additions or modifications with a different fingerprint', () => {
    const fpOriginal = computeTabsFingerprint(mockTabs);
    expect(computeTabsFingerprint([...mockTabs, { title: 'Tailwind CSS', url: 'https://tailwindcss.com' }])).not.toBe(
      fpOriginal
    );
    expect(
      computeTabsFingerprint([{ ...mockTabs[0], title: 'React Docs (renamed)' }, mockTabs[1], mockTabs[2]])
    ).not.toBe(fpOriginal);
  });

  it('keeps the suggested groups for ungrouped tabs, and stores none when there are none', async () => {
    const suggestions = [{ url: mockTabs[2].url, title: mockTabs[2].title, clusterId: 'c1', score: 0.23 }];
    await saveSemanticScanCache({
      tabs: mockTabs,
      clusters: mockClusters,
      ungroupedTabs: mockUngrouped,
      suggestions,
      items: mockItems,
    });
    expect((await getCachedSemanticScan(mockTabs))?.suggestions).toEqual(suggestions);

    await save();
    expect((await getCachedSemanticScan(mockTabs))?.suggestions).toEqual([]);
  });

  it('ignores a scan stored by the earlier grouping engine', async () => {
    mock.local.data[SCAN_CACHE_STORAGE_KEY] = storedEntry({ version: 2 });
    expect(await getCachedSemanticScan(mockTabs)).toBeNull();
  });

  it('saves scan result and retrieves it, including targetGroupIds, within 24 hours', async () => {
    await save([101, 102]);

    vi.setSystemTime(T0 + 23 * HOUR);
    const cached = await getCachedSemanticScan(mockTabs);

    expect(cached).not.toBeNull();
    expect(cached?.version).toBe(SCAN_CACHE_VERSION);
    expect(cached?.timestamp).toBe(T0);
    expect(cached?.clusters).toEqual(mockClusters);
    expect(cached?.ungroupedTabs).toEqual(mockUngrouped);
    expect(cached?.targetGroupIds).toEqual([101, 102]);
    expect(cached?.serializedItems.map((i) => i.tab)).toEqual(mockTabs);
    const restored = cached?.serializedItems[0].embedding ?? [];
    expect(restored).toHaveLength(3);
    expect(restored[0]).toBeCloseTo(0.1, 6);
    expect(restored[1]).toBeCloseTo(0.2, 6);
    expect(restored[2]).toBeCloseTo(0.3, 6);
  });

  it('returns null and deletes the entry once it is older than 24 hours', async () => {
    await save();
    expect(mock.local.data[SCAN_CACHE_STORAGE_KEY]).not.toBeUndefined();

    vi.setSystemTime(T0 + SCAN_CACHE_TTL_MS + 1);
    await expect(getCachedSemanticScan(mockTabs)).resolves.toBeNull();
    // Expired data (including embeddings) is deleted, not just ignored
    expect(mock.local.data[SCAN_CACHE_STORAGE_KEY]).toBeUndefined();
  });

  it('treats a timestamp in the future (clock skew) as invalid and deletes it', async () => {
    mock.local.seed({ [SCAN_CACHE_STORAGE_KEY]: storedEntry({ timestamp: T0 + HOUR }) });

    await expect(getCachedSemanticScan(mockTabs)).resolves.toBeNull();
    expect(mock.local.data[SCAN_CACHE_STORAGE_KEY]).toBeUndefined();
  });

  it('accepts a valid seeded entry (control for the corruption cases below)', async () => {
    mock.local.seed({ [SCAN_CACHE_STORAGE_KEY]: storedEntry() });
    const cached = await getCachedSemanticScan(mockTabs);
    expect(cached?.clusters).toEqual(mockClusters);
  });

  it('ignores an entry with an unknown schema version, including one from the old fp32 model', async () => {
    mock.local.seed({ [SCAN_CACHE_STORAGE_KEY]: storedEntry({ version: 1 }) });
    await expect(getCachedSemanticScan(mockTabs)).resolves.toBeNull();
  });

  it('ignores an entry whose clusters are corrupt', async () => {
    mock.local.seed({ [SCAN_CACHE_STORAGE_KEY]: storedEntry({ clusters: 'not-an-array' }) });
    await expect(getCachedSemanticScan(mockTabs)).resolves.toBeNull();

    mock.local.seed({ [SCAN_CACHE_STORAGE_KEY]: storedEntry({ ungroupedTabs: null }) });
    await expect(getCachedSemanticScan(mockTabs)).resolves.toBeNull();
  });

  it('returns null when the input tabs do not match the cached fingerprint', async () => {
    await save();

    const differentTabs: Tab[] = [
      { title: 'Google', url: 'https://google.com' },
      { title: 'YouTube', url: 'https://youtube.com' },
    ];

    await expect(getCachedSemanticScan(differentTabs)).resolves.toBeNull();
    // A mismatch is not an expiry: the entry is kept.
    expect(mock.local.data[SCAN_CACHE_STORAGE_KEY]).not.toBeUndefined();
  });

  it('clears the cached scan upon clearSemanticScanCache', async () => {
    await save();
    expect(mock.local.data[SCAN_CACHE_STORAGE_KEY]).not.toBeUndefined();

    await clearSemanticScanCache();
    expect(mock.local.data[SCAN_CACHE_STORAGE_KEY]).toBeUndefined();
    await expect(getCachedSemanticScan(mockTabs)).resolves.toBeNull();
  });

  it('swallows write failures in saveSemanticScanCache', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mock.local.failWritesWith = 'QUOTA_BYTES quota exceeded';

    await expect(save()).resolves.toBeUndefined();
    expect(mock.local.data[SCAN_CACHE_STORAGE_KEY]).toBeUndefined();
    expect(consoleWarn).toHaveBeenCalled();
  });

  it('swallows remove failures in clearSemanticScanCache', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mock.local.seed({ [SCAN_CACHE_STORAGE_KEY]: storedEntry() });
    mock.local.failWritesWith = 'IO error';

    await expect(clearSemanticScanCache()).resolves.toBeUndefined();
    expect(consoleWarn).toHaveBeenCalled();
  });

  it('returns null instead of throwing when the storage read fails', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mock.local.get = () => Promise.reject(new Error('read failed'));

    await expect(getCachedSemanticScan(mockTabs)).resolves.toBeNull();
    expect(consoleWarn).toHaveBeenCalled();
  });
});
