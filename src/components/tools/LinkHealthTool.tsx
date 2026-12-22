import { useState, useEffect, useMemo } from 'react';
import { formatDisplayUrl, getUserPreferences, setUserPreferences, type TabGroup } from '@/lib/storage';
import {
  type LinkHealthResult,
  type HealthScanProgress,
  type LinkHealthStatus,
  type LinkHealthScanState,
  getLinkHealthCache,
  getLinkHealthScanState,
  applyBatchRedirects,
  quarantineBrokenLinks,
  purgeBrokenLinks,
  getWaybackUrl,
  redirectConcern,
  mayNeedSignIn,
  withOriginalFragment,
  isCheckableUrl,
  LINK_HEALTH_CACHE_KEY,
  LINK_HEALTH_SCAN_STATE_KEY,
} from '@/lib/linkHealth';
import { useToast } from '@/components/Toaster';
import { collectionName } from '@/lib/collectionName';
import { undoOption, undoRemovalOption } from '@/components/undoOption';
import { LinkReviewDialog, type ReviewLink } from './LinkReviewDialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardFooter } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  Activity,
  CheckCircle2,
  ArrowRight,
  ShieldCheck,
  AlertTriangle,
  XCircle,
  Play,
  Pause,
  RotateCcw,
  Search,
  Loader2,
  History,
  Zap,
  WifiOff,
  X,
} from 'lucide-react';

interface LinkHealthToolProps {
  tabGroups: TabGroup[];
  onDataMutated?: () => void;
}

export function LinkHealthTool({ tabGroups, onDataMutated }: LinkHealthToolProps) {
  // Scan State
  const [results, setResults] = useState<Record<string, LinkHealthResult>>({});
  const [progress, setProgress] = useState<HealthScanProgress>({
    total: 0,
    checked: 0,
    healthy: 0,
    redirected: 0,
    protected: 0,
    broken: 0,
    unreachable: 0,
    isScanning: false,
    isPaused: false,
    isWaitingForNetwork: false,
    velocity: 0,
  });

  const [isLoadingInitialState, setIsLoadingInitialState] = useState(true);
  const [offlineAlert, setOfflineAlert] = useState<string | null>(null);

  // Filters & Search
  const [activeFilter, setActiveFilter] = useState<'all' | LinkHealthStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [reviewing, setReviewing] = useState<'redirects' | 'broken' | null>(null);
  const [isPerformingAction, setIsPerformingAction] = useState(false);
  const { show } = useToast();

  /** Every checkable address in the library, once, with where it is saved. */
  const allLibraryTabs = useMemo(() => {
    const byUrl = new Map<string, { url: string; title: string; collections: string[] }>();
    for (const group of tabGroups) {
      const name = collectionName(group);
      for (const t of group.tabs || []) {
        if (!t || !t.url || !isCheckableUrl(t.url)) continue;
        const known = byUrl.get(t.url);
        if (!known) byUrl.set(t.url, { url: t.url, title: t.title || t.url, collections: [name] });
        else if (!known.collections.includes(name)) known.collections.push(name);
      }
    }
    return [...byUrl.values()];
  }, [tabGroups]);
  const libraryTab = useMemo(() => new Map(allLibraryTabs.map((t) => [t.url, t])), [allLibraryTabs]);

  // Load persistent cache and live scan state from background service worker
  const loadStoredState = async () => {
    try {
      const [cachedResults, scanState] = await Promise.all([
        getLinkHealthCache(),
        getLinkHealthScanState(),
      ]);

      setResults(cachedResults || {});

      const checkedCount = Object.keys(cachedResults || {}).length;
      const totalCount = scanState.total > 0 ? scanState.total : allLibraryTabs.length;

      let healthy = 0;
      let redirected = 0;
      let protectedCount = 0;
      let broken = 0;
      let unreachable = 0;

      for (const item of Object.values(cachedResults || {})) {
        if (item.status === 'healthy') healthy++;
        else if (item.status === 'redirected') redirected++;
        else if (item.status === 'protected') protectedCount++;
        else if (item.status === 'broken') broken++;
        else if (item.status === 'unreachable') unreachable++;
      }

      setProgress({
        total: totalCount,
        checked: checkedCount,
        healthy,
        redirected,
        protected: protectedCount,
        broken,
        unreachable,
        isScanning: scanState.isScanning,
        isPaused: scanState.isPaused,
        isWaitingForNetwork: scanState.isWaitingForNetwork || false,
        velocity: scanState.velocity || 0,
      });
    } catch (e) {
      console.warn('[TwoTab LinkHealth] Failed to load initial state:', e);
    } finally {
      setIsLoadingInitialState(false);
    }
  };

  useEffect(() => {
    loadStoredState();
    setOfflineAlert(null);

    // Listen to live background progress events
    const handleMessage = (msg: any) => {
      if (!msg) return;
      if (msg.action === 'linkHealthProgress') {
        if (msg.progress) {
          setProgress((prev) => ({
            ...prev,
            ...msg.progress,
          }));
        }
        if (msg.results) {
          setResults(msg.results);
        } else if (msg.currentResult) {
          setResults((prev) => ({
            ...prev,
            [msg.currentResult.url]: msg.currentResult,
          }));
        }
      } else if (msg.action === 'linkHealthCompleted') {
        if (msg.progress) {
          setProgress((prev) => ({
            ...prev,
            ...msg.progress,
            isScanning: false,
            isWaitingForNetwork: false,
          }));
        }
        if (msg.results) {
          setResults(msg.results);
        }
      }
    };

    chrome.runtime.onMessage.addListener(handleMessage);

    // Listen to storage changes
    const handleStorageChange = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
      if (areaName === 'local') {
        if (changes[LINK_HEALTH_CACHE_KEY]?.newValue) {
          setResults(changes[LINK_HEALTH_CACHE_KEY].newValue as Record<string, LinkHealthResult>);
        }
        if (changes[LINK_HEALTH_SCAN_STATE_KEY]?.newValue) {
          const newState = changes[LINK_HEALTH_SCAN_STATE_KEY].newValue as LinkHealthScanState;
          setProgress((prev) => ({
            ...prev,
            ...newState,
          }));
        }
      }
    };

    chrome.storage.onChanged.addListener(handleStorageChange);

    return () => {
      chrome.runtime.onMessage.removeListener(handleMessage);
      chrome.storage.onChanged.removeListener(handleStorageChange);
    };
  }, [allLibraryTabs.length]);

  /** A scan waiting for the user to agree that it goes online (asked once). */
  const [scanToConfirm, setScanToConfirm] = useState<{ forceRefresh: boolean } | null>(null);

  /** Starts a scan, after a one-time explanation of what it contacts. */
  const requestScan = async (forceRefresh = false) => {
    if ((await getUserPreferences()).linkHealthOnlineConfirmed) handleStartScan(forceRefresh);
    else setScanToConfirm({ forceRefresh });
  };

  const confirmScan = () => {
    const { forceRefresh } = scanToConfirm!;
    setScanToConfirm(null);
    setUserPreferences({ linkHealthOnlineConfirmed: true }).catch((e) =>
      console.warn('[TwoTab LinkHealth] Could not remember the choice:', e)
    );
    handleStartScan(forceRefresh);
  };

  // Background Control Actions via Service Worker
  const handleStartScan = (forceRefresh = false) => {
    setOfflineAlert(null);
    chrome.runtime.sendMessage(
      { action: 'startLinkHealthScan', forceRefresh },
      (response) => {
        if (chrome.runtime.lastError) {
          console.warn('[TwoTab LinkHealth] Start scan message failed:', chrome.runtime.lastError.message);
          show('Could not start the scan. Reload this page and try again.', 'error');
          return;
        }
        if (response?.status === 'error') {
          show(`Could not start the scan: ${response.message || 'unknown error'}`, 'error');
          return;
        }
        if (response && response.status === 'offline') {
          setOfflineAlert(response.message || 'No internet connection detected. Please check your network connection.');
          return;
        }
        if (response && response.status === 'started') {
          setProgress((prev) => ({
            ...prev,
            isScanning: true,
            isPaused: false,
            isWaitingForNetwork: false,
            total: response.total || allLibraryTabs.length,
          }));
        }
      }
    );
  };

  const handleTogglePause = () => {
    const nextPaused = !progress.isPaused;
    // 0ms instant optimistic UI state update
    setProgress((prev) => ({ ...prev, isPaused: nextPaused }));
    const action = nextPaused ? 'pauseLinkHealthScan' : 'resumeLinkHealthScan';
    chrome.runtime.sendMessage({ action }, (response) => {
      if (chrome.runtime.lastError) {
        console.warn('[TwoTab LinkHealth] Toggle pause message failed:', chrome.runtime.lastError.message);
        return;
      }
      if (response && response.state) {
        setProgress((prev) => ({ ...prev, isPaused: response.state.isPaused }));
      }
    });
  };

  const handleStopScan = () => {
    chrome.runtime.sendMessage({ action: 'stopLinkHealthScan' }, () => {
      if (chrome.runtime.lastError) {
        console.warn('[TwoTab LinkHealth] Stop scan message failed:', chrome.runtime.lastError.message);
      }
      setProgress((prev) => ({ ...prev, isScanning: false, isPaused: false, isWaitingForNetwork: false }));
    });
  };

  // Re-checks every link. Existing results stay visible (and stay cached) until
  // each one is replaced, so stopping a re-scan midway never loses data.
  const handleRescanAll = () => requestScan(true);

  // Only links still in the library: a removed tab leaves its cached result
  // behind until it expires (so Undo can show it again).
  const checkedLinks = useMemo(() => Object.values(results).filter((r) => libraryTab.has(r.url)), [results, libraryTab]);
  const uncheckedCount = allLibraryTabs.length - checkedLinks.length;

  // Group and count categorized items
  const {
    redirectItems,
    brokenItems,
    protectedItems,
    healthyItems,
    unreachableItems,
  } = useMemo(() => {
    const redirects: LinkHealthResult[] = [];
    const broken: LinkHealthResult[] = [];
    const protectedList: LinkHealthResult[] = [];
    const healthy: LinkHealthResult[] = [];
    const unreachable: LinkHealthResult[] = [];

    for (const res of checkedLinks) {
      if (res.status === 'redirected') redirects.push(res);
      else if (res.status === 'broken') broken.push(res);
      else if (res.status === 'protected') protectedList.push(res);
      else if (res.status === 'healthy') healthy.push(res);
      else if (res.status === 'unreachable') unreachable.push(res);
    }

    return {
      redirectItems: redirects,
      brokenItems: broken,
      protectedItems: protectedList,
      healthyItems: healthy,
      unreachableItems: unreachable,
    };
  }, [checkedLinks]);

  // Filtered and searched result list
  const displayItems = useMemo(() => {
    let list = checkedLinks;

    if (activeFilter !== 'all') {
      list = list.filter((item) => item.status === activeFilter);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(
        (item) =>
          item.url.toLowerCase().includes(q) ||
          libraryTab.get(item.url)!.title.toLowerCase().includes(q) ||
          libraryTab.get(item.url)!.collections.some((c) => c.toLowerCase().includes(q)) ||
          (item.finalUrl && item.finalUrl.toLowerCase().includes(q)) ||
          (item.error && item.error.toLowerCase().includes(q))
      );
    }

    // Sort priority: Broken (1) -> Redirects (2) -> Unreachable (3) -> Protected (4) -> Healthy (5)
    const priority: Record<LinkHealthStatus, number> = {
      broken: 1,
      redirected: 2,
      unreachable: 3,
      protected: 4,
      healthy: 5,
    };

    return [...list].sort((a, b) => (priority[a.status] || 99) - (priority[b.status] || 99));
  }, [checkedLinks, libraryTab, activeFilter, searchQuery]);

  // Execute Batch Resolution Actions
  /** Redirects as the user will see them: the target keeps the saved #anchor. */
  const redirectLinks: ReviewLink[] = redirectItems.flatMap((r) => {
    const saved = libraryTab.get(r.url);
    if (!saved || !r.finalUrl) return [];
    return [{ ...saved, target: withOriginalFragment(r.url, r.finalUrl), concern: redirectConcern(r.url, r.finalUrl) ?? undefined }];
  });

  const updateRedirects = async (urls: string[]) => {
    const chosen = new Set(urls);
    setIsPerformingAction(true);
    try {
      const res = await applyBatchRedirects(
        redirectLinks.filter((l) => chosen.has(l.url)).map((l) => ({ oldUrl: l.url, newUrl: l.target! }))
      );
      if (res.updatedCount === 0) show('Those links are no longer in your collections.', 'info');
      else {
        show(
          `Updated ${res.updatedCount} ${res.updatedCount === 1 ? 'address' : 'addresses'} in ${res.affectedGroupsCount} ${res.affectedGroupsCount === 1 ? 'collection' : 'collections'}`,
          'success',
          undoOption(res.undo, 'The old addresses are back', onDataMutated)
        );
      }
      onDataMutated?.();
    } catch (e: any) {
      console.error('[TwoTab] Error updating redirects:', e);
      show(`Could not update the addresses: ${e?.message || 'unknown error'}. Nothing was changed.`, 'error');
    } finally {
      setIsPerformingAction(false);
    }
  };

  const brokenLinks: ReviewLink[] = brokenItems.map((r) => ({
    ...libraryTab.get(r.url)!,
    concern: mayNeedSignIn(r.url) ? 'May only need a sign-in: this site shows private pages as missing' : undefined,
  }));

  const archiveBroken = async (urls: string[]) => {
    setIsPerformingAction(true);
    try {
      const res = await quarantineBrokenLinks(urls);
      show(
        `Moved ${res.quarantinedCount} broken ${res.quarantinedCount === 1 ? 'link' : 'links'} to a new collection in your Archive`,
        'success',
        undoOption(res.undo, 'The links are back in their collections', onDataMutated)
      );
      onDataMutated?.();
    } catch (e: any) {
      console.error('[TwoTab] Error archiving broken links:', e);
      show(`Could not move the links: ${e?.message || 'unknown error'}. Nothing was changed.`, 'error');
    } finally {
      setIsPerformingAction(false);
    }
  };

  const removeLinks = async (urls: string[]) => {
    setIsPerformingAction(true);
    try {
      const res = await purgeBrokenLinks(urls);
      if (res.purgedCount === 0) show('Those links are no longer in your collections.', 'info');
      else {
        show(
          `Removed ${res.purgedCount} ${res.purgedCount === 1 ? 'tab' : 'tabs'} from ${res.affectedGroupsCount} ${res.affectedGroupsCount === 1 ? 'collection' : 'collections'}`,
          'success',
          undoRemovalOption(res.undo, onDataMutated)
        );
      }
      onDataMutated?.();
    } catch (e: any) {
      console.error('[TwoTab] Error removing links:', e);
      show(`Could not remove the links: ${e?.message || 'unknown error'}. Nothing was changed.`, 'error');
    } finally {
      setIsPerformingAction(false);
    }
  };

  /** What the finished check found, in one line. */
  const findings = [
    brokenItems.length > 0 && `${brokenItems.length} broken`,
    unreachableItems.length > 0 && `${unreachableItems.length} unreachable`,
    redirectItems.length > 0 && `${redirectItems.length} moved`,
  ].filter(Boolean);
  const linksLabel = (n: number) => `${n} ${n === 1 ? 'link' : 'links'}`;

  const [checkedNow, totalNow] = progress.isScanning ? [progress.checked, progress.total] : [checkedLinks.length, allLibraryTabs.length];
  const percentComplete = totalNow > 0 ? Math.min(100, Math.round((checkedNow / totalNow) * 100)) : 0;

  return (
    <div className="flex flex-col h-full space-y-4">
      {/* Top Controls Card: Scan Overview & Velocity */}
      <Card className="shrink-0 border border-border bg-card/80 backdrop-blur-md shadow-sm overflow-hidden rounded-xl">
        <CardContent className="p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/20 text-primary flex items-center justify-center shadow-sm">
                <Activity className={`w-5 h-5 ${progress.isScanning && !progress.isPaused && !progress.isWaitingForNetwork ? 'motion-safe:animate-pulse' : ''}`} />
              </div>
              <div>
                <h3 className="text-base font-bold tracking-tight text-foreground flex items-center gap-2">
                  Link Health
                </h3>
                <p className="text-xs text-muted-foreground">
                  Finds saved links that are broken or now lead somewhere else, so you can update or remove them.
                </p>
                <p className="text-xs text-muted-foreground">
                  Scanning goes online: each saved website sees a visit from your computer.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {/* Nothing left to check: no button that would do nothing. */}
              {!progress.isScanning && uncheckedCount > 0 && (
                <Button
                  size="sm"
                  onClick={() => requestScan(false)}
                  className="text-xs h-8 gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90 font-medium"
                >
                  <Play className="w-3 h-3 fill-current" />
                  {checkedLinks.length > 0 ? `Check ${uncheckedCount} Remaining` : `Scan Library (${allLibraryTabs.length})`}
                </Button>
              )}
              {/* Until there are results, "Scan Library" is the only way to start. */}
              {checkedLinks.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleRescanAll}
                  disabled={progress.isScanning}
                  className="text-xs h-8 gap-1.5"
                  title="Check every link again. Current results stay visible until each link is rechecked."
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Re-scan All
                </Button>
              )}
            </div>
          </div>

          {/* Offline Warning Banner if Pre-flight fails */}
          {offlineAlert && (
            <div className="p-3 bg-warning/15 border border-warning/30 rounded-xl text-xs text-warning flex items-center justify-between">
              <span className="flex items-center gap-2 font-medium">
                <WifiOff className="w-4 h-4 text-warning shrink-0" />
                {offlineAlert}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => handleStartScan(false)}
                className="h-6 text-[11px] border-warning/40 text-warning hover:bg-warning/20"
              >
                Retry Connection
              </Button>
            </div>
          )}

          {/* Progress Bar & Velocity Controller */}
          <div className="space-y-2 bg-background/60 p-3.5 rounded-xl border border-border/70">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 font-medium">
                {progress.isWaitingForNetwork ? (
                  <span className="flex items-center gap-1.5 text-warning font-semibold motion-safe:animate-pulse">
                    <WifiOff className="w-3.5 h-3.5" />
                    Network interrupted. Waiting for internet connection to auto-resume...
                  </span>
                ) : progress.isPaused ? (
                  <span className="flex items-center gap-1.5 text-warning font-semibold">
                    <Pause className="w-3.5 h-3.5 fill-warning" />
                    Scan paused at {progress.checked} of {progress.total} {progress.total === 1 ? 'link' : 'links'} ({percentComplete}%)
                  </span>
                ) : progress.isScanning ? (
                  <span className="flex items-center gap-1.5 text-primary font-medium">
                    <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" />
                    Checking {progress.checked} of {progress.total} {progress.total === 1 ? 'link' : 'links'} ({percentComplete}%)
                  </span>
                ) : allLibraryTabs.length === 0 ? (
                  <span className="text-muted-foreground">There are no web links to check yet</span>
                ) : checkedLinks.length === 0 ? (
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <Zap className="w-3.5 h-3.5 text-warning" />
                    Ready to check {linksLabel(allLibraryTabs.length)}
                  </span>
                ) : uncheckedCount > 0 ? (
                  <span className="flex items-center gap-1.5 text-foreground font-medium">
                    <History className="w-3.5 h-3.5 text-primary" />
                    {checkedLinks.length} of {linksLabel(allLibraryTabs.length)} checked{findings.length > 0 && `: ${findings.join(', ')}`}
                  </span>
                ) : findings.length > 0 ? (
                  <span className="flex items-center gap-1.5 text-foreground font-medium">
                    <Activity className="w-3.5 h-3.5 text-primary" />
                    Scan complete: {findings.join(', ')} of {linksLabel(allLibraryTabs.length)}
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-success font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    No problems found in {linksLabel(allLibraryTabs.length)}
                  </span>
                )}

                {progress.velocity > 0 && progress.isScanning && !progress.isPaused && !progress.isWaitingForNetwork && (
                  <span className="text-muted-foreground text-[11px]">
                    • {progress.velocity} links/sec
                  </span>
                )}
              </div>

              {/* Scan Control Buttons */}
              {progress.isScanning && (
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleTogglePause}
                    className="h-6 px-2 text-[11px] gap-1"
                  >
                    {progress.isPaused ? (
                      <>
                        <Play className="w-3 h-3 text-success fill-success" /> Resume
                      </>
                    ) : (
                      <>
                        <Pause className="w-3 h-3 text-warning fill-warning" /> Pause
                      </>
                    )}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleStopScan}
                    className="h-6 px-2 text-[11px] text-destructive hover:bg-destructive/15"
                  >
                    Stop
                  </Button>
                </div>
              )}
            </div>

            {/* Visual Progress Bar */}
            <div className="w-full bg-muted/60 rounded-full h-2 overflow-hidden border border-border/30">
              <div
                className={`h-full transition-all duration-300 ease-out ${
                  progress.isWaitingForNetwork ? 'bg-warning motion-safe:animate-pulse' : 'bg-primary'
                }`}
                style={{ width: `${percentComplete}%` }}
              />
            </div>
          </div>

          {/* Metric Filter Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {/* Healthy */}
            <button
              aria-pressed={activeFilter === 'healthy'}
              onClick={() => setActiveFilter(activeFilter === 'healthy' ? 'all' : 'healthy')}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                activeFilter === 'healthy'
                  ? 'border-success/50 bg-success/15 shadow-sm ring-1 ring-success/30'
                  : 'border-border/60 bg-muted/20 hover:bg-muted/40'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-success" /> Healthy
                </span>
                <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 border-success/30 text-success bg-success/10 font-bold">
                  {healthyItems.length}
                </Badge>
              </div>
              <p className="text-xl font-bold text-foreground mt-1.5">{healthyItems.length}</p>
            </button>

            {/* Redirected */}
            <button
              aria-pressed={activeFilter === 'redirected'}
              onClick={() => setActiveFilter(activeFilter === 'redirected' ? 'all' : 'redirected')}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                activeFilter === 'redirected'
                  ? 'border-info/50 bg-info/15 shadow-sm ring-1 ring-info/30'
                  : 'border-border/60 bg-muted/20 hover:bg-muted/40'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
                  <ArrowRight className="w-3.5 h-3.5 text-info" /> Redirects
                </span>
                <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 border-info/30 text-info bg-info/10 font-bold">
                  {redirectItems.length}
                </Badge>
              </div>
              <p className="text-xl font-bold text-foreground mt-1.5">{redirectItems.length}</p>
            </button>

            {/* Protected */}
            <button
              aria-pressed={activeFilter === 'protected'}
              onClick={() => setActiveFilter(activeFilter === 'protected' ? 'all' : 'protected')}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                activeFilter === 'protected'
                  ? 'border-warning/50 bg-warning/15 shadow-sm ring-1 ring-warning/30'
                  : 'border-border/60 bg-muted/20 hover:bg-muted/40'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-warning" /> Protected
                </span>
                <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 border-warning/30 text-warning bg-warning/10 font-bold">
                  {protectedItems.length}
                </Badge>
              </div>
              <p className="text-xl font-bold text-foreground mt-1.5">{protectedItems.length}</p>
            </button>

            {/* Broken */}
            <button
              aria-pressed={activeFilter === 'broken'}
              onClick={() => setActiveFilter(activeFilter === 'broken' ? 'all' : 'broken')}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                activeFilter === 'broken'
                  ? 'border-destructive/50 bg-destructive/15 shadow-sm ring-1 ring-destructive/30'
                  : 'border-border/60 bg-muted/20 hover:bg-muted/40'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
                  <XCircle className="w-3.5 h-3.5 text-destructive" /> Broken
                </span>
                <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 border-destructive/30 text-destructive bg-destructive/10 font-bold">
                  {brokenItems.length}
                </Badge>
              </div>
              <p className="text-xl font-bold text-foreground mt-1.5">{brokenItems.length}</p>
            </button>

            {/* Unreachable */}
            <button
              aria-pressed={activeFilter === 'unreachable'}
              onClick={() => setActiveFilter(activeFilter === 'unreachable' ? 'all' : 'unreachable')}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                activeFilter === 'unreachable'
                  ? 'border-highlight/50 bg-highlight/15 shadow-sm ring-1 ring-highlight/30'
                  : 'border-border/60 bg-muted/20 hover:bg-muted/40'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-highlight" /> Unreachable
                </span>
                <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 border-highlight/30 text-highlight bg-highlight/10 font-bold">
                  {unreachableItems.length}
                </Badge>
              </div>
              <p className="text-xl font-bold text-foreground mt-1.5">{unreachableItems.length}</p>
            </button>
          </div>
        </CardContent>
      </Card>

      {/* Main Results 3-Tier Card */}
      <Card className="flex-1 min-h-0 flex flex-col border border-border bg-card shadow-sm overflow-hidden rounded-xl">
        {/* Tier 1: Search & Quick Resolution Toolbar */}
        <CardHeader className="shrink-0 p-4 border-b border-border bg-muted/20 flex flex-wrap flex-row items-center justify-between gap-3 space-y-0">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search checked links"
              placeholder="Search by title, address or collection..."
              className="pl-9 h-8.5 text-xs bg-muted/30 border-border"
            />
          </div>

          <div className="flex items-center gap-2">
            {/* Both lists open a review with a checkbox per link. */}
            {redirectLinks.length > 0 && (
              <Button
                size="sm"
                onClick={() => setReviewing('redirects')}
                className="h-8 text-xs gap-1.5 bg-info hover:bg-info/90 text-info-foreground shadow-sm font-medium"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                Review {redirectLinks.length} {redirectLinks.length === 1 ? 'Redirect' : 'Redirects'}
              </Button>
            )}

            {brokenLinks.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setReviewing('broken')}
                className="h-8 text-xs gap-1.5 border-destructive/30 text-destructive hover:bg-destructive/15 font-medium"
              >
                <XCircle className="w-3.5 h-3.5" />
                Review {brokenLinks.length} Broken {brokenLinks.length === 1 ? 'Link' : 'Links'}
              </Button>
            )}
          </div>
        </CardHeader>

        {/* Tier 2: Scrollable High-Density List */}
        <CardContent className="flex-1 min-h-0 overflow-y-auto custom-scrollbar scroll-fade-bottom p-5 space-y-2.5">
          {isLoadingInitialState ? (
            <div className="flex flex-col items-center justify-center h-48 text-center text-muted-foreground space-y-2">
              <Loader2 className="w-8 h-8 animate-spin motion-reduce:animate-none text-primary" />
              <p className="text-xs">Loading results...</p>
            </div>
          ) : displayItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-64 text-center text-muted-foreground space-y-3">
              <ShieldCheck className="w-12 h-12 opacity-30 text-primary" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">
                  {checkedLinks.length === 0 ? 'No links checked yet' : 'No links match'}
                </p>
                <p className="text-xs text-muted-foreground max-w-sm">
                  {allLibraryTabs.length === 0
                    ? 'Save some web pages first. Browser pages and local files are not checked.'
                    : checkedLinks.length === 0
                    ? `Click "Scan Library" above to check your ${linksLabel(allLibraryTabs.length)}.`
                    : searchQuery ? 'Try clearing your search term.' : 'There are no links with this result.'}
                </p>
              </div>
            </div>
          ) : (
            displayItems.map((item) => {
              const waybackUrl = getWaybackUrl(item.url);
              const saved = libraryTab.get(item.url)!;

              return (
                <div
                  key={item.url}
                  className="p-3.5 rounded-xl border border-border/80 bg-card/60 hover:bg-muted/30 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    {/* Status Badge Icon */}
                    <div className="mt-0.5 shrink-0">
                      {item.status === 'healthy' && (
                        <CheckCircle2 className="w-4 h-4 text-success" />
                      )}
                      {item.status === 'redirected' && (
                        <ArrowRight className="w-4 h-4 text-info" />
                      )}
                      {item.status === 'protected' && (
                        <ShieldCheck className="w-4 h-4 text-warning" />
                      )}
                      {item.status === 'broken' && (
                        <XCircle className="w-4 h-4 text-destructive" />
                      )}
                      {item.status === 'unreachable' && (
                        <AlertTriangle className="w-4 h-4 text-highlight" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      {/* The tab as the user knows it, then its address */}
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        dir="auto"
                        className="block font-medium text-foreground hover:underline truncate rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        title={saved.title}
                      >
                        {saved.title}
                      </a>
                      <p className="text-muted-foreground truncate" title={item.url}>
                        {formatDisplayUrl(item.url)}
                      </p>
                      {/* Redirect Diff / Target URL */}
                      {item.status === 'redirected' && item.finalUrl && (
                        <div className="flex items-center gap-1.5 text-info font-mono text-[11px] truncate">
                          <span>Now at</span>
                          <a
                            href={item.finalUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="hover:underline truncate max-w-[520px]"
                            title={item.finalUrl}
                          >
                            {item.finalUrl}
                          </a>
                        </div>
                      )}

                      <p className="text-muted-foreground truncate">
                        {item.error && <span className="text-foreground">{item.error} · </span>}
                        In {saved.collections.join(', ')}
                      </p>
                      {item.status === 'broken' && mayNeedSignIn(item.url) && (
                        <p className="text-warning">May only need a sign-in: this site shows private pages as missing</p>
                      )}
                    </div>
                  </div>

                  {/* Actions & Status Pill */}
                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    {/* Status Code */}
                    {item.statusCode && (
                      <Badge
                        variant="outline"
                        className={`text-[10px] px-1.5 py-0 font-mono ${
                          item.status === 'healthy'
                            ? 'border-success/30 text-success bg-success/10'
                            : item.status === 'redirected'
                            ? 'border-info/30 text-info bg-info/10'
                            : item.status === 'protected'
                            ? 'border-warning/30 text-warning bg-warning/10'
                            : 'border-destructive/30 text-destructive bg-destructive/10'
                        }`}
                      >
                        {item.statusCode}
                      </Badge>
                    )}

                    {/* Wayback Machine Button (for broken links) */}
                    {item.status === 'broken' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => chrome.tabs.create({ url: waybackUrl })}
                        className="h-7 px-2 text-[11px] gap-1 border-muted-foreground/30 hover:bg-muted"
                        title="Search for historical cached snapshot on Internet Archive"
                      >
                        <History className="w-3 h-3 text-primary" />
                        Wayback
                      </Button>
                    )}

                    {/* Single Redirect Apply Button */}
                    {item.status === 'redirected' && item.finalUrl && (
                      <Button
                        size="sm"
                        disabled={isPerformingAction}
                        onClick={() => updateRedirects([item.url])}
                        title={`Replace the saved address with ${withOriginalFragment(item.url, item.finalUrl)}`}
                        className="h-7 px-2 text-[11px] gap-1 bg-info hover:bg-info/90 text-info-foreground font-medium"
                      >
                        Update
                      </Button>
                    )}

                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={isPerformingAction}
                      onClick={() => removeLinks([item.url])}
                      title="Remove from your collections"
                      aria-label={`Remove ${saved.title}`}
                      className="h-7 w-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                    >
                      <X className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </CardContent>

        {/* Tier 3: Fixed Footer Info */}
        <CardFooter className="shrink-0 p-3 bg-card border-t border-border flex items-center justify-between text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <span>Showing {displayItems.length} of {linksLabel(checkedLinks.length)} checked</span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] text-muted-foreground">
              Results are kept for 7 days (6 hours for sites that did not answer)
            </span>
          </div>
        </CardFooter>
      </Card>

      <Dialog open={!!scanToConfirm} onOpenChange={(open) => !open && setScanToConfirm(null)}>
        <DialogContent className="sm:max-w-md bg-card border-border">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-foreground">Contact your saved websites?</DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground leading-relaxed pt-1">
              To check {linksLabel(allLibraryTabs.length)}, TwoTab requests each saved address from this computer. Those sites see your IP address, as when you open them, but no sign-in or cookies. TwoTab also contacts google.com, or 1.1.1.1, to test your connection. Your collections are not sent anywhere.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" size="sm" className="text-xs" onClick={() => setScanToConfirm(null)}>
              Cancel
            </Button>
            <Button size="sm" className="text-xs" onClick={confirmScan}>
              Start Scan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <LinkReviewDialog
        open={reviewing === 'redirects'}
        onOpenChange={(open) => !open && setReviewing(null)}
        icon={<ArrowRight className="w-5 h-5 text-info" />}
        title="Review redirects"
        description="These saved addresses now lead somewhere else. Updating replaces the saved address with the new one. Links that may no longer show the same page start unticked."
        links={redirectLinks}
        actions={[{ label: (n) => `Update ${n} ${n === 1 ? 'Link' : 'Links'}`, run: updateRedirects }]}
      />

      <LinkReviewDialog
        open={reviewing === 'broken'}
        onOpenChange={(open) => !open && setReviewing(null)}
        icon={<XCircle className="w-5 h-5 text-destructive" />}
        title="Review broken links"
        description="These sites say the page no longer exists. Move them to a collection in your Archive to keep the addresses, or delete them. Either can be undone."
        links={brokenLinks}
        actions={[
          { label: (n) => `Delete ${n}`, run: removeLinks, tone: 'destructive' },
          { label: (n) => `Move ${n} to Archive`, run: archiveBroken },
        ]}
      />
    </div>
  );
}
