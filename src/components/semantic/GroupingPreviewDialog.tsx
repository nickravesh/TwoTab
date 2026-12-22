// =============================================================================
import { TAB_GROUP_COLORS } from '@/lib/colors';
import { ColorTagMenuItems } from '@/components/ColorTagMenuItems';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
// TwoTab Intelligent Tab Grouping — Review Proposal Studio
// =============================================================================
// A clean, spacious, Apple-grade productivity studio for reviewing and fine-tuning
// intelligent tab organization before applying changes.
//
// Philosophy: "Simple on the surface, thoughtful underneath."
// 1. Spacious, breathable responsive card deck with real whitespace (gap-5 / gap-6).
// 2. High-legibility tab cards: full titles, real favicons, domain summaries.
// 3. Each group can be kept or skipped; only kept groups are applied.
// 4. Effortless 2-way controls: inline rename, quick exclude (✕), dissolve, color picker.
// 5. "Needs a look": tabs that may belong to a group, with one-click "Add to".
// 6. Reversible ungrouped shelf: 1-click "Move to" and "New Group".
// 7. Search, and Broad / Balanced / Focused regrouping in a background worker.
// =============================================================================

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Sparkles,
  ShieldCheck,
  Check,
  Edit2,
  X,
  HelpCircle,
  ChevronDown,
  Search,
  Ungroup,
  FolderPlus,
  MoreHorizontal,
  ChevronRight,
  Clock,
  RotateCcw,
  Loader2,
  Plus,
} from 'lucide-react';
import type { Tab, TabGroupColor } from '@/lib/storage';
import { createMatcher } from '@/lib/textSearch';
import type { ClusterGroup, TopicSuggestion } from '@/lib/semantic/types';
import { clusterTabsInBackground, ClusteringCancelledError } from '@/lib/semantic/clusteringClient';
import { DEFAULT_SIMILARITY_THRESHOLD, GRANULARITY_LEVELS } from '@/lib/semantic/constants';
import { cn } from '@/lib/utils';
import { ProgressiveList } from '@/components/ProgressiveList';

export interface GroupingPreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clusters: ClusterGroup[];
  ungroupedTabs: Tab[];
  /** Groups proposed for some of the ungrouped tabs, shown under "Needs a look". */
  suggestions?: TopicSuggestion[];
  items?: Array<{ tab: Tab; embedding: Float32Array }>;
  initialThreshold?: number;
  cachedTimestamp?: number | null;
  onRescan?: () => void;
  /**
   * Called with the groups the user kept. Resolves true when the plan was
   * applied; the dialog stays open otherwise. Tabs in no kept group stay in
   * their current collections.
   */
  onApply: (editedClusters: ClusterGroup[]) => Promise<boolean>;
  onCancel: () => void;
}

// Same palette and labels as the rest of the app (src/lib/colors.ts).
const COLOR_SWATCHES: Array<{ color: TabGroupColor; label: string; hex: string }> = TAB_GROUP_COLORS.map((c) => ({
  color: c.id,
  label: c.label,
  hex: c.colorStyle,
}));

function formatRelativeTime(timestamp: number): string {
  const diffMs = Math.max(0, Date.now() - timestamp);
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  return '1d ago';
}

const getSafeHost = (url?: string): string => {
  if (!url) return 'internal';
  try {
    return new URL(url).hostname.replace(/^www\./, '') || 'internal';
  } catch {
    return 'internal';
  }
};

const suggestionKey = (tab: { url?: string; title?: string }) => `${tab.url ?? ''}\n${tab.title ?? ''}`;

const NO_SUGGESTIONS: TopicSuggestion[] = [];

/** "Not grouped" starts expanded only up to this many tabs. */
const NOT_GROUPED_EXPANDED_MAX = 100;

const getHostInitial = (host: string): string => {
  const clean = host.replace(/^(docs\.|api\.|en\.|m\.)/, '');
  return (clean.charAt(0) || '•').toUpperCase();
};

export const GroupingPreviewDialog: React.FC<GroupingPreviewDialogProps> = ({
  open,
  onOpenChange,
  clusters,
  ungroupedTabs,
  suggestions = NO_SUGGESTIONS,
  items,
  initialThreshold = DEFAULT_SIMILARITY_THRESHOLD,
  cachedTimestamp,
  onRescan,
  onApply,
  onCancel,
}) => {
  const [editedClusters, setEditedClusters] = useState<ClusterGroup[]>([]);
  const [editedUngrouped, setEditedUngrouped] = useState<Tab[]>([]);
  const [editedSuggestions, setEditedSuggestions] = useState<TopicSuggestion[]>([]);
  /** Groups the user unticked: shown, but not applied. */
  const [skippedIds, setSkippedIds] = useState<Set<string>>(new Set());
  const [isRegrouping, setIsRegrouping] = useState(false);
  const [regroupProgress, setRegroupProgress] = useState(0);
  /** The running regroup, stopped when another starts or the dialog closes. */
  const regroupAbort = useRef<AbortController | null>(null);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editNameValue, setEditNameValue] = useState('');
  const [isApplying, setIsApplying] = useState(false);
  const [granularity, setGranularity] = useState<number>(initialThreshold);
  const [searchQuery, setSearchQuery] = useState('');
  const [hasUserEdits, setHasUserEdits] = useState(false);
  const [pendingGranularity, setPendingGranularity] = useState<number | null>(null);
  const [confirmRescan, setConfirmRescan] = useState(false);
  /** What to do if the user agrees to discard their edits. */
  const [pendingClose, setPendingClose] = useState<(() => void) | null>(null);
  const renameCancelled = useRef(false);
  const [isUngroupedExpanded, setIsUngroupedExpanded] = useState(true);

  useEffect(() => {
    if (open) {
      setEditedClusters(clusters.map((c) => ({ ...c })));
      setEditedUngrouped([...ungroupedTabs]);
      setEditedSuggestions(suggestions);
      setSkippedIds(new Set());
      setIsRegrouping(false);
      setEditingGroupId(null);
      setIsApplying(false);
      setGranularity(initialThreshold);
      setSearchQuery('');
      setHasUserEdits(false);
      setPendingGranularity(null);
      setPendingClose(null);
      // A long list starts collapsed so the groups stay in view.
      setIsUngroupedExpanded(ungroupedTabs.length <= NOT_GROUPED_EXPANDED_MAX);
    }
  }, [open, clusters, ungroupedTabs, suggestions, initialThreshold]);

  // Closing the dialog (or unmounting it) stops a regroup still running.
  useEffect(() => {
    if (!open) return;
    return () => {
      regroupAbort.current?.abort();
      regroupAbort.current = null;
    };
  }, [open]);

  // Regroup the same tabs at another granularity (in a background worker).
  // Only the latest request's result is shown.
  const applyGranularity = async (newThreshold: number) => {
    setGranularity(newThreshold);
    setPendingGranularity(null);
    if (!items || items.length < 2) return;
    regroupAbort.current?.abort();
    const request = new AbortController();
    regroupAbort.current = request;
    setIsRegrouping(true);
    setRegroupProgress(0);
    try {
      const result = await clusterTabsInBackground(
        items,
        { similarityThreshold: newThreshold },
        {
          signal: request.signal,
          onProgress: (fraction) => {
            if (regroupAbort.current === request) setRegroupProgress(fraction);
          },
        }
      );
      if (regroupAbort.current !== request) return;
      setEditedClusters(result.clusters);
      setEditedUngrouped(result.ungroupedTabs);
      setEditedSuggestions(result.suggestions ?? []);
      setSkippedIds(new Set());
      setEditingGroupId(null);
      setHasUserEdits(false);
    } catch (err) {
      if (!(err instanceof ClusteringCancelledError)) console.error('[TwoTab AI] Regrouping failed:', err);
    } finally {
      if (regroupAbort.current === request) {
        regroupAbort.current = null;
        setIsRegrouping(false);
      }
    }
  };

  const toggleKeepGroup = (clusterId: string) => {
    setSkippedIds((prev) => {
      const next = new Set(prev);
      if (next.has(clusterId)) next.delete(clusterId);
      else next.add(clusterId);
      return next;
    });
    setHasUserEdits(true);
  };

  const handleGranularitySelect = (newThreshold: number) => {
    if (hasUserEdits) {
      setPendingGranularity(newThreshold);
    } else {
      applyGranularity(newThreshold);
    }
  };

  // In-place Rename Handlers
  const handleStartRename = (cluster: ClusterGroup) => {
    renameCancelled.current = false;
    setEditingGroupId(cluster.id);
    setEditNameValue(cluster.name);
  };

  const cancelRename = () => {
    renameCancelled.current = true;
    setEditingGroupId(null);
  };

  const handleSaveRename = (clusterId: string) => {
    // Removing the input can blur it, which must not save what Escape cancelled.
    if (renameCancelled.current) return;
    if (editNameValue.trim()) {
      setEditedClusters((prev) =>
        prev.map((c) => (c.id === clusterId ? { ...c, name: editNameValue.trim() } : c))
      );
      setHasUserEdits(true);
    }
    setEditingGroupId(null);
  };

  // Color Swatch Change
  const handleChangeColor = (clusterId: string, newColor: TabGroupColor) => {
    setEditedClusters((prev) =>
      prev.map((c) => (c.id === clusterId ? { ...c, color: newColor } : c))
    );
    setHasUserEdits(true);
  };

  // 1-Click Tab Exclusion to Ungrouped (supports Tab reference or index)
  const handleExcludeTab = (clusterId: string, tabOrIndex: Tab | number) => {
    const targetCluster = editedClusters.find((c) => c.id === clusterId);
    if (!targetCluster) return;

    const excludedTab =
      typeof tabOrIndex === 'number' ? targetCluster.tabs[tabOrIndex] : tabOrIndex;
    if (!excludedTab) return;

    const remainingTabs = targetCluster.tabs.filter((t) => t !== excludedTab);

    let updatedClusters: ClusterGroup[];
    let updatedUngrouped = [...editedUngrouped, excludedTab];

    if (remainingTabs.length < 2) {
      if (remainingTabs.length === 1) {
        updatedUngrouped.push(remainingTabs[0]);
      }
      updatedClusters = editedClusters.filter((c) => c.id !== clusterId);
    } else {
      updatedClusters = editedClusters.map((c) =>
        c.id === clusterId ? { ...c, tabs: remainingTabs } : c
      );
    }

    setEditedClusters(updatedClusters);
    setEditedUngrouped(updatedUngrouped);
    setHasUserEdits(true);
  };

  // Dissolve an entire group into ungrouped
  const handleDissolveGroup = (clusterId: string) => {
    const targetCluster = editedClusters.find((c) => c.id === clusterId);
    if (!targetCluster) return;

    setEditedUngrouped((prev) => [...prev, ...targetCluster.tabs]);
    setEditedClusters((prev) => prev.filter((c) => c.id !== clusterId));
    setHasUserEdits(true);
  };

  // Re-assign an ungrouped tab to an existing group
  const handleAssignTabToGroup = (tabOrIndex: Tab | number, targetClusterId: string) => {
    const targetTab =
      typeof tabOrIndex === 'number' ? editedUngrouped[tabOrIndex] : tabOrIndex;
    if (!targetTab) return;

    const remainingUngrouped = editedUngrouped.filter((t) => t !== targetTab);
    const updatedClusters = editedClusters.map((c) =>
      c.id === targetClusterId ? { ...c, tabs: [...c.tabs, targetTab] } : c
    );

    setEditedUngrouped(remainingUngrouped);
    setEditedClusters(updatedClusters);
    setHasUserEdits(true);
  };

  // Create a new cluster group from an ungrouped tab
  const handleCreateGroupFromTab = (tabOrIndex: Tab | number) => {
    const targetTab =
      typeof tabOrIndex === 'number' ? editedUngrouped[tabOrIndex] : tabOrIndex;
    if (!targetTab) return;

    const remainingUngrouped = editedUngrouped.filter((t) => t !== targetTab);
    const host = getSafeHost(targetTab.url);
    const newGroup: ClusterGroup = {
      id: `group-custom-${Date.now()}`,
      name: host !== 'internal' && host !== 'unknown' ? host : targetTab.title || 'New Group',
      color: 'blue',
      coherenceScore: 1.0,
      tabs: [targetTab],
    };

    setEditedUngrouped(remainingUngrouped);
    setEditedClusters((prev) => [...prev, newGroup]);
    setHasUserEdits(true);
  };

  const handleTriggerRescan = () => {
    if (hasUserEdits) {
      setConfirmRescan(true);
    } else {
      onRescan?.();
    }
  };

  /** Closes the review, asking first when that would throw away the user's edits. */
  const requestClose = (close: () => void) => {
    if (isApplying) return;
    if (hasUserEdits) setPendingClose(() => close);
    else close();
  };

  // Apply Changes Handler
  const handleConfirmApply = async () => {
    if (isApplying) return;
    setIsApplying(true);
    try {
      let clustersToApply = keptClusters;
      if (editingGroupId && editNameValue.trim()) {
        clustersToApply = keptClusters.map((c) =>
          c.id === editingGroupId ? { ...c, name: editNameValue.trim() } : c
        );
      }
      const applied = await onApply(clustersToApply);
      if (applied) onOpenChange(false); // saved, so nothing to discard
    } finally {
      setIsApplying(false);
    }
  };

  const keptClusters = editedClusters.filter((c) => !skippedIds.has(c.id));

  const totalTabsCount =
    editedClusters.reduce((sum, c) => sum + c.tabs.length, 0) + editedUngrouped.length;

  // Search filtering
  const cleanSearch = searchQuery.trim();
  const matches = useMemo(() => createMatcher(cleanSearch), [cleanSearch]);
  const filteredClusters = useMemo(
    () => editedClusters.filter((c) => matches(c.name) || c.tabs.some((t) => matches(t.title, t.url))),
    [editedClusters, matches]
  );
  const filteredUngrouped = useMemo(() => editedUngrouped.filter((t) => matches(t.title, t.url)), [editedUngrouped, matches]);

  // "Needs a look": ungrouped tabs with a suggested group that still exists.
  const suggestedGroup = useMemo(() => {
    const byId = new Map(editedClusters.map((c) => [c.id, c]));
    const map = new Map<string, ClusterGroup>();
    for (const s of editedSuggestions) {
      const key = suggestionKey(s);
      const target = byId.get(s.clusterId);
      if (target && !map.has(key)) map.set(key, target);
    }
    return map;
  }, [editedClusters, editedSuggestions]);
  const needsALook = filteredUngrouped.filter((t) => suggestedGroup.has(suggestionKey(t)));
  const notGrouped = filteredUngrouped.filter((t) => !suggestedGroup.has(suggestionKey(t)));

  /** One ungrouped tab, with "Add to" when a group is suggested and "Move to" for any group. */
  const renderUngroupedRow = (tab: Tab, idx: number, suggested?: ClusterGroup) => {
    const host = getSafeHost(tab.url);
    const initial = getHostInitial(host);
    return (
      <div
        key={idx}
        className="flex items-center justify-between gap-2 px-2.5 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/40 rounded-lg group/un transition-colors"
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
          {(tab as { favIconUrl?: string }).favIconUrl ? (
            <img
              src={(tab as { favIconUrl?: string }).favIconUrl}
              alt=""
              className="w-4 h-4 shrink-0 rounded-sm object-contain"
              onError={(e) => {
                (e.target as HTMLImageElement).style.display = 'none';
              }}
            />
          ) : (
            <span className="w-4 h-4 shrink-0 rounded-full bg-muted/80 text-2xs font-bold font-mono flex items-center justify-center text-foreground/80">
              {initial}
            </span>
          )}
          <span
            dir="auto"
            className="truncate flex-1 font-medium"
            style={{ unicodeBidi: 'plaintext' }}
            title={tab.title || tab.url}
          >
            {tab.title || tab.url || 'Untitled Tab'}
          </span>
          <span className="text-2xs font-mono text-muted-foreground shrink-0 px-1.5 py-0.5 rounded bg-muted/40">
            {host}
          </span>
        </div>

        <div className="opacity-70 group-hover/un:opacity-100 focus-within:opacity-100 transition-opacity shrink-0 flex items-center gap-1">
          {suggested && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleAssignTabToGroup(tab, suggested.id)}
              className="h-6 px-2 text-2xs gap-1 rounded-md font-medium max-w-[220px]"
              title={`Add to ${suggested.name}`}
            >
              <Plus className="w-3 h-3 shrink-0" />
              <span className="truncate">Add to {suggested.name}</span>
            </Button>
          )}
          {editedClusters.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-2xs gap-1 text-primary hover:bg-primary/10 rounded-md font-medium"
                >
                  <span>Move to</span>
                  <ChevronDown className="w-2.5 h-2.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="p-1.5 min-w-[160px] max-h-48 overflow-y-auto custom-scrollbar">
                {editedClusters.map((c) => {
                  const cSwatch =
                    COLOR_SWATCHES.find((s) => s.color === c.color) || COLOR_SWATCHES.find((s) => s.color === 'blue')!;
                  return (
                    <DropdownMenuItem
                      key={c.id}
                      onClick={() => handleAssignTabToGroup(tab, c.id)}
                      className="text-xs py-1.5 cursor-pointer truncate flex items-center gap-2"
                    >
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cSwatch.hex }} />
                      <span className="truncate">{c.name}</span>
                    </DropdownMenuItem>
                  );
                })}
                <DropdownMenuSeparator className="my-1" />
                <DropdownMenuItem
                  onClick={() => handleCreateGroupFromTab(tab)}
                  className="text-xs py-1.5 cursor-pointer text-primary font-medium flex items-center gap-1.5"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>New Group</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : requestClose(() => onOpenChange(false)))}>
      <DialogContent
        onEscapeKeyDown={(e) => {
          // Escape while renaming cancels the rename, not the whole review.
          if (!editingGroupId) return;
          e.preventDefault();
          cancelRename();
        }}
        className="flex flex-col p-0 overflow-hidden rounded-3xl bg-card border border-border/80 ring-1 ring-black/10 dark:ring-white/10 shadow-[0_25px_70px_-15px_rgba(0,0,0,0.4)] dark:shadow-[0_25px_70px_-15px_rgba(0,0,0,0.8)] transition-all duration-300 w-[92vw] max-w-[1240px] h-[86vh]">
        {/* Tier 1: Calm, Unified Command Bar (Header) — pr-12 ensures breathing room against dialog close X */}
        <DialogHeader className="shrink-0 pl-6 pr-12 sm:pr-14 py-4 border-b border-border/60 bg-muted/15">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            {/* Left: Purposeful Title, Cached Scan Badge & Tab Count */}
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0 shadow-sm">
                <Sparkles className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <DialogTitle className="text-sm font-bold text-foreground tracking-tight">
                    Review Intelligent Grouping Proposal
                  </DialogTitle>
                  {cachedTimestamp && (
                    <Badge
                      variant="outline"
                      className="h-5 px-2 text-2xs font-medium bg-success/10 text-success border-success/20 gap-1 rounded-full shrink-0"
                      title={`Scanned ${new Date(cachedTimestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
                    >
                      <Clock className="w-2.5 h-2.5 text-success" />
                      <span>Cached scan · {formatRelativeTime(cachedTimestamp)}</span>
                    </Badge>
                  )}
                </div>
                <DialogDescription className="text-xs text-muted-foreground truncate mt-0.5">
                  Found {editedClusters.length} {editedClusters.length === 1 ? 'group' : 'groups'} across{' '}
                  {totalTabsCount} {totalTabsCount === 1 ? 'tab' : 'tabs'}
                </DialogDescription>
              </div>
            </div>

            {/* Right: Granularity Pill, Minimal Search & Re-scan Button */}
            <div className="flex flex-wrap items-center gap-2.5 lg:shrink-0">
              {/* Granularity Pill Selector */}
              {items && items.length >= 2 && (
                <div
                  role="group"
                  aria-label="Group size"
                  aria-busy={isRegrouping}
                  className="flex items-center gap-1 p-0.5 rounded-full bg-muted/60 border border-border/50 text-xs shadow-sm"
                >
                  <span className="text-2xs font-semibold text-muted-foreground uppercase tracking-wider pl-2 pr-1 flex items-center gap-1">
                    {isRegrouping && <Loader2 className="w-3 h-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                    {isRegrouping && regroupProgress > 0 ? `Regrouping ${Math.round(regroupProgress * 100)}%` : 'Groups:'}
                  </span>
                  {GRANULARITY_LEVELS.map((level) => {
                    const active = Math.abs(granularity - level.threshold) < 1e-6;
                    return (
                      <button
                        key={level.id}
                        type="button"
                        aria-pressed={active}
                        title={level.description}
                        disabled={isRegrouping}
                        onClick={() => handleGranularitySelect(level.threshold)}
                        className={cn(
                          'px-2.5 py-1 rounded-full text-2xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-wait',
                          active
                            ? 'bg-card text-foreground font-semibold shadow-sm'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {level.label}
                      </button>
                    );
                  })}
                  <span className="sr-only" aria-live="polite">
                    {isRegrouping ? 'Regrouping…' : ''}
                  </span>
                </div>
              )}

              {/* Minimal Search Input */}
              <div className="relative flex items-center">
                <Search className="w-3.5 h-3.5 absolute left-3 text-muted-foreground pointer-events-none" />
                <Input
                  placeholder="Search tabs or domains..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-8 w-36 sm:w-44 focus:w-56 transition-all text-xs pl-8 pr-7 rounded-full bg-card border-border/60 shadow-sm"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 text-muted-foreground hover:text-foreground p-0.5 rounded-full"
                    title="Clear search"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              {/* 1-Click Re-scan Button */}
              {onRescan && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleTriggerRescan}
                  className="h-8 text-xs px-2.5 sm:px-3 rounded-full border-border/60 hover:bg-muted/60 gap-1.5 text-muted-foreground hover:text-foreground shadow-sm transition-all"
                  title="Run a fresh scan (bypasses 24-hour cache)"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Re-scan</span>
                </Button>
              )}
            </div>
          </div>

          {/* Granularity Reset Confirmation Banner if Dirty */}
          {pendingGranularity !== null && (
            <div className="mt-3 p-3 rounded-xl bg-warning/10 border border-warning/20 text-xs flex items-center justify-between gap-3 animate-in fade-in duration-200">
              <span className="text-warning font-medium text-xs">
                You have custom edits. Re-clustering will recalculate groups from scratch. Proceed?
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setPendingGranularity(null)}
                  className="h-6 text-2xs px-2.5 rounded-lg"
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  onClick={() => applyGranularity(pendingGranularity)}
                  className="h-6 text-2xs px-3 rounded-lg bg-warning hover:bg-warning/90 text-white font-medium"
                >
                  Re-cluster
                </Button>
              </div>
            </div>
          )}

          {/* Re-scan Confirmation Banner if Dirty */}
          {confirmRescan && (
            <div className="mt-3 p-3 rounded-xl bg-warning/10 border border-warning/20 text-xs flex items-center justify-between gap-3 animate-in fade-in duration-200">
              <span className="text-warning font-medium text-xs">
                You have custom edits. Running a fresh scan will recalculate all groups from scratch. Proceed?
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmRescan(false)}
                  className="h-6 text-2xs px-2.5 rounded-lg"
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    setConfirmRescan(false);
                    onRescan?.();
                  }}
                  className="h-6 text-2xs px-3 rounded-lg bg-warning hover:bg-warning/90 text-white font-medium"
                >
                  Re-scan
                </Button>
              </div>
            </div>
          )}
        </DialogHeader>

        {/* Tier 2: Scrollable Main Body (Spacious Card Deck on Recessed Bed) */}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-6 space-y-6 bg-muted/40 dark:bg-background/40 border-y border-border/40 dark:border-border/40">
          {filteredClusters.length === 0 ? (
            <div className="py-20 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-muted/40 flex items-center justify-center mx-auto text-muted-foreground">
                <Sparkles className="w-6 h-6" />
              </div>
              <p className="text-sm font-semibold text-foreground">
                {searchQuery ? 'No matching groups found' : 'No groups found'}
              </p>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                {searchQuery
                  ? `No tabs or groups match "${searchQuery}". Try clearing your search.`
                  : 'No three or more of these tabs share a topic closely enough. Try Broad for wider groups. Nothing changes until you apply.'}
              </p>
              {searchQuery && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setSearchQuery('')}
                  className="mt-2 text-xs rounded-xl"
                >
                  Clear Search Filter
                </Button>
              )}
            </div>
          ) : (
            <div
              className={cn(
                'grid gap-6',
                filteredClusters.length === 1
                  ? 'grid-cols-1 max-w-xl mx-auto'
                  : filteredClusters.length === 2
                  ? 'grid-cols-1 md:grid-cols-2 max-w-4xl mx-auto'
                  : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
              )}
            >
              {filteredClusters.map((cluster) => {
                const swatch =
                  COLOR_SWATCHES.find((s) => s.color === cluster.color) || COLOR_SWATCHES.find((s) => s.color === 'blue')!;
                const tabCount = cluster.tabs.length;

                // Domain breakdown summary
                const domainCounts: Record<string, number> = {};
                for (const t of cluster.tabs) {
                  const h = getSafeHost(t.url);
                  domainCounts[h] = (domainCounts[h] || 0) + 1;
                }
                const topDomains = Object.entries(domainCounts)
                  .sort((a, b) => b[1] - a[1])
                  .slice(0, 3);

                // In-card search filtering: show matching tabs or full list if group name matched
                const displayTabs = cluster.tabs.filter((t) => matches(t.title, t.url));
                const visibleTabs = displayTabs.length > 0 ? displayTabs : cluster.tabs;
                const kept = !skippedIds.has(cluster.id);

                return (
                  <div
                    key={cluster.id}
                    data-skipped={!kept || undefined}
                    className={cn(
                      'flex flex-col h-[380px] overflow-hidden rounded-2xl border border-border/45 dark:border-border/70 hover:border-primary/40 card-surface-elevated shadow-apple-card hover:shadow-apple-card-hover transition-all duration-200 group/card',
                      !kept && 'opacity-60 border-dashed'
                    )}
                  >
                    {/* Card Tier 1: Fixed Header */}
                    <div className="shrink-0 p-3.5 border-b border-border/30 dark:border-border/30 bg-muted/20 dark:bg-muted/20 backdrop-blur-xs space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        {/* Title & Accent */}
                        <div className="flex items-center gap-2.5 flex-1 min-w-0 mr-1">
                          <input
                            type="checkbox"
                            checked={kept}
                            onChange={() => toggleKeepGroup(cluster.id)}
                            aria-label={`Keep group ${cluster.name}`}
                            title={kept ? 'Untick to skip this group' : 'Tick to keep this group'}
                            className="w-4 h-4 rounded border-border accent-primary cursor-pointer shrink-0"
                          />
                          <span
                            className="w-1.5 h-5 rounded-full shrink-0 shadow-sm"
                            style={{ backgroundColor: swatch.hex }}
                          />
                          {editingGroupId === cluster.id ? (
                            <div className="flex items-center gap-1.5 flex-1 max-w-[200px] sm:max-w-xs">
                              <Input
                                value={editNameValue}
                                onChange={(e) => setEditNameValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleSaveRename(cluster.id);
                                  if (e.key === 'Escape') cancelRename();
                                }}
                                onBlur={() => handleSaveRename(cluster.id)}
                                autoFocus
                                className="h-7 text-xs font-semibold py-0"
                              />
                              <Button
                                size="icon"
                                variant="ghost"
                                onClick={() => handleSaveRename(cluster.id)}
                                className="h-7 w-7 text-primary hover:bg-primary/10 rounded-md shrink-0"
                                title="Save name"
                                aria-label="Save name"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                dir="auto"
                                className="font-semibold text-sm text-foreground tracking-tight truncate cursor-pointer hover:underline"
                                onClick={() => handleStartRename(cluster)}
                                style={{ unicodeBidi: 'plaintext' }}
                              >
                                {cluster.name}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleStartRename(cluster)}
                                className="p-0.5 rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                title="Rename group"
                                aria-label={`Rename ${cluster.name}`}
                              >
                                <Edit2 className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Right: Badge & More Options */}
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Badge
                            variant="outline"
                            className="text-2xs font-medium shrink-0 rounded-full px-2 py-0.5 bg-card/80 dark:bg-muted/60 border-border/40 dark:border-border/60 shadow-2xs"
                          >
                            {tabCount} {tabCount === 1 ? 'tab' : 'tabs'}
                          </Badge>

                          {/* More Options / Color Picker */}
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <button
                                type="button"
                                className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                                title="Group options"
                                aria-label={`Options for ${cluster.name}`}
                              >
                                <MoreHorizontal className="w-3.5 h-3.5" />
                              </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="p-2 min-w-[160px]">
                              <DropdownMenuLabel className="text-2xs uppercase font-bold text-muted-foreground px-1 pb-1.5">
                                Group Color
                              </DropdownMenuLabel>
                              <ColorTagMenuItems value={cluster.color} onSelect={(color) => handleChangeColor(cluster.id, color)} />
                              <DropdownMenuSeparator className="my-1.5" />
                              <DropdownMenuItem
                                onClick={() => handleDissolveGroup(cluster.id)}
                                title="Its tabs move to Not grouped. Nothing is deleted."
                                className="text-xs py-1.5 cursor-pointer flex items-center gap-1.5"
                              >
                                <Ungroup className="w-3.5 h-3.5" />
                                <span>Dissolve Group</span>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </div>

                      {/* Where the tabs come from */}
                      <div className="text-2xs text-muted-foreground font-mono pt-0.5 truncate">
                        {topDomains.map(([d]) => d).join(' · ')}
                      </div>
                    </div>

                    {/* Card Tier 2: Scrollable Tab List (AGENTS.md § 5) */}
                    <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-2.5 space-y-1 scroll-fade-bottom">
                      <ProgressiveList items={visibleTabs} step={100}>{(tab, idx) => {
                        const host = getSafeHost(tab.url);
                        const initial = getHostInitial(host);

                        return (
                          <div
                            key={idx}
                            className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl hover:bg-muted/60 dark:hover:bg-muted/40 hover:shadow-2xs text-xs transition-all group/item"
                          >
                            {/* Local Favicon or Elegant Host Initial Token */}
                            {(tab as { favIconUrl?: string }).favIconUrl ? (
                              <img
                                src={(tab as { favIconUrl?: string }).favIconUrl}
                                alt=""
                                className="w-4 h-4 shrink-0 rounded-sm object-contain"
                                onError={(e) => {
                                  (e.target as HTMLImageElement).style.display = 'none';
                                }}
                              />
                            ) : (
                              <span className="w-4 h-4 shrink-0 rounded-full bg-muted/80 text-2xs font-bold font-mono flex items-center justify-center text-foreground/80">
                                {initial}
                              </span>
                            )}
                            <span
                              dir="auto"
                              className="truncate flex-1 text-foreground/90 font-medium hover:text-foreground transition-colors"
                              style={{ unicodeBidi: 'plaintext' }}
                              title={tab.title || tab.url}
                            >
                              {tab.title || tab.url || 'Untitled Tab'}
                            </span>
                            <span className="text-2xs text-muted-foreground shrink-0 font-mono px-1.5 py-0.5 rounded bg-muted/40">
                              {host}
                            </span>

                            {/* 1-Click Tab Exclusion Button */}
                            <button
                              type="button"
                              onClick={() => handleExcludeTab(cluster.id, tab)}
                              className="opacity-60 group-hover/item:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-all shrink-0 ml-1"
                              title="Exclude from group"
                              aria-label={`Exclude ${tab.title || tab.url}`}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      }}</ProgressiveList>
                    </div>

                    {/* Card Tier 3: Fixed Footer */}
                    <div className="shrink-0 bg-muted/15 dark:bg-card/95 border-t border-border/30 dark:border-border/30 px-3.5 py-2.5 flex justify-between items-center text-2xs text-muted-foreground backdrop-blur-xs">
                      <span>
                        {!kept
                          ? 'Skipped: these tabs stay where they are'
                          : cleanSearch && visibleTabs.length !== tabCount
                            ? `${visibleTabs.length} of ${tabCount} tabs match`
                            : `${tabCount} ${tabCount === 1 ? 'tab' : 'tabs'} included`}
                      </span>
                      <span className="text-muted-foreground text-2xs">✕ leaves a tab out</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Needs a look: tabs that may belong to one of the groups */}
          {needsALook.length > 0 && (
            <section
              aria-labelledby="needs-a-look-heading"
              className="rounded-2xl border border-border/80 bg-card/60 overflow-hidden"
            >
              <div className="flex items-center justify-between gap-3 p-4 pb-2 text-xs">
                <h3 id="needs-a-look-heading" className="font-semibold text-foreground/90">
                  Needs a look ({needsALook.length} {needsALook.length === 1 ? 'tab' : 'tabs'})
                </h3>
                <span className="text-2xs text-muted-foreground">
                  These might belong to a group. Add the ones that fit; the rest stay where they are.
                </span>
              </div>
              <div className="px-4 pb-4 space-y-1.5 max-h-72 overflow-y-auto custom-scrollbar">
                <ProgressiveList items={needsALook} step={100}>{(tab, idx) => renderUngroupedRow(tab, idx, suggestedGroup.get(suggestionKey(tab)))}</ProgressiveList>
              </div>
            </section>
          )}

          {/* Not grouped: these tabs stay in their current collections */}
          {notGrouped.length > 0 && (
            <div className="rounded-2xl border border-dashed border-border/80 bg-muted/10 overflow-hidden transition-all">
              <button
                type="button"
                onClick={() => setIsUngroupedExpanded(!isUngroupedExpanded)}
                aria-expanded={isUngroupedExpanded}
                className="w-full flex items-center justify-between p-4 text-xs text-muted-foreground hover:text-foreground transition-colors text-left"
              >
                <div className="flex items-center gap-2.5">
                  <ChevronRight
                    className={cn(
                      'w-4 h-4 transition-transform duration-200 text-muted-foreground',
                      isUngroupedExpanded ? 'rotate-90' : ''
                    )}
                  />
                  <span className="font-semibold text-foreground/90">
                    Not grouped ({notGrouped.length} {notGrouped.length === 1 ? 'tab' : 'tabs'})
                  </span>
                </div>
                <span className="text-2xs text-muted-foreground flex items-center gap-1.5">
                  <HelpCircle className="w-3.5 h-3.5 text-muted-foreground" />
                  These stay in the collections they are in now
                </span>
              </button>

              {isUngroupedExpanded && (
                <div className="px-4 pb-4 pt-1 border-t border-border/40 space-y-1.5 max-h-56 overflow-y-auto custom-scrollbar">
                  <ProgressiveList items={notGrouped} step={100}>{(tab, idx) => renderUngroupedRow(tab, idx)}</ProgressiveList>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Tier 3: Fixed Footer */}
        <DialogFooter className="shrink-0 bg-card border-t border-border px-6 py-4 relative z-10 flex sm:justify-between items-center">
          <p className="text-2xs text-muted-foreground hidden sm:flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-success shrink-0" />
            <span>A safety snapshot is automatically created before applying.</span>
          </p>
          <div className="flex items-center gap-2.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => requestClose(onCancel)}
              disabled={isApplying}
              className="rounded-xl text-xs h-9 px-4 font-medium"
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleConfirmApply}
              disabled={isApplying || isRegrouping || keptClusters.length === 0}
              className="rounded-xl text-xs h-9 px-5 gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90 font-semibold shadow-sm"
            >
              <Check className="w-3.5 h-3.5" />
              {isApplying
                ? 'Applying...'
                : `Apply Grouping (${keptClusters.length} ${keptClusters.length === 1 ? 'group' : 'groups'})`}
            </Button>
          </div>
        </DialogFooter>

        <AlertDialog open={pendingClose !== null} onOpenChange={(next) => !next && setPendingClose(null)}>
          <AlertDialogContent className="max-w-sm border-border bg-card">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-base font-semibold text-foreground">Discard your changes?</AlertDialogTitle>
              <AlertDialogDescription className="text-xs text-muted-foreground leading-relaxed">
                The groups you skipped, renamed or edited here are lost. Your saved tabs stay as they are.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="gap-2 sm:gap-0">
              <AlertDialogCancel className="h-8 text-xs">Keep Reviewing</AlertDialogCancel>
              <AlertDialogAction
                className="h-8 text-xs bg-destructive text-destructive-foreground hover:bg-destructive/90"
                onClick={() => pendingClose?.()}
              >
                Discard
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
};
