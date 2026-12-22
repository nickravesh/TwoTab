import {
  safeStorageSet,
  updateLibrary,
  changeLibrary,
  removeTabsByRef,
  type LibraryUndo,
  type RemovedTabsUndo,
  generateUniqueGroupId,
  type TabGroup,
  type Tab,
} from './storage';
import { getRootDomain } from './siteInfo';

// =============================================================================
// Link Health Types & Constants
// =============================================================================

export type LinkHealthStatus =
  | 'healthy'     // 200-299: Reachable and responsive
  | 'redirected'  // 301-308 / target URL changed: URL moved to a new destination
  | 'protected'   // 401, 403, 429, Cloudflare: Requires auth / bot challenge (alive, not dead)
  | 'broken'      // 404, 410: Confirmed missing / deleted
  | 'unreachable';// DNS failure, timeout, 500-599: Server/network unreachable

export interface LinkHealthResult {
  url: string;
  status: LinkHealthStatus;
  statusCode?: number;
  finalUrl?: string; // If redirected, the destination URL
  error?: string;
  checkedAt: string;
}

export interface HealthScanProgress {
  total: number;
  checked: number;
  healthy: number;
  redirected: number;
  protected: number;
  broken: number;
  unreachable: number;
  isScanning: boolean;
  isPaused: boolean;
  isWaitingForNetwork: boolean;
  velocity: number; // links per second
}

export const LINK_HEALTH_CACHE_KEY = 'twotab_link_health_cache';
export const LINK_HEALTH_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days for definitive results
/** Transient results (timeouts, 5xx, rate limits) are re-checked much sooner. */
export const LINK_HEALTH_TRANSIENT_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const LINK_HEALTH_SCAN_STATE_KEY = 'twotab_link_health_scan_state';

export interface LinkHealthScanState {
  isScanning: boolean;
  isPaused: boolean;
  isWaitingForNetwork: boolean;
  total: number;
  checked: number;
  healthy: number;
  redirected: number;
  protected: number;
  broken: number;
  unreachable: number;
  velocity: number;
  lastUpdated: string;
}

export const DEFAULT_LINK_HEALTH_SCAN_STATE: LinkHealthScanState = {
  isScanning: false,
  isPaused: false,
  isWaitingForNetwork: false,
  total: 0,
  checked: 0,
  healthy: 0,
  redirected: 0,
  protected: 0,
  broken: 0,
  unreachable: 0,
  velocity: 0,
  lastUpdated: '',
};

/**
 * Returns a well-formed scan state from whatever is stored. Fields with the
 * wrong type fall back to their defaults, so corrupt or partial data can
 * never reach the UI as NaN counts or a stuck "scanning" flag.
 */
function sanitizeLinkHealthScanState(raw: unknown): LinkHealthScanState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_LINK_HEALTH_SCAN_STATE };
  const r = raw as Record<string, unknown>;
  const bool = (k: keyof LinkHealthScanState) =>
    typeof r[k] === 'boolean' ? (r[k] as boolean) : (DEFAULT_LINK_HEALTH_SCAN_STATE[k] as boolean);
  const count = (k: keyof LinkHealthScanState) =>
    typeof r[k] === 'number' && Number.isFinite(r[k]) && (r[k] as number) >= 0
      ? (r[k] as number)
      : (DEFAULT_LINK_HEALTH_SCAN_STATE[k] as number);
  return {
    isScanning: bool('isScanning'),
    isPaused: bool('isPaused'),
    isWaitingForNetwork: bool('isWaitingForNetwork'),
    total: count('total'),
    checked: count('checked'),
    healthy: count('healthy'),
    redirected: count('redirected'),
    protected: count('protected'),
    broken: count('broken'),
    unreachable: count('unreachable'),
    velocity: count('velocity'),
    lastUpdated: typeof r.lastUpdated === 'string' ? r.lastUpdated : DEFAULT_LINK_HEALTH_SCAN_STATE.lastUpdated,
  };
}

export async function getLinkHealthScanState(): Promise<LinkHealthScanState> {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
    return DEFAULT_LINK_HEALTH_SCAN_STATE;
  }
  try {
    const data = await chrome.storage.local.get(LINK_HEALTH_SCAN_STATE_KEY);
    return sanitizeLinkHealthScanState(data[LINK_HEALTH_SCAN_STATE_KEY]);
  } catch (e) {
    return DEFAULT_LINK_HEALTH_SCAN_STATE;
  }
}

export async function saveLinkHealthScanState(state: LinkHealthScanState): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;
  try {
    await safeStorageSet({ [LINK_HEALTH_SCAN_STATE_KEY]: state });
  } catch (e) {
    console.warn('[TwoTab LinkHealth] Failed to persist scan state:', e);
  }
}

// =============================================================================
// Cache Management
// =============================================================================

export async function getLinkHealthCache(): Promise<Record<string, LinkHealthResult>> {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
    return {};
  }
  try {
    const data = await chrome.storage.local.get(LINK_HEALTH_CACHE_KEY);
    const rawCache = data[LINK_HEALTH_CACHE_KEY] || {};
    const now = Date.now();
    const validCache: Record<string, LinkHealthResult> = {};

    // Filter out expired items (transient failures expire sooner)
    for (const [url, item] of Object.entries(rawCache as Record<string, LinkHealthResult>)) {
      if (item && item.checkedAt) {
        const itemTime = new Date(item.checkedAt).getTime();
        if (now - itemTime < getCacheTtlForResult(item)) {
          validCache[url] = item;
        }
      }
    }
    return validCache;
  } catch (e) {
    console.warn('[TwoTab LinkHealth] Failed to load health cache:', e);
    return {};
  }
}

/**
 * How long a result may be reused. Healthy, redirected, broken and auth-gated
 * (401/403) results are stable; unreachable results and rate limits (429) are
 * usually temporary, so they expire after a few hours.
 */
export function getCacheTtlForResult(result: Pick<LinkHealthResult, 'status' | 'statusCode'>): number {
  if (result.status === 'unreachable') return LINK_HEALTH_TRANSIENT_TTL_MS;
  if (result.status === 'protected' && result.statusCode === 429) return LINK_HEALTH_TRANSIENT_TTL_MS;
  return LINK_HEALTH_CACHE_TTL_MS;
}

export async function saveLinkHealthCache(cache: Record<string, LinkHealthResult>): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;
  try {
    await safeStorageSet({ [LINK_HEALTH_CACHE_KEY]: cache });
  } catch (e) {
    console.warn('[TwoTab LinkHealth] Failed to persist health cache:', e);
  }
}

export async function clearLinkHealthCache(): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;
  try {
    await safeStorageSet({ [LINK_HEALTH_CACHE_KEY]: {} });
  } catch (e) {
    console.warn('[TwoTab LinkHealth] Failed to clear health cache:', e);
  }
}

// =============================================================================
// Internet Connectivity Guardian
// =============================================================================

export class NetworkOfflineError extends Error {
  constructor(message = 'Internet connection offline') {
    super(message);
    this.name = 'NetworkOfflineError';
  }
}

/**
 * Checks if an error indicates a full device network disconnection vs single-site error.
 */
export function isPotentialNetworkDrop(err: any): boolean {
  if (!err) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = (err.message || String(err)).toLowerCase();
  const name = (err.name || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('fetch failed') ||
    msg.includes('networkerror') ||
    msg.includes('err_internet_disconnected') ||
    msg.includes('err_network_changed') ||
    msg.includes('err_name_not_resolved') ||
    msg.includes('err_connection_reset') ||
    msg.includes('err_address_unreachable') ||
    msg.includes('enotfound') ||
    msg.includes('econnrefused') ||
    name === 'networkofflineerror'
  );
}

/**
 * Verifies if the browser has genuine internet connectivity via live probes.
 */
export async function checkInternetConnectivity(timeoutMs = 2500): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  if (typeof fetch === 'undefined') return true;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    // Fast probe to Google generate_204 endpoint with random query to avoid cache
    await fetch(`https://www.google.com/generate_204?_t=${Date.now()}`, {
      method: 'HEAD',
      mode: 'no-cors',
      cache: 'no-store',
      signal: controller.signal,
    });

    clearTimeout(timer);
    return true;
  } catch (_) {
    // Secondary fast probe to Cloudflare CDN endpoint
    try {
      const controller2 = new AbortController();
      const timer2 = setTimeout(() => controller2.abort(), 2000);
      await fetch(`https://1.1.1.1/cdn-cgi/trace?_t=${Date.now()}`, {
        method: 'HEAD',
        mode: 'no-cors',
        cache: 'no-store',
        signal: controller2.signal,
      });
      clearTimeout(timer2);
      return true;
    } catch (_) {
      return false;
    }
  }
}

// =============================================================================
// URL Validation & Normalization
// =============================================================================

export function isCheckableUrl(url?: string): boolean {
  if (!url) return false;
  const lower = url.trim().toLowerCase();
  if (
    lower.startsWith('chrome://') ||
    lower.startsWith('chrome-extension://') ||
    lower.startsWith('about:') ||
    lower.startsWith('edge:') ||
    lower.startsWith('data:') ||
    lower.startsWith('file:') ||
    lower.startsWith('javascript:')
  ) {
    return false;
  }
  return lower.startsWith('http://') || lower.startsWith('https://');
}

export function extractDomainFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.toLowerCase();
  } catch (_) {
    return 'unknown';
  }
}

function normalizeUrlForCompare(url: string): string {
  try {
    const parsed = new URL(url);
    // Remove trailing slash for comparison
    let path = parsed.pathname;
    if (path.endsWith('/') && path.length > 1) {
      path = path.slice(0, -1);
    }
    return `${parsed.protocol}//${parsed.host}${path}${parsed.search}`;
  } catch (_) {
    return url.trim();
  }
}

// =============================================================================
// Single URL Health Checker (HEAD with GET fallback & timeout)
// =============================================================================

export async function checkSingleUrl(
  url: string,
  timeoutMs: number = 8000,
  parentSignal?: AbortSignal
): Promise<LinkHealthResult> {
  if (!isCheckableUrl(url)) {
    return {
      url,
      status: 'unreachable',
      error: 'Non-HTTP protocol',
      checkedAt: new Date().toISOString(),
    };
  }

  // Pre-check offline status
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new NetworkOfflineError();
  }

  const checkedAt = new Date().toISOString();

  // Helper for fetch with timeout & combined abort signal
  const runFetch = async (method: 'HEAD' | 'GET'): Promise<{ response: Response; finalUrl: string }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    // If parent signal aborts (e.g. user clicked Pause), abort immediately!
    const onParentAbort = () => controller.abort();
    if (parentSignal) {
      if (parentSignal.aborted) {
        clearTimeout(timer);
        throw new DOMException('Aborted by parent signal', 'AbortError');
      }
      parentSignal.addEventListener('abort', onParentAbort);
    }

    try {
      const res = await fetch(url, {
        method,
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      });
      clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
      return { response: res, finalUrl: res.url || url };
    } catch (err: any) {
      clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
      throw err;
    }
  };

  try {
    let result: { response: Response; finalUrl: string; method: 'HEAD' | 'GET' };

    try {
      result = { ...(await runFetch('HEAD')), method: 'HEAD' };
    } catch (headErr: any) {
      if (parentSignal?.aborted) {
        throw headErr;
      }
      const headTimedOut =
        headErr.name === 'AbortError' || (headErr.message && headErr.message.includes('aborted'));
      // Some servers never answer HEAD. Before calling the link unreachable,
      // give it one GET with the same timeout; any other HEAD failure also
      // falls back to GET.
      try {
        result = { ...(await runFetch('GET')), method: 'GET' };
      } catch (getErr: any) {
        if (parentSignal?.aborted) throw getErr;
        if (headTimedOut && (getErr.name === 'AbortError' || (getErr.message && getErr.message.includes('aborted')))) {
          return {
            url,
            status: 'unreachable',
            error: 'Connection timed out',
            checkedAt,
          };
        }
        throw getErr;
      }
    }

    const { response, finalUrl } = result;
    const statusCode = response.status;

    // 1. Some servers reject HEAD (405, 501) or answer it with a wrong 404.
    // Before calling a page missing, ask for it the way a browser would.
    if (statusCode === 405 || statusCode === 501 || (result.method === 'HEAD' && (statusCode === 404 || statusCode === 410))) {
      try {
        const getResult = await runFetch('GET');
        return evaluateResponse(url, getResult.response, getResult.finalUrl, checkedAt);
      } catch (getErr: any) {
        if (parentSignal?.aborted) throw getErr;
        if (isPotentialNetworkDrop(getErr)) {
          const isOnline = await checkInternetConnectivity(1500);
          if (!isOnline) throw new NetworkOfflineError();
        }
        return evaluateError(url, getErr, checkedAt);
      }
    }

    return evaluateResponse(url, response, finalUrl, checkedAt);
  } catch (err: any) {
    if (parentSignal?.aborted) {
      throw err;
    }
    // Check if failure is due to device network disconnection
    if (isPotentialNetworkDrop(err)) {
      const isOnline = await checkInternetConnectivity(1500);
      if (!isOnline) {
        throw new NetworkOfflineError();
      }
    }
    return evaluateError(url, err, checkedAt);
  }
}

const AUTH_HOST_PREFIXES = ['consent.', 'login.', 'signin.', 'accounts.', 'account.', 'auth.', 'sso.', 'id.', 'idp.'];
const AUTH_PATH_PATTERN =
  /(?:^|\/)(?:consent|login|log-in|log_in|signin|sign-in|sign_in|logon|auth|authorize|oauth2?|sso|saml|cas)(?:\/|$|\.|\?)/i;

/**
 * True when a redirect lands on a sign-in or cookie-consent page (e.g. a
 * members-only article redirecting to /login?next=...). Such pages are alive but gated, and must not
 * be offered as a "redirect" to rewrite the saved URL to.
 */
export function isAuthRedirect(originalUrl: string, finalUrl: string): boolean {
  try {
    const original = new URL(originalUrl);
    const final = new URL(finalUrl);
    if (AUTH_PATH_PATTERN.test(original.pathname)) return false; // the saved URL was a login page itself
    const host = final.hostname.toLowerCase();
    return AUTH_HOST_PREFIXES.some((p) => host.startsWith(p)) || AUTH_PATH_PATTERN.test(final.pathname);
  } catch {
    return false;
  }
}

/**
 * Where a redirect leads, keeping the saved `#fragment`: a response's address
 * never carries it, so an anchor or an app route would otherwise be lost.
 */
export function withOriginalFragment(originalUrl: string, finalUrl: string): string {
  try {
    const final = new URL(finalUrl);
    const { hash } = new URL(originalUrl);
    if (!hash || final.hash) return finalUrl;
    final.hash = hash;
    return final.href;
  } catch {
    return finalUrl;
  }
}

/**
 * Why a redirect may not be the same page any more, or null when it looks like
 * a plain move. An expired domain often leads to a for-sale page on another
 * site, and a deleted article to its site's homepage.
 */
export function redirectConcern(originalUrl: string, finalUrl: string): string | null {
  try {
    const from = new URL(originalUrl);
    const to = new URL(finalUrl);
    if (getRootDomain(from.hostname) !== getRootDomain(to.hostname)) return 'Leads to a different site';
    if (from.pathname.length > 1 && to.pathname === '/' && !to.search) return 'Leads to the homepage: the page itself may be gone';
    return null;
  } catch {
    return null;
  }
}

/** Sites that answer "not found" for private pages instead of asking to sign in. */
const HIDES_PRIVATE_PAGES = new Set(['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org']);

/**
 * True when "not found" may only mean "not signed in": the check carries no
 * cookies, and these sites hide private pages behind a 404.
 */
export function mayNeedSignIn(url: string): boolean {
  return HIDES_PRIVATE_PAGES.has(getRootDomain(extractDomainFromUrl(url)));
}

function evaluateResponse(
  originalUrl: string,
  response: Response,
  finalUrl: string,
  checkedAt: string
): LinkHealthResult {
  const statusCode = response.status;

  // 1. Check for Redirect (final destination URL changed)
  const normOriginal = normalizeUrlForCompare(originalUrl);
  const normFinal = normalizeUrlForCompare(finalUrl);
  const hasRedirected = normOriginal !== normFinal && Boolean(finalUrl);

  if (hasRedirected && (response.ok || statusCode < 400) && isAuthRedirect(originalUrl, finalUrl)) {
    return {
      url: originalUrl,
      status: 'protected',
      statusCode,
      finalUrl,
      error: 'Leads to a sign-in or consent page',
      checkedAt,
    };
  }

  if (hasRedirected && (response.ok || statusCode < 400)) {
    return {
      url: originalUrl,
      status: 'redirected',
      statusCode,
      finalUrl: withOriginalFragment(originalUrl, finalUrl),
      checkedAt,
    };
  }

  // 2. Healthy 200-299
  if (response.ok || (statusCode >= 200 && statusCode < 300)) {
    return {
      url: originalUrl,
      status: 'healthy',
      statusCode,
      checkedAt,
    };
  }

  // 3. Protected / Auth Required (401 Unauthorized, 403 Forbidden, 429 Rate Limit, Cloudflare)
  if (statusCode === 401 || statusCode === 403 || statusCode === 429) {
    return {
      url: originalUrl,
      status: 'protected',
      statusCode,
      error: statusCode === 429 ? 'Too many requests: the site asked us to slow down' : 'Needs a sign-in or blocks automatic checks',
      checkedAt,
    };
  }

  // 4. Confirmed Dead (404 Not Found, 410 Gone)
  if (statusCode === 404 || statusCode === 410) {
    return {
      url: originalUrl,
      status: 'broken',
      statusCode,
      error: statusCode === 410 ? 'Page removed' : 'Page not found',
      checkedAt,
    };
  }

  // 5. Server Errors (500, 502, 503, 504)
  return {
    url: originalUrl,
    status: 'unreachable',
    statusCode,
    error: 'The site has a problem right now',
    checkedAt,
  };
}

function evaluateError(url: string, err: any, checkedAt: string): LinkHealthResult {
  const errMsg = err?.message || String(err);
  if (err?.name === 'AbortError' || errMsg.includes('aborted') || errMsg.includes('timeout')) {
    return {
      url,
      status: 'unreachable',
      error: 'Connection timed out',
      checkedAt,
    };
  }

  // DNS, TLS and connection failures all surface as "Failed to fetch", which
  // says nothing to the user.
  const network = /failed to fetch|fetch failed|networkerror|err_/i.test(errMsg);
  return {
    url,
    status: 'unreachable',
    error: network ? 'The site could not be reached' : errMsg.length > 60 ? `${errMsg.slice(0, 57)}...` : errMsg,
    checkedAt,
  };
}

// =============================================================================
// Domain Rate Limiter & Concurrency Scheduler (Leaky Bucket with Pause Guard)
// =============================================================================

export class DomainRateLimiter {
  private maxGlobal: number;
  private maxPerDomain: number;
  private domainDelayMs: number;

  private activeGlobal = 0;
  private activeDomains: Map<string, number> = new Map();
  private domainLastUsed: Map<string, number> = new Map();
  private queue: Array<{
    url: string;
    domain: string;
    task: () => Promise<LinkHealthResult>;
    resolve: (res: LinkHealthResult) => void;
    reject: (err: any) => void;
  }> = [];

  private isRunning = false;
  private isPaused = false;
  private pauseResolvers: Array<() => void> = [];

  constructor(maxGlobal = 6, maxPerDomain = 2, domainDelayMs = 40) {
    this.maxGlobal = maxGlobal;
    this.maxPerDomain = maxPerDomain;
    this.domainDelayMs = domainDelayMs;
  }

  public enqueue(url: string, task: () => Promise<LinkHealthResult>): Promise<LinkHealthResult> {
    const domain = extractDomainFromUrl(url);
    return new Promise((resolve, reject) => {
      this.queue.push({ url, domain, task, resolve, reject });
      this.pump();
    });
  }

  public pause(): void {
    this.isPaused = true;
  }

  public resume(): void {
    if (this.isPaused) {
      this.isPaused = false;
      const resolvers = [...this.pauseResolvers];
      this.pauseResolvers = [];
      resolvers.forEach((r) => r());
      this.pump();
    }
  }

  /** Drops queued tasks, rejecting them so their callers can settle. */
  public clearQueue(): void {
    const dropped = this.queue;
    this.queue = [];
    for (const item of dropped) {
      item.reject(new DOMException('Scan cancelled', 'AbortError'));
    }
  }

  public get pendingCount(): number {
    return this.queue.length;
  }

  public get activeCount(): number {
    return this.activeGlobal;
  }

  private async pump(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;

    try {
      while (this.activeGlobal < this.maxGlobal && this.queue.length > 0) {
        if (this.isPaused) {
          // Pause execution
          await new Promise<void>((resolve) => {
            this.pauseResolvers.push(resolve);
          });
          if (this.isPaused) break;
        }

        // Find next item whose domain isn't exceeding per-domain limit
        const index = this.queue.findIndex((item) => {
          const count = this.activeDomains.get(item.domain) || 0;
          return count < this.maxPerDomain;
        });

        if (index === -1) {
          // All pending domains are currently busy at capacity
          break;
        }

        const item = this.queue.splice(index, 1)[0];
        if (!item) break;
        const { domain, task, resolve, reject } = item;

        // Apply domain cooldown if needed
        const lastUsed = this.domainLastUsed.get(domain) || 0;
        const elapsed = Date.now() - lastUsed;
        if (elapsed < this.domainDelayMs) {
          await new Promise((r) => setTimeout(r, this.domainDelayMs - elapsed));
        }

        this.activeGlobal++;
        this.activeDomains.set(domain, (this.activeDomains.get(domain) || 0) + 1);
        this.domainLastUsed.set(domain, Date.now());

        // Execute task without blocking pump loop
        (async () => {
          try {
            const res = await task();
            resolve(res);
          } catch (e) {
            reject(e);
          } finally {
            this.activeGlobal--;
            const current = this.activeDomains.get(domain) || 1;
            if (current <= 1) {
              this.activeDomains.delete(domain);
            } else {
              this.activeDomains.set(domain, current - 1);
            }
            this.pump();
          }
        })();
      }
    } finally {
      this.isRunning = false;
    }
  }
}

// =============================================================================
// Library Scanner Controller with Instant Pause & Network Guardian
// =============================================================================

export interface ScanOptions {
  forceRefresh?: boolean;
  timeoutMs?: number;
  maxGlobalConcurrency?: number;
  maxPerDomainConcurrency?: number;
}

export class HealthScanController {
  private limiter: DomainRateLimiter;
  private isCancelled = false;
  private isPaused = false;
  private isWaitingForNetwork = false;
  private pauseResolvers: Array<() => void> = [];
  private networkResolvers: Array<() => void> = [];
  private networkCheckInterval: any = null;
  private activeAbortControllers: Set<AbortController> = new Set();

  constructor(options?: ScanOptions) {
    this.limiter = new DomainRateLimiter(
      options?.maxGlobalConcurrency || 6,
      options?.maxPerDomainConcurrency || 2,
      35
    );
  }

  public pause(): void {
    this.isPaused = true;
    this.limiter.pause();
    // Instantly abort all active in-flight fetches so pause takes effect in 0ms!
    for (const ctrl of this.activeAbortControllers) {
      try {
        ctrl.abort();
      } catch (_) {}
    }
    this.activeAbortControllers.clear();
  }

  public resume(): void {
    this.isPaused = false;
    this.isWaitingForNetwork = false;
    if (this.networkCheckInterval) {
      clearInterval(this.networkCheckInterval);
      this.networkCheckInterval = null;
    }
    this.limiter.resume();
    // Wake workers blocked on either gate. Workers that are still offline will
    // detect it again and re-enter the network wait.
    this.releaseWaiters();
  }

  private releaseWaiters(): void {
    const resolvers = [...this.pauseResolvers, ...this.networkResolvers];
    this.pauseResolvers = [];
    this.networkResolvers = [];
    resolvers.forEach((r) => r());
  }

  public cancel(): void {
    this.isCancelled = true;
    this.limiter.clearQueue();
    if (this.networkCheckInterval) {
      clearInterval(this.networkCheckInterval);
      this.networkCheckInterval = null;
    }
    for (const ctrl of this.activeAbortControllers) {
      try {
        ctrl.abort();
      } catch (_) {}
    }
    this.activeAbortControllers.clear();
    this.resume();
  }

  public get paused(): boolean {
    return this.isPaused;
  }

  public get waitingForNetwork(): boolean {
    return this.isWaitingForNetwork;
  }

  public get cancelled(): boolean {
    return this.isCancelled;
  }

  private async waitForResume(): Promise<void> {
    if (!this.isPaused) return;
    await new Promise<void>((resolve) => {
      this.pauseResolvers.push(resolve);
    });
  }

  private async waitForNetwork(): Promise<void> {
    if (!this.isWaitingForNetwork) return;
    await new Promise<void>((resolve) => {
      this.networkResolvers.push(resolve);
    });
  }

  public async scan(
    tabs: Array<{ url: string; title: string; groupId?: number }>,
    /** `currentResult` is the link just checked; absent for state-only updates. */
    onProgress: (progress: HealthScanProgress, currentResult?: LinkHealthResult) => void,
    options?: ScanOptions
  ): Promise<Record<string, LinkHealthResult>> {
    this.isCancelled = false;
    this.isPaused = false;
    this.isWaitingForNetwork = false;

    const checkableUrls: string[] = [];
    const seen = new Set<string>();

    for (const t of tabs) {
      if (t && t.url && isCheckableUrl(t.url) && !seen.has(t.url)) {
        seen.add(t.url);
        checkableUrls.push(t.url);
      }
    }

    const total = checkableUrls.length;
    const results: Record<string, LinkHealthResult> = {};

    // 1. Pre-fill from the cache. A normal scan reuses cached results; a
    // forced refresh re-checks every link but keeps the previous results as
    // a fallback, so nothing is lost if the refresh is stopped part-way.
    const cache = await getLinkHealthCache();
    const previous: Record<string, LinkHealthResult> = {};
    const pendingUrls: string[] = [];

    for (const url of checkableUrls) {
      if (!cache[url]) {
        pendingUrls.push(url);
      } else if (options?.forceRefresh) {
        previous[url] = cache[url];
        pendingUrls.push(url);
      } else {
        results[url] = cache[url];
      }
    }

    /** Fresh results over the previous ones: what the UI shows and the cache keeps. */
    const merged = (): Record<string, LinkHealthResult> => ({ ...previous, ...results });

    let checked = Object.keys(results).length;
    let healthyCount = 0;
    let redirectedCount = 0;
    let protectedCount = 0;
    let brokenCount = 0;
    let unreachableCount = 0;

    const countStatus = (status: LinkHealthStatus) => {
      if (status === 'healthy') healthyCount++;
      else if (status === 'redirected') redirectedCount++;
      else if (status === 'protected') protectedCount++;
      else if (status === 'broken') brokenCount++;
      else if (status === 'unreachable') unreachableCount++;
    };

    // Count cached items
    for (const res of Object.values(results)) {
      countStatus(res.status);
    }

    const startTime = Date.now();
    const cachedCount = checked;

    const reportProgress = (currentRes?: LinkHealthResult) => {
      const elapsedSec = Math.max(0.1, (Date.now() - startTime) / 1000);
      // Links per second actually checked (cache hits are not network work).
      const velocity = Number(((checked - cachedCount) / elapsedSec).toFixed(1));
      onProgress(
        {
          total,
          checked,
          healthy: healthyCount,
          redirected: redirectedCount,
          protected: protectedCount,
          broken: brokenCount,
          unreachable: unreachableCount,
          isScanning: checked < total && !this.isCancelled,
          isPaused: this.isPaused,
          isWaitingForNetwork: this.isWaitingForNetwork,
          velocity,
        },
        currentRes
      );
    };

    // Initial progress report for cached items (the page already shows them).
    if (checked > 0) {
      reportProgress();
    }

    let saveCounter = 0;

    // Worker queue pipeline (Worker Pool)
    const workerCount = Math.min(options?.maxGlobalConcurrency || 6, Math.max(1, pendingUrls.length));

    const runWorker = async () => {
      while (pendingUrls.length > 0 && !this.isCancelled) {
        // 1. Pause Gate
        if (this.isPaused) {
          await this.waitForResume();
        }
        if (this.isCancelled) break;

        // 2. Network Offline Gate
        if (this.isWaitingForNetwork) {
          await this.waitForNetwork();
        }
        if (this.isCancelled) break;

        const url = pendingUrls.shift();
        if (!url) break;

        try {
          // The abort controller is created when the request actually starts.
          // A request that was still waiting for per-host capacity when the
          // user paused must not inherit an already-aborted signal.
          const res = await this.limiter.enqueue(url, async () => {
            const abortCtrl = new AbortController();
            this.activeAbortControllers.add(abortCtrl);
            try {
              return await checkSingleUrl(url, options?.timeoutMs || 8000, abortCtrl.signal);
            } finally {
              this.activeAbortControllers.delete(abortCtrl);
            }
          });

          if (this.isCancelled) break;
          if (this.isPaused) {
            // Put aborted URL back on queue for resume
            pendingUrls.unshift(url);
            continue;
          }

          results[url] = res;
          checked++;
          countStatus(res.status);
          reportProgress(res);

          saveCounter++;
          if (saveCounter % 20 === 0) {
            saveLinkHealthCache(merged()).catch(() => {});
          }
        } catch (err: any) {
          if (this.isCancelled) break;

          // checkSingleUrl only rethrows an AbortError when the scan itself
          // aborted the request (pause or network wait) — never for a site
          // timeout — so the URL is re-queued rather than recorded as failed.
          if (this.isPaused || err?.name === 'AbortError') {
            pendingUrls.unshift(url);
            continue;
          }

          if (err instanceof NetworkOfflineError || err.name === 'NetworkOfflineError' || isPotentialNetworkDrop(err)) {
            // Check if full network is offline
            const online = await checkInternetConnectivity(1500);
            if (!online) {
              // General network disconnection: Put URL back into queue!
              pendingUrls.unshift(url);

              // Abort all other active requests immediately and put them back in queue
              for (const ctrl of this.activeAbortControllers) {
                try { ctrl.abort(); } catch (_) {}
              }
              this.activeAbortControllers.clear();

              if (!this.isWaitingForNetwork) {
                this.isWaitingForNetwork = true;
                this.limiter.pause();

                // State-only update: the link has not been checked yet.
                reportProgress();

                // Start auto-recovery watcher
                this.startNetworkRecoveryWatcher(() => {
                  const resolvers = [...this.networkResolvers];
                  this.networkResolvers = [];
                  resolvers.forEach((r) => r());
                });
              }

              await this.waitForNetwork();
              continue;
            }
          }

          // Individual unreachable URL
          results[url] = {
            url,
            status: 'unreachable',
            error: err.message || 'Request failed',
            checkedAt: new Date().toISOString(),
          };
          checked++;
          unreachableCount++;
          reportProgress(results[url]);
        }
      }
    };

    const workers = Array.from({ length: workerCount }, () => runWorker());
    await Promise.all(workers);

    // Final cache persistence
    const finalResults = merged();
    await saveLinkHealthCache(finalResults);

    return finalResults;
  }

  private startNetworkRecoveryWatcher(onRecovered: () => void): void {
    if (this.networkCheckInterval) clearInterval(this.networkCheckInterval);

    const startedWaitingAt = Date.now();
    const TEN_MINUTES_MS = 10 * 60 * 1000;

    this.networkCheckInterval = setInterval(async () => {
      if (this.isCancelled) {
        clearInterval(this.networkCheckInterval);
        this.networkCheckInterval = null;
        return;
      }

      // Check if 10-minute timeout exceeded
      if (Date.now() - startedWaitingAt > TEN_MINUTES_MS) {
        clearInterval(this.networkCheckInterval);
        this.networkCheckInterval = null;
        this.isWaitingForNetwork = false;
        this.pause(); // Convert to standard pause
        return;
      }

      // Probe connectivity
      const online = await checkInternetConnectivity(1500);
      if (online) {
        clearInterval(this.networkCheckInterval);
        this.networkCheckInterval = null;
        this.isWaitingForNetwork = false;
        this.limiter.resume();
        onRecovered();
      }
    }, 2000);
  }
}

// =============================================================================
// Batch Resolution Actions (Atomic with Rollback Backup)
// =============================================================================

/**
 * Rewrites saved URLs that redirect to their final destination, across all
 * active groups. Reads fresh storage inside the storage queue and snapshots
 * first. If a group already contains the destination URL, the outdated tab is
 * dropped instead of creating a duplicate. The saved fragment is carried over.
 */
export async function applyBatchRedirects(
  redirects: Array<{ oldUrl: string; newUrl: string }>
): Promise<{ updatedCount: number; affectedGroupsCount: number; undo?: LibraryUndo }> {
  const empty = { updatedCount: 0, affectedGroupsCount: 0 };
  const redirectMap = new Map<string, string>();
  for (const r of redirects || []) {
    if (r.oldUrl && r.newUrl && r.oldUrl !== r.newUrl) redirectMap.set(r.oldUrl, withOriginalFragment(r.oldUrl, r.newUrl));
  }
  if (redirectMap.size === 0) return empty;

  const outcome = await changeLibrary('Before updating redirects', ({ tabGroups }) => {
    let updatedCount = 0;
    let affectedGroupsCount = 0;

    const next = tabGroups.map((g) => {
      if (!g.tabs.some((t) => redirectMap.has(t.url))) return g;
      affectedGroupsCount++;
      const seen = new Set(g.tabs.filter((t) => !redirectMap.has(t.url)).map((t) => t.url));
      const tabs: Tab[] = [];
      for (const t of g.tabs) {
        const replacement = redirectMap.get(t.url);
        if (!replacement) {
          tabs.push(t);
          continue;
        }
        updatedCount++;
        if (seen.has(replacement)) continue;
        seen.add(replacement);
        tabs.push({ ...t, url: replacement });
      }
      return { ...g, tabs };
    });

    if (updatedCount === 0) return null;
    return { next: { tabGroups: next }, result: { updatedCount, affectedGroupsCount } };
  });

  if (!outcome) return empty;

  // Carry the verified result over to the new URL: the scan saw the final
  // destination answer with a non-error status. The old entry stays, so the
  // redirect is listed again if the change is undone.
  const cache = await getLinkHealthCache();
  for (const [oldUrl, newUrl] of redirectMap.entries()) {
    const previous = cache[oldUrl];
    if (!previous) continue;
    cache[newUrl] = {
      url: newUrl,
      status: 'healthy',
      statusCode: previous.statusCode && previous.statusCode < 400 ? previous.statusCode : 200,
      checkedAt: previous.checkedAt,
    };
  }
  await saveLinkHealthCache(cache);

  return outcome;
}

/**
 * Moves every broken tab out of the active groups into a new group in the
 * ARCHIVE named "Broken Links Archive (<date>)". Snapshots first.
 */
export async function quarantineBrokenLinks(
  brokenUrls: string[],
  quarantineTitle?: string
): Promise<{ quarantinedCount: number; newGroupId: number | null; undo?: LibraryUndo }> {
  const empty = { quarantinedCount: 0, newGroupId: null };
  if (!brokenUrls || brokenUrls.length === 0) return empty;
  const brokenSet = new Set(brokenUrls);

  const outcome = await changeLibrary('Before archiving broken links', ({ tabGroups, archivedGroups }) => {
    const quarantinedTabs: Tab[] = [];
    const remainingGroups: TabGroup[] = [];
    for (const g of tabGroups) {
      const remainingTabs = g.tabs.filter((t) => {
        if (t.url && brokenSet.has(t.url)) {
          quarantinedTabs.push(t);
          return false;
        }
        return true;
      });
      if (remainingTabs.length > 0) remainingGroups.push({ ...g, tabs: remainingTabs });
    }
    if (quarantinedTabs.length === 0) return null;

    const now = new Date();
    const dateStr = now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const newGroupId = generateUniqueGroupId([...tabGroups, ...archivedGroups].map((g) => g.id));
    const quarantineGroup: TabGroup = {
      id: newGroupId,
      date: now.toISOString(),
      name: quarantineTitle || `Broken Links Archive (${dateStr})`,
      color: 'red',
      tabs: quarantinedTabs,
    };

    return {
      next: { tabGroups: remainingGroups, archivedGroups: [quarantineGroup, ...archivedGroups] },
      result: { quarantinedCount: quarantinedTabs.length, newGroupId },
    };
  });

  return outcome ?? empty;
}

/**
 * Permanently removes all broken tabs from the active groups. Snapshots first.
 */
export async function purgeBrokenLinks(
  brokenUrls: string[]
): Promise<{ purgedCount: number; affectedGroupsCount: number; undo?: RemovedTabsUndo }> {
  const empty = { purgedCount: 0, affectedGroupsCount: 0 };
  if (!brokenUrls || brokenUrls.length === 0) return empty;
  const brokenSet = new Set(brokenUrls);

  const outcome = await updateLibrary(({ tabGroups }) => {
    const refs = tabGroups.flatMap((g) =>
      g.tabs.flatMap((t, tabIndex) => (brokenSet.has(t.url) ? [{ groupId: g.id, tabIndex, url: t.url }] : []))
    );
    const removed = removeTabsByRef(tabGroups, refs);
    if (removed.removedCount === 0) return null;
    return {
      next: { tabGroups: removed.groups },
      result: { purgedCount: removed.removedCount, affectedGroupsCount: removed.undo.groups.length, undo: removed.undo },
    };
  }, { snapshot: 'Before removing links' });

  return outcome ?? empty;
}

/**
 * Generates an official Internet Archive Wayback Machine snapshot lookup link.
 */
export function getWaybackUrl(url: string): string {
  if (!url) return '';
  return `https://web.archive.org/web/*/${encodeURI(url)}`;
}
