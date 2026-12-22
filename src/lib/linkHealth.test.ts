import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import {
  isCheckableUrl,
  extractDomainFromUrl,
  checkSingleUrl,
  getLinkHealthCache,
  saveLinkHealthCache,
  clearLinkHealthCache,
  getLinkHealthScanState,
  saveLinkHealthScanState,
  DEFAULT_LINK_HEALTH_SCAN_STATE,
  checkInternetConnectivity,
  NetworkOfflineError,
  DomainRateLimiter,
  HealthScanController,
  applyBatchRedirects,
  quarantineBrokenLinks,
  purgeBrokenLinks,
  getWaybackUrl,
  type LinkHealthResult,
  isAuthRedirect,
  mayNeedSignIn,
  redirectConcern,
  withOriginalFragment,
  getCacheTtlForResult,
  LINK_HEALTH_CACHE_TTL_MS,
  LINK_HEALTH_TRANSIENT_TTL_MS,
} from './linkHealth';
import { type TabGroup } from './storage';
import { installChromeMock, type ChromeMock } from '../../tests/helpers/chromeMock';

let mock: ChromeMock;
/** A deep copy of everything in chrome.storage.local. */
const db = (): Record<string, any> => mock.local.data;

beforeEach(() => {
  mock = installChromeMock();
});

/** Minimal fetch Response stand-in. */
const response = (status: number, url: string) => ({ ok: status >= 200 && status < 300, status, url }) as unknown as Response;

/** Installs a fetch mock for this test (removed by unstubGlobals). */
const stubFetch = (impl: (url: string, init?: RequestInit) => Promise<unknown>) => {
  const fn = vi.fn(impl);
  vi.stubGlobal('fetch', fn);
  return fn;
};

/** A fetch that answers after `delayMs` and rejects with an AbortError when its signal aborts. */
const abortableFetch = (answer: (url: string) => Response, delayMs: number) =>
  (url: string, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(answer(url)), delayMs);
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new DOMException('aborted', 'AbortError'));
      });
    });

/** Overrides navigator.onLine for this test (restore with vi.restoreAllMocks). */
const setOnline = (value: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value);

describe('Link Health & Dead Link Inspector Engine', () => {
  // ---------------------------------------------------------------------------
  // 1. URL Protocol Validation & Domain Extraction
  // ---------------------------------------------------------------------------
  describe('URL Protocol & Domain Utilities', () => {
    it('isCheckableUrl: accurately allows http and https while rejecting internal schemes', () => {
      expect(isCheckableUrl('https://github.com/nickravesh/TwoTab')).toBe(true);
      expect(isCheckableUrl('http://example.com')).toBe(true);
      expect(isCheckableUrl('HTTPS://MDN.MOZILLA.ORG')).toBe(true);

      // Rejections
      expect(isCheckableUrl('chrome://settings')).toBe(false);
      expect(isCheckableUrl('chrome-extension://twotab/tabs.html')).toBe(false);
      expect(isCheckableUrl('about:blank')).toBe(false);
      expect(isCheckableUrl('edge://flags')).toBe(false);
      expect(isCheckableUrl('data:text/html,<h1>Hi</h1>')).toBe(false);
      expect(isCheckableUrl('file:///home/user/doc.pdf')).toBe(false);
      expect(isCheckableUrl('javascript:void(0)')).toBe(false);
      expect(isCheckableUrl('')).toBe(false);
      expect(isCheckableUrl(undefined)).toBe(false);
    });

    it('extractDomainFromUrl: extracts clean lowercase hostnames', () => {
      expect(extractDomainFromUrl('https://GitHub.com/repo')).toBe('github.com');
      expect(extractDomainFromUrl('http://SUB.DOMAIN.EXAMPLE.ORG:8080/path')).toBe('sub.domain.example.org');
      expect(extractDomainFromUrl('invalid-url')).toBe('unknown');
    });

    it('getWaybackUrl: formats valid Internet Archive snapshot link', () => {
      const url = 'https://example.com/lost-article';
      expect(getWaybackUrl(url)).toBe(`https://web.archive.org/web/*/${encodeURI(url)}`);
      expect(getWaybackUrl('')).toBe('');
    });
  });

  // ---------------------------------------------------------------------------
  // 2. Health Cache Management & 7-Day TTL
  // ---------------------------------------------------------------------------
  describe('Health Cache Management', () => {
    it('getLinkHealthCache & saveLinkHealthCache: saves and loads cache with TTL filtering', async () => {
      const now = Date.now();
      const freshDate = new Date(now - 1000 * 60 * 60).toISOString(); // 1 hr ago
      const expiredDate = new Date(now - 1000 * 60 * 60 * 24 * 10).toISOString(); // 10 days ago (expired)

      const initialCache: Record<string, LinkHealthResult> = {
        'https://fresh.com': {
          url: 'https://fresh.com',
          status: 'healthy',
          statusCode: 200,
          checkedAt: freshDate,
        },
        'https://expired.com': {
          url: 'https://expired.com',
          status: 'healthy',
          statusCode: 200,
          checkedAt: expiredDate,
        },
      };

      await saveLinkHealthCache(initialCache);

      const loaded = await getLinkHealthCache();
      expect(loaded['https://fresh.com']).toEqual(initialCache['https://fresh.com']);
      expect(loaded['https://expired.com']).toBeUndefined(); // Filtered by 7-day TTL
    });

    it('clearLinkHealthCache: wipes all cached health entries', async () => {
      await saveLinkHealthCache({
        'https://test.com': { url: 'https://test.com', status: 'healthy', checkedAt: new Date().toISOString() },
      });

      await clearLinkHealthCache();
      const emptyCache = await getLinkHealthCache();
      expect(emptyCache).toEqual({});
    });

    it('getLinkHealthScanState & saveLinkHealthScanState: persists and loads live scan state', async () => {
      const defaultState = await getLinkHealthScanState();
      expect(defaultState).toEqual(DEFAULT_LINK_HEALTH_SCAN_STATE);

      const customState = {
        isScanning: true,
        isPaused: false,
        isWaitingForNetwork: false,
        total: 100,
        checked: 45,
        healthy: 40,
        redirected: 3,
        protected: 1,
        broken: 1,
        unreachable: 0,
        velocity: 15.2,
        lastUpdated: new Date().toISOString(),
      };

      await saveLinkHealthScanState(customState);
      const loaded = await getLinkHealthScanState();
      expect(loaded).toEqual(customState);
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Single URL Health Verification & Status Classification
  // ---------------------------------------------------------------------------
  describe('checkSingleUrl Status Classification', () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it('Healthy: returns status healthy for 200 OK without redirect', async () => {
      stubFetch(() => Promise.resolve(response(200, 'https://example.com/page')));

      const res = await checkSingleUrl('https://example.com/page');
      expect(res.status).toBe('healthy');
      expect(res.statusCode).toBe(200);
      expect(res.url).toBe('https://example.com/page');
    });

    it('Redirected: detects destination URL changes (e.g. HTTP to HTTPS or renamed repo)', async () => {
      stubFetch(() => Promise.resolve(response(200, 'https://github.com/new-org/new-repo')));

      const res = await checkSingleUrl('https://github.com/old-org/old-repo');
      expect(res.status).toBe('redirected');
      expect(res.finalUrl).toBe('https://github.com/new-org/new-repo');
    });

    it.each([
      [401, 'protected', 'Needs a sign-in or blocks automatic checks'],
      [403, 'protected', 'Needs a sign-in or blocks automatic checks'],
      [429, 'protected', 'Too many requests: the site asked us to slow down'],
      [404, 'broken', 'Page not found'],
      [410, 'broken', 'Page removed'],
      [500, 'unreachable', 'The site has a problem right now'],
      [502, 'unreachable', 'The site has a problem right now'],
      [503, 'unreachable', 'The site has a problem right now'],
      [504, 'unreachable', 'The site has a problem right now'],
    ] as const)('HTTP %i is classified as %s', async (code, status, error) => {
      const fetchMock = stubFetch((url: string) => Promise.resolve(response(code, url)));

      const res = await checkSingleUrl('https://example.com/page');
      expect(res).toMatchObject({ url: 'https://example.com/page', status, statusCode: code, error });
      // "Missing" is confirmed with a GET before it is reported.
      expect(fetchMock).toHaveBeenCalledTimes(status === 'broken' ? 2 : 1);
    });

    it('a page that answers HEAD with 404 but GET with 200 is healthy', async () => {
      stubFetch((url: string, init?: RequestInit) => Promise.resolve(response(init?.method === 'HEAD' ? 404 : 200, url)));
      expect(await checkSingleUrl('https://wrong-head.com/page')).toMatchObject({ status: 'healthy', statusCode: 200 });
    });

    it('knows the sites whose 404 may only mean "not signed in"', () => {
      expect(mayNeedSignIn('https://github.com/me/private-repo/issues/1')).toBe(true);
      expect(mayNeedSignIn('https://gist.github.com/me/1')).toBe(true);
      expect(mayNeedSignIn('https://example.com/missing')).toBe(false);
    });

    it('a server error is never reported as broken (so it can never be purged)', async () => {
      stubFetch((url: string) => Promise.resolve(response(500, url)));
      expect((await checkSingleUrl('https://flaky.com')).status).not.toBe('broken');
    });

    it('HEAD 405 Method Not Allowed: automatically retries with GET fallback', async () => {
      const fetchMock = stubFetch(() => Promise.resolve(response(200, 'https://cloudflare-protected.com')));
      fetchMock.mockResolvedValueOnce(response(405, 'https://cloudflare-protected.com'));

      const res = await checkSingleUrl('https://cloudflare-protected.com');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls.map((c) => (c[1] as RequestInit).method)).toEqual(['HEAD', 'GET']);
      expect(res.status).toBe('healthy');
      expect(res.statusCode).toBe(200);
    });

    it('HEAD timeout: retries once with GET and uses its answer', async () => {
      vi.useFakeTimers();
      // A server that never answers HEAD but serves GET normally.
      const fetchMock = stubFetch((url: string, init?: RequestInit) =>
        init?.method === 'HEAD'
          ? abortableFetch(() => response(200, url), 60_000)(url, init)
          : Promise.resolve(response(200, url)));

      const pending = checkSingleUrl('https://head-hangs.com', 1000);
      await vi.advanceTimersByTimeAsync(1000);
      const res = await pending;

      expect(res).toMatchObject({ status: 'healthy', statusCode: 200 });
      expect(fetchMock.mock.calls.map((c) => (c[1] as RequestInit).method)).toEqual(['HEAD', 'GET']);
    });

    it('HEAD and GET both time out: reports "Connection timed out"', async () => {
      vi.useFakeTimers();
      const fetchMock = stubFetch(abortableFetch(() => response(200, 'https://slow.com'), 60_000));

      const pending = checkSingleUrl('https://slow.com', 1000);
      await vi.advanceTimersByTimeAsync(2000);
      const res = await pending;

      expect(res).toMatchObject({ status: 'unreachable', error: 'Connection timed out' });
      expect(res.statusCode).toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('Unreachable: a refused connection while online is unreachable with the error message', async () => {
      stubFetch((url: string) => {
        if (url.includes('generate_204') || url.includes('1.1.1.1')) {
          return Promise.resolve(response(204, url));
        }
        return Promise.reject(new Error('Server Connection Refused'));
      });

      const res = await checkSingleUrl('https://offline-server.xyz');
      expect(res.status).toBe('unreachable');
      expect(res.error).toContain('Server Connection Refused');
    });

    it('Offline Network Drop: throws NetworkOfflineError when internet connectivity probe fails', async () => {
      stubFetch(() => Promise.reject(new Error('TypeError: Failed to fetch')));

      await expect(checkSingleUrl('https://any-site.com')).rejects.toThrow(NetworkOfflineError);
    });

    it('throws NetworkOfflineError without fetching when the browser is offline', async () => {
      const fetchMock = stubFetch(() => Promise.resolve(response(200, 'https://x.com')));
      setOnline(false);

      await expect(checkSingleUrl('https://x.com')).rejects.toThrow(NetworkOfflineError);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('non-http URLs are unreachable without a request', async () => {
      const fetchMock = stubFetch(() => Promise.resolve(response(200, 'x')));
      expect(await checkSingleUrl('chrome://settings')).toMatchObject({ status: 'unreachable', error: 'Non-HTTP protocol' });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // 4. Domain Rate Limiter & Concurrency Scheduler
  // ---------------------------------------------------------------------------
  describe('DomainRateLimiter', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    const healthy = (url: string): LinkHealthResult => ({ url, status: 'healthy', statusCode: 200, checkedAt: '2026-01-01T00:00:00.000Z' });

    it('runs different hosts concurrently but one task per host at a time', async () => {
      const limiter = new DomainRateLimiter(4, 1, 10);
      const executionOrder: string[] = [];

      const run = (name: string, url: string) =>
        limiter.enqueue(url, async () => {
          executionOrder.push(`start-${name}`);
          await new Promise((r) => setTimeout(r, 15));
          executionOrder.push(`end-${name}`);
          return healthy(url);
        });

      const all = Promise.all([
        run('github-1', 'https://github.com/repo1'),
        run('github-2', 'https://github.com/repo2'),
        run('google-1', 'https://google.com/search'),
      ]);

      await vi.advanceTimersByTimeAsync(0);
      expect(executionOrder).toEqual(['start-github-1', 'start-google-1']);

      await vi.runAllTimersAsync();
      await all;
      expect(executionOrder.indexOf('start-github-2')).toBeGreaterThan(executionOrder.indexOf('end-github-1'));
      expect(executionOrder.filter((e) => e.startsWith('end-'))).toHaveLength(3);
    });

    it('pause holds queued tasks until resume', async () => {
      const limiter = new DomainRateLimiter(2, 2, 5);
      const executed: string[] = [];
      const run = (name: string) =>
        limiter.enqueue(`https://${name}.com`, async () => {
          executed.push(name);
          return healthy(`https://${name}.com`);
        });

      limiter.pause();
      const all = Promise.all([run('task-1'), run('task-2')]);

      await vi.advanceTimersByTimeAsync(1000);
      expect(executed).toEqual([]);
      expect(limiter.pendingCount).toBe(2);

      limiter.resume();
      await vi.runAllTimersAsync();
      await all;
      expect(executed.sort()).toEqual(['task-1', 'task-2']);
    });

    it('clearQueue rejects queued tasks with an AbortError without running them', async () => {
      const limiter = new DomainRateLimiter(1, 1, 0);
      const task = vi.fn(async () => healthy('https://a.com'));
      limiter.pause();
      const pending = limiter.enqueue('https://a.com', task);

      limiter.clearQueue();

      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      expect(task).not.toHaveBeenCalled();
    });

    it('checkInternetConnectivity: online when a probe answers, offline when both probes fail', async () => {
      stubFetch(() => Promise.resolve(response(204, 'https://www.google.com/generate_204')));
      expect(await checkInternetConnectivity(1000)).toBe(true);

      const failing = stubFetch(() => Promise.reject(new Error('Network error')));
      expect(await checkInternetConnectivity(1000)).toBe(false);
      expect(failing).toHaveBeenCalledTimes(2); // Google probe, then Cloudflare probe
    });

    it('checkInternetConnectivity: offline without probing when navigator.onLine is false', async () => {
      const fetchMock = stubFetch(() => Promise.resolve(response(204, 'x')));
      setOnline(false);
      expect(await checkInternetConnectivity(1000)).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // 5. HealthScanController (Library Orchestrator)
  // ---------------------------------------------------------------------------
  describe('HealthScanController', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it('scans library tabs, reports progress, and caches results', async () => {
      stubFetch((url: string) => {
        if (url.includes('404')) return Promise.resolve(response(404, url));
        if (url.includes('redirect')) return Promise.resolve(response(200, `${url}-new`));
        if (url.includes('500')) return Promise.resolve(response(500, url));
        return Promise.resolve(response(200, url));
      });

      const controller = new HealthScanController({ maxGlobalConcurrency: 4, maxPerDomainConcurrency: 2 });
      const progressUpdates: any[] = [];

      const tabs = [
        { url: 'https://site1.com', title: 'Site 1' },
        { url: 'https://site2.com/404', title: 'Site 2 Broken' },
        { url: 'https://site3.com/redirect', title: 'Site 3 Redirect' },
        { url: 'https://site4.com/500', title: 'Site 4 Server Error' },
        { url: 'https://site1.com', title: 'Duplicate of Site 1' }, // checked once
        { url: 'chrome://settings', title: 'Ignored System Tab' }, // should be skipped
      ];

      const scan = controller.scan(tabs, (progress) => progressUpdates.push({ ...progress }), { forceRefresh: true });
      await vi.runAllTimersAsync();
      const results = await scan;

      expect(Object.keys(results).sort()).toEqual([
        'https://site1.com', 'https://site2.com/404', 'https://site3.com/redirect', 'https://site4.com/500',
      ]);
      expect(results['https://site1.com'].status).toBe('healthy');
      expect(results['https://site2.com/404'].status).toBe('broken');
      expect(results['https://site3.com/redirect'].status).toBe('redirected');
      expect(results['https://site4.com/500'].status).toBe('unreachable');

      const lastProgress = progressUpdates[progressUpdates.length - 1];
      expect(lastProgress).toMatchObject({ total: 4, checked: 4, healthy: 1, broken: 1, redirected: 1, unreachable: 1, isScanning: false });

      // Results are persisted to the cache
      expect(Object.keys(db().twotab_link_health_cache).sort()).toEqual(Object.keys(results).sort());
    });

    it('reuses fresh cached results unless forceRefresh is set', async () => {
      const fetchMock = stubFetch((url: string) => Promise.resolve(response(200, url)));
      mock.local.seed({ twotab_link_health_cache: {
        'https://cached.com': { url: 'https://cached.com', status: 'broken', statusCode: 404, checkedAt: new Date().toISOString() },
      } });

      const controller = new HealthScanController();
      const scan = controller.scan([{ url: 'https://cached.com', title: 'c' }, { url: 'https://new.com', title: 'n' }], () => {});
      await vi.runAllTimersAsync();
      const results = await scan;

      expect(results['https://cached.com'].status).toBe('broken');
      expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(['https://new.com']);
    });

    it('forceRefresh re-checks everything but keeps older results until each is replaced', async () => {
      const old = new Date(Date.now() - 60_000).toISOString();
      mock.local.seed({ twotab_link_health_cache: {
        'https://a.com': { url: 'https://a.com', status: 'broken', statusCode: 404, checkedAt: old },
        'https://b.com': { url: 'https://b.com', status: 'broken', statusCode: 404, checkedAt: old },
      } });
      const fetchMock = stubFetch(abortableFetch((url) => response(200, url), 50));
      const controller = new HealthScanController({ maxGlobalConcurrency: 1 });
      const progress = vi.fn();

      const scan = controller.scan(
        [{ url: 'https://a.com', title: 'a' }, { url: 'https://b.com', title: 'b' }],
        progress,
        { forceRefresh: true },
      );
      await vi.advanceTimersByTimeAsync(60); // a.com rechecked, b.com in flight
      controller.cancel();
      await vi.runAllTimersAsync();
      const results = await scan;

      expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(['https://a.com', 'https://b.com']);
      // a.com was replaced; b.com was never rechecked, so its old result survives.
      expect(results['https://a.com'].status).toBe('healthy');
      expect(results['https://b.com']).toMatchObject({ status: 'broken', checkedAt: old });
      expect(db().twotab_link_health_cache['https://b.com']).toMatchObject({ status: 'broken' });
      // Progress reports pass only the newest result, never the whole map.
      for (const call of progress.mock.calls) expect(call.length).toBeLessThanOrEqual(2);
    });

    it('pause stops further requests and resume completes the scan', async () => {
      const fetchMock = stubFetch(abortableFetch((url) => response(200, url), 50));
      const controller = new HealthScanController({ maxGlobalConcurrency: 1 });
      const tabs = [1, 2, 3].map((i) => ({ url: `https://slow${i}.com`, title: `S${i}` }));

      const scan = controller.scan(tabs, () => {}, { forceRefresh: true });
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      controller.pause();
      expect(controller.paused).toBe(true);
      await vi.advanceTimersByTimeAsync(5000);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      controller.resume();
      expect(controller.paused).toBe(false);
      await vi.runAllTimersAsync();
      const results = await scan;

      expect(Object.values(results).map((r) => r.status)).toEqual(['healthy', 'healthy', 'healthy']);
      // The aborted first request was re-queued and checked again
      expect(fetchMock.mock.calls.map((c) => c[0]).sort()).toEqual([
        'https://slow1.com', 'https://slow1.com', 'https://slow2.com', 'https://slow3.com',
      ]);
    });

    it('cancel stops the scan: no further requests and no results recorded after it', async () => {
      const fetchMock = stubFetch(abortableFetch((url) => response(200, url), 50));
      const controller = new HealthScanController({ maxGlobalConcurrency: 1 });
      const tabs = [1, 2, 3, 4, 5].map((i) => ({ url: `https://host${i}.com`, title: `${i}` }));
      const progress = vi.fn();

      const scan = controller.scan(tabs, progress, { forceRefresh: true });
      await vi.advanceTimersByTimeAsync(60); // first URL done, second in flight
      expect(fetchMock).toHaveBeenCalledTimes(2);

      controller.cancel();
      expect(controller.cancelled).toBe(true);
      await vi.runAllTimersAsync();
      const results = await scan;

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(Object.keys(results)).toEqual(['https://host1.com']);
      expect(progress).toHaveBeenCalledTimes(1);
    });
  });

  // ---------------------------------------------------------------------------
  // 6. Batch Actions (Redirects, Quarantining & Purging)
  // ---------------------------------------------------------------------------
  describe('Batch Resolution Actions', () => {
    const library = (): TabGroup[] => [
      {
        id: 101,
        date: '2026-08-21',
        name: 'Research Group',
        tabs: [
          { title: 'Good Tab', url: 'https://good.com' },
          { title: 'Redirect Tab', url: 'https://old-repo.com' },
          { title: 'Dead Tab', url: 'https://dead404.com' },
        ],
      },
      {
        id: 102,
        date: '2026-08-21',
        name: 'Dead Only Group',
        tabs: [{ title: 'Another Dead Tab', url: 'https://another-dead.com' }],
      },
    ];
    const archived = (): TabGroup[] => [
      { id: 300, date: '2026-01-01', name: 'Archived', tabs: [{ title: 'Archived dead', url: 'https://dead404.com' }] },
    ];

    beforeEach(() => {
      mock.local.seed({ tabGroups: library(), archivedGroups: archived() });
    });

    it('applyBatchRedirects: atomically replaces old URLs with target destinations', async () => {
      const redirects = [{ oldUrl: 'https://old-repo.com', newUrl: 'https://new-repo.com' }];

      const res = await applyBatchRedirects(redirects);
      expect(res.updatedCount).toBe(1);
      expect(res.affectedGroupsCount).toBe(1);

      const group = mock.local.tabGroups.find((g) => g.id === 101);
      expect(group?.tabs.map((t) => t.url)).toEqual(['https://good.com', 'https://new-repo.com', 'https://dead404.com']);
      expect(group?.tabs[1].title).toBe('Redirect Tab');
    });

    it('applyBatchRedirects carries the result over to the new URL and keeps the old one for Undo', async () => {
      const checkedAt = new Date().toISOString();
      mock.local.seed({ twotab_link_health_cache: {
        'https://old-repo.com': { url: 'https://old-repo.com', status: 'redirected', statusCode: 301, finalUrl: 'https://new-repo.com', checkedAt },
        'https://good.com': { url: 'https://good.com', status: 'healthy', statusCode: 200, checkedAt },
      } });

      await applyBatchRedirects([{ oldUrl: 'https://old-repo.com', newUrl: 'https://new-repo.com' }]);

      const cache = await getLinkHealthCache();
      expect(cache['https://old-repo.com'].status).toBe('redirected');
      expect(cache['https://new-repo.com']).toEqual({ url: 'https://new-repo.com', status: 'healthy', statusCode: 301, checkedAt });
      expect(cache['https://good.com'].status).toBe('healthy');
    });

    it('quarantineBrokenLinks: moves broken tabs into a new archive group and cleans empty groups', async () => {
      const brokenUrls = ['https://dead404.com', 'https://another-dead.com'];

      const res = await quarantineBrokenLinks(brokenUrls, 'Broken Links Quarantine');
      expect(res.quarantinedCount).toBe(2);
      expect(res.newGroupId).toEqual(expect.any(Number));

      const updatedGroups = mock.local.tabGroups;
      // Group 102 was entirely dead, so it should be removed
      expect(updatedGroups.find((g) => g.id === 102)).toBeUndefined();
      expect(updatedGroups.find((g) => g.id === 101)?.tabs.map((t) => t.url)).toEqual(['https://good.com', 'https://old-repo.com']);

      // Quarantine group goes to the ARCHIVE, first, with a red color tag
      expect(updatedGroups.some((g) => g.name === 'Broken Links Quarantine')).toBe(false);
      const [quarantineGroup, ...rest] = mock.local.archivedGroups;
      expect(quarantineGroup.id).toBe(res.newGroupId);
      expect(quarantineGroup.name).toBe('Broken Links Quarantine');
      expect(quarantineGroup.color).toBe('red');
      expect(quarantineGroup.tabs.map((t) => t.url)).toEqual(brokenUrls);
      // Existing archived groups are left alone
      expect(rest).toEqual(archived());
    });

    it('quarantineBrokenLinks snapshots the library first', async () => {
      await quarantineBrokenLinks(['https://dead404.com']);
      const snaps = mock.local.snapshots;
      expect(snaps).toHaveLength(1);
      expect(snaps[0].data).toEqual({ tabGroups: library(), archivedGroups: archived() });
    });

    it('purgeBrokenLinks: permanently removes broken tabs across all active groups', async () => {
      const brokenUrls = ['https://dead404.com', 'https://another-dead.com'];

      const res = await purgeBrokenLinks(brokenUrls);
      expect(res.purgedCount).toBe(2);
      expect(res.affectedGroupsCount).toBe(2);

      const updatedGroups = mock.local.tabGroups;
      // Group 102 should be completely removed as all its tabs were purged
      expect(updatedGroups.map((g) => g.id)).toEqual([101]);
      expect(updatedGroups[0].tabs.map((t) => t.url)).toEqual(['https://good.com', 'https://old-repo.com']);
      expect(mock.local.archivedGroups).toEqual(archived());
    });

    it('purgeBrokenLinks snapshots the library first, so the purge can be undone', async () => {
      await purgeBrokenLinks(['https://dead404.com', 'https://another-dead.com']);
      const snaps = mock.local.snapshots;
      expect(snaps).toHaveLength(1);
      expect(snaps[0].data.tabGroups).toEqual(library());
    });

    it.each([
      ['applyBatchRedirects with no redirects', () => applyBatchRedirects([]), { updatedCount: 0, affectedGroupsCount: 0 }],
      ['applyBatchRedirects to the same URL', () => applyBatchRedirects([{ oldUrl: 'https://good.com', newUrl: 'https://good.com' }]), { updatedCount: 0, affectedGroupsCount: 0 }],
      ['applyBatchRedirects for URLs not in the library', () => applyBatchRedirects([{ oldUrl: 'https://nope.com', newUrl: 'https://x.com' }]), { updatedCount: 0, affectedGroupsCount: 0 }],
      ['quarantineBrokenLinks with no URLs', () => quarantineBrokenLinks([]), { quarantinedCount: 0, newGroupId: null }],
      ['quarantineBrokenLinks for URLs not in the library', () => quarantineBrokenLinks(['https://nope.com']), { quarantinedCount: 0, newGroupId: null }],
      ['purgeBrokenLinks with no URLs', () => purgeBrokenLinks([]), { purgedCount: 0, affectedGroupsCount: 0 }],
      ['purgeBrokenLinks for URLs not in the library', () => purgeBrokenLinks(['https://nope.com']), { purgedCount: 0, affectedGroupsCount: 0 }],
    ] as const)('%s returns early without writing', async (_name, run, expected) => {
      expect(await run()).toEqual(expected);
      expect(mock.local.writeCount).toBe(0);
      expect(mock.local.tabGroups).toEqual(library());
    });

    it('purgeBrokenLinks rejects and leaves the library unchanged when the write fails', async () => {
      mock.local.failWritesWith = 'QUOTA_BYTES quota exceeded';
      vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await expect(purgeBrokenLinks(['https://dead404.com'])).rejects.toThrow('QUOTA_BYTES quota exceeded');
      } finally {
        vi.restoreAllMocks();
      }
      expect(mock.local.tabGroups).toEqual(library());
    });
  });

  describe('getLinkHealthScanState with corrupt or unreadable storage', () => {
    it('falls back to the default state when the stored value is null', async () => {
      mock.local.seed({ twotab_link_health_scan_state: null });
      expect(await getLinkHealthScanState()).toEqual(DEFAULT_LINK_HEALTH_SCAN_STATE);
    });

    it('falls back to the default state when the storage read fails', async () => {
      mock.chrome.storage.local.get = vi.fn(() => Promise.reject(new Error('IO error')));
      expect(await getLinkHealthScanState()).toEqual(DEFAULT_LINK_HEALTH_SCAN_STATE);
    });

    it('replaces wrongly typed fields with defaults and keeps valid ones', async () => {
      mock.local.seed({ twotab_link_health_scan_state: {
        isScanning: 'yes',
        isPaused: true,
        total: 'ten',
        checked: 4,
        broken: -3,
        healthy: Number.NaN,
        lastUpdated: 42,
      } });
      expect(await getLinkHealthScanState()).toEqual({
        ...DEFAULT_LINK_HEALTH_SCAN_STATE,
        isPaused: true,
        checked: 4,
      });
    });

    it.each([['a string', 'scanning'], ['an array', [1, 2]], ['a number', 7]])(
      'falls back to the default state when the stored value is %s',
      async (_label, value) => {
        mock.local.seed({ twotab_link_health_scan_state: value });
        expect(await getLinkHealthScanState()).toEqual(DEFAULT_LINK_HEALTH_SCAN_STATE);
      }
    );

    it('getLinkHealthCache skips entries without a usable checkedAt', async () => {
      mock.local.seed({ twotab_link_health_cache: {
        'https://a.com': null,
        'https://b.com': { url: 'https://b.com', status: 'healthy' },
        'https://c.com': { url: 'https://c.com', status: 'healthy', checkedAt: 'garbage' },
      } });
      expect(await getLinkHealthCache()).toEqual({});
    });
  });

  // ---------------------------------------------------------------------------
  // Audit remediation regressions
  // ---------------------------------------------------------------------------
  describe('Audit remediation', () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it('keeps the saved #fragment when a redirect target has none', () => {
      expect(withOriginalFragment('https://a.com/old#setup', 'https://a.com/new')).toBe('https://a.com/new#setup');
      expect(withOriginalFragment('https://a.com/old#setup', 'https://a.com/new#other')).toBe('https://a.com/new#other');
      expect(withOriginalFragment('https://a.com/old', 'https://a.com')).toBe('https://a.com');
    });

    it('flags redirects that may not show the same page', () => {
      expect(redirectConcern('https://blog.a.co.uk/post', 'https://www.a.co.uk/articles/post')).toBeNull();
      expect(redirectConcern('http://a.com/', 'https://a.com/')).toBeNull();
      expect(redirectConcern('https://a.com/post', 'https://a.com/')).toMatch(/homepage/);
      expect(redirectConcern('https://a.com/post', 'https://parked.com/?d=a.com')).toMatch(/different site/);
    });

    it('treats a cookie-consent page like a sign-in page', () => {
      expect(isAuthRedirect('https://www.youtube.com/watch?v=1', 'https://consent.youtube.com/m?continue=x')).toBe(true);
    });

    it('classifies redirects to a sign-in page as protected, not redirected', async () => {
      expect(isAuthRedirect('https://news.com/article', 'https://news.com/login?next=/article')).toBe(true);
      expect(isAuthRedirect('https://app.com/doc/1', 'https://accounts.google.com/ServiceLogin')).toBe(true);
      expect(isAuthRedirect('https://github.com/old/repo', 'https://github.com/new/repo')).toBe(false);
      expect(isAuthRedirect('https://site.com/login', 'https://site.com/login/')).toBe(false);

      stubFetch(() => Promise.resolve(response(200, 'https://news.com/signin?r=1')));
      const res = await checkSingleUrl('https://news.com/members/post');
      expect(res.status).toBe('protected');
      expect(res.finalUrl).toBe('https://news.com/signin?r=1');
    });

    it('expires transient results sooner than definitive ones', async () => {
      expect(getCacheTtlForResult({ status: 'healthy' })).toBe(LINK_HEALTH_CACHE_TTL_MS);
      expect(getCacheTtlForResult({ status: 'protected', statusCode: 403 })).toBe(LINK_HEALTH_CACHE_TTL_MS);
      expect(getCacheTtlForResult({ status: 'protected', statusCode: 429 })).toBe(LINK_HEALTH_TRANSIENT_TTL_MS);
      expect(getCacheTtlForResult({ status: 'unreachable' })).toBe(LINK_HEALTH_TRANSIENT_TTL_MS);

      const sevenHoursAgo = new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString();
      mock.local.seed({ twotab_link_health_cache: {
        'https://a.com': { url: 'https://a.com', status: 'healthy', checkedAt: sevenHoursAgo },
        'https://b.com': { url: 'https://b.com', status: 'unreachable', checkedAt: sevenHoursAgo },
      } });
      const cache = await getLinkHealthCache();
      expect(Object.keys(cache)).toEqual(['https://a.com']);
    });

    it('requests waiting for host capacity during a pause are re-queued, not marked failed', async () => {
      vi.useFakeTimers();
      stubFetch(abortableFetch((url) => response(200, url), 30));

      const controller = new HealthScanController({ maxGlobalConcurrency: 3, maxPerDomainConcurrency: 1 });
      const tabs = [1, 2, 3].map((i) => ({ url: `https://same.com/${i}`, title: `${i}` }));
      const scan = controller.scan(tabs, () => {}, { forceRefresh: true });

      await vi.advanceTimersByTimeAsync(5);
      controller.pause();
      await vi.advanceTimersByTimeAsync(10);
      controller.resume();

      await vi.runAllTimersAsync();
      const results = await scan;
      expect(Object.values(results).map((r) => r.status)).toEqual(['healthy', 'healthy', 'healthy']);
    });

    it('a scan waiting for the network settles when cancelled', async () => {
      vi.useFakeTimers();
      setOnline(false);
      stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));

      const controller = new HealthScanController();
      let settled = false;
      const scan = controller.scan([{ url: 'https://x.com', title: 'x' }], () => {}, { forceRefresh: true }).then((r) => {
        settled = true;
        return r;
      });
      await vi.advanceTimersByTimeAsync(10);
      expect(controller.waitingForNetwork).toBe(true);

      controller.cancel();
      await vi.advanceTimersByTimeAsync(1000);
      expect(settled).toBe(true);
      expect(await scan).toEqual({});
    });

    it('resume wakes workers that were waiting for the network', async () => {
      vi.useFakeTimers();
      setOnline(false);
      let online = false;
      stubFetch((url: string) =>
        online ? Promise.resolve(response(200, url)) : Promise.reject(new TypeError('Failed to fetch'))
      );

      const controller = new HealthScanController();
      const scan = controller.scan([{ url: 'https://y.com', title: 'y' }], () => {}, { forceRefresh: true });
      await vi.advanceTimersByTimeAsync(10);
      expect(controller.waitingForNetwork).toBe(true);

      online = true;
      setOnline(true);
      controller.resume();
      await vi.advanceTimersByTimeAsync(1000);
      const results = await scan;
      expect(results['https://y.com'].status).toBe('healthy');
    });

    it('applyBatchRedirects does not create duplicates and snapshots first', async () => {
      mock.local.seed({ tabGroups: [
        { id: 1, date: '2026-08-21', tabs: [
          { title: 'Old', url: 'https://old.com' },
          { title: 'Already there', url: 'https://new.com' },
        ] },
      ] });
      const res = await applyBatchRedirects([{ oldUrl: 'https://old.com', newUrl: 'https://new.com' }]);
      expect(res).toMatchObject({ updatedCount: 1, affectedGroupsCount: 1 });
      expect(db().tabGroups[0].tabs).toEqual([{ title: 'Already there', url: 'https://new.com' }]);
      expect(db()._backupSnapshots).toHaveLength(1);
    });

    it('cancel settles the scan even with requests still queued for host capacity', async () => {
      vi.useFakeTimers();
      const fetchMock = stubFetch((url: string) =>
        new Promise((resolve) => setTimeout(() => resolve(response(200, url)), 40))
      );
      const controller = new HealthScanController({ maxGlobalConcurrency: 4, maxPerDomainConcurrency: 1 });
      const tabs = [1, 2, 3, 4].map((i) => ({ url: `https://one-host.com/${i}`, title: `${i}` }));
      let settled = false;
      const scan = controller.scan(tabs, () => {}, { forceRefresh: true }).then((r) => {
        settled = true;
        return r;
      });
      await vi.advanceTimersByTimeAsync(5);
      controller.cancel();
      await vi.advanceTimersByTimeAsync(1000);
      expect(settled).toBe(true);
      await scan;
      // Only the request that had already started was sent
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});
