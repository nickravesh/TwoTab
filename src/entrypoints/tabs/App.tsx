import React, { useEffect, useState, useRef, useMemo, useDeferredValue, useCallback } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { 
  getGroups, 
  deleteGroupFromAnyList, 
  removeTabsWithUndo,
  type LibraryUndo,
  getRelativeTime, 
  type Tab,
  type TabGroup, 
  getArchivedGroups, 
  archiveGroup, 
  unarchiveGroup, 
  renameGroup, 
  exportAsJson,
  exportAsMarkdown,
  exportAsPlainText,
  exportAsHtmlBookmarks,
  exportAsCsv,
  importData,
  describeJsonImport,
  type JsonImportResult,
  importOneTabOrPlainText,
  clearAllData,
  getSafeDomain,
  getRecentlyClosedItems,
  removeRecentlyClosedItem,
  clearRecentlyClosedItems,
  trimRecentlyClosedItems,
  saveRecentlyClosedItems,
  formatDisplayUrl,
  getFaviconUrl,
  type ClosedTabItem,
  type UserPreferences,
  DEFAULT_USER_PREFERENCES,
  getUserPreferences,
  setUserPreferences,
  restoreTabGroup,
  restoreAllTabGroups,
  describeRestore,
  createRollingBackup,
  getRollingBackupSnapshots,
  restoreFromRollingBackup,
  type BackupSnapshot,
  copyToClipboardSafe,
  runHealthCheck,
  updateLibrary,
  type HealthCheckResult,
  PREFERENCES_STORAGE_KEY,
  MAX_BACKUP_SNAPSHOTS,
  SORT_OPTIONS,
  COLOR_FILTER_ITEMS,
  filterAndSortTabGroups,
  countGroupsByColor,
  type SortOption,
} from '@/lib/storage';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { HighlightedText } from '@/components/HighlightedText';
import { ToastProvider, useToast } from '@/components/Toaster';
import { undoOption, undoRemovalOption } from '@/components/undoOption';
import { LARGE_RESTORE, RestoreConfirmDialog } from '@/components/RestoreConfirmDialog';
import { TabGroupInspectorModal } from '@/components/TabGroupInspectorModal';
import { ToolsView, type SubToolId } from '@/components/tools/ToolsView';
import { HelpCenterView } from '@/components/help/HelpCenterView';
import { getAppVersion } from '@/lib/version';
import { createMatcher, excerptFromMatch, findMatches } from '@/lib/textSearch';
import { BACKUPS_HASH, IMPORT_HASH } from '@/lib/dashboardTab';
import { collectionName } from '@/lib/collectionName';
import { shortcutLabel } from '@/lib/platform';
import { describeSave, requestSave } from '@/lib/saveReport';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import {
  Search,
  Trash2,
  Archive,
  ArchiveRestore,
  LayoutDashboard,
  Settings,
  HelpCircle,
  Plus,
  RotateCcw,
  Download,
  Upload,
  Edit2,
  Check,
  X,
  History,
  Sparkles,
  Info,
  Layers,
  ChevronDown,
  ShieldAlert,
  Globe,
  SunMedium,
  Moon,
  Monitor,
  Copy,
  Bookmark,
  Palette,
  Pin,
  PinOff,
  Sliders,
  ExternalLink,
  Zap,
  CalendarDays,
  Folder,
  Database,
  FileText,
  Code,
  FileSpreadsheet,
  Keyboard,
  RefreshCw,
  Activity,
  HardDrive,
  ShieldCheck,
  LayoutGrid,
  List,
  Type,
  Maximize2,
  Tag,
  ArrowUpDown,
  Wrench,
  PanelLeft,
  PanelLeftClose,
} from 'lucide-react';
import { useTheme } from '@/hooks/useTheme';
import { TAB_GROUP_COLOR_HSL, getTabGroupColorOption } from '@/lib/colors';
import { useCommandShortcuts, SHORTCUTS_SETTINGS_URL, EMPTY_SHORTCUTS, type SaveCommandId } from '@/hooks/useCommandShortcuts';
import { THEME_PALETTES } from '@/lib/theme';
import {
  ConsentDialog,
  GroupingScopeDialog,
  ProgressDialog,
  GroupingPreviewDialog,
  SortTabsDialog,
  SortNewTabsBanner,
  MeaningSearchStatus,
  type MeaningSearchState,
  type PipelineStage,
} from '@/components/semantic';
import {
  clusterTabsInBackground,
  normalizeTab,
  getEmbeddingProvider,
  applyReorganization,
  getCachedSemanticScan,
  saveSemanticScanCache,
  clearSemanticScanCache,
  deleteCachedModel,
  checkBrowserModelCache,
  resolveEmbeddings,
  pruneStoredEmbeddings,
  clearEmbeddingStore,
  EmbeddingCancelledError,
  proposeTabMoves,
  applyTabMoves,
  unsortedCollections,
  sortDestinations,
  getSortedThrough,
  markSortedThrough,
  setSortOfferDeclined,
  wasSortOfferDeclined,
  type SortProposal,
  type TabMove,
  MeaningIndex,
  meaningQueryPrompt,
  computeTabsFingerprint,
  type ClusterGroup,
  type TopicSuggestion,
  type ModelDownloadProgress,
  MODEL_DOWNLOAD_SIZE_LABEL,
} from '@/lib/semantic';
import { ProgressiveList } from '@/components/ProgressiveList';

interface DeleteConfirmState {
  type: 'group';
  id: number;
  title: string;
}

// =============================================================================
// Virtualized Card Grid — renders only visible rows for 60 FPS at 10,000+ tabs
// =============================================================================

const GRID_PADDING = 32; // p-8 = 32px

function useContainerColumnCount(
  el: HTMLDivElement | null,
  minCardWidth: number = 280,
  gap: number = 20,
  isSidebarCollapsed: boolean = false
) {
  const [cols, setCols] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const sidebarWidth = isSidebarCollapsed ? 68 : 256;
      // p-3 (12px) padding on each side (24px) + gap-3 (12px) = 36px between root layout items
      const approxDeckWidth = Math.max(0, window.innerWidth - sidebarWidth - 36);
      const approxContentWidth = Math.max(0, approxDeckWidth - GRID_PADDING * 2);
      return Math.max(1, Math.floor((approxContentWidth + gap) / (minCardWidth + gap)));
    }
    return 1;
  });

  const latestColsRef = useRef(cols);
  latestColsRef.current = cols;

  // Keyed on the element itself: the grid first renders a loading placeholder
  // without it, so a ref read at mount would never attach the observer.
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return;

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const measureAndSyncCols = (contentWidth?: number) => {
      let netWidth = 0;
      // W3C ResizeObserver contentRect is already the content-box width (excludes p-8 padding)
      if (typeof contentWidth === 'number' && contentWidth > 0) {
        netWidth = contentWidth;
      } else if (el.clientWidth > 0) {
        // Fallback for direct DOM clientWidth which includes padding
        netWidth = Math.max(0, el.clientWidth - GRID_PADDING * 2);
      }
      if (netWidth <= 0) return;

      const calculatedCols = Math.max(
        1,
        Math.floor((netWidth + gap) / (minCardWidth + gap))
      );

      // Only schedule state updates when the column count actually changes
      if (calculatedCols !== latestColsRef.current) {
        latestColsRef.current = calculatedCols;
        setCols(calculatedCols);
      }
    };

    let lastObservedContentWidth: number | undefined;

    const observer = new ResizeObserver((entries) => {
      const entry = entries?.[0];
      if (entry?.contentRect?.width) {
        lastObservedContentWidth = entry.contentRect.width;
      }

      if (debounceTimer !== null) clearTimeout(debounceTimer);
      // Debounce column re-layout by 100ms to allow CSS transitions to finish smoothly without frame drops
      debounceTimer = setTimeout(() => {
        const liveContentWidth = el.clientWidth > 0
          ? Math.max(0, el.clientWidth - GRID_PADDING * 2)
          : lastObservedContentWidth;
        measureAndSyncCols(liveContentWidth);
      }, 100);
    });

    observer.observe(el);

    // Guaranteed post-transition sync: sidebar transition duration is 200ms.
    // Ensure final settled width is read accurately once animation completes.
    const transitionTimer = setTimeout(() => {
      const liveContentWidth = el.clientWidth > 0
        ? Math.max(0, el.clientWidth - GRID_PADDING * 2)
        : lastObservedContentWidth;
      measureAndSyncCols(liveContentWidth);
    }, 210);

    return () => {
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      clearTimeout(transitionTimer);
      observer.disconnect();
    };
  }, [el, minCardWidth, gap, isSidebarCollapsed]);

  return cols;
}

/** Width of an element, kept current with a ResizeObserver. Infinity until measured. */
function useElementWidth<T extends HTMLElement>(): [(el: T | null) => void, number] {
  const [el, setEl] = useState<T | null>(null);
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY);
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => setWidth(el.clientWidth > 0 ? el.clientWidth : Number.POSITIVE_INFINITY);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [setEl, width];
}

/** Below this window width the sidebar starts collapsed, without changing the saved preference. */
const NARROW_WINDOW_QUERY = '(max-width: 899px)';

function useMediaQuery(query: string): boolean {
  const get = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia(query);
    const onChange = () => setMatches(list.matches);
    onChange();
    list.addEventListener?.('change', onChange);
    return () => list.removeEventListener?.('change', onChange);
  }, [query]);
  return matches;
}

interface VirtualizedCardGridProps {
  activeTab: string;
  filteredGroups: TabGroup[];
  isSaving: boolean;
  editingGroupId: number | null;
  editingName: string;
  setEditingName: (name: string) => void;
  handleSaveCurrentWindow: () => void;
  handleSaveAllWindows: () => void;
  handleSaveRename: (id: number) => void;
  handleStartRename: (group: TabGroup) => void;
  setEditingGroupId: (id: number | null) => void;
  handleArchiveGroup: (id: number) => void;
  handleUnarchiveGroup: (id: number) => void;
  handleRestoreGroup: (group: TabGroup) => void;
  handleCopyGroupUrls: (group: TabGroup) => void;
  setDeleteConfirm: (state: DeleteConfirmState | null) => void;
  handleRemoveTab: (groupId: number, tab: Tab) => void;
  /** Number of tabs in the stored collection (a searched card shows fewer). */
  fullTabCount: (groupId: number) => number;
  /** The search text, marked in tab titles and collection names. */
  searchHighlight?: string;
  cardDensity?: 'comfortable' | 'compact' | 'list';
  faviconStyle?: 'color' | 'monochrome' | 'hidden';
  search?: string;
  setSearch?: (val: string) => void;
  isInitialLoading?: boolean;
  handleInspectGroup?: (group: TabGroup, cardElement?: HTMLElement | null) => void;
  hasColorFilters?: boolean;
  onClearColorFilters?: () => void;
  isSidebarCollapsed?: boolean;
  /** Collections in the Archive, mentioned when the dashboard is empty. */
  archivedCount?: number;
  onImport?: () => void;
  onOpenArchive?: () => void;
}

// Smooth Horizontal Auto-Scroll Marquee Component for Long Titles
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** An error from loading the AI model, in words the user can act on. */
function modelLoadError(err: unknown, downloading: boolean): Error {
  if (!downloading) return err instanceof Error ? err : new Error(String(err));
  return new Error(`Couldn't download the AI model (${MODEL_DOWNLOAD_SIZE_LABEL}). Check your connection and try again. Nothing was changed.`);
}

const SAVED_THIS_WEEK_NOTE = 'Tabs in the collections on your dashboard that were saved in the last 7 days.';

/** "1 line was" / "3 lines were", for what a text import left out. */
function skippedLinesLabel(count: number): string {
  return `${count} ${count === 1 ? 'line was' : 'lines were'}`;
}

/** "1 tab", "1,204 tabs". */
function countLabel(count: number, noun: string, one = '', many = 's'): string {
  return `${count.toLocaleString()} ${noun}${count === 1 ? one : many}`;
}

/** "3 tabs", or "1 of 3 tabs" while a search shows only some of them. */
function tabCountLabel(shown: number, total: number): string {
  const all = Math.max(shown, total);
  const noun = all === 1 ? 'tab' : 'tabs';
  return shown < all ? `${shown} of ${all} ${noun}` : `${all} ${noun}`;
}

/** A searched card shows some tabs but restores the whole collection, so its button says so. */
function restoreLabel(shown: number, total: number, normal = 'Restore'): string {
  return shown < total ? `Restore all ${total}` : normal;
}

function MarqueeText({
  text,
  className = '',
  delayMs = 1000,
  isParentHovered = false,
  speedPxPerSec = 40,
  title,
  asLink = false,
  href,
  target,
  rel,
  linkClassName = '',
  highlight,
}: {
  text: string;
  className?: string;
  delayMs?: number;
  isParentHovered?: boolean;
  speedPxPerSec?: number;
  title?: string;
  asLink?: boolean;
  href?: string;
  target?: string;
  rel?: string;
  linkClassName?: string;
  /** Search text to mark inside `text`. */
  highlight?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [isSelfHovered, setIsSelfHovered] = useState(false);
  const [overflowPx, setOverflowPx] = useState(0);
  /** Right-to-left text is anchored on the right and overflows to the left. */
  const [isRtl, setIsRtl] = useState(false);

  const active = isParentHovered || isSelfHovered;

  const measure = useCallback(() => {
    if (containerRef.current && textRef.current) {
      const cWidth = containerRef.current.clientWidth;
      const tWidth = textRef.current.scrollWidth;
      const diff = tWidth - cWidth;
      setOverflowPx(diff > 3 ? diff : 0);
      setIsRtl(getComputedStyle(containerRef.current).direction === 'rtl');
    }
  }, []);

  useEffect(() => {
    measure();
    const ro = new ResizeObserver(() => measure());
    if (containerRef.current) ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [text, measure]);

  // Respect reduced-motion: long names are truncated instead of scrolling
  // (the full name stays available through the title tooltip).
  const reduceMotion = useMemo(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    []
  );
  const scrolling = active && !reduceMotion;

  const duration = overflowPx > 0 ? Math.max(1.8, (overflowPx + 16) / speedPxPerSec) : 0;

  const transform = scrolling && overflowPx > 0
    ? `translateX(${isRtl ? '' : '-'}${overflowPx + 8}px)`
    : 'translateX(0px)';

  const transition = scrolling && overflowPx > 0
    ? `transform ${duration}s linear ${delayMs}ms`
    : 'transform 0.4s cubic-bezier(0.2, 0, 0, 1) 0s';

  const inner = (
    <span
      className="inline-block whitespace-nowrap will-change-transform"
      style={{ transform, transition }}
    >
      <span ref={textRef} className="inline-block whitespace-nowrap">
        <HighlightedText text={text} query={highlight} />
      </span>
    </span>
  );

  const maskStyle = overflowPx > 0
    ? (active
        ? 'linear-gradient(to right, transparent 0%, black 12px, black calc(100% - 18px), transparent 100%)'
        : `linear-gradient(to ${isRtl ? 'left' : 'right'}, black calc(100% - 18px), transparent 100%)`)
    : undefined;

  return (
    <div
      ref={containerRef}
      onMouseEnter={() => { measure(); setIsSelfHovered(true); }}
      onMouseLeave={() => setIsSelfHovered(false)}
      dir="auto"
      title={title}
      aria-label={title ?? text}
      style={{
        maskImage: maskStyle,
        WebkitMaskImage: maskStyle,
      }}
      className={`relative overflow-hidden whitespace-nowrap min-w-0 max-w-full block select-none ${className}`}
    >
      {asLink && href ? (
        <a
          href={href}
          target={target}
          rel={rel}
          className={`block truncate rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${linkClassName}`}
        >
          {inner}
        </a>
      ) : (
        inner
      )}
    </div>
  );
}

/** One saved tab inside a card: icon, title link and its remove button. */
function CardTabRow({
  tab,
  compact = false,
  faviconStyle,
  highlight,
  onRemove,
}: {
  tab: Tab;
  compact?: boolean;
  faviconStyle: 'color' | 'monochrome' | 'hidden';
  highlight?: string;
  onRemove: () => void;
}) {
  const title = tab.title || tab.url;
  // During a search, say why a tab is here when its title doesn't.
  const address = formatDisplayUrl(tab.url);
  const showAddress = !!highlight?.trim() && !createMatcher(highlight)(title) && findMatches(address, highlight).length > 0;
  return (
    <div className={`relative tab-row-hover flex items-center justify-between ${compact ? 'p-1' : 'p-1.5'} rounded-lg hover:bg-primary/10 group/tab transition-all`}>
      <div className="flex items-center gap-2 min-w-0 flex-1 w-full">
        {faviconStyle !== 'hidden' ? (
          <div className="w-4 h-4 rounded flex items-center justify-center shrink-0">
            {getSafeDomain(tab.url) ? (
              <img 
                src={getFaviconUrl(tab.url, 16)} 
                alt="" 
                className={`w-4 h-4 opacity-90 group-hover/tab:opacity-100 group-hover/tab:scale-110 transition-transform ${faviconStyle === 'monochrome' ? 'favicon-monochrome' : ''}`} 
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }} 
              />
            ) : (
              <Globe className="w-3.5 h-3.5 text-muted-foreground" />
            )}
          </div>
        ) : (
          <span className="w-1.5 h-1.5 rounded-full bg-primary/40 group-hover/tab:bg-primary shrink-0" />
        )}
        <div className="min-w-0 flex-1">
          <MarqueeText
            text={highlight ? excerptFromMatch(title, highlight) : title}
            title={title}
            highlight={highlight}
            delayMs={2000}
            speedPxPerSec={45}
            asLink
            href={tab.url}
            target="_blank"
            rel="noreferrer"
            linkClassName="text-xs text-muted-foreground group-hover/tab:text-foreground font-normal transition-colors"
          />
          {showAddress && (
            <p className="text-xs text-muted-foreground truncate" title={address}>
              <HighlightedText text={excerptFromMatch(address, highlight!)} query={highlight} />
            </p>
          )}
        </div>
      </div>
      <Button 
        variant="ghost" 
        size="icon" 
        className="absolute right-1 top-1/2 -translate-y-1/2 btn-spring h-5 w-5 opacity-0 group-hover/tab:opacity-100 focus-visible:opacity-100 focus-visible:ring-offset-0 transition-all text-muted-foreground bg-card hover:bg-destructive hover:text-destructive-foreground border border-border hover:border-destructive shadow-sm rounded-md z-10 flex items-center justify-center" 
        onClick={onRemove}
        title="Remove tab"
        aria-label={`Remove ${title}`}
      >
        <X className="h-3 w-3" />
      </Button>
    </div>
  );
}

// List View Individual Card Item
function ListCardItem({
  group,
  staggerIndex,
  editingGroupId,
  editingName,
  setEditingName,
  handleSaveRename,
  handleStartRename,
  setEditingGroupId,
  faviconStyle,
  setDeleteConfirm,
  handleRemoveTab,
  fullTabCount,
  searchHighlight,
  handleCopyGroupUrls,
  activeTab,
  handleArchiveGroup,
  handleUnarchiveGroup,
  handleRestoreGroup,
  handleInspectGroup,
}: {
  group: TabGroup;
  staggerIndex: number;
  editingGroupId: number | null;
  editingName: string;
  setEditingName: (val: string) => void;
  handleSaveRename: (id: number) => void;
  handleStartRename: (group: TabGroup) => void;
  setEditingGroupId: (id: number | null) => void;
  faviconStyle: 'color' | 'monochrome' | 'hidden';
  setDeleteConfirm: (state: DeleteConfirmState | null) => void;
  handleRemoveTab: (groupId: number, tab: Tab) => void;
  /** Number of tabs in the stored collection (a searched card shows fewer). */
  fullTabCount: (groupId: number) => number;
  /** The search text, marked in tab titles and collection names. */
  searchHighlight?: string;
  handleCopyGroupUrls: (group: TabGroup) => void;
  activeTab: string;
  handleArchiveGroup: (id: number) => void;
  handleUnarchiveGroup: (id: number) => void;
  handleRestoreGroup: (group: TabGroup) => void;
  handleInspectGroup?: (group: TabGroup, cardElement?: HTMLElement | null) => void;
}) {
  const [isCardHovered, setIsCardHovered] = useState(false);

  return (
    <Card 
      data-group-id={group.id}
      style={{ '--stagger-index': staggerIndex } as React.CSSProperties}
      onMouseEnter={() => setIsCardHovered(true)}
      onMouseLeave={() => setIsCardHovered(false)}
      onDoubleClick={(e) => handleInspectGroup && handleInspectGroup(group, e.currentTarget)}
      className="animate-card-cascade card-interactive card-surface-elevated border border-border/50 dark:border-border/70 hover:border-primary/40 text-card-foreground shadow-apple-card hover:shadow-apple-card-hover rounded-xl overflow-hidden group/card cursor-default"
    >
      <div 
        className="p-3 bg-muted/20 dark:bg-muted/25 border-b border-border/30 dark:border-border/30 backdrop-blur-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
        onDoubleClick={(e) => {
          e.stopPropagation();
          handleInspectGroup && handleInspectGroup(group, e.currentTarget.closest('[data-group-id]'));
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {group.color && TAB_GROUP_COLOR_HSL[group.color] && (
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/10"
              style={{ backgroundColor: TAB_GROUP_COLOR_HSL[group.color] }}
              title={`Color tag: ${getTabGroupColorOption(group.color)?.label ?? group.color}`}
              aria-hidden="true"
            />
          )}
          {editingGroupId === group.id ? (
            <div className="flex items-center gap-1.5 flex-1 min-w-0 mr-1">
              <Input 
                value={editingName} 
                onChange={e => setEditingName(e.target.value)} 
                className="h-7 text-xs bg-background border-input text-foreground focus-visible:ring-1 focus-visible:ring-primary"
                autoFocus
                onKeyDown={e => {
                  if (e.key === 'Enter') handleSaveRename(group.id);
                  else if (e.key === 'Escape') {
                    e.stopPropagation();
                    setEditingGroupId(null);
                  }
                }}
                aria-label="Collection name"
              />
              <Button size="icon" variant="ghost" className="btn-spring h-7 w-7 text-primary hover:bg-primary/20 shrink-0" onClick={() => handleSaveRename(group.id)} title="Save name">
                <Check className="w-3.5 h-3.5" />
              </Button>
              <Button size="icon" variant="ghost" className="btn-spring h-7 w-7 text-muted-foreground hover:text-foreground shrink-0" onClick={() => setEditingGroupId(null)} title="Cancel">
                <X className="w-3.5 h-3.5" />
              </Button>
            </div>
          ) : (
            <div 
              className="flex items-center gap-2 group/title min-w-0 cursor-pointer flex-1" 
              onClick={(e) => {
                e.stopPropagation();
                handleInspectGroup && handleInspectGroup(group, e.currentTarget.closest('[data-group-id]'));
              }}
            >
              <h3 className="flex-1 min-w-0">
                <MarqueeText
                  text={collectionName(group)}
                  highlight={searchHighlight}
                  delayMs={1000}
                  isParentHovered={isCardHovered}
                  speedPxPerSec={40}
                  className="font-semibold text-sm text-foreground group-hover/title:text-primary transition-colors"
                />
              </h3>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleStartRename(group);
                }}
                className="p-1 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground opacity-0 group-hover/title:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-opacity shrink-0 cursor-pointer"
                title="Rename collection"
                aria-label={`Rename ${collectionName(group)}`}
              >
                <Edit2 className="w-3 h-3" />
              </button>
            </div>
          )}
          <Badge variant="outline" className="text-2xs font-medium border-border/40 dark:border-border/60 bg-card/80 dark:bg-muted/60 text-muted-foreground shrink-0 whitespace-nowrap shadow-2xs">
            {tabCountLabel(group.tabs.length, fullTabCount(group.id))} • {getRelativeTime(group.date)}
          </Badge>
        </div>
        <div className="flex items-center gap-1 shrink-0 justify-end" onClick={e => e.stopPropagation()}>
          <Button 
            variant="ghost" 
            size="sm" 
            className="btn-spring h-7 px-2 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-md" 
            onClick={() => setDeleteConfirm({ type: 'group', id: group.id, title: collectionName(group) })}
            title="Delete collection"
            aria-label={`Delete ${collectionName(group)}`}
          >
            <Trash2 className="h-3.5 w-3.5 mr-1" /> Delete
          </Button>
          <Button 
            variant="ghost" 
            size="sm" 
            className="btn-spring h-7 px-2 text-xs text-muted-foreground hover:text-foreground hover:bg-muted rounded-md" 
            onClick={() => handleCopyGroupUrls(group)}
            title="Copy URLs"
            aria-label={`Copy the URLs of ${collectionName(group)}`}
          >
            <Copy className="h-3.5 w-3.5 mr-1" /> Copy
          </Button>
          {activeTab === 'dashboard' ? (
            <Button 
              variant="ghost" 
              size="sm" 
              className="btn-spring h-7 px-2 text-xs text-muted-foreground hover:text-foreground hover:bg-muted rounded-md" 
              onClick={() => handleArchiveGroup(group.id)}
              title="Archive"
              aria-label={`Archive ${collectionName(group)}`}
            >
              <Archive className="h-3.5 w-3.5 mr-1" /> Archive
            </Button>
          ) : (
            <Button 
              variant="ghost" 
              size="sm" 
              className="btn-spring h-7 px-2 text-xs text-muted-foreground hover:text-foreground hover:bg-muted rounded-md" 
              onClick={() => handleUnarchiveGroup(group.id)}
              title="Unarchive: move back to the dashboard"
              aria-label={`Unarchive ${collectionName(group)}`}
            >
              <ArchiveRestore className="h-3.5 w-3.5 mr-1" /> Unarchive
            </Button>
          )}
          {handleInspectGroup && (
            <Button 
              variant="ghost" 
              size="sm" 
              className="btn-spring h-7 px-2 text-xs text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-md" 
              onClick={(e) => {
                e.stopPropagation();
                handleInspectGroup(group, e.currentTarget.closest('[data-group-id]'));
              }}
              title="Open collection"
              aria-label={`Open ${collectionName(group)}`}
            >
              <Maximize2 className="h-3.5 w-3.5 mr-1" /> Expand
            </Button>
          )}
          <Button 
            variant="secondary" 
            size="sm" 
            className="btn-spring h-7 px-3 text-xs font-medium bg-primary/15 hover:bg-primary/25 text-primary border border-primary/20 rounded-lg shadow-xs flex items-center gap-1.5" 
            aria-label={`${restoreLabel(group.tabs.length, fullTabCount(group.id), 'Restore Collection')}: ${collectionName(group)}, ${countLabel(fullTabCount(group.id), 'tab')}`}
            onClick={() => handleRestoreGroup(group)}
          >
            <RotateCcw className="h-3 w-3 text-primary" /> {restoreLabel(group.tabs.length, fullTabCount(group.id), 'Restore Collection')}
          </Button>
        </div>
      </div>
      <div className="p-2.5 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-1.5 bg-card/60">
        <ProgressiveList items={group.tabs} step={90} auto={false}>{(tab, i) => (
          <CardTabRow key={i} tab={tab} faviconStyle={faviconStyle} highlight={searchHighlight} onRemove={() => handleRemoveTab(group.id, tab)} />
        )}</ProgressiveList>
      </div>
    </Card>
  );
}

// Grid View Individual Card Item
function GridCardItem({
  group,
  staggerIndex,
  currentCardHeight,
  isCompact,
  editingGroupId,
  editingName,
  setEditingName,
  handleSaveRename,
  handleStartRename,
  setEditingGroupId,
  faviconStyle,
  setDeleteConfirm,
  handleRemoveTab,
  fullTabCount,
  searchHighlight,
  handleCopyGroupUrls,
  activeTab,
  handleArchiveGroup,
  handleUnarchiveGroup,
  handleRestoreGroup,
  handleInspectGroup,
}: {
  group: TabGroup;
  staggerIndex: number;
  currentCardHeight: number;
  isCompact: boolean;
  editingGroupId: number | null;
  editingName: string;
  setEditingName: (val: string) => void;
  handleSaveRename: (id: number) => void;
  handleStartRename: (group: TabGroup) => void;
  setEditingGroupId: (id: number | null) => void;
  faviconStyle: 'color' | 'monochrome' | 'hidden';
  setDeleteConfirm: (state: DeleteConfirmState | null) => void;
  handleRemoveTab: (groupId: number, tab: Tab) => void;
  /** Number of tabs in the stored collection (a searched card shows fewer). */
  fullTabCount: (groupId: number) => number;
  /** The search text, marked in tab titles and collection names. */
  searchHighlight?: string;
  handleCopyGroupUrls: (group: TabGroup) => void;
  activeTab: string;
  handleArchiveGroup: (id: number) => void;
  handleUnarchiveGroup: (id: number) => void;
  handleRestoreGroup: (group: TabGroup) => void;
  handleInspectGroup?: (group: TabGroup, cardElement?: HTMLElement | null) => void;
}) {
  const [isCardHovered, setIsCardHovered] = useState(false);


  return (
    <Card 
      key={group.id} 
      data-group-id={group.id}
      onMouseEnter={() => setIsCardHovered(true)}
      onMouseLeave={() => setIsCardHovered(false)}
      onDoubleClick={(e) => handleInspectGroup && handleInspectGroup(group, e.currentTarget)}
      style={{ 
        '--stagger-index': staggerIndex,
        height: `${currentCardHeight}px`
      } as React.CSSProperties}
      className="animate-card-cascade card-interactive card-surface-elevated flex flex-col justify-between overflow-hidden rounded-2xl border border-border/50 dark:border-border/70 hover:border-primary/45 text-card-foreground shadow-apple-card hover:shadow-apple-card-hover group/card cursor-default"
    >
      {/* Card Header (flex-shrink-0) */}
      <CardHeader 
        className={`${isCompact ? 'p-2.5 pb-1.5' : 'p-3.5 pb-2'} border-b border-border/30 dark:border-border/30 bg-muted/20 dark:bg-muted/25 backdrop-blur-xs flex items-center justify-between shrink-0`}
        onDoubleClick={(e) => {
          e.stopPropagation();
          handleInspectGroup && handleInspectGroup(group, e.currentTarget.closest('[data-group-id]'));
        }}
      >
        <div className="flex items-center justify-between gap-2 min-w-0 w-full">
          {editingGroupId === group.id ? (
            <div className="flex items-center gap-1.5 flex-1 min-w-0 mr-1" onClick={e => e.stopPropagation()}>
              <Input 
                value={editingName} 
                onChange={e => setEditingName(e.target.value)} 
                className="h-7 text-xs bg-background border-input text-foreground focus-visible:ring-1 focus-visible:ring-primary"
                autoFocus
                onKeyDown={e => {
                  if (e.key === 'Enter') handleSaveRename(group.id);
                  else if (e.key === 'Escape') {
                    e.stopPropagation();
                    setEditingGroupId(null);
                  }
                }}
                aria-label="Collection name"
              />
              <Button size="icon" variant="ghost" className="btn-spring h-7 w-7 text-primary hover:bg-primary/20 shrink-0" onClick={() => handleSaveRename(group.id)} title="Save name">
                <Check className="w-3.5 h-3.5" />
              </Button>
              <Button size="icon" variant="ghost" className="btn-spring h-7 w-7 text-muted-foreground hover:text-foreground shrink-0" onClick={() => setEditingGroupId(null)} title="Cancel">
                <X className="w-3.5 h-3.5" />
              </Button>
            </div>
          ) : (
            <div 
              className="flex items-center gap-1.5 group/title min-w-0 flex-1 cursor-pointer" 
              onClick={(e) => {
                e.stopPropagation();
                handleInspectGroup && handleInspectGroup(group, e.currentTarget.closest('[data-group-id]'));
              }}
            >
              {group.color && TAB_GROUP_COLOR_HSL[group.color] && (
                <span 
                  className="w-2.5 h-2.5 rounded-full shrink-0 shadow-xs" 
                  style={{ backgroundColor: TAB_GROUP_COLOR_HSL[group.color] }} 
                />
              )}
              <h3 className="flex-1 min-w-0">
                <MarqueeText
                  text={collectionName(group)}
                  highlight={searchHighlight}
                  delayMs={1000}
                  isParentHovered={isCardHovered}
                  speedPxPerSec={40}
                  className="font-semibold text-sm text-foreground group-hover/title:text-primary transition-colors"
                />
              </h3>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleStartRename(group);
                }}
                className="p-1 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground opacity-0 group-hover/title:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-opacity shrink-0 cursor-pointer"
                title="Rename collection"
                aria-label={`Rename ${collectionName(group)}`}
              >
                <Edit2 className="w-3 h-3" />
              </button>
            </div>
          )}
          <span className="shrink-0 text-xs bg-card/80 dark:bg-muted/60 text-muted-foreground border border-border/40 dark:border-border/60 px-2 py-0.5 rounded-full font-normal whitespace-nowrap shadow-2xs">
            {tabCountLabel(group.tabs.length, fullTabCount(group.id))} • {getRelativeTime(group.date)}
          </span>
        </div>
      </CardHeader>

      {/* Card Body (flex-1 overflow-y-auto custom-scrollbar scroll-fade-bottom space-y-1) */}
      <CardContent className={`flex-1 min-h-0 overflow-y-auto custom-scrollbar scroll-fade-bottom ${isCompact ? 'p-2.5 space-y-0.5' : 'p-3.5 space-y-1'}`}>
        <ProgressiveList items={group.tabs} step={100}>{(tab, i) => (
          <CardTabRow key={i} tab={tab} compact={isCompact} faviconStyle={faviconStyle} highlight={searchHighlight} onRemove={() => handleRemoveTab(group.id, tab)} />
        )}</ProgressiveList>
      </CardContent>

      {/* Card Footer */}
      <CardFooter className={`shrink-0 border-t border-border/30 dark:border-border/30 bg-muted/10 dark:bg-card/95 backdrop-blur-xs ${isCompact ? 'p-2 pt-1.5' : 'p-2.5 pt-2'} flex items-center justify-between rounded-b-2xl relative z-10`}>
        <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
          <Button 
            variant="ghost" 
            size="icon" 
            className="btn-spring h-7 w-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-md transition-colors" 
            onClick={() => setDeleteConfirm({ type: 'group', id: group.id, title: collectionName(group) })}
            title="Delete collection"
            aria-label={`Delete ${collectionName(group)}`}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
          <Button 
            variant="ghost" 
            size="icon" 
            className="btn-spring h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-muted rounded-md transition-colors" 
            onClick={() => handleCopyGroupUrls(group)}
            title="Copy all URLs in this collection"
            aria-label={`Copy the URLs of ${collectionName(group)}`}
          >
            <Copy className="h-3.5 w-3.5" />
          </Button>
          {activeTab === 'dashboard' ? (
            <Button 
              variant="ghost" 
              size="icon" 
              className="btn-spring h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-muted rounded-md transition-colors" 
              onClick={() => handleArchiveGroup(group.id)}
              title="Archive collection"
              aria-label={`Archive ${collectionName(group)}`}
            >
              <Archive className="h-3.5 w-3.5" />
            </Button>
          ) : (
            <Button 
              variant="ghost" 
              size="icon" 
              className="btn-spring h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-muted rounded-md transition-colors" 
              onClick={() => handleUnarchiveGroup(group.id)}
              title="Unarchive: move back to the dashboard"
              aria-label={`Unarchive ${collectionName(group)}`}
            >
              <ArchiveRestore className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
        <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
          {handleInspectGroup && (
            <Button 
              variant="ghost" 
              size="icon" 
              className="btn-spring h-7 w-7 text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-md transition-colors" 
              onClick={(e) => {
                e.stopPropagation();
                handleInspectGroup(group, e.currentTarget.closest('[data-group-id]'));
              }}
              title="Open collection"
              aria-label={`Open ${collectionName(group)}`}
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </Button>
          )}
          <Button 
            variant="secondary" 
            size="sm" 
            className="btn-spring h-7 px-3 text-xs font-medium bg-primary/15 hover:bg-primary/25 text-primary border border-primary/20 rounded-lg shadow-xs flex items-center gap-1.5" 
            aria-label={`${restoreLabel(group.tabs.length, fullTabCount(group.id))}: ${collectionName(group)}, ${countLabel(fullTabCount(group.id), 'tab')}`}
            onClick={() => handleRestoreGroup(group)}
          >
            <RotateCcw className="h-3 w-3 text-primary" /> {restoreLabel(group.tabs.length, fullTabCount(group.id))}
          </Button>
        </div>
      </CardFooter>
    </Card>
  );
}

function VirtualizedCardGrid({
  activeTab,
  filteredGroups,
  isSaving,
  editingGroupId,
  editingName,
  setEditingName,
  handleSaveCurrentWindow,
  handleSaveAllWindows,
  handleSaveRename,
  handleStartRename,
  setEditingGroupId,
  handleArchiveGroup,
  handleUnarchiveGroup,
  handleRestoreGroup,
  handleCopyGroupUrls,
  setDeleteConfirm,
  handleRemoveTab,
  fullTabCount,
  searchHighlight,
  cardDensity = 'comfortable',
  faviconStyle = 'color',
  search = '',
  setSearch,
  isInitialLoading = false,
  handleInspectGroup,
  hasColorFilters = false,
  onClearColorFilters,
  isSidebarCollapsed = false,
  archivedCount = 0,
  onImport,
  onOpenArchive,
}: VirtualizedCardGridProps) {
  const isCompact = cardDensity === 'compact';
  const minCardWidth = isCompact ? 240 : 280;
  const currentCardHeight = isCompact ? 165 : 220;
  const currentCardGap = isCompact ? 16 : 20;
  const currentRowHeight = currentCardHeight + currentCardGap;

  const parentRef = useRef<HTMLDivElement | null>(null);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const setParentRef = useCallback((el: HTMLDivElement | null) => {
    parentRef.current = el;
    setScrollEl(el);
  }, []);
  const cols = useContainerColumnCount(scrollEl, minCardWidth, currentCardGap, isSidebarCollapsed);

  const rowCount = Math.ceil(filteredGroups.length / cols);

  // During a search most cards hold one or two tabs, so each row is only as tall
  // as its fullest card needs, and more results fit on screen.
  const isSearching = search.trim() !== '';
  const cardHeight = (rowIndex: number) => {
    if (!isSearching) return currentCardHeight;
    const row = filteredGroups.slice(rowIndex * cols, (rowIndex + 1) * cols);
    const fullest = Math.max(0, ...row.map((g) => g.tabs.length));
    const chrome = isCompact ? 100 : 120; // header, footer and padding
    return Math.min(currentCardHeight, chrome + Math.max(1, fullest) * 38);
  };

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => parentRef.current,
    estimateSize: (index) => cardHeight(index) + currentCardGap,
    // A row whose height changes is a new row, so its old measurement is not reused.
    getItemKey: (index) => `${index}-${cardHeight(index)}`,
    overscan: 2,
    initialRect: { width: 1200, height: 800 },
  });

  const virtualItems = virtualizer.getVirtualItems();

  if (isInitialLoading) {
    return <div className="flex-1 min-h-[380px]" />;
  }

  if (filteredGroups.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center min-h-[380px]">
        <div className="w-16 h-16 rounded-2xl bg-muted/60 border border-border flex items-center justify-center mb-4 text-primary shadow-sm animate-float">
          {isSearching ? (
            <Search className="w-8 h-8 opacity-70 text-primary" />
          ) : hasColorFilters ? (
            <Tag className="w-8 h-8 opacity-70 text-primary" />
          ) : activeTab === 'archive' ? (
            <Archive className="w-8 h-8 opacity-70 text-primary" />
          ) : (
            <Layers className="w-8 h-8 opacity-70 text-primary" />
          )}
        </div>
        <h3 className="text-sm font-semibold text-foreground mb-1.5">
          {isSearching 
            ? `No Matching ${activeTab === 'dashboard' ? 'Collections' : 'Archived Collections'}`
            : hasColorFilters
            ? 'No Collections Match Selected Color Tags'
            : activeTab === 'archive' ? 'No Archived Collections' : archivedCount > 0 ? 'Nothing on the Dashboard' : 'No Saved Tabs Yet'}
        </h3>
        <p className="text-xs text-muted-foreground max-w-sm mb-6 leading-relaxed">
          {isSearching
            ? `No collections match "${search}".`
            : hasColorFilters
            ? 'Try selecting different color tags or clear all color filters to view your collections.'
            : activeTab === 'dashboard' 
              ? 'Save Window saves the tabs of this window as a collection and closes them. Restore them any time.'
              : 'Archived collections will appear here for long-term safekeeping.'}
        </p>
        {isSearching && setSearch ? (
          <Button 
            variant="outline" 
            size="sm" 
            onClick={() => setSearch('')}
            className="btn-spring text-xs font-medium"
          >
            Clear Search
          </Button>
        ) : hasColorFilters && onClearColorFilters ? (
          <Button 
            variant="outline" 
            size="sm" 
            onClick={onClearColorFilters}
            className="btn-spring text-xs font-medium"
          >
            Clear Color Filters
          </Button>
        ) : activeTab === 'dashboard' ? (
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button 
              onClick={handleSaveCurrentWindow} 
              disabled={isSaving}
              className="btn-spring shadow-sm bg-primary hover:bg-primary/90 text-primary-foreground text-xs px-4 h-9 font-medium rounded-lg"
            >
              <Plus className="w-4 h-4 mr-1.5" /> Save Window
            </Button>
            {archivedCount > 0 ? (
              <Button variant="outline" onClick={onOpenArchive} className="btn-spring text-xs px-4 h-9 font-medium rounded-lg">
                <Archive className="w-4 h-4 mr-1.5" /> Open Archive ({archivedCount})
              </Button>
            ) : (
              <Button variant="outline" onClick={onImport} className="btn-spring text-xs px-4 h-9 font-medium rounded-lg">
                <Upload className="w-4 h-4 mr-1.5" /> Import from OneTab or a File
              </Button>
            )}
          </div>
        ) : null}
      </div>
    );
  }

  // 1. List View layout (Full-Width stacked cards)
  if (cardDensity === 'list') {
    return (
      <div 
        ref={setParentRef} 
        className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-6 max-w-5xl mx-auto w-full space-y-3"
      >
        <ProgressiveList items={filteredGroups} step={20} noun="collections">{(group, groupIdx) => {
          const staggerIndex = Math.min(groupIdx, 12);
          return (
            <ListCardItem
              key={group.id}
              group={group}
              staggerIndex={staggerIndex}
              editingGroupId={editingGroupId}
              editingName={editingName}
              setEditingName={setEditingName}
              handleSaveRename={handleSaveRename}
              handleStartRename={handleStartRename}
              setEditingGroupId={setEditingGroupId}
              faviconStyle={faviconStyle}
              setDeleteConfirm={setDeleteConfirm}
              handleRemoveTab={handleRemoveTab}
              fullTabCount={fullTabCount}
              searchHighlight={searchHighlight}
              handleCopyGroupUrls={handleCopyGroupUrls}
              activeTab={activeTab}
              handleArchiveGroup={handleArchiveGroup}
              handleUnarchiveGroup={handleUnarchiveGroup}
              handleRestoreGroup={handleRestoreGroup}
              handleInspectGroup={handleInspectGroup}
            />
          );
        }}</ProgressiveList>
      </div>
    );
  }

  // 2. Virtualized Grid View (Comfortable & Compact Deck)
  return (
    <div 
      ref={setParentRef} 
      className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-8"
      style={{ contain: 'strict' }}
    >
      <div
        style={{
          height: `${virtualizer.getTotalSize() || rowCount * currentRowHeight}px`,
          width: '100%',
          position: 'relative',
        }}
      >
        {(virtualItems.length > 0
          ? virtualItems
          : Array.from({ length: rowCount }, (_, i) => ({
              key: i,
              index: i,
              start: i * currentRowHeight,
              size: currentRowHeight,
            }))
        ).map((virtualRow) => {
          const startIndex = virtualRow.index * cols;
          const rowGroups = filteredGroups.slice(startIndex, startIndex + cols);

          return (
            <div
              key={virtualRow.key}
              data-index={virtualRow.index}
              ref={virtualizer.measureElement}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: `${virtualRow.size}px`,
                transform: `translateY(${virtualRow.start}px)`,
              }}
            >
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                  gap: `${currentCardGap}px`,
                }}
              >
                {rowGroups.map((group, colIdx) => {
                  const staggerIndex = Math.min(virtualRow.index * cols + colIdx, 12);
                  return (
                    <GridCardItem
                      key={group.id}
                      group={group}
                      staggerIndex={staggerIndex}
                      currentCardHeight={cardHeight(virtualRow.index)}
                      isCompact={isCompact}
                      editingGroupId={editingGroupId}
                      editingName={editingName}
                      setEditingName={setEditingName}
                      handleSaveRename={handleSaveRename}
                      handleStartRename={handleStartRename}
                      setEditingGroupId={setEditingGroupId}
                      faviconStyle={faviconStyle}
                      setDeleteConfirm={setDeleteConfirm}
                      handleRemoveTab={handleRemoveTab}
                      fullTabCount={fullTabCount}
                      searchHighlight={searchHighlight}
                      handleCopyGroupUrls={handleCopyGroupUrls}
                      activeTab={activeTab}
                      handleArchiveGroup={handleArchiveGroup}
                      handleUnarchiveGroup={handleUnarchiveGroup}
                      handleRestoreGroup={handleRestoreGroup}
                      handleInspectGroup={handleInspectGroup}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// =============================================================================
// Error Boundary Component
// =============================================================================

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('[TwoTab] UI Exception caught by boundary:', error, errorInfo);
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-6">
          <Card className="max-w-md w-full border-border bg-card shadow-2xl p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-destructive/15 border border-destructive/30 text-destructive flex items-center justify-center mx-auto">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-lg font-bold text-foreground">Something went wrong</h3>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {this.state.error?.message || 'An unexpected error occurred while rendering.'}
              </p>
            </div>
            <Button
              onClick={() => {
                this.setState({ hasError: false, error: null });
                window.location.reload();
              }}
              className="bg-primary text-primary-foreground font-semibold text-xs px-4"
            >
              Reload TwoTab
            </Button>
          </Card>
        </div>
      );
    }
    return this.props.children;
  }
}

// =============================================================================
// Main App Component
// =============================================================================

function AppContent() {
  const { themeMode, resolvedTheme, setThemeMode } = useTheme();
  const [activeTab, setActiveTab] = useState<'dashboard' | 'archive' | 'closed' | 'tools' | 'settings' | 'help'>('dashboard');
  const [activeTool, setActiveTool] = useState<SubToolId>('link-health');
  const [allDashboardGroups, setAllDashboardGroups] = useState<TabGroup[]>([]);
  const [archivedGroups, setArchivedGroups] = useState<TabGroup[]>([]);
  // The unfiltered list for the current view (Dashboard → active, Archive → archive).
  const groups = useMemo(
    () => (activeTab === 'dashboard' ? allDashboardGroups : activeTab === 'archive' ? archivedGroups : []),
    [activeTab, allDashboardGroups, archivedGroups]
  );
  /**
   * Cards may render a search-filtered copy of a group (only matching tabs).
   * Every action must use the full stored group, looked up by id.
   */
  const findStoredGroup = useCallback(
    (id: number): TabGroup | undefined =>
      allDashboardGroups.find((g) => g.id === id) ?? archivedGroups.find((g) => g.id === id),
    [allDashboardGroups, archivedGroups]
  );
  const fullTabCount = useCallback((id: number) => findStoredGroup(id)?.tabs.length ?? 0, [findStoredGroup]);
  const [userPreferences, setUserPreferencesState] = useState<UserPreferences>(DEFAULT_USER_PREFERENCES);
  const shortcutsEnabled = !!userPreferences.keyboardShortcutsEnabled;
  // Keys Chrome has bound to the save commands, whether or not the setting is
  // on: Settings needs them to warn about keys that are still reserved.
  const boundShortcuts = useCommandShortcuts(true);
  const shortcuts = shortcutsEnabled ? boundShortcuts : EMPTY_SHORTCUTS;
  const boundShortcutKeys = (Object.values(boundShortcuts) as string[]).filter(Boolean);
  const [recentlyClosed, setRecentlyClosed] = useState<ClosedTabItem[]>([]);
  const [backupSnapshots, setBackupSnapshots] = useState<BackupSnapshot[]>([]);
  const [isCreatingBackup, setIsCreatingBackup] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedColorFilters, setSelectedColorFilters] = useState<Set<string>>(new Set());
  const [sortOption, setSortOption] = useState<SortOption>('date-desc');
  const [isSaving, setIsSaving] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState('');
  const { show: showMessage } = useToast();
  const [deleteConfirm, setDeleteConfirm] = useState<DeleteConfirmState | null>(null);
  /** Collections waiting for the user to confirm a large restore. */
  const [restoreConfirm, setRestoreConfirm] = useState<{ groups: TabGroup[]; filtered: boolean } | null>(null);
  const [clearAllConfirm, setClearAllConfirm] = useState(false);
  const [clearHistoryConfirm, setClearHistoryConfirm] = useState(false);
  const [pendingReplaceImport, setPendingReplaceImport] = useState<
    { source: 'file' | 'text'; content: string; isJson: boolean; label: string } | null
  >(null);
  const [showAdvancedAppearance, setShowAdvancedAppearance] = useState(false);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [inspectedGroup, setInspectedGroup] = useState<TabGroup | null>(null);
  const [sourceRect, setSourceRect] = useState<DOMRect | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [sidebarPrefCollapsed, setSidebarPrefCollapsed] = useState<boolean>(() => {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem('twotab_sidebar_collapsed') === 'true';
    }
    return false;
  });
  // In a narrow window the sidebar starts collapsed so the collections have
  // room. Expanding it there is temporary and never changes the saved choice.
  const narrowWindow = useMediaQuery(NARROW_WINDOW_QUERY);
  const [expandedWhileNarrow, setExpandedWhileNarrow] = useState(false);
  useEffect(() => {
    if (!narrowWindow) setExpandedWhileNarrow(false);
  }, [narrowWindow]);
  const isSidebarCollapsed = narrowWindow ? !expandedWhileNarrow : sidebarPrefCollapsed;
  // The toolbar drops its secondary labels when the header itself is narrow
  // (small window or open sidebar), so Save Window always stays visible.
  const [headerRef, headerWidth] = useElementWidth<HTMLElement>();
  const compactToolbar = headerWidth < 900;
  // Color and Sort give up their labels first: their icons and tooltips are enough.
  const denseToolbar = headerWidth < 1100;
  const tightToolbar = headerWidth < 760;
  // Below this, the page title has no room left; the collapsed sidebar rail
  // already highlights the current view, so the title stays for screen readers only.
  const minimalToolbar = headerWidth < 640;

  // Intelligent Tab Grouping State
  const [aiConsentOpen, setAiConsentOpen] = useState(false);
  const [aiProgressOpen, setAiProgressOpen] = useState(false);
  const [aiProgressStage, setAiProgressStage] = useState<PipelineStage>('idle');
  const [aiDownloadProgress, setAiDownloadProgress] = useState<ModelDownloadProgress | null>(null);
  const [aiErrorMessage, setAiErrorMessage] = useState<string | null>(null);
  const [aiPreviewOpen, setAiPreviewOpen] = useState(false);
  const [aiProposalClusters, setAiProposalClusters] = useState<ClusterGroup[]>([]);
  const [aiProposalUngrouped, setAiProposalUngrouped] = useState<Tab[]>([]);
  const [aiProposalSuggestions, setAiProposalSuggestions] = useState<TopicSuggestion[]>([]);
  const [aiProposalItems, setAiProposalItems] = useState<Array<{ tab: Tab; embedding: Float32Array }>>([]);
  const [aiTargetGroups, setAiTargetGroups] = useState<TabGroup[]>([]);
  const [aiCachedScanTimestamp, setAiCachedScanTimestamp] = useState<number | null>(null);
  const aiCancelledRef = useRef<boolean>(false);
  /** What "Try Again" runs after a failure. */
  const aiRetryRef = useRef<(() => void) | null>(null);
  /** Stops the clustering worker when the user cancels. */
  const aiClusteringAbortRef = useRef<AbortController | null>(null);
  // "Sort new tabs": collections saved after this time are offered for sorting.
  const [sortedThrough, setSortedThrough] = useState<number | null>(null);
  const [sortOfferDeclined, setSortOfferDeclinedState] = useState(false);
  const [sortProposal, setSortProposal] = useState<SortProposal | null>(null);
  const [sortDialogOpen, setSortDialogOpen] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiScopeOpen, setAiScopeOpen] = useState(false);

  /** Step 1 of Intelligent Grouping: choose which collections to organize. */
  const openGroupingScope = () => {
    if (aiBusy) {
      showMessage('Search by meaning is still getting ready. You can group tabs when it is done.', 'info');
      return;
    }
    if (allDashboardGroups.length === 0) {
      showMessage('No saved collections to organize', 'error');
      return;
    }
    setAiScopeOpen(true);
  };
  const [aiModelCached, setAiModelCached] = useState<boolean | null>(null);

  const handleOpenIntelligentGrouping = async (targetGroups?: TabGroup[], forceFresh = false) => {
    if (aiBusy) return; // a run is already in progress
    const targets = targetGroups || allDashboardGroups;
    if (targets.length === 0) {
      showMessage('No saved collections to organize', 'error');
      return;
    }

    const totalTabs = targets.reduce((sum, g) => sum + (g.tabs?.length || 0), 0);
    if (totalTabs < 2) {
      showMessage('At least 2 saved tabs are needed for intelligent grouping', 'error');
      return;
    }

    setAiTargetGroups(targets);
    aiCancelledRef.current = false;

    // Fast-path: Check 24-hour persistent scan cache if not explicitly forcing fresh scan
    if (!forceFresh) {
      const allTabs: Tab[] = targets.flatMap((g) => g.tabs || []);
      const cached = await getCachedSemanticScan(allTabs);
      if (cached) {
        // Reconstruct items with Float32Array embeddings for instant in-memory granularity
        const items = cached.serializedItems.map((item) => ({
          tab: item.tab,
          embedding: new Float32Array(item.embedding),
        }));
        setAiProposalItems(items);
        setAiProposalClusters(cached.clusters);
        setAiProposalUngrouped(cached.ungroupedTabs);
        setAiProposalSuggestions(cached.suggestions ?? []);
        setAiCachedScanTimestamp(cached.timestamp);
        setAiPreviewOpen(true);
        return;
      }
    }

    const isCached = await getEmbeddingProvider().isModelCached();
    if (!isCached) {
      setAiConsentOpen(true);
    } else {
      executeIntelligentGrouping(targets);
    }
  };

  /**
   * Loads the model (downloading it if needed, with the progress dialog's
   * stages) and embeds one chunk of prompts. Rejects with
   * EmbeddingCancelledError when the user cancels.
   */
  const embedWithModel = async (chunk: string[], { done, total }: { done: number; total: number }): Promise<Float32Array[]> => {
    const provider = getEmbeddingProvider();
    if (provider.getState() !== 'ready') {
      // Asked before loading: the library reports "download" for cached files too.
      const downloading = !(await provider.isModelCached());
      if (aiCancelledRef.current) throw new EmbeddingCancelledError();
      setAiProgressStage(downloading ? 'downloading' : 'loading');
      try {
        await provider.initialize((progress) => {
          if (aiCancelledRef.current || !downloading) return;
          setAiDownloadProgress(progress);
          if (progress.status === 'done' && progress.file?.endsWith('.onnx')) setAiProgressStage('loading');
        });
      } catch (err) {
        throw aiCancelledRef.current ? err : modelLoadError(err, downloading);
      }
    }
    if (aiCancelledRef.current) throw new EmbeddingCancelledError();

    setAiProgressStage('embedding');
    const report = (loaded: number) => setAiDownloadProgress({ status: 'embedding', loaded, total, progress: (loaded / total) * 100 });
    report(done);
    return provider.generateEmbeddings(chunk, (progress) => {
      if (!aiCancelledRef.current && progress.loaded !== undefined) report(done + progress.loaded);
    });
  };

  const executeIntelligentGrouping = async (targetsOverride?: TabGroup[]) => {
    const targets = targetsOverride || aiTargetGroups;
    aiRetryRef.current = () => void executeIntelligentGrouping(targets);
    aiCancelledRef.current = false;
    setAiBusy(true);

    try {
      setAiErrorMessage(null);
      setAiDownloadProgress(null);

      const allTabs: Tab[] = targets.flatMap((g) => g.tabs);
      if (allTabs.length < 2) {
        showMessage('At least 2 saved tabs are needed to organize', 'error');
        return;
      }

      setAiProgressStage('loading');
      setAiProgressOpen(true);

      // Tabs analysed before are read from the on-device store; the model is
      // loaded only when some tabs are new.
      const prompts = allTabs.map((t) => normalizeTab(t).semanticPrompt);
      const { embeddings } = await resolveEmbeddings(prompts, embedWithModel);
      if (aiCancelledRef.current) return;

      setAiProgressStage('clustering');
      setAiDownloadProgress({ status: 'clustering', progress: 0 });
      const items = allTabs.map((tab, idx) => ({
        tab,
        embedding: embeddings[idx],
      }));

      // Runs in a Web Worker so a large library does not freeze the page;
      // Cancel stops it.
      const clustering = new AbortController();
      aiClusteringAbortRef.current = clustering;
      const clusteringResult = await clusterTabsInBackground(items, undefined, {
        signal: clustering.signal,
        onProgress: (fraction) => {
          if (!aiCancelledRef.current) setAiDownloadProgress({ status: 'clustering', progress: fraction * 100 });
        },
      }).finally(() => {
        if (aiClusteringAbortRef.current === clustering) aiClusteringAbortRef.current = null;
      });

      if (aiCancelledRef.current) return;

      // Save to 24-hour persistent cache
      const now = Date.now();
      await saveSemanticScanCache({
        tabs: allTabs,
        clusters: clusteringResult.clusters,
        ungroupedTabs: clusteringResult.ungroupedTabs,
        suggestions: clusteringResult.suggestions,
        items,
        targetGroupIds: targets.map((g) => g.id),
      });

      setAiProgressOpen(false);
      setAiProposalItems(items);
      setAiProposalClusters(clusteringResult.clusters);
      setAiProposalUngrouped(clusteringResult.ungroupedTabs);
      setAiProposalSuggestions(clusteringResult.suggestions ?? []);
      setAiTargetGroups(targets);
      setAiCachedScanTimestamp(now);
      setAiPreviewOpen(true);

      // Forget stored embeddings of tabs that are no longer in the library.
      void Promise.all([getGroups(), getArchivedGroups()])
        .then(([active, archived]) =>
          pruneStoredEmbeddings([...active, ...archived].flatMap((g) => g.tabs.map((t) => normalizeTab(t).semanticPrompt)))
        )
        .catch((err) => console.warn('[TwoTab AI] Could not prune stored embeddings:', err));
    } catch (err: any) {
      if (aiCancelledRef.current) {
        console.log('[TwoTab AI] Grouping pipeline cancelled by user.');
        return;
      }
      console.error('[TwoTab AI] Grouping pipeline failed:', err);
      setAiProgressStage('error');
      setAiErrorMessage(err?.message || 'Failed to complete intelligent grouping.');
    } finally {
      setAiBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Sort new tabs into named collections
  // ---------------------------------------------------------------------------

  useEffect(() => {
    getSortedThrough()
      .then(setSortedThrough)
      .catch((err) => console.warn('[TwoTab AI] Could not read the sorting marker:', err));
    wasSortOfferDeclined().then(setSortOfferDeclinedState, () => {});
    refreshAiModelStatus();
  }, []);

  const newCollections = useMemo(
    () => (sortedThrough === null ? [] : unsortedCollections(allDashboardGroups, sortedThrough)),
    [allDashboardGroups, sortedThrough]
  );
  const sortTargets = useMemo(() => sortDestinations(allDashboardGroups, newCollections), [allDashboardGroups, newCollections]);
  const newTabCount = newCollections.reduce((n, g) => n + g.tabs.length, 0);
  const showSortBanner =
    activeTab === 'dashboard' &&
    userPreferences.offerToSortNewTabs !== false &&
    aiModelCached === true &&
    newTabCount > 0 &&
    sortTargets.length > 0;

  /** Every collection saved so far now counts as sorted. */
  const markAllSorted = async () => {
    const now = Date.now();
    setSortedThrough(now);
    try {
      await markSortedThrough(now);
    } catch (err) {
      console.warn('[TwoTab AI] Could not save the sorting marker:', err);
    }
  };

  const rememberSortAnswer = (declined: boolean) => {
    setSortOfferDeclinedState(declined);
    setSortOfferDeclined(declined).catch((err) => console.warn('[TwoTab AI] Could not save the answer to the sort offer:', err));
  };

  const dismissSortOffer = async () => {
    await markAllSorted();
    rememberSortAnswer(true);
  };

  const turnOffSortOffer = async () => {
    await handleUpdatePreference('offerToSortNewTabs', false);
    showMessage('TwoTab will not offer this again. You can turn it back on in Settings → On-device AI.', 'info');
  };

  const handleSortNewTabs = async () => {
    if (aiBusy) return;
    rememberSortAnswer(false);
    const sources = newCollections;
    const destinations = sortTargets;
    aiRetryRef.current = () => void handleSortNewTabs();
    aiCancelledRef.current = false;
    setAiBusy(true);
    try {
      setAiErrorMessage(null);
      setAiDownloadProgress(null);
      const collections = [...sources, ...destinations];
      const prompts = collections.flatMap((g) => g.tabs.map((t) => normalizeTab(t).semanticPrompt));
      // The progress dialog only appears when tabs need analysing.
      const { embeddings } = await resolveEmbeddings(prompts, (chunk, progress) => {
        if (progress.done === 0) setAiProgressStage('loading');
        setAiProgressOpen(true);
        return embedWithModel(chunk, progress);
      });
      if (aiCancelledRef.current) return;
      setAiProgressOpen(false);

      let next = 0;
      const withEmbeddings = (group: TabGroup) => ({ group, embeddings: group.tabs.map(() => embeddings[next++]) });
      const sourceItems = sources.map(withEmbeddings);
      const destinationItems = destinations.map(withEmbeddings);
      setSortProposal(proposeTabMoves(sourceItems, destinationItems));
      setSortDialogOpen(true);
    } catch (err: any) {
      if (aiCancelledRef.current) return;
      console.error('[TwoTab AI] Sorting new tabs failed:', err);
      setAiProgressStage('error');
      setAiProgressOpen(true);
      setAiErrorMessage(err?.message || 'Could not sort the new tabs.');
    } finally {
      setAiBusy(false);
    }
  };

  /** Moves the chosen tabs; true when the dialog can close. */
  const handleApplySort = async (moves: TabMove[]): Promise<boolean> => {
    let undo: LibraryUndo | undefined;
    try {
      const result = await updateLibrary(
        (state) => {
          const r = applyTabMoves(state.tabGroups, moves);
          return r.moved === 0 ? null : { next: { tabGroups: r.groups }, result: r };
        },
        { snapshot: 'Before sorting new tabs', onUndo: (record) => (undo = record) }
      );
      await markAllSorted();
      await loadData();
      if (!result) {
        showMessage('Nothing was moved: those tabs changed since. Try again.', 'error');
        return true;
      }
      const destinations = new Set(moves.map((m) => m.toGroupId)).size;
      const skipped = result.skipped > 0 ? ` ${result.skipped} could not be moved because they changed.` : '';
      showMessage(
        `Moved ${result.moved} ${result.moved === 1 ? 'tab' : 'tabs'} into ${destinations} ${destinations === 1 ? 'collection' : 'collections'}.${skipped}`,
        'success',
        undoOption(undo, 'Tabs are back where they were.', loadData)
      );
      return true;
    } catch (err: any) {
      console.error('[TwoTab AI] Moving tabs failed:', err);
      showMessage(`Could not move the tabs: ${err?.message || 'unknown error'}. Nothing was changed.`, 'error');
      return false;
    }
  };

  /** Returns true when applied, so the preview closes only on success. */
  const handleApplySemanticGrouping = async (editedClusters: ClusterGroup[]): Promise<boolean> => {
    // Ids and dates are assigned by the reorganizer: ids are unique across the
    // library, and each group keeps the newest date of the collections its
    // tabs came from. Tabs left out of every group stay where they are.
    const proposedGroups: TabGroup[] = editedClusters.map((c) => ({
      id: 0,
      date: '',
      name: c.name,
      color: c.color,
      tabs: c.tabs,
    }));

    const result = await applyReorganization({
      originalGroups: aiTargetGroups,
      proposedGroups,
    });

    if (result.success) {
      await clearSemanticScanCache();
      setAiCachedScanTimestamp(null);
      // Tabs left in saved windows were looked at: they are not "new" any more.
      await markAllSorted();
      await loadData();
      showMessage(
        'Intelligent grouping applied.',
        'success',
        undoOption(result.undo, 'Grouping undone. Your previous collections are back.', loadData)
      );
      return true;
    }

    if (result.conflict) {
      setAiPreviewOpen(false);
      showMessage(result.error || 'Your saved tabs changed since this scan.', 'error', {
        action: { label: 'Re-scan', onClick: () => openGroupingScope() },
      });
      return false;
    }

    showMessage(`Grouping failed: ${result.error || 'Unknown error'}. Nothing was changed.`, 'error');
    return false;
  };

  const refreshAiModelStatus = useCallback(() => {
    checkBrowserModelCache().then(setAiModelCached).catch(() => setAiModelCached(false));
  }, []);

  const handleRemoveAiModel = async () => {
    try {
      await getEmbeddingProvider().terminate();
      const removed = await deleteCachedModel();
      await clearSemanticScanCache();
      await clearEmbeddingStore();
      meaningConsented.current = false;
      if (meaningSearchOn) await setSearchByMeaning(false);
      setAiCachedScanTimestamp(null);
      refreshAiModelStatus();
      showMessage(removed > 0 ? 'Local AI model and its stored analysis removed. The model is downloaded again only if you use an AI feature and agree.' : 'No downloaded AI model was found.');
    } catch (e: any) {
      showMessage(`Could not remove the AI model: ${e?.message || 'unknown error'}`, 'error');
    }
  };

  const handleInspectGroup = (group: TabGroup, cardElement?: HTMLElement | null) => {
    if (cardElement) {
      setSourceRect(cardElement.getBoundingClientRect());
    } else {
      const el = document.querySelector(`[data-group-id="${group.id}"]`) as HTMLElement | null;
      setSourceRect(el ? el.getBoundingClientRect() : null);
    }
    // Always inspect the full stored group, never the search-filtered subset.
    setInspectedGroup(findStoredGroup(group.id) ?? group);
  };

  const inspectedGroupIsArchived = useMemo(
    () => !!inspectedGroup && archivedGroups.some((g) => g.id === inspectedGroup.id),
    [inspectedGroup, archivedGroups]
  );

  // Keep inspectedGroup synchronized with live storage state (active or archive)
  useEffect(() => {
    if (inspectedGroup) {
      const updated = findStoredGroup(inspectedGroup.id);
      if (updated) {
        setInspectedGroup(updated);
      } else {
        setInspectedGroup(null);
      }
    }
  }, [findStoredGroup]);

  // Sync OLED true black & UI scaling with HTML root and localStorage
  useEffect(() => {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem('twotab_oled', userPreferences.oledBlack ? 'true' : 'false');
        localStorage.setItem('twotab_ui_scale', userPreferences.uiScale || 'standard');
      } catch (e) {}
    }
    if (typeof document !== 'undefined') {
      if (userPreferences.oledBlack) {
        document.documentElement.classList.add('oled-true-black');
      } else {
        document.documentElement.classList.remove('oled-true-black');
      }
      document.documentElement.setAttribute('data-ui-scale', userPreferences.uiScale || 'standard');
    }
  }, [userPreferences.oledBlack, userPreferences.uiScale]);

  const handleUpdatePreference = async <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => {
    try {
      const updated = await setUserPreferences({ [key]: value });
      setUserPreferencesState(updated);
      showMessage('Setting updated');
    } catch (e) {
      console.error('Error saving preference:', e);
      showMessage('Failed to save setting', 'error');
    }
  };

  /** A lower limit drops older entries at once, so say so and let the user take it back. */
  const handleClosedLimit = async (limit: number) => {
    const previous = userPreferences.recentlyClosedLimit || 50;
    try {
      setUserPreferencesState(await setUserPreferences({ recentlyClosedLimit: limit }));
      const before = await trimRecentlyClosedItems(limit);
      if (!before) {
        showMessage(`Recently Closed keeps the last ${limit} tabs`);
        return;
      }
      showMessage(`Recently Closed keeps the last ${limit} tabs. ${countLabel(before.length - limit, 'older entr', 'y', 'ies')} removed`, 'success', {
        undo: async () => {
          setUserPreferencesState(await setUserPreferences({ recentlyClosedLimit: previous }));
          await saveRecentlyClosedItems(before);
          await loadData();
          return 'The older entries are back';
        },
      });
      loadData();
    } catch (e) {
      console.error('Error saving preference:', e);
      showMessage('Failed to save setting', 'error');
    }
  };

  const handleToggleKeyboardShortcuts = async () => {
    const next = !shortcutsEnabled;
    try {
      const updated = await setUserPreferences({ keyboardShortcutsEnabled: next });
      setUserPreferencesState(updated);
      if (next) {
        showMessage(
          boundShortcutKeys.length > 0
            ? 'Keyboard shortcuts on'
            : "Keyboard shortcuts on. Choose their keys in Chrome's shortcut settings."
        );
      } else {
        showMessage(
          boundShortcutKeys.length > 0
            ? 'Keyboard shortcuts off. Clear their keys in Chrome to free them for other uses.'
            : 'Keyboard shortcuts off'
        );
      }
    } catch (e) {
      console.error('Error saving preference:', e);
      showMessage('Failed to save setting', 'error');
    }
  };

  // Sync isSidebarCollapsed when userPreferences is loaded or externally changed in storage
  const prevPrefCollapsedRef = useRef(userPreferences.sidebarCollapsed);
  useEffect(() => {
    if (userPreferences.sidebarCollapsed !== undefined && userPreferences.sidebarCollapsed !== prevPrefCollapsedRef.current) {
      prevPrefCollapsedRef.current = userPreferences.sidebarCollapsed;
      setSidebarPrefCollapsed(userPreferences.sidebarCollapsed);
      try {
        // Keep the fast-start mirror in sync with the stored preference.
        localStorage.setItem('twotab_sidebar_collapsed', String(userPreferences.sidebarCollapsed));
      } catch {
        /* ignore */
      }
    }
  }, [userPreferences.sidebarCollapsed]);

  // Debounced persistence for sidebar collapsed state (avoids Chrome storage I/O and root re-renders during animation)
  useEffect(() => {
    const timer = setTimeout(() => {
      setUserPreferences({ sidebarCollapsed: sidebarPrefCollapsed }).catch((err) =>
        console.error('Error saving sidebar collapse state:', err)
      );
    }, 350);
    return () => clearTimeout(timer);
  }, [sidebarPrefCollapsed]);

  const handleToggleSidebar = useCallback(() => {
    if (narrowWindow) {
      setExpandedWhileNarrow((prev) => !prev);
      return;
    }
    setSidebarPrefCollapsed((prev) => {
      const next = !prev;
      prevPrefCollapsedRef.current = next;
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem('twotab_sidebar_collapsed', String(next));
        } catch (e) {}
      }
      return next;
    });
  }, [narrowWindow]);

  // Global Keyboard Shortcuts (⌘B / Ctrl+B, ⌘\, ⌘K)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      // An open dialog owns the keyboard: don't act on, or move focus to, the page behind it.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;

      const isCmdOrCtrl = e.metaKey || e.ctrlKey;
      if (isCmdOrCtrl && (e.key === 'b' || e.key === 'B' || e.key === '\\')) {
        e.preventDefault();
        handleToggleSidebar();
      } else if (isCmdOrCtrl && (e.key === 'k' || e.key === 'K') && searchInputRef.current) {
        // Only claim ⌘K where the search box exists (Dashboard, Archive, Recently Closed).
        e.preventDefault();
        searchInputRef.current.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleToggleSidebar]);

  /** The list in Settings. The library's own error screen covers an unreadable storage. */
  const refreshSnapshots = () => {
    getRollingBackupSnapshots()
      .then(setBackupSnapshots)
      .catch((err) => console.warn('Could not read the snapshots:', err));
  };

  const loadData = async () => {
    try {
      // Also refresh preferences & rolling snapshots
      getUserPreferences().then(setUserPreferencesState);
      refreshSnapshots();

      const [dashboardData, archiveData, closedData] = await Promise.all([
        getGroups(),
        getArchivedGroups(),
        getRecentlyClosedItems(),
      ]);

      const sortedDashboard = (dashboardData || []).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      const sortedArchive = (archiveData || []).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      const sortedClosed = closedData || [];

      setLoadFailed(false);
      setAllDashboardGroups(sortedDashboard);
      setArchivedGroups(sortedArchive);
      setRecentlyClosed(sortedClosed);

      if (activeTab === 'settings') {
        runHealthCheck().then(setHealthStatus).catch(console.error);
        refreshAiModelStatus();
      }
    } catch (e) {
      console.error('Error loading data:', e);
      setLoadFailed(true);
    } finally {
      setIsInitialLoading(false);
    }
  };

  const handleCreateBackup = async () => {
    setIsCreatingBackup(true);
    try {
      const created = await createRollingBackup('Backup Now');
      const snapshots = await getRollingBackupSnapshots();
      setBackupSnapshots(snapshots);
      if (created) {
        showMessage('Snapshot saved');
      } else {
        showMessage('Snapshot up to date (no new changes detected)');
      }
    } catch (e) {
      console.error('Error creating rolling backup:', e);
      showMessage('Failed to create snapshot', 'error');
    } finally {
      setIsCreatingBackup(false);
    }
  };

  const handleRestoreSnapshot = async (snapshot: BackupSnapshot) => {
    try {
      const undo = await restoreFromRollingBackup(snapshot.timestamp);
      if (undo) {
        showMessage('Snapshot restored', 'success', undoOption(undo, 'Your library is as it was before the restore', loadData));
        await loadData();
      } else {
        showMessage('That snapshot no longer exists', 'error');
      }
    } catch (e) {
      console.error('Error restoring snapshot:', e);
      showMessage('Failed to restore snapshot. Nothing was changed.', 'error');
    }
  };

  useEffect(() => {
    loadData();
  }, [activeTab]);

  useEffect(() => {
    const listener = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
      if (areaName === 'local') {
        if (changes.tabGroups || changes.archivedGroups || changes.recentlyClosed) {
          loadData();
        }
        if (changes._backupSnapshots) {
          refreshSnapshots();
        }
        if (changes[PREFERENCES_STORAGE_KEY]) {
          const stored = changes[PREFERENCES_STORAGE_KEY]?.newValue as Partial<UserPreferences> | undefined;
          setUserPreferencesState({ ...DEFAULT_USER_PREFERENCES, ...(stored || {}) });
        }
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, [activeTab]);

  const [healthStatus, setHealthStatus] = useState<HealthCheckResult | null>(null);
  const [isRunningHealthCheck, setIsRunningHealthCheck] = useState(false);

  const handleRunHealthCheck = async () => {
    setIsRunningHealthCheck(true);
    try {
      const result = await runHealthCheck();
      setHealthStatus(result);
      if (result.valid) {
        showMessage('Storage check passed: no problems found.');
      } else {
        showMessage(`Storage check found ${result.errors.length} ${result.errors.length === 1 ? 'problem' : 'problems'}`, 'error');
      }
    } catch (e) {
      console.error('Error running health check:', e);
      showMessage('Failed to run diagnostics', 'error');
    } finally {
      setIsRunningHealthCheck(false);
    }
  };

  const save = async (action: 'saveTabs' | 'saveAllWindows') => {
    setIsSaving(true);
    try {
      const { text, type } = describeSave(await requestSave(action));
      showMessage(text, type);
      loadData();
    } catch (e: any) {
      showMessage(`Could not save: ${e?.message || 'unknown error'}`, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveCurrentWindow = () => save('saveTabs');
  const handleSaveAllWindows = () => save('saveAllWindows');

  const handleCopyGroupUrls = async (shownGroup: TabGroup) => {
    const group = findStoredGroup(shownGroup.id) ?? shownGroup;
    try {
      const urls = group.tabs.map((t) => t.url).filter(Boolean).join('\n');
      const success = await copyToClipboardSafe(urls);
      if (success) {
        showMessage(`Copied ${group.tabs.length} ${group.tabs.length === 1 ? 'URL' : 'URLs'} to clipboard`);
      } else {
        showMessage('Failed to copy URLs to clipboard', 'error');
      }
    } catch (e) {
      showMessage('Failed to copy URLs', 'error');
    }
  };

  /**
   * Removes one tab straight away (it is easy to undo) instead of asking first.
   * Removing the last tab removes the collection; Undo brings it back.
   */
  const handleRemoveTab = async (groupId: number, tab: Tab) => {
    try {
      const removed = await removeTabsWithUndo([{ groupId, url: tab.url }]);
      await loadData();
      if (removed.removedCount === 0) {
        showMessage('That tab was already removed.', 'error');
        return;
      }
      showMessage(removed.prunedGroupIds.length > 0 ? 'Tab removed, and its empty collection with it' : 'Tab removed', 'success', {
        ...undoRemovalOption(removed.undo, loadData),
        merge: {
          key: 'remove-tabs',
          text: (n) => `${n} tabs removed`,
          undone: (n) => `${n} tabs restored`,
        },
      });
    } catch (e: any) {
      console.error('Error removing tab:', e);
      showMessage(`Could not remove the tab: ${e?.message || 'unknown error'}`, 'error');
    }
  };

  /** Deletes a collection from either list; the message offers Undo. */
  const deleteCollection = async (id: number) => {
    try {
      const undo = await deleteGroupFromAnyList(id);
      if (undo) showMessage('Collection deleted', 'success', undoOption(undo, 'Collection restored', loadData));
      else showMessage('That collection was already deleted.', 'error');
    } catch (e: any) {
      console.error('Error deleting:', e);
      showMessage(`Could not delete: ${e?.message || 'unknown error'}`, 'error');
    }
    loadData();
  };

  const handleConfirmDelete = async () => {
    if (!deleteConfirm) return;
    const { id } = deleteConfirm;
    setDeleteConfirm(null);
    await deleteCollection(id);
  };

  const handleConfirmClearAll = async () => {
    setClearAllConfirm(false);
    try {
      await clearAllData();
      showMessage('All saved tabs cleared. A snapshot was kept in Settings → Backups.');
    } catch (e: any) {
      console.error('Error clearing data:', e);
      showMessage(`Could not clear data: ${e?.message || 'unknown error'}`, 'error');
    }
    loadData();
  };

  const handleArchiveGroup = async (id: number) => {
    try {
      const undo = await archiveGroup(id);
      showMessage('Collection archived', 'success', undoOption(undo, 'Collection moved back to the dashboard', loadData));
    } catch (e: any) {
      console.error('Error archiving group:', e);
      showMessage(`Could not archive: ${e?.message || 'unknown error'}`, 'error');
    }
    loadData();
  };

  const handleUnarchiveGroup = async (id: number) => {
    try {
      const undo = await unarchiveGroup(id);
      showMessage('Collection moved back to the dashboard', 'success', undoOption(undo, 'Collection moved back to the Archive', loadData));
    } catch (e: any) {
      console.error('Error unarchiving group:', e);
      showMessage(`Could not unarchive: ${e?.message || 'unknown error'}`, 'error');
    }
    loadData();
  };

  const restoreCollections = async (collections: TabGroup[]) => {
    try {
      const result =
        collections.length === 1
          ? await restoreTabGroup(collections[0], userPreferences)
          : await restoreAllTabGroups(collections, userPreferences);
      const { text, type } = describeRestore(result);
      showMessage(text, type, undoRemovalOption(result.undo, loadData));
      if (result.removed) loadData();
    } catch (e) {
      console.error('Error restoring:', e);
      showMessage(collections.length === 1 ? 'Failed to restore collection' : 'Failed to restore collections', 'error');
    }
  };

  const handleRestoreGroup = (shownGroup: TabGroup) => {
    // Restore the full stored group, even when the card shows search matches only.
    const group = findStoredGroup(shownGroup.id) ?? shownGroup;
    if (group.tabs.length > LARGE_RESTORE) setRestoreConfirm({ groups: [group], filtered: false });
    else void restoreCollections([group]);
  };

  const handleStartRename = (group: TabGroup) => {
    setEditingGroupId(group.id);
    setEditingName(collectionName(group));
  };

  const handleSaveRename = async (id: number) => {
    const next = editingName.trim();
    const stored = findStoredGroup(id);
    const current = stored ? collectionName(stored) : '';
    setEditingGroupId(null);
    if (!next || next === current) return;
    try {
      await renameGroup(id, next);
      showMessage('Collection renamed');
    } catch (e: any) {
      showMessage(`Could not rename: ${e?.message || 'unknown error'}`, 'error');
    }
    loadData();
  };


  const handleRemoveClosedItem = async (id: string) => {
    try {
      await removeRecentlyClosedItem(id);
      showMessage('Removed item');
    } catch (e: any) {
      console.error('Error removing closed item:', e);
      showMessage(`Could not remove the item: ${e?.message || 'unknown error'}`, 'error');
    }
    loadData();
  };

  const handleClearClosedItems = async () => {
    setClearHistoryConfirm(false);
    try {
      await clearRecentlyClosedItems();
      setRecentlyClosed([]);
      showMessage('Cleared recently closed history');
    } catch (e: any) {
      console.error('Error clearing closed items:', e);
      showMessage(`Could not clear the history: ${e?.message || 'unknown error'}`, 'error');
      loadData();
    }
  };

  const handleReopenClosedItem = async (item: ClosedTabItem) => {
    if (!getSafeDomain(item.url)) return;
    try {
      await chrome.tabs.create({ url: item.url, active: true });
      await removeRecentlyClosedItem(item.id);
    } catch (e) {
      console.error('Error reopening closed tab:', e);
      showMessage('Could not reopen the tab', 'error');
    }
    loadData();
  };

  const [exportFormat, setExportFormat] = useState<'json' | 'markdown' | 'onetab' | 'html' | 'csv'>('json');
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [importText, setImportText] = useState<string>('');
  const importBoxRef = useRef<HTMLTextAreaElement>(null);
  const backupsRef = useRef<HTMLDivElement>(null);
  /** A place in Settings to show and focus once Settings is on screen. */
  const [settingsTarget, setSettingsTarget] = useState<'import' | 'backups' | null>(null);
  const openSettingsAt = useCallback((target: 'import' | 'backups') => {
    setActiveTab('settings');
    setSettingsTarget(target);
  }, []);
  useEffect(() => {
    if (!settingsTarget || activeTab !== 'settings') return;
    const el = settingsTarget === 'import' ? importBoxRef.current : backupsRef.current;
    if (!el) return;
    el.scrollIntoView?.({ block: 'center' });
    el.focus({ preventScroll: true });
    setSettingsTarget(null);
  }, [settingsTarget, activeTab]);
  // The popup and the toasts ask for a place with #import or #backups. The
  // fragment is a request, not a place to stay: drop it, so a reload shows the
  // dashboard.
  useEffect(() => {
    const onHash = () => {
      const target = window.location.hash === IMPORT_HASH ? 'import' : window.location.hash === BACKUPS_HASH ? 'backups' : null;
      if (!target) return;
      window.history.replaceState(null, '', window.location.pathname);
      openSettingsAt(target);
    };
    onHash();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [openSettingsAt]);
  const [isImportingText, setIsImportingText] = useState<boolean>(false);
  /** Lines the last text import left out, kept so the user can check and copy them. */
  const [skippedImport, setSkippedImport] = useState<string[]>([]);
  const [skippedImportOpen, setSkippedImportOpen] = useState(false);

  const buildExport = async (format: 'json' | 'markdown' | 'onetab' | 'html' | 'csv'): Promise<string> => {
    switch (format) {
      case 'json': return exportAsJson();
      case 'markdown': return exportAsMarkdown();
      case 'onetab': return exportAsPlainText();
      case 'html': return exportAsHtmlBookmarks();
      case 'csv': return exportAsCsv();
    }
  };

  const handleExportFormatted = async (format: 'json' | 'markdown' | 'onetab' | 'html' | 'csv') => {
    let content = '';
    let mimeType = 'text/plain';
    let ext = 'txt';

    try {
      content = await buildExport(format);
    } catch (e: any) {
      console.error('Error building export:', e);
      showMessage(`Could not export: ${e?.message || 'unknown error'}`, 'error');
      return;
    }

    switch (format) {
      case 'json':
        mimeType = 'application/json';
        ext = 'json';
        break;
      case 'markdown':
        mimeType = 'text/markdown';
        ext = 'md';
        break;
      case 'onetab':
        mimeType = 'text/plain';
        ext = 'txt';
        break;
      case 'html':
        mimeType = 'text/html';
        ext = 'html';
        break;
      case 'csv':
        mimeType = 'text/csv';
        ext = 'csv';
        break;
    }

    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `twotab-export-${new Date().toISOString().slice(0, 10)}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    showMessage(`Exported as ${format.toUpperCase()} successfully!`);
  };

  const handleCopyExportToClipboard = async (format: 'json' | 'markdown' | 'onetab' | 'html' | 'csv') => {
    let content = '';
    try {
      content = await buildExport(format);
    } catch (e: any) {
      console.error('Error building export:', e);
      showMessage(`Failed to copy ${format.toUpperCase()} export`, 'error');
      return;
    }
    const success = await copyToClipboardSafe(content);
    if (success) {
      showMessage(`Copied ${format.toUpperCase()} export to clipboard!`);
    } else {
      showMessage(`Failed to copy ${format.toUpperCase()} export`, 'error');
    }
  };

  const IMPORT_FORMAT_LABELS: Record<string, string> = {
    'html-bookmarks': 'HTML bookmarks',
    csv: 'CSV',
    markdown: 'Markdown',
    plain: 'text',
  };

  /** Runs an import. JSON is tried first for .json files and pasted JSON. */
  const runImport = async (content: string, isJson: boolean, mode: 'merge' | 'replace'): Promise<boolean> => {
    let jsonResult: JsonImportResult | undefined;
    if (isJson) {
      jsonResult = await importData(content, mode);
      // Text can start with "[" too (a Markdown list), so only "not JSON" goes on to the text formats.
      if (jsonResult.success || jsonResult.error !== 'not-json') {
        const { text, type } = describeJsonImport(jsonResult, mode);
        setSkippedImport([]);
        showMessage(text, type, undoOption(jsonResult.undo, 'Import undone', loadData));
        loadData();
        return jsonResult.success;
      }
    }
    const res = await importOneTabOrPlainText(content, mode);
    if (!res.success) {
      showMessage(jsonResult ? describeJsonImport(jsonResult, mode).text : 'No valid URLs found to import. Nothing was changed.', 'error');
      return false;
    }
    const verb = mode === 'merge' ? 'Merged' : 'Replaced';
    const fmt = res.format ? ` from ${IMPORT_FORMAT_LABELS[res.format] ?? 'text'}` : '';
    const summary = `Imported ${countLabel(res.importedTabsCount, 'tab')} in ${countLabel(res.importedGroupsCount, 'collection')}${fmt} (${verb})`;
    setSkippedImport(res.skipped);
    showMessage(res.skipped.length > 0 ? `${summary}. ${skippedLinesLabel(res.skipped.length)} not imported.` : summary, 'success', {
      ...undoOption(res.undo, 'Import undone', loadData),
      ...(res.skipped.length > 0 ? { action: { label: 'Show', onClick: () => setSkippedImportOpen(true) } } : {}),
    });
    loadData();
    return true;
  };

  /** Replace imports wipe the library, so they always ask first. */
  const requestImport = async (source: 'file' | 'text', content: string, isJson: boolean, label: string) => {
    if (importMode === 'replace') {
      setPendingReplaceImport({ source, content, isJson, label });
      return false;
    }
    return runImport(content, isJson, 'merge');
  };

  const handleConfirmReplaceImport = async () => {
    const pending = pendingReplaceImport;
    setPendingReplaceImport(null);
    if (!pending) return;
    const ok = await runImport(pending.content, pending.isJson, 'replace');
    if (ok && pending.source === 'text') setImportText('');
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isJson = file.name.toLowerCase().endsWith('.json');
    const reader = new FileReader();
    reader.onload = async (event) => {
      const content = (event.target?.result as string) || '';
      await requestImport('file', content, isJson, file.name);
      if (fileInputRef.current) fileInputRef.current.value = '';
    };
    reader.onerror = () => {
      showMessage('Could not read the selected file', 'error');
      if (fileInputRef.current) fileInputRef.current.value = '';
    };
    reader.readAsText(file);
  };

  const handleImportPastedText = async () => {
    const text = importText.trim();
    if (!text) return;
    setIsImportingText(true);
    try {
      const looksLikeJson = text.startsWith('{') || text.startsWith('[');
      const ok = await requestImport('text', importText, looksLikeJson, 'pasted text');
      if (ok) setImportText('');
    } finally {
      setIsImportingText(false);
    }
  };

  const deferredSearch = useDeferredValue(search);

  const currentTabGroups = useMemo(() => {
    return activeTab === 'dashboard' ? allDashboardGroups : activeTab === 'archive' ? archivedGroups : [];
  }, [activeTab, allDashboardGroups, archivedGroups]);

  const colorTagCounts = useMemo(() => countGroupsByColor(currentTabGroups), [currentTabGroups]);

  // ---------------------------------------------------------------------------
  // Search by meaning
  // ---------------------------------------------------------------------------
  // When on, every saved tab (active and archived) is analysed once (stored
  // embeddings are reused) into an in-memory index; each query is embedded
  // and compared with it. Word matches are always shown too.

  const meaningSearchOn = !!userPreferences.searchByMeaning;
  const [meaningIndex, setMeaningIndex] = useState<{ signature: string; index: MeaningIndex } | null>(null);
  const [meaningState, setMeaningState] = useState<MeaningSearchState>({ kind: 'idle' });
  const [meaningScores, setMeaningScores] = useState<{ query: string; scores: Map<string, number> } | null>(null);
  const [meaningConsentOpen, setMeaningConsentOpen] = useState(false);
  /** Bumped to abandon a preparation in progress. */
  const meaningRun = useRef(0);
  /** Set when the user agreed to download the model for search by meaning. */
  const meaningConsented = useRef(false);
  const promptCache = useRef(new WeakMap<Tab, string>());
  const promptOf = useCallback((tab: Tab) => {
    let prompt = promptCache.current.get(tab);
    if (prompt === undefined) {
      prompt = normalizeTab(tab).semanticPrompt;
      promptCache.current.set(tab, prompt);
    }
    return prompt;
  }, []);

  const librarySignature = useMemo(
    () => (meaningSearchOn ? computeTabsFingerprint([...allDashboardGroups, ...archivedGroups].flatMap((g) => g.tabs)) : ''),
    [meaningSearchOn, allDashboardGroups, archivedGroups]
  );

  const setSearchByMeaning = async (on: boolean) => {
    try {
      setUserPreferencesState(await setUserPreferences({ searchByMeaning: on }));
    } catch (err) {
      console.error('Error saving preference:', err);
      showMessage('Failed to save setting', 'error');
    }
    if (!on) {
      // Preparing: stop the download or the analysis too, not just the display.
      if (meaningState.kind !== 'idle' && meaningState.kind !== 'error') void getEmbeddingProvider().terminate();
      meaningRun.current++;
      setMeaningIndex(null);
      setMeaningScores(null);
      setMeaningState({ kind: 'idle' });
    }
  };

  const handleToggleMeaningSearch = async () => {
    if (meaningSearchOn) {
      await setSearchByMeaning(false);
      return;
    }
    // The model is downloaded only after the user agrees.
    const cached = await checkBrowserModelCache().catch(() => false);
    setAiModelCached(cached);
    if (cached) await setSearchByMeaning(true);
    else setMeaningConsentOpen(true);
  };

  const buildMeaningIndex = async (signature: string) => {
    const run = ++meaningRun.current;
    setAiBusy(true);
    try {
      const tabs = [...allDashboardGroups, ...archivedGroups].flatMap((g) => g.tabs);
      const prompts = tabs.map(promptOf);
      const { embeddings } = await resolveEmbeddings(prompts, async (missing, { done, total }) => {
        const provider = getEmbeddingProvider();
        if (provider.getState() !== 'ready') {
          const downloading = !(await provider.isModelCached());
          if (downloading && !meaningConsented.current) {
            throw new Error('the AI model is no longer on this device. Turn search by meaning off and on to download it again.');
          }
          setMeaningState({ kind: 'loading' });
          try {
            await provider.initialize((p) => {
              if (downloading && meaningRun.current === run && (p.status === 'progress' || p.status === 'download')) {
                setMeaningState({ kind: 'downloading', percent: p.progress });
              }
            });
          } catch (err) {
            throw modelLoadError(err, downloading);
          }
        }
        if (meaningRun.current !== run) throw new EmbeddingCancelledError();
        setAiModelCached(true);
        setMeaningState({ kind: 'indexing', done, total });
        return provider.generateEmbeddings(missing, (p) => {
          if (meaningRun.current === run && p.loaded !== undefined) {
            setMeaningState({ kind: 'indexing', done: done + p.loaded, total });
          }
        });
      });
      if (meaningRun.current !== run) return;
      const index = new MeaningIndex(tabs.map((t, i) => ({ key: prompts[i], text: t.title || '', embedding: embeddings[i] })));
      setMeaningIndex({ signature, index });
      setMeaningState({ kind: 'idle' });
    } catch (err: any) {
      if (meaningRun.current !== run) return;
      console.warn('[TwoTab AI] Search by meaning could not be prepared:', err);
      setMeaningState({ kind: 'error', message: err?.message || 'unknown error' });
    } finally {
      setAiBusy(false);
    }
  };

  // Prepare (or refresh) the index when turned on and when the library changes.
  useEffect(() => {
    if (!meaningSearchOn || aiBusy || meaningState.kind === 'error') return;
    if (meaningIndex?.signature === librarySignature) return;
    const timer = setTimeout(() => void buildMeaningIndex(librarySignature), 400);
    return () => clearTimeout(timer);
  }, [meaningSearchOn, aiBusy, librarySignature, meaningIndex, meaningState.kind]);

  // Score the query.
  useEffect(() => {
    const query = deferredSearch.trim();
    if (!meaningSearchOn || !meaningIndex || query.length < 2) {
      setMeaningScores(null);
      return;
    }
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const provider = getEmbeddingProvider();
        if (!(await provider.isModelCached())) throw new Error('the AI model is no longer on this device');
        await provider.initialize();
        const [vector] = await provider.generateEmbeddings([meaningQueryPrompt(query)]);
        if (!stale) setMeaningScores({ query: deferredSearch, scores: meaningIndex.index.search(vector, query) });
      } catch (err) {
        if (stale) return;
        console.warn('[TwoTab AI] Search by meaning failed:', err);
        setMeaningScores(null);
      }
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [meaningSearchOn, meaningIndex, deferredSearch]);

  const meaningScore = useMemo(() => {
    if (!meaningScores || meaningScores.query !== deferredSearch) return undefined;
    const scores = meaningScores.scores;
    return (tab: Tab) => scores.get(promptOf(tab));
  }, [meaningScores, deferredSearch, promptOf]);

  const filteredAndSortedGroups = useMemo(() => {
    return filterAndSortTabGroups(currentTabGroups, selectedColorFilters, deferredSearch, sortOption, meaningScore);
  }, [currentTabGroups, selectedColorFilters, deferredSearch, sortOption, meaningScore]);

  /** How much a search found here, and in the other list (Archive or dashboard). */
  const searchSummary = useMemo(() => {
    if (deferredSearch.trim() === '') return null;
    const tabsIn = (list: TabGroup[]) => list.reduce((n, g) => n + g.tabs.length, 0);
    const other = activeTab === 'dashboard' ? archivedGroups : allDashboardGroups;
    return {
      tabs: tabsIn(filteredAndSortedGroups),
      collections: filteredAndSortedGroups.length,
      elsewhere: tabsIn(filterAndSortTabGroups(other, selectedColorFilters, deferredSearch, sortOption, meaningScore)),
    };
  }, [activeTab, filteredAndSortedGroups, archivedGroups, allDashboardGroups, selectedColorFilters, deferredSearch, sortOption, meaningScore]);

  const isFiltered = deferredSearch.trim() !== '' || selectedColorFilters.size > 0;
  const restoreAllLabel = isFiltered ? `Restore ${filteredAndSortedGroups.length.toLocaleString()} Shown` : 'Restore All';

  const filteredRecentlyClosed = useMemo(() => {
    if (!deferredSearch) return recentlyClosed;
    const matches = createMatcher(deferredSearch);
    return recentlyClosed.filter((item) => matches(item.title, item.url));
  }, [recentlyClosed, deferredSearch]);

  const totalSavedTabs = useMemo(() => {
    return allDashboardGroups.reduce((acc, g) => acc + (g.tabs?.length || 0), 0);
  }, [allDashboardGroups]);

  // A fact rather than a guess: memory saved can't be known for tabs that would
  // have been closed long ago anyway.
  const savedThisWeek = useMemo(() => {
    const since = Date.now() - WEEK_MS;
    return allDashboardGroups
      .filter((g) => Date.parse(g.date) >= since)
      .reduce((n, g) => n + g.tabs.length, 0);
  }, [allDashboardGroups]);

  const navItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'archive', label: 'Archive', icon: Archive },
    { id: 'closed', label: 'Recently Closed', icon: History },
    { id: 'tools', label: 'Tools', icon: Wrench },
  ] as const;

  const prefItems = [
    { id: 'settings', label: 'Settings', icon: Settings },
    { id: 'help', label: 'Help', icon: HelpCircle },
  ] as const;

  const getHeaderContext = () => {
    switch (activeTab) {
      case 'dashboard':
        return {
          title: 'Dashboard',
          icon: LayoutDashboard,
          badge: null,
          badgeVariant: 'outline' as const,
        };
      case 'archive':
        return {
          title: 'Archive',
          icon: Archive,
          badge: null,
          badgeVariant: 'outline' as const,
        };
      case 'closed':
        return {
          title: 'Recently Closed',
          icon: History,
          badge: null,
          badgeVariant: 'outline' as const,
        };
      case 'tools':
        return {
          title: 'Tools',
          icon: Wrench,
          badge: null,
          badgeVariant: 'outline' as const,
        };
      case 'settings':
        return {
          title: 'Settings',
          icon: Settings,
          badge: null,
          badgeVariant: 'outline' as const,
        };
      case 'help':
        return {
          title: 'Help',
          icon: HelpCircle,
          badge: null,
          badgeVariant: 'outline' as const,
        };
      default:
        return {
          title: activeTab,
          icon: LayoutDashboard,
          badge: null,
          badgeVariant: 'outline' as const,
        };
    }
  };

  return (
    <div className="flex h-screen overflow-hidden bg-background font-sans relative text-foreground p-3 gap-3">
      {/* Atmospheric Studio Lighting Halo */}
      {userPreferences.ambientGlow !== 'none' && (
        <div 
          className="fixed inset-0 pointer-events-none z-0 transition-opacity duration-300"
          style={{
            background: userPreferences.ambientGlow === 'vibrant'
              ? 'radial-gradient(circle 1000px at 50% -100px, hsl(var(--primary) / 0.10), transparent 70%), radial-gradient(circle 800px at 85% 95%, hsl(var(--primary) / 0.05), transparent 60%)'
              : 'radial-gradient(circle 900px at 50% -100px, hsl(var(--primary) / 0.05), transparent 75%), radial-gradient(circle 700px at 85% 95%, hsl(var(--primary) / 0.025), transparent 65%)',
          }}
        />
      )}

      {/* Tactile Matte Micro-Grain (Hardware-Cached Seamless GPU Tile covering entire window) */}
      {userPreferences.enableFilmGrain !== false && (
        <div className="bg-noise-grain" aria-hidden="true" />
      )}

      {/* Delete Confirmation Alert Dialog */}
      <AlertDialog open={!!deleteConfirm} onOpenChange={(open) => !open && setDeleteConfirm(null)}>
        <AlertDialogContent className="border-border bg-card shadow-apple-popover max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-foreground flex items-center gap-2 text-base font-semibold">
              <Trash2 className="w-4 h-4 text-destructive" />
              Confirm Deletion
            </AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground pt-1.5 text-sm leading-relaxed">
              {deleteConfirm && (
                <>Delete <strong className="text-foreground font-medium">"{deleteConfirm.title}"</strong> and its {tabCountLabel(fullTabCount(deleteConfirm.id), fullTabCount(deleteConfirm.id))}, saved {getRelativeTime(findStoredGroup(deleteConfirm.id)?.date ?? '')}? You can undo this for a few seconds.</>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-0 pt-4">
            <AlertDialogCancel onClick={() => setDeleteConfirm(null)} className="btn-spring h-8 text-xs font-medium border-border text-foreground hover:bg-muted">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmDelete} className="btn-spring h-8 text-xs bg-destructive text-destructive-foreground hover:bg-destructive/90 font-medium shadow-sm">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <RestoreConfirmDialog
        groups={restoreConfirm?.groups ?? null}
        filtered={restoreConfirm?.filtered}
        prefs={userPreferences}
        onCancel={() => setRestoreConfirm(null)}
        onConfirm={() => {
          const { groups: chosen } = restoreConfirm!;
          setRestoreConfirm(null);
          void restoreCollections(chosen);
        }}
      />

      {/* Replace Import Confirmation */}
      <AlertDialog open={!!pendingReplaceImport} onOpenChange={(open) => !open && setPendingReplaceImport(null)}>
        <AlertDialogContent className="border-border bg-card shadow-apple-popover max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-foreground flex items-center gap-2 text-base font-semibold">
              <ShieldAlert className="w-4 h-4 text-destructive" />
              Replace your whole library?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground pt-1.5 text-sm leading-relaxed">
              Importing <strong className="text-foreground font-medium">{pendingReplaceImport?.label}</strong> in Replace mode removes all{' '}
              {allDashboardGroups.length} active and {archivedGroups.length} archived {allDashboardGroups.length + archivedGroups.length === 1 ? 'group' : 'groups'} and keeps only what is imported.
              A snapshot of your current library is saved first, so you can go back to it from Settings → Backups.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-0 pt-4">
            <AlertDialogCancel className="btn-spring h-8 text-xs font-medium border-border text-foreground hover:bg-muted">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmReplaceImport} className="btn-spring h-8 text-xs bg-destructive text-destructive-foreground hover:bg-destructive/90 font-medium shadow-sm">
              Replace Library
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Lines the last text import left out */}
      <Dialog open={skippedImportOpen} onOpenChange={setSkippedImportOpen}>
        <DialogContent className="border-border bg-card shadow-apple-popover max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-foreground text-base font-semibold">Lines not imported</DialogTitle>
            <DialogDescription className="text-muted-foreground text-sm leading-relaxed">
              {skippedLinesLabel(skippedImport.length)} left out because no web address was found. Check them before you delete the original list.
            </DialogDescription>
          </DialogHeader>
          <ul
            tabIndex={0}
            aria-label="Lines not imported"
            className="max-h-64 overflow-y-auto custom-scrollbar rounded-lg border border-border bg-muted/30 p-2 space-y-1 text-xs font-mono text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {skippedImport.slice(0, 500).map((line, i) => (
              <li key={i} dir="auto" className="break-all">{line}</li>
            ))}
            {skippedImport.length > 500 && <li className="text-muted-foreground">…and {skippedImport.length - 500} more. Copy the list to see all of them.</li>}
          </ul>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="btn-spring text-xs"
              onClick={async () => {
                const ok = await copyToClipboardSafe(skippedImport.join('\n'));
                showMessage(ok ? 'Copied the lines' : 'Could not copy the lines', ok ? 'success' : 'error');
                if (ok) setSkippedImportOpen(false);
              }}
            >
              <Copy className="w-3.5 h-3.5 mr-1.5" /> Copy Lines
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Clear Recently Closed Confirmation */}
      <AlertDialog open={clearHistoryConfirm} onOpenChange={setClearHistoryConfirm}>
        <AlertDialogContent className="border-border bg-card shadow-apple-popover max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-foreground flex items-center gap-2 text-base font-semibold">
              <Trash2 className="w-4 h-4 text-destructive" />
              Clear Recently Closed history?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground pt-1.5 text-sm leading-relaxed">
              This removes {recentlyClosed.length} {recentlyClosed.length === 1 ? 'entry' : 'entries'} from the history. Your saved collections are not affected. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-0 pt-4">
            <AlertDialogCancel className="btn-spring h-8 text-xs font-medium border-border text-foreground hover:bg-muted">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction onClick={handleClearClosedItems} className="btn-spring h-8 text-xs bg-destructive text-destructive-foreground hover:bg-destructive/90 font-medium shadow-sm">
              Clear History
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Intelligent Grouping Modals */}
      <GroupingScopeDialog
        open={aiScopeOpen}
        onOpenChange={setAiScopeOpen}
        groups={allDashboardGroups}
        onConfirm={(selected) => handleOpenIntelligentGrouping(selected)}
      />

      <ConsentDialog
        open={aiConsentOpen}
        onOpenChange={setAiConsentOpen}
        onConfirm={executeIntelligentGrouping}
      />
      <ProgressDialog
        open={aiProgressOpen}
        stage={aiProgressStage}
        downloadProgress={aiDownloadProgress}
        error={aiErrorMessage}
        onRetry={() => {
          setAiProgressOpen(false);
          aiRetryRef.current?.();
        }}
        onCancel={() => {
          aiCancelledRef.current = true;
          aiClusteringAbortRef.current?.abort();
          getEmbeddingProvider().terminate();
          setAiProgressOpen(false);
          setAiProgressStage('idle');
        }}
      />
      <ConsentDialog
        open={meaningConsentOpen}
        onOpenChange={setMeaningConsentOpen}
        onConfirm={() => {
          setMeaningConsentOpen(false);
          meaningConsented.current = true;
          void setSearchByMeaning(true);
        }}
        title="Enable search by meaning"
        description="Search also finds tabs related to what you type, even when they use other words, with an on-device model. A one-time download is required."
      />

      <SortTabsDialog
        open={sortDialogOpen}
        onOpenChange={(open) => {
          setSortDialogOpen(open);
          // Nothing fitted: there is nothing left to offer for these saves.
          if (!open && sortProposal && sortProposal.moves.length === 0) void markAllSorted();
        }}
        proposal={sortProposal}
        groups={allDashboardGroups}
        onApply={handleApplySort}
      />

      <GroupingPreviewDialog
        open={aiPreviewOpen}
        onOpenChange={setAiPreviewOpen}
        clusters={aiProposalClusters}
        ungroupedTabs={aiProposalUngrouped}
        suggestions={aiProposalSuggestions}
        items={aiProposalItems}
        cachedTimestamp={aiCachedScanTimestamp}
        onRescan={() => {
          setAiPreviewOpen(false);
          handleOpenIntelligentGrouping(aiTargetGroups, true);
        }}
        onApply={handleApplySemanticGrouping}
        onCancel={() => setAiPreviewOpen(false)}
      />

      {/* Tab Group Inspector Modal */}
      <TabGroupInspectorModal
        isOpen={!!inspectedGroup}
        onClose={() => {
          setInspectedGroup(null);
          setSourceRect(null);
        }}
        group={inspectedGroup}
        sourceRect={sourceRect}
        onGroupUpdated={loadData}
        onDeleteGroup={deleteCollection}
        onArchiveGroup={inspectedGroupIsArchived ? undefined : handleArchiveGroup}
        onUnarchiveGroup={inspectedGroupIsArchived ? handleUnarchiveGroup : undefined}
        isArchived={inspectedGroupIsArchived}
        userPreferences={userPreferences}
        faviconStyle={userPreferences.faviconStyle}
      />

      {/* Sidebar (Floating Glass Pane) - Compact Icon Rail / Expanded Sidebar */}
      <aside
        className={`h-full rounded-2xl glass-macos-sidebar transition-sidebar z-20 shrink-0 relative overflow-hidden select-none p-3.5 ${
          isSidebarCollapsed ? 'w-[68px]' : 'w-64'
        }`}
        aria-label="Sidebar navigation"
        data-collapsed={isSidebarCollapsed}
      >
        {/* Subtle Ambient Glow (only in expanded state to preserve 120 FPS performance) */}
        {!isSidebarCollapsed && (
          <div 
            className="absolute -top-10 -left-10 w-60 h-60 pointer-events-none rounded-full blur-3xl opacity-40 dark:opacity-30" 
            style={{ background: 'hsl(var(--primary) / 0.15)' }} 
          />
        )}
        
        <div className="w-full h-full flex flex-col justify-between relative z-10">
          {/* Top: Logo & Navigation */}
          <div className="flex flex-col">
            {isSidebarCollapsed ? (
              <div className="flex flex-col items-center mb-6 pt-0.5">
                <button
                  type="button"
                  data-testid="sidebar-header-collapse"
                  onClick={handleToggleSidebar}
                  className="btn-spring p-1 rounded-xl hover:bg-muted/60 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 group"
                  title={`Expand sidebar (${shortcutLabel('B')})`}
                  aria-label="Expand sidebar"
                >
                  <img 
                    src="/icons/logo.png" 
                    alt="TwoTab" 
                    className="w-7 h-7 object-contain shrink-0 drop-shadow-sm group-hover:scale-105 transition-transform"
                  />
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between mb-8 px-1">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img 
                    src="/icons/logo.png" 
                    alt="TwoTab" 
                    className="w-7 h-7 object-contain shrink-0 drop-shadow-sm"
                  />
                  <span className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-primary to-primary/80 tracking-tight truncate">
                    TwoTab
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  data-testid="sidebar-header-collapse"
                  onClick={handleToggleSidebar}
                  className="btn-spring h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-muted/60 rounded-md transition-colors shrink-0"
                  title={`Collapse sidebar (${shortcutLabel('B')})`}
                  aria-label="Collapse sidebar"
                >
                  <PanelLeftClose className="w-4 h-4" />
                </Button>
              </div>
            )}
          
            <nav className="space-y-1" aria-label="Main Navigation">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setActiveTab(item.id)}
                    title={item.label}
                    aria-label={item.label}
                    aria-current={isActive ? 'page' : undefined}
                    className={`btn-spring ${
                      isSidebarCollapsed
                        ? 'w-10 h-10 mx-auto justify-center'
                        : 'w-full px-3.5 gap-3'
                    } flex items-center h-10 rounded-lg text-xs font-medium transition-colors ${
                      isActive 
                        ? 'bg-primary/12 text-primary font-semibold border border-primary/25 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.5),0_1px_2px_rgba(0,0,0,0.03)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.1),0_1px_2px_rgba(0,0,0,0.2)]' 
                        : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-primary' : 'text-muted-foreground'}`} />
                    {!isSidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </button>
                );
              })}

              {isSidebarCollapsed ? (
                <div className="my-2.5 mx-auto w-6 h-[1px] bg-border/60" />
              ) : (
                <div className="pt-5 pb-1.5 px-3.5">
                  <p className="text-2xs font-bold uppercase tracking-wider text-muted-foreground">Preferences</p>
                </div>
              )}

              {prefItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setActiveTab(item.id)}
                    title={item.label}
                    aria-label={item.label}
                    aria-current={isActive ? 'page' : undefined}
                    className={`btn-spring ${
                      isSidebarCollapsed
                        ? 'w-10 h-10 mx-auto justify-center'
                        : 'w-full px-3.5 gap-3'
                    } flex items-center h-10 rounded-lg text-xs font-medium transition-colors ${
                      isActive 
                        ? 'bg-primary/12 text-primary font-semibold border border-primary/25 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.5),0_1px_2px_rgba(0,0,0,0.03)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.1),0_1px_2px_rgba(0,0,0,0.2)]' 
                        : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-primary' : 'text-muted-foreground'}`} />
                    {!isSidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Bottom Pinned: Workspace Stats & GitHub Repository Card */}
          {isSidebarCollapsed ? (
            <div className="pt-4 flex flex-col items-center gap-2">
              {/* Collapsed Mini Workspace Stats Badge */}
              <div 
                className="w-10 h-10 rounded-lg border border-border/70 bg-muted/30 dark:bg-muted/20 flex flex-col items-center justify-center cursor-default text-muted-foreground shadow-2xs hover:border-primary/40 transition-colors"
                title={`Workspace Stats: ${totalSavedTabs} saved tabs, ${savedThisWeek} saved this week, ${allDashboardGroups.length} collections, ${archivedGroups.length} archived`}
                aria-label={`Workspace Stats: ${totalSavedTabs} saved tabs`}
              >
                <span className="text-2xs font-bold text-foreground leading-none">{totalSavedTabs}</span>
                <span className="text-2xs text-muted-foreground font-semibold uppercase leading-none mt-0.5">tabs</span>
              </div>

              {/* Collapsed GitHub Icon Button */}
              <a
                href="https://github.com/nickravesh/TwoTab"
                target="_blank"
                rel="noreferrer noopener"
                className="w-10 h-10 rounded-lg border border-border/70 bg-muted/30 dark:bg-muted/20 hover:bg-card/90 dark:hover:bg-card/60 flex items-center justify-center text-muted-foreground hover:text-foreground hover:border-primary/40 shadow-2xs transition-colors"
                title={`TwoTab ${getAppVersion()} - Open Source on GitHub`}
                aria-label="View TwoTab source code on GitHub"
              >
                <svg className="w-4 h-4 fill-current text-foreground" viewBox="0 0 24 24">
                  <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
                </svg>
              </a>
            </div>
          ) : (
            <div className="pt-6 space-y-2.5">
              {/* Workspace Stats Card */}
              <div className="p-2.5 rounded-xl border border-border/70 bg-muted/30 dark:bg-muted/20 backdrop-blur-xs shadow-xs">
                <div className="flex items-center justify-between mb-2 px-0.5">
                  <span className="text-2xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-primary ring-2 ring-primary/25 inline-block shrink-0" />
                    Workspace Stats
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {/* Stat 1: Saved Tabs */}
                  <div className="bg-card/90 dark:bg-card/60 border border-border/70 rounded-lg p-2 flex flex-col shadow-[inset_0_1px_0_0_rgba(255,255,255,0.6)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-foreground">{totalSavedTabs}</span>
                      <Bookmark className="w-3 h-3 text-primary/80" />
                    </div>
                    <span className="text-2xs text-muted-foreground font-medium mt-0.5">Saved Tabs</span>
                  </div>

                  {/* Stat 2: Saved This Week */}
                  <div title={SAVED_THIS_WEEK_NOTE} className="bg-card/90 dark:bg-card/60 border border-border/70 rounded-lg p-2 flex flex-col shadow-[inset_0_1px_0_0_rgba(255,255,255,0.6)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-foreground">{savedThisWeek}</span>
                      <CalendarDays className="w-3 h-3 text-primary/80" />
                    </div>
                    <span className="text-2xs text-muted-foreground font-medium mt-0.5">This Week</span>
                  </div>

                  {/* Stat 3: Active Groups */}
                  <div className="bg-card/90 dark:bg-card/60 border border-border/70 rounded-lg p-2 flex flex-col shadow-[inset_0_1px_0_0_rgba(255,255,255,0.6)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-foreground">{allDashboardGroups.length}</span>
                      <Folder className="w-3 h-3 text-primary/80" />
                    </div>
                    <span className="text-2xs text-muted-foreground font-medium mt-0.5">Collections</span>
                  </div>

                  {/* Stat 4: Archived Groups */}
                  <div className="bg-card/90 dark:bg-card/60 border border-border/70 rounded-lg p-2 flex flex-col shadow-[inset_0_1px_0_0_rgba(255,255,255,0.6)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-foreground">{archivedGroups.length}</span>
                      <Archive className="w-3 h-3 text-primary/80" />
                    </div>
                    <span className="text-2xs text-muted-foreground font-medium mt-0.5">Archived</span>
                  </div>
                </div>
              </div>

              {/* GitHub Repository Card */}
              <a
                href="https://github.com/nickravesh/TwoTab"
                target="_blank"
                rel="noreferrer noopener"
                className="block p-3 rounded-xl border border-border/70 bg-muted/30 dark:bg-muted/20 hover:bg-card/90 dark:hover:bg-card/60 hover:border-primary/40 shadow-xs hover:shadow-sm transition-all group"
                title="View TwoTab source code on GitHub"
              >
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center gap-1.5 text-foreground font-semibold text-xs">
                    <svg className="w-3.5 h-3.5 fill-current text-foreground shrink-0" viewBox="0 0 24 24">
                      <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
                    </svg>
                    <span>TwoTab</span>
                  </div>
                  <Badge variant="outline" className="text-2xs font-medium px-1.5 py-0 h-4 border-border/80 bg-background/80 text-muted-foreground shadow-2xs">
                    {getAppVersion()}
                  </Badge>
                </div>
                <div className="flex items-center justify-between text-2xs text-muted-foreground group-hover:text-foreground transition-colors">
                  <span>Open Source on GitHub</span>
                  <ExternalLink className="w-3 h-3 text-muted-foreground group-hover:text-primary transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </div>
              </a>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Deck (Floating Glass Pane) */}
      <div className="flex-1 min-w-0 h-full rounded-2xl glass-macos-deck flex flex-col z-10 relative overflow-hidden animate-dashboard-in">
        {/* Header with macOS Chrome Tone & Optical Ledge Shadow */}
        <header ref={headerRef} className={`h-14 glass-macos-header flex items-center justify-between gap-3 ${tightToolbar ? 'px-3' : 'px-5'} shrink-0 z-20 transition-colors`}>
          {/* Title & Context Badge (Left) */}
          {(() => {
            const ctx = getHeaderContext();
            const Icon = ctx.icon;
            return (
              <div className="flex items-center gap-2.5 min-w-0">
                {isSidebarCollapsed && (
                  <Button
                    variant="ghost"
                    size="icon"
                    data-testid="toolbar-sidebar-toggle"
                    onClick={handleToggleSidebar}
                    className="btn-spring h-8 w-8 rounded-lg border border-primary/30 bg-primary/10 dark:bg-primary/15 hover:bg-primary/20 text-primary shadow-[inset_0_1px_0_0_rgba(255,255,255,0.7),0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.2)] shrink-0 transition-colors animate-in fade-in zoom-in-95 duration-150"
                    title={`Expand sidebar (${shortcutLabel('B')})`}
                    aria-label="Expand sidebar menu"
                  >
                    <PanelLeft className="w-4 h-4 text-primary" />
                  </Button>
                )}
                {/* In a tight header the sidebar toggle already sits here, so the
                    page icon gives its room to the title. */}
                {!(isSidebarCollapsed && tightToolbar) && (
                  <div className="w-8 h-8 rounded-lg bg-background/80 dark:bg-background/60 border border-border/80 flex items-center justify-center text-primary shadow-2xs shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                )}
                <div className="flex items-center gap-2.5 min-w-0">
                  <h2 className={minimalToolbar ? 'sr-only' : 'text-base font-bold tracking-tight text-foreground truncate'} title={ctx.title}>{ctx.title}</h2>
                  {ctx.badge && !compactToolbar && (
                    <Badge
                      variant={ctx.badgeVariant}
                      className="hidden sm:inline-flex text-2xs font-medium px-2 py-0.5 h-5 bg-background/80 dark:bg-background/60 border-border/80 text-muted-foreground shadow-2xs"
                    >
                      {ctx.badge}
                    </Badge>
                  )}
                </div>
              </div>
            );
          })()}
          
          {/* Action Cluster (Right) */}
          <div className={`flex items-center shrink-0 ${tightToolbar ? 'gap-1.5' : 'gap-2'}`}>
            {/* 1. Search input */}
            {(activeTab === 'dashboard' || activeTab === 'archive' || activeTab === 'closed') && (
              <div className={`relative max-w-xs group ${tightToolbar ? 'w-44' : 'w-56 sm:w-60'}`}>
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground transition-colors group-focus-within:text-primary pointer-events-none" />
                <Input 
                  ref={searchInputRef}
                  data-focus-fallback=""
                  placeholder={activeTab === 'closed' ? "Search closed tabs..." : meaningSearchOn ? "Search by words or meaning..." : "Search saved tabs..."} 
                  aria-label={activeTab === 'closed' ? 'Search closed tabs' : 'Search saved tabs'}
                  className={`pl-9 ${activeTab === 'closed' ? 'pr-11' : 'pr-16'} bg-background/90 dark:bg-background/80 border-border/80 text-foreground placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-primary focus:border-primary h-9 text-xs shadow-[inset_0_1px_2px_rgba(0,0,0,0.04)] dark:shadow-[inset_0_1px_2px_rgba(0,0,0,0.35)] rounded-lg transition-all`}
                  value={search} 
                  onChange={e => setSearch(e.target.value)} 
                  onKeyDown={e => e.key === 'Escape' && setSearch('')}
                />
                <div className="absolute right-1.5 top-1.5 flex items-center gap-0.5">
                  {activeTab !== 'closed' && (
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-pressed={meaningSearchOn}
                      aria-label="Search by meaning"
                      title={meaningSearchOn ? 'Search by meaning is on: related tabs are found too' : 'Search by meaning: also find related tabs that use other words'}
                      className={`h-6 w-6 ${meaningSearchOn ? 'text-primary bg-primary/10 hover:bg-primary/20' : 'text-muted-foreground hover:text-foreground'}`}
                      onClick={handleToggleMeaningSearch}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                    </Button>
                  )}
                  {search ? (
                    <Button 
                      size="icon" 
                      variant="ghost" 
                      aria-label="Clear search"
                      className="h-6 w-6 text-muted-foreground hover:text-foreground" 
                      onClick={() => setSearch('')}
                    >
                      <X className="w-3.5 h-3.5" />
                    </Button>
                  ) : (
                    <kbd className="text-2xs text-muted-foreground bg-muted/60 dark:bg-muted/40 border border-border/40 px-1 py-0.2 rounded font-mono pointer-events-none hidden md:inline-block mr-1">
                      {shortcutLabel('K')}
                    </kbd>
                  )}
                </div>
              </div>
            )}

            {/* 2. Color Tag Filter Dropdown */}
            {(activeTab === 'dashboard' || activeTab === 'archive') && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className={`btn-spring h-9 px-2.5 gap-1.5 text-xs font-medium border shadow-[inset_0_1px_0_0_rgba(255,255,255,0.7),0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.3)] rounded-lg transition-all cursor-pointer ${
                      selectedColorFilters.size > 0
                        ? 'bg-primary/10 border-primary/50 text-primary hover:bg-primary/20'
                        : 'bg-card dark:bg-card/90 border-border/80 text-muted-foreground hover:text-foreground hover:bg-muted/70'
                    }`}
                    title="Filter by color tag"
                    aria-label="Filter by color tag"
                  >
                    <Tag className="w-3.5 h-3.5" />
                    {!denseToolbar && <span>Color</span>}
                    {selectedColorFilters.size > 0 && (
                      <span className="w-4 h-4 rounded-full bg-primary text-primary-foreground text-2xs flex items-center justify-center font-bold">
                        {selectedColorFilters.size}
                      </span>
                    )}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 p-1.5 bg-popover border-border shadow-apple-popover rounded-xl text-popover-foreground">
                  <DropdownMenuLabel className="px-2 py-1.5 text-xs font-semibold text-foreground">Filter by Tag</DropdownMenuLabel>
                  <Separator className="my-1 bg-border/60" />
                  <div className="space-y-0.5 max-h-56 overflow-y-auto custom-scrollbar p-0.5">
                    {COLOR_FILTER_ITEMS.map((item) => {
                      const count = colorTagCounts.get(item.id) || 0;
                      const isSelected = selectedColorFilters.has(item.id);
                      return (
                        <DropdownMenuCheckboxItem
                          key={item.id}
                          checked={isSelected}
                          // Keep the menu open: several tags can be combined.
                          onSelect={(e) => e.preventDefault()}
                          onCheckedChange={(checked) =>
                            setSelectedColorFilters((prev) => {
                              const next = new Set(prev);
                              if (checked) next.add(item.id);
                              else next.delete(item.id);
                              return next;
                            })
                          }
                          aria-label={`${item.label}, ${countLabel(count, 'collection')}`}
                          className={`justify-between rounded-lg text-xs cursor-pointer ${isSelected ? 'text-primary font-medium' : 'text-foreground'} ${count === 0 && !isSelected ? 'text-muted-foreground' : ''}`}
                        >
                          <span className="flex items-center gap-2">
                            <span
                              className="w-3.5 h-3.5 rounded-full border shrink-0"
                              style={{ backgroundColor: item.colorStyle, borderColor: item.borderStyle }}
                            />
                            {item.label}
                          </span>
                          <span className="text-2xs text-muted-foreground">({count})</span>
                        </DropdownMenuCheckboxItem>
                      );
                    })}
                  </div>
                  {selectedColorFilters.size > 0 && (
                    <>
                      <Separator className="my-1 bg-border/60" />
                      <DropdownMenuItem
                        onSelect={(e) => {
                          e.preventDefault();
                          setSelectedColorFilters(new Set());
                        }}
                        className="rounded-lg text-xs font-medium text-primary cursor-pointer"
                      >
                        Clear all
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            {/* 3. Sort Options Dropdown */}
            {(activeTab === 'dashboard' || activeTab === 'archive') && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className={`btn-spring h-9 px-2.5 gap-1.5 text-xs font-medium border shadow-[inset_0_1px_0_0_rgba(255,255,255,0.7),0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.3)] rounded-lg transition-all cursor-pointer ${
                      sortOption !== 'date-desc'
                        ? 'bg-primary/10 border-primary/50 text-primary hover:bg-primary/20'
                        : 'bg-card dark:bg-card/90 border-border/80 text-muted-foreground hover:text-foreground hover:bg-muted/70'
                    }`}
                    title={`Sort: ${SORT_OPTIONS.find((s) => s.id === sortOption)?.label || 'Sort'}`}
                    aria-label={`Sort: ${SORT_OPTIONS.find((s) => s.id === sortOption)?.label || 'Sort'}`}
                  >
                    <ArrowUpDown className="w-3.5 h-3.5" />
                    {!denseToolbar && <span>{SORT_OPTIONS.find((s) => s.id === sortOption)?.label || 'Sort'}</span>}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 p-1.5 bg-popover border-border shadow-apple-popover rounded-xl text-popover-foreground">
                  <div className="px-2 py-1 text-xs font-semibold text-foreground">Sort Collections By</div>
                  <Separator className="my-1 bg-border/60" />
                  {SORT_OPTIONS.map((opt) => (
                    <DropdownMenuItem
                      key={opt.id}
                      onClick={() => setSortOption(opt.id)}
                      className={`cursor-pointer text-xs py-2 px-2.5 rounded-lg flex items-center justify-between group/sort hover:bg-muted focus:bg-muted ${
                        sortOption === opt.id ? 'bg-primary/10 text-primary font-semibold' : ''
                      }`}
                    >
                      <div className="flex flex-col text-left">
                        <span className={`font-medium ${sortOption === opt.id ? 'text-primary' : 'text-foreground group-hover/sort:text-primary group-focus/sort:text-primary transition-colors'}`}>
                          {opt.label}
                        </span>
                        <span className={`text-2xs font-normal transition-colors ${
                          sortOption === opt.id ? 'text-primary/80' : 'text-muted-foreground group-hover/sort:text-foreground/90 group-focus/sort:text-foreground/90'
                        }`}>
                          {opt.description}
                        </span>
                      </div>
                      {sortOption === opt.id && <Check className="w-3.5 h-3.5 text-primary shrink-0 ml-2" />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            {/* 4. Restore All, or only what the search and color filter show */}
            {activeTab === 'dashboard' && filteredAndSortedGroups.length > 0 && (
              <Button 
                variant="outline" 
                size="sm" 
                onClick={() =>
                  setRestoreConfirm({
                    groups: filteredAndSortedGroups.map((g) => findStoredGroup(g.id) ?? g),
                    filtered: isFiltered,
                  })
                }
                title={restoreAllLabel}
                aria-label={restoreAllLabel}
                className="btn-spring h-9 gap-1.5 text-xs text-muted-foreground hover:text-foreground border-border/80 bg-card hover:bg-muted/70 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.7),0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.3)] rounded-lg font-medium transition-all"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {!compactToolbar && <span>{restoreAllLabel}</span>}
              </Button>
            )}

            {/* 5. Intelligent Tab Grouping Action */}
            {activeTab === 'dashboard' && groups.length > 0 && (
              <Button 
                variant="outline" 
                size="sm" 
                onClick={() => openGroupingScope()} 
                // Not disabled: a click then says what it is waiting for.
                aria-disabled={aiBusy}
                aria-busy={aiBusy}
                className="btn-spring h-9 gap-1.5 text-xs text-primary hover:text-primary-foreground hover:bg-primary border-primary/40 bg-primary/5 hover:border-primary shadow-[inset_0_1px_0_0_rgba(255,255,255,0.6),0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.1),0_1px_2px_rgba(0,0,0,0.3)] rounded-lg font-medium transition-all"
                title="Group Intelligently: group related tabs by topic, on your device"
                aria-label="Group Intelligently"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {!compactToolbar && <span>Group Intelligently</span>}
              </Button>
            )}

            {/* 6. Visual Swatch Theme Toggle */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="btn-spring h-9 w-9 text-muted-foreground hover:text-foreground hover:bg-muted/70 border border-border/80 bg-card dark:bg-card/90 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.7),0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.3)] rounded-lg transition-all group"
                  title={`Theme: ${themeMode} (${resolvedTheme})`}
                >
                  <Palette className="w-4 h-4 text-primary group-hover:scale-110 transition-transform" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64 p-1.5 bg-popover border-border shadow-apple-popover rounded-xl text-popover-foreground">
                <DropdownMenuItem
                  onClick={(e) => setThemeMode('system', e)}
                  role="menuitemradio"
                  aria-checked={themeMode === 'system'}
                  className="cursor-pointer text-xs font-medium py-2 px-2.5 rounded-lg flex items-center justify-between hover:bg-muted focus:bg-muted"
                >
                  <div className="flex items-center gap-2.5">
                    <Monitor className="w-4 h-4 text-muted-foreground" />
                    <div className="flex flex-col text-left">
                      <span>System Preference</span>
                      <span className="text-2xs text-muted-foreground font-normal">Auto match OS theme</span>
                    </div>
                  </div>
                  {themeMode === 'system' && <span className="text-xs text-primary">✓</span>}
                </DropdownMenuItem>

                <Separator className="my-1.5 bg-border/60" />

                <div className="px-2 py-1 text-2xs font-semibold text-muted-foreground uppercase tracking-wider text-left">
                  Dark Themes
                </div>
                {THEME_PALETTES.filter(p => p.category === 'dark').map((palette) => (
                  <DropdownMenuItem
                    key={palette.id}
                    onClick={(e) => setThemeMode(palette.id, e)}
                    role="menuitemradio"
                    aria-checked={themeMode === palette.id}
                    className={`cursor-pointer text-xs font-medium py-1.5 px-2.5 rounded-lg flex items-center justify-between group/theme hover:bg-muted focus:bg-muted ${
                      themeMode === palette.id ? 'text-primary font-semibold bg-primary/10' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 text-left">
                      <div 
                        className="w-4 h-4 rounded-full border border-white/20 flex items-center justify-center shrink-0 shadow-xs"
                        style={{ backgroundColor: palette.bgHex }}
                      >
                        <div className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: palette.accentHex }} />
                      </div>
                      <div className="flex flex-col min-w-0 text-left">
                        <span className="truncate font-medium text-foreground group-hover/theme:text-primary transition-colors">{palette.name}</span>
                        <span className="text-2xs text-muted-foreground group-hover/theme:text-foreground/90 transition-colors font-normal leading-snug whitespace-normal">{palette.description}</span>
                      </div>
                    </div>
                    {themeMode === palette.id && <span className="text-xs text-primary shrink-0 ml-1">✓</span>}
                  </DropdownMenuItem>
                ))}

                <Separator className="my-1.5 bg-border/60" />

                <div className="px-2 py-1 text-2xs font-semibold text-muted-foreground uppercase tracking-wider text-left">
                  Light Themes
                </div>
                {THEME_PALETTES.filter(p => p.category === 'light').map((palette) => (
                  <DropdownMenuItem
                    key={palette.id}
                    onClick={(e) => setThemeMode(palette.id, e)}
                    role="menuitemradio"
                    aria-checked={themeMode === palette.id}
                    className={`cursor-pointer text-xs font-medium py-1.5 px-2.5 rounded-lg flex items-center justify-between group/theme hover:bg-muted focus:bg-muted ${
                      themeMode === palette.id ? 'text-primary font-semibold bg-primary/10' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 text-left">
                      <div 
                        className="w-4 h-4 rounded-full border border-black/10 flex items-center justify-center shrink-0 shadow-xs"
                        style={{ backgroundColor: palette.bgHex }}
                      >
                        <div className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: palette.accentHex }} />
                      </div>
                      <div className="flex flex-col min-w-0 text-left">
                        <span className="truncate font-medium text-foreground group-hover/theme:text-primary transition-colors">{palette.name}</span>
                        <span className="text-2xs text-muted-foreground group-hover/theme:text-foreground/90 transition-colors font-normal leading-snug whitespace-normal">{palette.description}</span>
                      </div>
                    </div>
                    {themeMode === palette.id && <span className="text-xs text-primary shrink-0 ml-1">✓</span>}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {/* 4. Split Button: Save Window Actions Only */}
            <div className="flex items-center rounded-lg shadow-sm shadow-primary/25 overflow-hidden">
              <Button 
                onClick={handleSaveCurrentWindow} 
                disabled={isSaving} 
                variant="default"
                group="splitLeft"
                className="btn-spring h-9 px-3.5 text-xs font-semibold bg-gradient-to-b from-primary via-primary to-primary/95 text-primary-foreground rounded-l-lg shadow-[inset_0_1px_0_0_rgba(255,255,255,0.28)] hover:opacity-95 transition-all"
                title={`Save this window's tabs and close them. Pinned tabs and browser pages stay open.${shortcuts['save-window'] ? ` (${shortcuts['save-window']})` : ''}`}
              >
                <Plus className="w-3.5 h-3.5 mr-1" /> {isSaving ? 'Saving...' : 'Save Window'}
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button 
                    variant="default" 
                    size="icon" 
                    group="splitRight" 
                    disabled={isSaving}
                    title="More save options"
                    aria-label="More save options"
                    className="btn-spring h-9 w-7 bg-gradient-to-b from-primary via-primary to-primary/95 text-primary-foreground rounded-r-lg border-l border-primary-foreground/20 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.28)] hover:opacity-95 transition-all"
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60 p-1.5 bg-popover border-border shadow-apple-popover rounded-xl text-popover-foreground">
                  <DropdownMenuItem onClick={handleSaveCurrentWindow} className="cursor-pointer py-2 px-2.5 rounded-lg flex items-center justify-between hover:bg-muted focus:bg-muted">
                    <div className="flex items-center gap-2">
                      <LayoutDashboard className="w-4 h-4 text-primary" />
                      <span className="text-xs font-medium">Save Current Window</span>
                    </div>
                    {shortcuts['save-window'] && <kbd className="text-2xs bg-muted/70 px-1.5 py-0.5 rounded font-mono text-muted-foreground">{shortcuts['save-window']}</kbd>}
                  </DropdownMenuItem>

                  <DropdownMenuItem onClick={handleSaveAllWindows} className="cursor-pointer py-2 px-2.5 rounded-lg flex items-center justify-between hover:bg-muted focus:bg-muted">
                    <div className="flex items-center gap-2">
                      <Layers className="w-4 h-4 text-primary" />
                      <span className="text-xs font-medium">Save All Windows</span>
                    </div>
                    {shortcuts['save-all-windows'] && <kbd className="text-2xs bg-muted/70 px-1.5 py-0.5 rounded font-mono text-muted-foreground">{shortcuts['save-all-windows']}</kbd>}
                  </DropdownMenuItem>

                  <div role="separator" className="my-1 h-px bg-border/60" />
                  {shortcutsEnabled ? (
                    <DropdownMenuItem
                      onClick={() => chrome.tabs.create({ url: SHORTCUTS_SETTINGS_URL })}
                      className="cursor-pointer py-2 px-2.5 rounded-lg flex items-center gap-2 hover:bg-muted focus:bg-muted text-muted-foreground"
                    >
                      <Keyboard className="w-4 h-4" />
                      <span className="text-xs font-medium">Customize keyboard shortcuts…</span>
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem
                      onClick={() => setActiveTab('settings')}
                      className="cursor-pointer py-2 px-2.5 rounded-lg flex items-center gap-2 hover:bg-muted focus:bg-muted text-muted-foreground"
                    >
                      <Keyboard className="w-4 h-4" />
                      <span className="text-xs font-medium">Turn on keyboard shortcuts…</span>
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </header>
        
        {/* Main Body — Dashboard/Archive use virtualized grid, other views use ScrollArea */}
        {(activeTab === 'dashboard' || activeTab === 'archive') && loadFailed && groups.length === 0 ? (
          <div role="alert" className="flex-1 flex flex-col items-center justify-center p-8 text-center min-h-[380px]">
            <ShieldAlert className="w-10 h-10 text-destructive mb-4" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-foreground mb-1.5">Your collections could not be read</h3>
            <p className="text-xs text-muted-foreground max-w-sm mb-6 leading-relaxed">
              They are not deleted. Chrome did not answer; try again, and restart Chrome if it keeps happening.
            </p>
            <Button variant="outline" size="sm" onClick={loadData} className="btn-spring text-xs font-medium">
              Try Again
            </Button>
          </div>
        ) : (activeTab === 'dashboard' || activeTab === 'archive') ? (
          <>
          {meaningSearchOn && (
            <MeaningSearchStatus
              state={meaningState}
              onCancel={() => void setSearchByMeaning(false)}
              onRetry={() => setMeaningState({ kind: 'idle' })}
            />
          )}
          {showSortBanner && (
            <SortNewTabsBanner tabCount={newTabCount} busy={aiBusy} onSort={handleSortNewTabs} onDismiss={dismissSortOffer} onTurnOff={sortOfferDeclined ? turnOffSortOffer : undefined} />
          )}
          {searchSummary && (
            <div role="status" className="shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1 px-8 pt-4 text-xs text-muted-foreground">
              <span>
                <strong className="font-semibold text-foreground">{countLabel(searchSummary.tabs, 'tab')}</strong> in {countLabel(searchSummary.collections, 'collection')}
              </span>
              {searchSummary.elsewhere > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab(activeTab === 'dashboard' ? 'archive' : 'dashboard')}
                  className="font-medium text-primary hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {countLabel(searchSummary.elsewhere, 'more tab')} {activeTab === 'dashboard' ? 'in the Archive' : 'on the dashboard'}
                </button>
              )}
            </div>
          )}
          <VirtualizedCardGrid
            activeTab={activeTab}
            filteredGroups={filteredAndSortedGroups}
            isSaving={isSaving}
            editingGroupId={editingGroupId}
            editingName={editingName}
            setEditingName={setEditingName}
            handleSaveCurrentWindow={handleSaveCurrentWindow}
            handleSaveAllWindows={handleSaveAllWindows}
            handleSaveRename={handleSaveRename}
            handleStartRename={handleStartRename}
            setEditingGroupId={setEditingGroupId}
            handleArchiveGroup={handleArchiveGroup}
            handleUnarchiveGroup={handleUnarchiveGroup}
            handleRestoreGroup={handleRestoreGroup}
            handleCopyGroupUrls={handleCopyGroupUrls}
            setDeleteConfirm={setDeleteConfirm}
            handleRemoveTab={handleRemoveTab}
            fullTabCount={fullTabCount}
            searchHighlight={deferredSearch}
            cardDensity={userPreferences.cardDensity}
            faviconStyle={userPreferences.faviconStyle}
            search={search}
            setSearch={setSearch}
            isInitialLoading={isInitialLoading}
            handleInspectGroup={handleInspectGroup}
            hasColorFilters={selectedColorFilters.size > 0}
            onClearColorFilters={() => setSelectedColorFilters(new Set())}
            isSidebarCollapsed={isSidebarCollapsed}
            archivedCount={archivedGroups.length}
            onImport={() => openSettingsAt('import')}
            onOpenArchive={() => setActiveTab('archive')}
          />
          </>
        ) : (
        <>
          {/* Recently Closed View */}
          {activeTab === 'closed' && (
            isInitialLoading ? (
              <div className="flex-1 min-h-[380px]" />
            ) : (recentlyClosed.length === 0 || filteredRecentlyClosed.length === 0) ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center min-h-[380px]">
                <div className="w-16 h-16 rounded-2xl bg-muted/60 border border-border flex items-center justify-center mb-4 text-primary shadow-sm animate-float">
                  {recentlyClosed.length === 0 ? (
                    <History className="w-8 h-8 opacity-70 text-primary" />
                  ) : (
                    <Search className="w-8 h-8 opacity-70 text-primary" />
                  )}
                </div>
                <h3 className="text-base font-semibold text-foreground mb-1.5">
                  {recentlyClosed.length === 0 ? 'No Recently Closed Tabs' : 'No Matching Closed Tabs'}
                </h3>
                <p className="text-xs text-muted-foreground max-w-sm mb-6 leading-relaxed">
                  {recentlyClosed.length === 0
                    ? 'Tabs and browser windows you close will automatically appear here so you can reopen them anytime.'
                    : `No recently closed tabs match "${search}".`}
                </p>
                {recentlyClosed.length > 0 && filteredRecentlyClosed.length === 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setSearch('')}
                    className="btn-spring text-xs font-medium"
                  >
                    Clear Search
                  </Button>
                )}
              </div>
            ) : (
              <ScrollArea className="flex-1 p-10">
                <div className="max-w-4xl mx-auto space-y-4">
                  <div className="flex justify-between items-center px-1 mb-2">
                    <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                      {deferredSearch
                        ? `${filteredRecentlyClosed.length} of ${recentlyClosed.length} Closed Tabs`
                        : `${recentlyClosed.length} ${recentlyClosed.length === 1 ? 'Closed Tab' : 'Closed Tabs'}`}
                    </span>
                    <Button 
                      variant="outline" 
                      size="sm" 
                      onClick={() => setClearHistoryConfirm(true)} 
                      className="btn-spring text-xs border-border hover:bg-destructive/10 hover:text-destructive transition-colors shadow-sm font-semibold"
                    >
                      <Trash2 className="w-3.5 h-3.5 mr-1.5" /> Clear History
                    </Button>
                  </div>
                  {filteredRecentlyClosed.map((item, idx) => {
                    const domain = getSafeDomain(item.url);
                    const staggerIndex = Math.min(idx, 12);
                    return (
                      <Card 
                        key={item.id} 
                        style={{ '--stagger-index': staggerIndex } as React.CSSProperties}
                        className="animate-card-cascade card-interactive card-surface-elevated p-3 rounded-xl flex items-center justify-between border border-border/50 dark:border-border/70 shadow-apple-card hover:shadow-apple-card-hover group"
                      >
                        <div className="flex items-center gap-3 truncate min-w-0 flex-1 mr-4">
                          <div className="w-7 h-7 rounded-md bg-muted flex items-center justify-center shrink-0 border border-border">
                            {domain && userPreferences.faviconStyle !== 'hidden' ? (
                              <img 
                                src={getFaviconUrl(item.url, 16)} 
                                alt="" 
                                className={`w-3.5 h-3.5 opacity-90 group-hover:scale-110 transition-transform ${userPreferences.faviconStyle === 'monochrome' ? 'favicon-monochrome' : ''}`} 
                                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                              />
                            ) : (
                              <Globe className="w-3.5 h-3.5 text-muted-foreground" />
                            )}
                          </div>
                          <div className="truncate flex-1 min-w-0">
                            <a dir="auto" href={item.url} target="_blank" rel="noreferrer" className="font-medium text-foreground truncate block hover:text-primary transition-colors text-sm">
                              {item.title || formatDisplayUrl(item.url)}
                            </a>
                            <span className="text-xs text-muted-foreground truncate block">{formatDisplayUrl(item.url)}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs text-muted-foreground font-medium hidden sm:inline mr-2">{getRelativeTime(item.timestamp)}</span>
                          <Button size="sm" variant="secondary" onClick={() => handleReopenClosedItem(item)} className="btn-spring border border-border/60 font-medium text-xs h-7">
                            Reopen Tab
                          </Button>
                          <Button size="icon" variant="ghost" onClick={() => handleRemoveClosedItem(item.id)} aria-label={`Remove "${item.title || item.url}" from history`} title="Remove from history" className="btn-spring h-7 w-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors">
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      </Card>
                    );
                  })}
                </div>
              </ScrollArea>
            )
          )}

          {/* Tools View */}
          {activeTab === 'tools' && (
            <div className="flex-1 min-h-0 p-6 overflow-hidden">
              <ToolsView tabGroups={allDashboardGroups} onDataMutated={loadData} activeTool={activeTool} onToolChange={setActiveTool} />
            </div>
          )}

          {/* Settings & Help Views */}
          {(activeTab === 'settings' || activeTab === 'help') && (
            <ScrollArea className="flex-1 p-10">
              {/* Settings View */}
              {activeTab === 'settings' && (
            <div className="max-w-3xl mx-auto space-y-6">
              {/* Appearance & Theme Settings */}
              <Card style={{ '--stagger-index': 0 } as React.CSSProperties} className="animate-card-cascade card-interactive card-surface-elevated border-border/50 dark:border-border/70 shadow-apple-card hover:shadow-apple-card-hover">
                <CardHeader>
                  <CardTitle className="text-foreground text-xl flex items-center gap-2">
                    <Palette className="w-5 h-5 text-primary" />
                    Appearance
                  </CardTitle>
                  <CardDescription className="text-muted-foreground">
                    Theme, card layout and text size.
                  </CardDescription>
                </CardHeader>
                <CardContent className="pt-2 space-y-4">
                  {/* System Preference */}
                  <button
                    type="button"
                    aria-pressed={themeMode === 'system'}
                    onClick={(e) => setThemeMode('system', e)}
                    className={`btn-spring w-full flex items-center justify-between p-3 rounded-xl border transition-all ${
                      themeMode === 'system'
                        ? 'border-primary bg-primary/10 ring-2 ring-primary/30 shadow-sm font-semibold text-foreground'
                        : 'border-border bg-muted/30 hover:bg-muted/60 text-muted-foreground hover:text-foreground font-medium'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center text-primary shadow-xs">
                        <Monitor className="w-4 h-4" />
                      </div>
                      <div className="text-left">
                        <div className="text-xs font-semibold">System Preference</div>
                        <div className="text-2xs text-muted-foreground font-normal">Automatically adapt to OS theme (Currently: {resolvedTheme})</div>
                      </div>
                    </div>
                    {themeMode === 'system' && <span className="text-sm text-primary font-bold mr-2">✓ Active</span>}
                  </button>

                  {/* 9 theme palettes */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {THEME_PALETTES.map((palette) => {
                      const isSelected = themeMode === palette.id;
                      return (
                        <button
                          key={palette.id}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={(e) => setThemeMode(palette.id, e)}
                          className={`btn-spring flex items-center gap-3 p-3 rounded-xl border transition-all text-left ${
                            isSelected
                              ? 'border-primary bg-primary/10 ring-2 ring-primary/30 shadow-sm font-semibold text-foreground'
                              : 'border-border bg-muted/20 hover:bg-muted/50 text-muted-foreground hover:text-foreground font-medium'
                          }`}
                        >
                          <div 
                            className="w-7 h-7 rounded-full border border-black/15 dark:border-white/20 flex items-center justify-center shrink-0 shadow-xs"
                            style={{ backgroundColor: palette.bgHex }}
                          >
                            <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: palette.accentHex }} />
                          </div>
                          <div className="flex flex-col min-w-0 flex-1">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-semibold text-foreground truncate">{palette.name}</span>
                              {isSelected && <span className="text-xs text-primary font-bold">✓</span>}
                            </div>
                            <span className="text-2xs text-muted-foreground font-normal leading-snug whitespace-normal">{palette.description}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Progressive Disclosure: Advanced Display & Interface Customization */}
                  <div className="pt-2 border-t border-border/60">
                    <button
                      type="button"
                      onClick={() => setShowAdvancedAppearance(prev => !prev)}
                      className="btn-spring w-full flex items-center justify-between p-3 rounded-xl border border-border/70 bg-muted/20 hover:bg-muted/40 text-foreground transition-all"
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shadow-xs">
                          <Sliders className="w-4 h-4" />
                        </div>
                        <div className="text-left">
                          <div className="text-xs font-semibold text-foreground flex items-center gap-2">
                            Advanced Display & Interface Settings
                            <Badge variant="outline" className="text-2xs font-normal border-border bg-background/80 text-muted-foreground">
                              {showAdvancedAppearance ? 'Expanded' : 'Custom'}
                            </Badge>
                          </div>
                          <div className="text-2xs text-muted-foreground mt-0.5">
                            Card density, ambient glow, favicons, typography scaling, OLED mode & film grain
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 text-xs text-muted-foreground font-medium pr-1">
                        <span>{showAdvancedAppearance ? 'Hide' : 'Configure'}</span>
                        <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${showAdvancedAppearance ? 'rotate-180 text-primary' : ''}`} />
                      </div>
                    </button>

                    {showAdvancedAppearance && (
                      <div className="mt-3 space-y-4 pt-1 border-t border-border/40">
                        {/* 2. Card Layout & View Density */}
                        <div className="pt-2">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                            <div>
                              <div className="text-sm font-semibold text-foreground flex items-center gap-2">
                                <LayoutGrid className="w-4 h-4 text-primary" />
                                Card View Density & Layout
                              </div>
                              <p className="text-xs text-muted-foreground mt-0.5">
                                Choose between spacious decks, dense multi-card grid, or classic stacked list.
                              </p>
                            </div>
                          </div>
                          <div role="group" aria-label="Card density" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            {[
                              { id: 'comfortable' as const, name: 'Comfortable', desc: 'Spacious 220px decks (Default)', icon: LayoutGrid },
                              { id: 'compact' as const, name: 'Compact Grid', desc: 'Condensed 165px cards (2x more)', icon: Maximize2 },
                              { id: 'list' as const, name: 'List View', desc: 'Full-width stacked rows', icon: List },
                            ].map((item) => {
                              const isSelected = (userPreferences.cardDensity || 'comfortable') === item.id;
                              const ItemIcon = item.icon;
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  aria-pressed={isSelected}
                            onClick={() => handleUpdatePreference('cardDensity', item.id)}
                                  className={`btn-spring flex items-center gap-2.5 p-2.5 rounded-xl border text-left transition-all ${
                                    isSelected
                                      ? 'border-primary bg-primary/10 ring-2 ring-primary/30 shadow-xs font-semibold text-foreground'
                                      : 'border-border bg-muted/20 hover:bg-muted/50 text-muted-foreground hover:text-foreground font-medium'
                                  }`}
                                >
                                  <div className="w-7 h-7 rounded-lg bg-primary/15 border border-primary/20 flex items-center justify-center text-primary shrink-0 shadow-xs">
                                    <ItemIcon className="w-3.5 h-3.5" />
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="text-xs font-semibold text-foreground flex items-center justify-between">
                                      {item.name}
                                      {isSelected && <span className="text-xs text-primary font-bold">✓</span>}
                                    </div>
                                    <div className="text-2xs text-muted-foreground leading-snug">{item.desc}</div>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* 3. Ambient Studio Lighting Glow */}
                        <div className="pt-3 border-t border-border/60">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                            <div>
                              <div className="text-sm font-semibold text-foreground flex items-center gap-2">
                                <SunMedium className="w-4 h-4 text-primary" />
                                Ambient Studio Lighting
                              </div>
                              <p className="text-xs text-muted-foreground mt-0.5">
                                Control the atmospheric radial aura glowing behind your glass deck.
                              </p>
                            </div>
                          </div>
                          <div role="group" aria-label="Ambient glow" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            {[
                              { id: 'subtle' as const, name: 'Subtle Aura', desc: 'Soft & balanced (Default)' },
                              { id: 'vibrant' as const, name: 'Vibrant Glow', desc: 'High luminosity accent halos' },
                              { id: 'none' as const, name: 'Off (Matte)', desc: 'Pure flat canvas' },
                            ].map((item) => {
                              const isSelected = (userPreferences.ambientGlow || 'subtle') === item.id;
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  aria-pressed={isSelected}
                            onClick={() => handleUpdatePreference('ambientGlow', item.id)}
                                  className={`btn-spring flex items-center justify-between p-2.5 rounded-xl border text-left transition-all ${
                                    isSelected
                                      ? 'border-primary bg-primary/10 ring-2 ring-primary/30 shadow-xs font-semibold text-foreground'
                                      : 'border-border bg-muted/20 hover:bg-muted/50 text-muted-foreground hover:text-foreground font-medium'
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="text-xs font-semibold text-foreground flex items-center justify-between">
                                      {item.name}
                                      {isSelected && <span className="text-xs text-primary font-bold">✓</span>}
                                    </div>
                                    <div className="text-2xs text-muted-foreground leading-snug">{item.desc}</div>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* 4. Favicon Display Styling */}
                        <div className="pt-3 border-t border-border/60">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                            <div>
                              <div className="text-sm font-semibold text-foreground flex items-center gap-2">
                                <Globe className="w-4 h-4 text-primary" />
                                Website Favicon Style
                              </div>
                              <p className="text-xs text-muted-foreground mt-0.5">
                                Choose how website icons render inside your saved tab collections.
                              </p>
                            </div>
                          </div>
                          <div role="group" aria-label="Favicon style" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            {[
                              { id: 'color' as const, name: 'Full Color', desc: 'Original brand logos (Default)' },
                              { id: 'monochrome' as const, name: 'Monochrome', desc: 'Theme tinted harmony' },
                              { id: 'hidden' as const, name: 'Hidden', desc: 'Clean bullet points' },
                            ].map((item) => {
                              const isSelected = (userPreferences.faviconStyle || 'color') === item.id;
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  aria-pressed={isSelected}
                            onClick={() => handleUpdatePreference('faviconStyle', item.id)}
                                  className={`btn-spring flex items-center justify-between p-2.5 rounded-xl border text-left transition-all ${
                                    isSelected
                                      ? 'border-primary bg-primary/10 ring-2 ring-primary/30 shadow-xs font-semibold text-foreground'
                                      : 'border-border bg-muted/20 hover:bg-muted/50 text-muted-foreground hover:text-foreground font-medium'
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="text-xs font-semibold text-foreground flex items-center justify-between">
                                      {item.name}
                                      {isSelected && <span className="text-xs text-primary font-bold">✓</span>}
                                    </div>
                                    <div className="text-2xs text-muted-foreground leading-snug">{item.desc}</div>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* 5. UI Typography Scale */}
                        <div className="pt-3 border-t border-border/60">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                            <div>
                              <div className="text-sm font-semibold text-foreground flex items-center gap-2">
                                <Type className="w-4 h-4 text-primary" />
                                UI Typography Scale
                              </div>
                              <p className="text-xs text-muted-foreground mt-0.5">
                                Adjust text size and interface spacing for smaller laptops or 4K/5K displays.
                              </p>
                            </div>
                          </div>
                          <div role="group" aria-label="UI scale" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            {[
                              { id: 'compact' as const, name: 'Compact (90%)', desc: '13px high density' },
                              { id: 'standard' as const, name: 'Standard (100%)', desc: '14px balanced (Default)' },
                              { id: 'large' as const, name: 'Large (110%)', desc: '15.5px high legibility' },
                            ].map((item) => {
                              const isSelected = (userPreferences.uiScale || 'standard') === item.id;
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  aria-pressed={isSelected}
                            onClick={() => handleUpdatePreference('uiScale', item.id)}
                                  className={`btn-spring flex items-center justify-between p-2.5 rounded-xl border text-left transition-all ${
                                    isSelected
                                      ? 'border-primary bg-primary/10 ring-2 ring-primary/30 shadow-xs font-semibold text-foreground'
                                      : 'border-border bg-muted/20 hover:bg-muted/50 text-muted-foreground hover:text-foreground font-medium'
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="text-xs font-semibold text-foreground flex items-center justify-between">
                                      {item.name}
                                      {isSelected && <span className="text-xs text-primary font-bold">✓</span>}
                                    </div>
                                    <div className="text-2xs text-muted-foreground leading-snug">{item.desc}</div>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* 6. OLED True Black Mode Toggle */}
                        <div className="pt-3 border-t border-border/60">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border border-border bg-muted/20">
                            <div className="flex items-start gap-3">
                              <div className="w-9 h-9 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center text-primary shrink-0 mt-0.5 shadow-xs">
                                <Moon className="w-4 h-4" />
                              </div>
                              <div>
                                <div className="text-sm font-semibold text-foreground flex items-center gap-2">
                                  OLED Pure Black Mode
                                </div>
                                <p id="oled-black-description" className="text-xs text-muted-foreground leading-relaxed mt-0.5">
                                  Overrides dark theme backgrounds to pure <span className="font-mono text-foreground font-medium">#000000</span> for OLED/mini-LED infinite contrast and battery savings.
                                </p>
                              </div>
                            </div>
                            <Switch
                              checked={!!userPreferences.oledBlack}
                              onCheckedChange={(on) => handleUpdatePreference('oledBlack', on)}
                              aria-label="OLED pure black mode"
                              aria-describedby="oled-black-description"
                            />
                          </div>
                        </div>

                        {/* 7. Tactile Matte Film Grain Toggle */}
                        <div className="pt-2">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border border-border bg-muted/20">
                            <div className="flex items-start gap-3">
                              <div className="w-9 h-9 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center text-primary shrink-0 mt-0.5 shadow-xs">
                                <Sparkles className="w-4 h-4" />
                              </div>
                              <div>
                                <div className="text-sm font-semibold text-foreground flex items-center gap-2">
                                  Tactile Matte Film Grain
                                </div>
                                <p id="film-grain-description" className="text-xs text-muted-foreground leading-relaxed mt-0.5">
                                  Applies an ultra-fine, hardware-accelerated matte paper texture across all surfaces and theme palettes (0% CPU).
                                </p>
                              </div>
                            </div>
                            <Switch
                              checked={userPreferences.enableFilmGrain !== false}
                              onCheckedChange={(on) => handleUpdatePreference('enableFilmGrain', on)}
                              aria-label="Tactile matte film grain"
                              aria-describedby="film-grain-description"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>

              {/* Tab Workflow & Restoration Settings */}
              <Card style={{ '--stagger-index': 1 } as React.CSSProperties} className="animate-card-cascade card-interactive card-surface-elevated border-border/50 dark:border-border/70 shadow-apple-card hover:shadow-apple-card-hover">
                <CardHeader>
                  <CardTitle className="text-foreground text-xl flex items-center gap-2">
                    <Sliders className="w-5 h-5 text-primary" />
                    Saving & Restoring
                  </CardTitle>
                  <CardDescription className="text-muted-foreground">
                    What a save closes, and where and how collections open again.
                  </CardDescription>
                </CardHeader>
                <CardContent className="pt-2 space-y-6">
                  {/* 1. Protect Pinned Tabs */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border border-border bg-muted/20">
                    <div className="flex items-start gap-3">
                      <div className="w-9 h-9 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center text-primary shrink-0 mt-0.5 shadow-xs">
                        {userPreferences.protectPinnedTabs ? <Pin className="w-4 h-4" /> : <PinOff className="w-4 h-4 text-muted-foreground" />}
                      </div>
                      <div>
                        <div className="text-sm font-semibold text-foreground flex items-center gap-2">
                          Protect Pinned Tabs
                          <Badge variant="outline" className="text-2xs font-medium border text-muted-foreground border-border">
                            Recommended
                          </Badge>
                        </div>
                        <p id="protect-pinned-description" className="text-xs text-muted-foreground leading-relaxed mt-0.5">
                          Never close or save pinned tabs when saving windows or the active tab. Keeps your pinned email, chat, and music tabs uninterrupted.
                        </p>
                      </div>
                    </div>
                    <Switch
                      checked={!!userPreferences.protectPinnedTabs}
                      onCheckedChange={(on) => handleUpdatePreference('protectPinnedTabs', on)}
                      aria-label="Protect pinned tabs"
                      aria-describedby="protect-pinned-description"
                    />
                  </div>

                  {/* 2. Keyboard Shortcuts (off by default: they close tabs) */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border border-border bg-muted/20">
                    <div className="flex items-start gap-3">
                      <div className="w-9 h-9 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center text-primary shrink-0 mt-0.5 shadow-xs">
                        <Keyboard className={`w-4 h-4 ${shortcutsEnabled ? '' : 'text-muted-foreground'}`} aria-hidden="true" />
                      </div>
                      <div>
                        <div className="text-sm font-semibold text-foreground flex items-center gap-2">
                          Keyboard Shortcuts
                        </div>
                        <p id="keyboard-shortcuts-description" className="text-xs text-muted-foreground leading-relaxed mt-0.5">
                          Save and close tabs from anywhere in Chrome with keys you choose: Save Window, Save All Windows and Save Active Tab. Off by default, and TwoTab reserves no keys until you choose them.
                        </p>

                        {shortcutsEnabled && boundShortcutKeys.length === 0 && (
                          <p className="mt-2 text-xs text-foreground">
                            No keys chosen yet. Chrome only lets you pick them on its shortcut page.{' '}
                            <button
                              type="button"
                              onClick={() => chrome.tabs.create({ url: SHORTCUTS_SETTINGS_URL })}
                              className="text-primary font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                            >
                              Choose keys…
                            </button>
                          </p>
                        )}

                        {shortcutsEnabled && boundShortcutKeys.length > 0 && (
                          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                            {([
                              ['save-window', 'Save Window'],
                              ['save-all-windows', 'Save All Windows'],
                              ['save-active-tab', 'Save Active Tab'],
                            ] as const satisfies readonly (readonly [SaveCommandId, string])[]).map(([id, label]) => (
                              <span key={id} className="flex items-center gap-1.5">
                                {label}
                                {shortcuts[id] ? (
                                  <kbd className="text-2xs bg-muted/70 px-1.5 py-0.5 rounded font-mono">{shortcuts[id]}</kbd>
                                ) : (
                                  <span className="italic">no key set</span>
                                )}
                              </span>
                            ))}
                            <button
                              type="button"
                              onClick={() => chrome.tabs.create({ url: SHORTCUTS_SETTINGS_URL })}
                              className="text-primary font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                            >
                              Change keys…
                            </button>
                          </div>
                        )}

                        {!shortcutsEnabled && boundShortcutKeys.length > 0 && (
                          <p role="note" className="mt-2 text-xs text-warning leading-relaxed">
                            Chrome still reserves {boundShortcutKeys.join(', ')} for TwoTab, so websites, Chrome and other extensions can't use{' '}
                            {boundShortcutKeys.length === 1 ? 'it' : 'them'}. TwoTab ignores {boundShortcutKeys.length === 1 ? 'it' : 'them'} while this is off.{' '}
                            <button
                              type="button"
                              onClick={() => chrome.tabs.create({ url: SHORTCUTS_SETTINGS_URL })}
                              className="text-primary font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                            >
                              Clear keys in Chrome…
                            </button>
                          </p>
                        )}
                      </div>
                    </div>
                    <Switch
                      checked={shortcutsEnabled}
                      onCheckedChange={() => void handleToggleKeyboardShortcuts()}
                      aria-label="Keyboard shortcuts"
                      aria-describedby="keyboard-shortcuts-description"
                    />
                  </div>

                  {/* 3. Restore Destination */}
                  <div className="space-y-2.5">
                    <div>
                      <div className="text-sm font-semibold text-foreground flex items-center gap-2">
                        <Layers className="w-4 h-4 text-primary" />
                        Restore Destination
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Choose where collections open when you restore them.
                      </p>
                    </div>
                    <div role="group" aria-label="Restore destination" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <button
                        type="button"
                        aria-pressed={userPreferences.restoreDestination === 'new_window'}
                            onClick={() => handleUpdatePreference('restoreDestination', 'new_window')}
                        className={`btn-spring flex items-start gap-3 p-3.5 rounded-xl border text-left transition-all ${
                          userPreferences.restoreDestination === 'new_window'
                            ? 'border-primary bg-primary/10 ring-2 ring-primary/30 shadow-sm font-semibold text-foreground'
                            : 'border-border bg-muted/20 hover:bg-muted/50 text-muted-foreground hover:text-foreground font-medium'
                        }`}
                      >
                        <div className="w-8 h-8 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center text-primary shrink-0 mt-0.5 shadow-xs">
                          <ExternalLink className="w-4 h-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-foreground">Dedicated New Window</span>
                            {userPreferences.restoreDestination === 'new_window' && <span className="text-xs text-primary font-bold">✓</span>}
                          </div>
                          <p className="text-2xs text-muted-foreground font-normal mt-0.5 leading-snug">
                            Opens the collection cleanly in its own new browser window (Default).
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        aria-pressed={userPreferences.restoreDestination === 'current_window'}
                            onClick={() => handleUpdatePreference('restoreDestination', 'current_window')}
                        className={`btn-spring flex items-start gap-3 p-3.5 rounded-xl border text-left transition-all ${
                          userPreferences.restoreDestination === 'current_window'
                            ? 'border-primary bg-primary/10 ring-2 ring-primary/30 shadow-sm font-semibold text-foreground'
                            : 'border-border bg-muted/20 hover:bg-muted/50 text-muted-foreground hover:text-foreground font-medium'
                        }`}
                      >
                        <div className="w-8 h-8 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center text-primary shrink-0 mt-0.5 shadow-xs">
                          <LayoutDashboard className="w-4 h-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-foreground">Current Active Window</span>
                            {userPreferences.restoreDestination === 'current_window' && <span className="text-xs text-primary font-bold">✓</span>}
                          </div>
                          <p className="text-2xs text-muted-foreground font-normal mt-0.5 leading-snug">
                            Appends the restored tabs directly alongside your current open tabs.
                          </p>
                        </div>
                      </button>
                    </div>
                  </div>

                  {/* 4. Collection Lifecycle on Restore */}
                  <div className="space-y-2.5">
                    <div>
                      <div className="text-sm font-semibold text-foreground flex items-center gap-2">
                        <History className="w-4 h-4 text-primary" />
                        After Restoring Collection
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Decide whether collections stay in TwoTab after you restore them.
                      </p>
                    </div>
                    <div role="group" aria-label="After restoring" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <button
                        type="button"
                        aria-pressed={userPreferences.restoreBehavior === 'keep'}
                            onClick={() => handleUpdatePreference('restoreBehavior', 'keep')}
                        className={`btn-spring flex items-start gap-3 p-3.5 rounded-xl border text-left transition-all ${
                          userPreferences.restoreBehavior === 'keep'
                            ? 'border-primary bg-primary/10 ring-2 ring-primary/30 shadow-sm font-semibold text-foreground'
                            : 'border-border bg-muted/20 hover:bg-muted/50 text-muted-foreground hover:text-foreground font-medium'
                        }`}
                      >
                        <div className="w-8 h-8 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center text-primary shrink-0 mt-0.5 shadow-xs">
                          <Bookmark className="w-4 h-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-foreground">Keep in TwoTab</span>
                            {userPreferences.restoreBehavior === 'keep' && <span className="text-xs text-primary font-bold">✓</span>}
                          </div>
                          <p className="text-2xs text-muted-foreground font-normal mt-0.5 leading-snug">
                            Keeps the collection in your dashboard so you can restore it again (Bookmark style).
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        aria-pressed={userPreferences.restoreBehavior === 'remove'}
                            onClick={() => handleUpdatePreference('restoreBehavior', 'remove')}
                        className={`btn-spring flex items-start gap-3 p-3.5 rounded-xl border text-left transition-all ${
                          userPreferences.restoreBehavior === 'remove'
                            ? 'border-primary bg-primary/10 ring-2 ring-primary/30 shadow-sm font-semibold text-foreground'
                            : 'border-border bg-muted/20 hover:bg-muted/50 text-muted-foreground hover:text-foreground font-medium'
                        }`}
                      >
                        <div className="w-8 h-8 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center text-primary shrink-0 mt-0.5 shadow-xs">
                          <Trash2 className="w-4 h-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-foreground">Remove from TwoTab</span>
                            {userPreferences.restoreBehavior === 'remove' && <span className="text-xs text-primary font-bold">✓</span>}
                          </div>
                          <p className="text-2xs text-muted-foreground font-normal mt-0.5 leading-snug">
                            Automatically removes the collection once restored (Clean-slate style).
                          </p>
                        </div>
                      </button>
                    </div>
                  </div>

                  {/* 5. Recently Closed Retention Limit */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-sm font-semibold text-foreground flex items-center gap-2">
                          <History className="w-4 h-4 text-primary" />
                          Recently Closed Retention Limit
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Maximum number of closed tabs preserved in your history timeline.
                        </p>
                      </div>
                      <Badge variant="outline" className="text-xs font-semibold text-primary border-primary/30 bg-primary/10">
                        {userPreferences.recentlyClosedLimit || 50} Tabs
                      </Badge>
                    </div>
                    <div role="group" aria-label="Recently Closed limit" className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                      {[10, 25, 50, 100, 250, 500].map((limit) => {
                        const isSelected = (userPreferences.recentlyClosedLimit || 50) === limit;
                        return (
                          <button
                            key={limit}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => handleClosedLimit(limit)}
                            className={`btn-spring py-2 px-3 rounded-xl border text-center transition-all ${
                              isSelected
                                ? 'border-primary bg-primary/15 ring-2 ring-primary/30 font-bold text-foreground shadow-xs'
                                : 'border-border bg-muted/20 hover:bg-muted/50 text-muted-foreground hover:text-foreground font-medium text-xs'
                            }`}
                          >
                            <span className="text-xs">{limit}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 6. Dormant (lazy) restoration */}
                  <div className="space-y-2.5" role="group" aria-labelledby="lazy-restore-heading">
                    <div>
                      <div id="lazy-restore-heading" className="text-sm font-semibold text-foreground flex items-center gap-2">
                        <Zap className="w-4 h-4 text-primary" />
                        Dormant Tab Restoration
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Dormant tabs open as lightweight placeholders and load their page only when you switch to them, saving memory and bandwidth for large collections.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {([
                        { id: 'threshold', label: 'Large Collections Only', desc: `More than ${userPreferences.lazyLoadThreshold ?? 10} tabs` },
                        { id: 'always', label: 'Always', desc: 'Every restore' },
                        { id: 'never', label: 'Never', desc: 'Load all tabs immediately' },
                      ] as const).map((opt) => {
                        const isSelected = (userPreferences.lazyLoadRestoration ?? 'threshold') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => handleUpdatePreference('lazyLoadRestoration', opt.id)}
                            className={`btn-spring p-2.5 rounded-xl border text-left transition-all ${
                              isSelected
                                ? 'border-primary bg-primary/15 ring-2 ring-primary/30 text-foreground'
                                : 'border-border bg-muted/20 hover:bg-muted/50 text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            <div className="text-xs font-semibold">{opt.label}</div>
                            <div className="text-2xs text-muted-foreground">{opt.desc}</div>
                          </button>
                        );
                      })}
                    </div>
                    {(userPreferences.lazyLoadRestoration ?? 'threshold') === 'threshold' && (
                      <div className="flex items-center justify-between gap-3">
                        <label htmlFor="lazy-threshold" className="text-xs text-muted-foreground">
                          Restore as dormant when a collection has more than
                        </label>
                        <div className="flex items-center gap-1" role="group" aria-label="Dormant restore threshold">
                          {[5, 10, 15, 20].map((n) => {
                            const isSelected = (userPreferences.lazyLoadThreshold ?? 10) === n;
                            return (
                              <button
                                key={n}
                                id={n === 5 ? 'lazy-threshold' : undefined}
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => handleUpdatePreference('lazyLoadThreshold', n)}
                                className={`btn-spring h-7 min-w-9 px-2 rounded-lg border text-xs transition-all ${
                                  isSelected
                                    ? 'border-primary bg-primary/15 font-bold text-foreground'
                                    : 'border-border bg-muted/20 hover:bg-muted/50 text-muted-foreground'
                                }`}
                              >
                                {n}
                              </button>
                            );
                          })}
                          <span className="text-xs text-muted-foreground pl-1">tabs</span>
                        </div>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>

              {/* Data Export Studio & Import Hub */}
              <Card style={{ '--stagger-index': 2 } as React.CSSProperties} className="animate-card-cascade card-interactive card-surface-elevated border-border/50 dark:border-border/70 shadow-apple-card hover:shadow-apple-card-hover">
                <CardHeader>
                  <CardTitle className="text-foreground text-xl flex items-center gap-2">
                    <Download className="w-5 h-5 text-primary" /> Import, Export & Backups
                  </CardTitle>
                  <CardDescription className="text-muted-foreground">
                    Save your collections to a file, bring them in from OneTab or a browser, and restore an earlier snapshot.
                  </CardDescription>
                </CardHeader>
                <CardContent className="pt-2 space-y-6">
                  {/* Export Studio */}
                  <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-3.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Download className="w-4 h-4 text-primary" />
                        <span className="text-sm font-semibold text-foreground">Export Workspace</span>
                      </div>
                      <span className="text-xs text-muted-foreground">Choose export format:</span>
                    </div>

                    {/* Format Selector Pills */}
                    <div role="group" aria-label="Export format" className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      {[
                        { id: 'json', label: 'JSON Backup', icon: Database, desc: 'Full backup to import later' },
                        { id: 'markdown', label: 'Markdown (.md)', icon: FileText, desc: 'Obsidian / Notion' },
                        { id: 'onetab', label: 'OneTab (.txt)', icon: Code, desc: 'OneTab text list' },
                        { id: 'html', label: 'HTML Bookmarks', icon: Globe, desc: 'Browser bookmarks' },
                        { id: 'csv', label: 'CSV Spreadsheet', icon: FileSpreadsheet, desc: 'Excel / Sheets' },
                      ].map((fmt) => {
                        const isSelected = exportFormat === fmt.id;
                        const Icon = fmt.icon;
                        return (
                          <button
                            key={fmt.id}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => setExportFormat(fmt.id as any)}
                            className={`btn-spring p-2.5 rounded-xl border text-left transition-all flex flex-col justify-between gap-1.5 ${
                              isSelected
                                ? 'border-primary bg-primary/15 ring-2 ring-primary/30 text-foreground font-semibold shadow-xs'
                                : 'border-border bg-card/60 hover:bg-muted text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            <div className="flex items-center justify-between w-full">
                              <Icon className={`w-4 h-4 ${isSelected ? 'text-primary' : 'text-muted-foreground'}`} />
                              {isSelected && <span className="text-2xs text-primary font-bold">✓</span>}
                            </div>
                            <div>
                              <div className="text-xs font-semibold">{fmt.label}</div>
                              <div className="text-2xs text-muted-foreground leading-snug">{fmt.desc}</div>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {/* Export Action Buttons */}
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <Button
                        onClick={() => handleExportFormatted(exportFormat)}
                        variant="default"
                        className="btn-spring bg-primary hover:bg-primary/90 text-primary-foreground font-semibold shadow-sm text-xs h-9 px-4"
                      >
                        <Download className="w-4 h-4 mr-1.5" /> Download {exportFormat.toUpperCase()} File
                      </Button>
                      <Button
                        onClick={() => handleCopyExportToClipboard(exportFormat)}
                        variant="outline"
                        className="btn-spring border-border hover:bg-muted text-foreground font-medium text-xs h-9 px-4"
                      >
                        <Copy className="w-3.5 h-3.5 mr-1.5 text-primary" /> Copy to Clipboard
                      </Button>
                    </div>
                  </div>

                  {/* Import Hub */}
                  <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Upload className="w-4 h-4 text-primary" />
                        <span className="text-sm font-semibold text-foreground">Import</span>
                      </div>
                      
                      {/* Merge vs Replace Mode Toggle */}
                      <div role="group" aria-label="Import mode" className="flex items-center gap-1 bg-card p-1 rounded-lg border border-border text-xs">
                        <button
                          type="button"
                          aria-pressed={importMode === 'merge'}
                            onClick={() => setImportMode('merge')}
                          className={`btn-spring px-2.5 py-1 rounded-md transition-all font-medium ${
                            importMode === 'merge'
                              ? 'bg-primary text-primary-foreground font-bold shadow-xs'
                              : 'text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          Merge (Safe)
                        </button>
                        <button
                          type="button"
                          aria-pressed={importMode === 'replace'}
                            onClick={() => setImportMode('replace')}
                          className={`btn-spring px-2.5 py-1 rounded-md transition-all font-medium ${
                            importMode === 'replace'
                              ? 'bg-destructive text-destructive-foreground font-bold shadow-xs'
                              : 'text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          Replace All
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {/* File Upload Box */}
                      <div className="p-4 rounded-xl border border-dashed border-border bg-card/50 flex flex-col items-center justify-center text-center gap-2.5">
                        <div className="w-10 h-10 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
                          <Upload className="w-5 h-5" />
                        </div>
                        <div>
                          <div className="text-xs font-semibold text-foreground">Upload Backup / OneTab File</div>
                          <p className="text-2xs text-muted-foreground mt-0.5">TwoTab JSON backups, HTML bookmarks, CSV, Markdown or OneTab .txt</p>
                        </div>
                        <input
                          type="file"
                          ref={fileInputRef}
                          onChange={handleImportFile}
                          accept=".json,.txt,.md,.html,.csv"
                          className="hidden"
                        />
                        <Button
                          onClick={() => fileInputRef.current?.click()}
                          variant="outline"
                          size="sm"
                          className="btn-spring border-border hover:bg-muted text-foreground text-xs font-semibold shadow-xs"
                        >
                          Choose File
                        </Button>
                      </div>

                      {/* Quick Paste / OneTab Migration Box */}
                      <div className="p-3.5 rounded-xl border border-border bg-card/50 flex flex-col justify-between gap-2.5">
                        <div className="space-y-1">
                          <div className="text-xs font-semibold text-foreground flex items-center justify-between">
                            <span>Paste OneTab / URL List</span>
                            <span className="text-2xs text-muted-foreground font-normal">url | title or plain URLs</span>
                          </div>
                          <textarea
                            ref={importBoxRef}
                            aria-label="Paste a OneTab export or a list of addresses"
                            value={importText}
                            onChange={(e) => setImportText(e.target.value)}
                            placeholder="Paste OneTab text export here...&#10;https://example.com | Example Title&#10;https://github.com | GitHub"
                            className="w-full h-20 text-2xs font-mono p-2 rounded-lg bg-muted/40 border border-input text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary resize-none custom-scrollbar"
                          />
                        </div>
                        <Button
                          onClick={handleImportPastedText}
                          disabled={!importText.trim() || isImportingText}
                          variant="default"
                          size="sm"
                          className="btn-spring bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold shadow-xs self-end"
                        >
                          {isImportingText ? 'Importing...' : 'Parse & Import'}
                        </Button>
                      </div>
                    </div>
                    {skippedImport.length > 0 && (
                      <p className="text-xs text-foreground flex items-center gap-1.5">
                        <Info className="w-3.5 h-3.5 text-warning shrink-0" aria-hidden="true" />
                        {skippedLinesLabel(skippedImport.length)} not imported last time.
                        <button
                          type="button"
                          onClick={() => setSkippedImportOpen(true)}
                          className="font-semibold text-primary hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          Show
                        </button>
                      </p>
                    )}
                  </div>

                  {/* Backups & Snapshot Timeline */}
                  <div ref={backupsRef} tabIndex={-1} aria-label="Backups" role="group" className="p-4 rounded-xl border border-border bg-muted/20 space-y-3.5 focus:outline-none">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <RefreshCw className="w-4 h-4 text-primary" />
                          <span className="text-sm font-semibold text-foreground">Backups</span>
                          <Badge variant="outline" className="text-2xs font-semibold text-success border-success/30 bg-success/10 flex items-center gap-1.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-success ring-2 ring-success/25 inline-block shrink-0" /> Active (Every 6h)
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Snapshots of all collections are taken every 6 hours and before every bulk change (imports, tools, Intelligent Grouping, Clear All). The {MAX_BACKUP_SNAPSHOTS} most recent are kept.
                        </p>
                      </div>
                      <Button
                        onClick={handleCreateBackup}
                        disabled={isCreatingBackup}
                        variant="outline"
                        size="sm"
                        className="btn-spring border-border hover:bg-muted text-foreground font-semibold text-xs h-8 px-3 shadow-xs shrink-0 self-start sm:self-auto"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 mr-1.5 text-primary ${isCreatingBackup ? 'animate-spin' : ''}`} />
                        {isCreatingBackup ? 'Creating Snapshot...' : 'Backup Now'}
                      </Button>
                    </div>

                    {/* Snapshot Timeline List */}
                    {backupSnapshots.length === 0 ? (
                      <div className="text-xs text-muted-foreground bg-card/40 p-3 rounded-lg border border-border/50 text-center">
                        No snapshots recorded yet. Click "Backup Now" or wait for the automatic 6-hour scheduler.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-foreground flex items-center justify-between">
                          <span>Snapshots</span>
                          <span className="text-2xs text-muted-foreground">{backupSnapshots.length} of {MAX_BACKUP_SNAPSHOTS} kept</span>
                        </div>
                        <div className="space-y-1.5 max-h-48 overflow-y-auto custom-scrollbar pr-1">
                          {backupSnapshots.map((snap) => {
                            const groupCount = (snap.data.tabGroups?.length || 0) + (snap.data.archivedGroups?.length || 0);
                            const totalTabs = (snap.data.tabGroups || []).reduce((acc, g) => acc + g.tabs.length, 0) +
                                              (snap.data.archivedGroups || []).reduce((acc, g) => acc + g.tabs.length, 0);
                            return (
                              <div
                                key={snap.timestamp}
                                className="flex items-center justify-between p-2.5 rounded-lg border border-border/60 bg-card/60 text-xs"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <Database className="w-4 h-4 text-primary shrink-0" />
                                  <div>
                                    <div className="font-semibold text-foreground">
                                      {new Date(snap.timestamp).toLocaleString()}
                                    </div>
                                    <div className="text-xs text-foreground">{snap.reason ?? 'Saved by an earlier version'}</div>
                                    <div className="text-xs text-muted-foreground">
                                      {groupCount} {groupCount === 1 ? 'collection' : 'collections'} • {totalTabs} {totalTabs === 1 ? 'tab' : 'tabs'}
                                    </div>
                                  </div>
                                </div>
                                <AlertDialog>
                                  <AlertDialogTrigger asChild>
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      className="btn-spring h-7 px-2.5 text-xs font-semibold bg-primary/15 hover:bg-primary/25 text-primary border border-primary/25 shadow-2xs"
                                    >
                                      <RotateCcw className="w-3 h-3 mr-1" /> Restore
                                    </Button>
                                  </AlertDialogTrigger>
                                  <AlertDialogContent className="border-border bg-card">
                                    <AlertDialogHeader>
                                      <AlertDialogTitle className="text-foreground flex items-center gap-2">
                                        <RotateCcw className="w-5 h-5 text-primary" />
                                        Restore this snapshot?
                                      </AlertDialogTitle>
                                      <AlertDialogDescription className="text-muted-foreground pt-2 text-xs leading-relaxed">
                                        This replaces your current library ({countLabel(allDashboardGroups.length + archivedGroups.length, 'collection')}) with the one from <strong className="text-foreground">{new Date(snap.timestamp).toLocaleString()}</strong> ({countLabel(groupCount, 'collection')}, {countLabel(totalTabs, 'tab')}). Your current library is saved as a snapshot first.
                                      </AlertDialogDescription>
                                    </AlertDialogHeader>
                                    <AlertDialogFooter className="pt-4">
                                      <AlertDialogCancel className="btn-spring font-semibold text-xs">Cancel</AlertDialogCancel>
                                      <AlertDialogAction
                                        onClick={() => handleRestoreSnapshot(snap)}
                                        className="btn-spring bg-primary text-primary-foreground hover:bg-primary/90 font-bold text-xs"
                                      >
                                        Replace with Snapshot
                                      </AlertDialogAction>
                                    </AlertDialogFooter>
                                  </AlertDialogContent>
                                </AlertDialog>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>

              {/* System & Storage Health Diagnostics */}
              {/* On-device AI: everything the local model powers, in one place */}
              <Card style={{ '--stagger-index': 3 } as React.CSSProperties} className="animate-card-cascade card-interactive card-surface-elevated border-border/50 dark:border-border/70 shadow-apple-card hover:shadow-apple-card-hover">
                <CardHeader>
                  <CardTitle className="text-foreground text-xl flex items-center gap-2">
                    <Sparkles className="w-5 h-5 text-primary" />
                    On-device AI
                  </CardTitle>
                  <CardDescription className="text-muted-foreground">
                    Group Intelligently, search by meaning and sorting new tabs use a small AI model that runs in your
                    browser. Your tabs never leave this device.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="p-3 rounded-xl bg-muted/40 border border-border/60 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-foreground mb-0.5">AI model</div>
                      <div className="text-xs text-foreground">
                        {aiModelCached === null
                          ? 'Checking…'
                          : aiModelCached
                          ? `Downloaded (${MODEL_DOWNLOAD_SIZE_LABEL}). Used by Intelligent Grouping, sorting new tabs and search by meaning.`
                          : 'Not downloaded. It is fetched from Hugging Face only after you agree.'}
                      </div>
                    </div>
                    {aiModelCached && (
                      <Button variant="outline" size="sm" onClick={handleRemoveAiModel} className="btn-spring text-xs font-semibold border-border gap-1.5 shrink-0">
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove Model
                      </Button>
                    )}
                  </div>
                  <div className="p-3 rounded-xl bg-muted/40 border border-border/60 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-foreground mb-0.5">Search by meaning</div>
                      <div id="search-by-meaning-description" className="text-xs text-muted-foreground leading-relaxed">
                        The search box also finds tabs about the same thing in other words. You can also turn it on and off
                        with the sparkles button in the search box.
                      </div>
                    </div>
                    <Switch
                      checked={meaningSearchOn}
                      onCheckedChange={() => void handleToggleMeaningSearch()}
                      aria-label="Search by meaning"
                      aria-describedby="search-by-meaning-description"
                    />
                  </div>
                  <div className="p-3 rounded-xl bg-muted/40 border border-border/60 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-foreground mb-0.5">Offer to sort new tabs</div>
                      <div id="offer-to-sort-description" className="text-xs text-muted-foreground leading-relaxed">
                        After you save windows, suggest which of your named collections their tabs belong in. You review
                        every move. Needs the model above.
                      </div>
                    </div>
                    <Switch
                      checked={userPreferences.offerToSortNewTabs !== false}
                      onCheckedChange={(on) => handleUpdatePreference('offerToSortNewTabs', on)}
                      aria-label="Offer to sort new tabs"
                      aria-describedby="offer-to-sort-description"
                    />
                  </div>
                </CardContent>
              </Card>

              <Card style={{ '--stagger-index': 4 } as React.CSSProperties} className="animate-card-cascade card-interactive card-surface-elevated border-border/50 dark:border-border/70 shadow-apple-card hover:shadow-apple-card-hover">
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-foreground text-xl flex items-center gap-2">
                      <Activity className="w-5 h-5 text-primary" />
                      System & Storage Diagnostics
                    </CardTitle>
                    <Badge variant={healthStatus && !healthStatus.valid ? "destructive" : "default"} className="text-xs font-semibold px-2.5 py-0.5">
                      {healthStatus ? (healthStatus.valid ? '✓ Storage Healthy' : `⚠ ${healthStatus.errors.length} ${healthStatus.errors.length === 1 ? 'Problem' : 'Problems'}`) : 'Checking…'}
                    </Badge>
                  </div>
                  <CardDescription className="text-muted-foreground">
                    How much space your library uses, and whether it is stored correctly.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="p-3 rounded-xl bg-muted/40 border border-border/60">
                      <div className="text-2xs font-semibold text-muted-foreground uppercase tracking-wider mb-1">
                        Stored In
                      </div>
                      <div className="text-sm font-bold text-foreground flex items-center gap-1.5">
                        <Database className="w-4 h-4 text-primary" />
                        <span>This browser</span>
                      </div>
                      <div className="text-2xs text-muted-foreground mt-0.5">No size limit</div>
                    </div>

                    <div className="p-3 rounded-xl bg-muted/40 border border-border/60">
                      <div className="text-2xs font-semibold text-muted-foreground uppercase tracking-wider mb-1">
                        Space Utilized
                      </div>
                      <div className="text-sm font-bold text-foreground flex items-center gap-1.5">
                        <HardDrive className="w-4 h-4 text-primary" />
                        <span>{healthStatus ? `${(healthStatus.bytesUsed / 1024).toFixed(1)} KB` : 'Checking...'}</span>
                      </div>
                      <div className="text-2xs text-muted-foreground mt-0.5">On this device only</div>
                    </div>

                    <div className="p-3 rounded-xl bg-muted/40 border border-border/60">
                      <div className="text-2xs font-semibold text-muted-foreground uppercase tracking-wider mb-1">
                        Data Check
                      </div>
                      <div className="text-sm font-bold text-foreground flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-success" />
                        <span>{healthStatus === null ? 'Checking…' : healthStatus.valid ? 'All good' : 'Needs attention'}</span>
                      </div>
                      <div className="text-2xs text-muted-foreground mt-0.5">{healthStatus === null || healthStatus.valid ? 'Every collection is readable' : 'See the problems below'}</div>
                    </div>
                  </div>

                  {healthStatus && healthStatus.errors.length > 0 && (
                    <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/30 text-xs text-destructive space-y-1">
                      <div className="font-bold flex items-center gap-1.5">
                        <ShieldAlert className="w-4 h-4" /> Detected Issues:
                      </div>
                      <ul className="list-disc pl-5 space-y-0.5 text-2xs">
                        {healthStatus.errors.map((err, i) => (
                          <li key={i}>{err}</li>
                        ))}
                      </ul>
                    </div>
                  )}



                  <div className="flex items-center justify-end gap-2 pt-1">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setActiveTab('tools')}
                      className="btn-spring text-xs font-semibold border-border gap-1.5"
                    >
                      <Activity className="w-3.5 h-3.5 text-primary" />
                      Inspect Link Health
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleRunHealthCheck}
                      disabled={isRunningHealthCheck}
                      className="btn-spring text-xs font-semibold border-border gap-1.5"
                    >
                      <RotateCcw className={`w-3.5 h-3.5 ${isRunningHealthCheck ? 'animate-spin' : ''}`} />
                      {isRunningHealthCheck ? 'Checking Storage…' : 'Check Storage'}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* Danger Zone */}
              <Card style={{ '--stagger-index': 5 } as React.CSSProperties} className="animate-card-cascade card-interactive border-destructive/30 bg-destructive/10 shadow-lg">
                <CardHeader>
                  <CardTitle className="text-destructive text-xl flex items-center gap-2">
                    <ShieldAlert className="w-5 h-5 text-destructive" /> Danger Zone
                  </CardTitle>
                  <CardDescription className="text-muted-foreground">
                    Delete all saved and archived collections and Recently Closed history from this browser. Preferences and themes are kept.
                  </CardDescription>
                </CardHeader>
                <CardContent className="pt-2">
                  <AlertDialog open={clearAllConfirm} onOpenChange={setClearAllConfirm}>
                    <AlertDialogTrigger asChild>
                      <Button variant="destructive" className="btn-spring font-bold shadow-lg shadow-destructive/20">
                        <Trash2 className="w-4 h-4 mr-2" /> Clear All Saved Data
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent className="border-border bg-card">
                      <AlertDialogHeader>
                        <AlertDialogTitle className="text-foreground flex items-center gap-2">
                          <ShieldAlert className="w-5 h-5 text-destructive" />
                          Clear all saved data?
                        </AlertDialogTitle>
                        <AlertDialogDescription className="text-muted-foreground pt-2">
                          This deletes <strong className="text-destructive font-semibold">all {allDashboardGroups.length} active and {archivedGroups.length} archived collections</strong>, your Recently Closed history and cached Link Health and Intelligent Grouping results.
                          Preferences and themes are kept. A snapshot of your collections is saved first, so you can restore them from Backups.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter className="pt-4">
                        <AlertDialogCancel className="btn-spring font-semibold">Cancel</AlertDialogCancel>
                        <AlertDialogAction
                          onClick={handleConfirmClearAll}
                          className="btn-spring bg-destructive text-destructive-foreground hover:bg-destructive/90 font-bold shadow-md shadow-destructive/20"
                        >
                          Yes, Clear All Data
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </CardContent>
              </Card>
            </div>
          )}

          {/* Help & Knowledge Hub View */}
          {activeTab === "help" && (
            <HelpCenterView
              onNavigate={(tab, tool) => {
                if (tool) setActiveTool(tool);
                setActiveTab(tab);
              }}
              keyboardShortcutsEnabled={shortcutsEnabled}
            />
          )}
        </ScrollArea>
      )}
    </>
    )}
  </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AppContent />
      </ToastProvider>
    </ErrorBoundary>
  );
}
