import React, { useEffect, useState } from 'react';
import {
  getGroups,
  getArchivedGroups,
  deleteGroupFromAnyList,
  getRelativeTime,
  type TabGroup,
  getSafeDomain,
  formatDisplayUrl,
  getFaviconUrl,
  describeRestore,
  getUserPreferences,
  type UserPreferences,
  DEFAULT_USER_PREFERENCES,
} from '@/lib/storage';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertTriangle,
  Plus,
  Layers,
  ExternalLink,
  RotateCcw,
  Trash2,
  Globe,
  ChevronDown,
  ArrowRight,
  Clock,
  Sparkles,
  Bookmark,
  Monitor,
  Palette,
  X,
} from 'lucide-react';
import { LARGE_RESTORE, RestoreConfirmDialog } from '@/components/RestoreConfirmDialog';
import { IMPORT_HASH, openDashboard } from '@/lib/dashboardTab';
import { collectionName } from '@/lib/collectionName';
import { takeNotice, type Notice } from '@/lib/notices';
import { describeSave, requestSave } from '@/lib/saveReport';
import { useTheme } from '@/hooks/useTheme';
import { useCommandShortcuts } from '@/hooks/useCommandShortcuts';
import { THEME_PALETTES } from '@/lib/theme';
import { Separator } from '@/components/ui/separator';

interface DeleteConfirmState {
  id: number;
  title: string;
}

/** Shows the dashboard and gets out of its way. */
const showDashboard = (hash?: string) =>
  openDashboard(hash).then(
    () => window.close(),
    (e) => console.error('[TwoTab Popup] Could not open the dashboard:', e)
  );

const handleOpenDashboard = () => showDashboard();

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean; error: Error | null }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('[TwoTab Popup] Uncaught rendering error:', error, errorInfo);
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="w-[360px] p-6 text-center bg-card text-foreground flex flex-col items-center justify-center min-h-[300px] space-y-3">
          <div className="w-12 h-12 rounded-full bg-destructive/15 text-destructive flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h3 className="font-bold text-sm">Something went wrong</h3>
          <p className="text-xs text-muted-foreground leading-relaxed">
            {this.state.error?.message || 'An unexpected error occurred in TwoTab popup.'}
          </p>
          <div className="flex items-center gap-2 pt-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => this.setState({ hasError: false, error: null })}
              className="text-xs"
            >
              Retry
            </Button>
            <Button
              size="sm"
              onClick={handleOpenDashboard}
              className="text-xs bg-primary text-primary-foreground"
            >
              Open Dashboard
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function PopupContent() {
  const { themeMode, resolvedTheme, setThemeMode } = useTheme();
  const [groups, setGroups] = useState<TabGroup[]>([]);
  const [archivedCount, setArchivedCount] = useState(0);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [userPreferences, setUserPreferencesState] = useState<UserPreferences>(DEFAULT_USER_PREFERENCES);
  const shortcuts = useCommandShortcuts(!!userPreferences.keyboardShortcutsEnabled);
  const [isSaving, setIsSaving] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<DeleteConfirmState | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  /** A large collection waiting for the user to confirm its restore. */
  const [restoreConfirm, setRestoreConfirm] = useState<TabGroup | null>(null);
  /** The collection being restored, while the background opens its tabs. */
  const [restoringId, setRestoringId] = useState<number | null>(null);
  /** What happened while the popup was closed (the last save or restore). */
  const [notice, setNotice] = useState<Notice | null>(null);

  const showMessage = (text: string, type: 'success' | 'error' = 'success') => {
    setMessage({ type, text });
    setTimeout(() => setMessage(null), 5000);
  };

  const loadData = async () => {
    try {
      const [groupsData, archived, prefs] = await Promise.all([
        getGroups(),
        getArchivedGroups(),
        getUserPreferences(),
      ]);
      setArchivedCount(archived.length);
      setLoadState('ready');
      setGroups(groupsData.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()));
      setUserPreferencesState(prefs);

      try {
        // Mirrors read by public/theme-init.js before the next paint
        localStorage.setItem('twotab_oled', prefs.oledBlack ? 'true' : 'false');
        localStorage.setItem('twotab_ui_scale', prefs.uiScale || 'standard');
      } catch {
        /* storage may be unavailable; the theme still applies after mount */
      }
      if (typeof document !== 'undefined') {
        if (prefs.oledBlack) {
          document.documentElement.classList.add('oled-true-black');
        } else {
          document.documentElement.classList.remove('oled-true-black');
        }
        document.documentElement.setAttribute('data-ui-scale', prefs.uiScale || 'standard');
      }
    } catch (e) {
      console.error('Error loading popup data:', e);
      setLoadState('error');
    }
  };

  useEffect(() => {
    loadData();
    takeNotice().then((waiting) => waiting && setNotice(waiting));
  }, []);

  /**
   * All saves go through the background service worker so that one code path
   * applies the eligibility rules (protected pinned tabs, internal pages,
   * dormant-tab unwrapping) and closes only the tabs that were saved.
   */
  const save = async (action: 'saveActiveTab' | 'saveTabs' | 'saveAllWindows') => {
    setIsSaving(true);
    setNotice(null);
    try {
      const { text, type } = describeSave(await requestSave(action));
      showMessage(text, type);
      await loadData();
    } catch (e: any) {
      console.error(`[TwoTab Popup] ${action} failed:`, e);
      showMessage(`Could not save: ${e?.message || 'unknown error'}`, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveCurrentTab = () => save('saveActiveTab');
  const handleSaveCurrentWindow = () => save('saveTabs');
  const handleSaveAllWindows = () => save('saveAllWindows');

  const handleConfirmDelete = async () => {
    if (!deleteConfirm) return;
    try {
      await deleteGroupFromAnyList(deleteConfirm.id);
      setDeleteConfirm(null);
      await loadData();
    } catch (e: any) {
      console.error('Error deleting group:', e);
      // Close the dialog so the error toast is visible and announced.
      setDeleteConfirm(null);
      showMessage(`Could not delete: ${e?.message || 'unknown error'}`, 'error');
    }
  };

  /**
   * The background restores: Chrome closes this popup as soon as the new window
   * takes focus, and a restore running here would stop part-way.
   */
  const handleRestoreGroup = (group: TabGroup) => {
    if (group.tabs.length > LARGE_RESTORE) setRestoreConfirm(group);
    else void restore(group);
  };

  const restore = async (group: TabGroup) => {
    if (restoringId !== null) return;
    setRestoringId(group.id);
    try {
      const response = await new Promise<any>((resolve, reject) => {
        chrome.runtime.sendMessage({ action: 'restoreGroup', groupId: group.id }, (res) => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
          else resolve(res);
        });
      });
      if (response?.status === 'busy') return;
      if (response?.status !== 'success') throw new Error(response?.message);
      // Still open, so show the result here instead of the next time.
      await takeNotice();
      const { text, type } = describeRestore(response.result);
      showMessage(text, type);
      if (response.result.removed) await loadData();
    } catch (e: any) {
      console.error('Error restoring group:', e);
      await takeNotice();
      showMessage(`Could not restore: ${e?.message || 'unknown error'}`, 'error');
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <div className="relative w-[360px] max-w-[360px] min-h-[440px] max-h-[580px] bg-background text-foreground flex flex-col font-sans select-none overflow-hidden border border-border/70 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.7)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]">
      {/* Decorative ambient background glows */}
      <div className="absolute -top-10 -right-10 w-28 h-28 bg-primary/15 rounded-full blur-2xl pointer-events-none" />
      <div className="absolute -bottom-10 -left-10 w-28 h-28 bg-primary/10 rounded-full blur-2xl pointer-events-none" />

      {/* Delete Confirmation Dialog */}
      <Dialog open={!!deleteConfirm} onOpenChange={(open) => !open && setDeleteConfirm(null)}>
        <DialogContent className="border-border bg-card max-w-[320px] p-5">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold text-foreground flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-destructive" />
              Delete Collection
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground pt-1 leading-relaxed">
              Are you sure you want to delete <strong className="text-foreground">"{deleteConfirm?.title}"</strong>? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-row justify-end gap-2 pt-3">
            <Button size="sm" variant="outline" onClick={() => setDeleteConfirm(null)} className="h-7 text-xs">
              Cancel
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={handleConfirmDelete}
              className="h-7 text-xs font-bold shadow-sm shadow-destructive/20"
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <RestoreConfirmDialog
        groups={restoreConfirm ? [restoreConfirm] : null}
        prefs={userPreferences}
        onCancel={() => setRestoreConfirm(null)}
        onConfirm={() => {
          const group = restoreConfirm!;
          setRestoreConfirm(null);
          void restore(group);
        }}
        className="max-w-[320px] p-5"
      />

      {/* 1. Header (Compact Top Bar) */}
      <header className="flex items-center justify-between px-4 py-2.5 border-b border-border/70 bg-card/90 dark:bg-card/80 backdrop-blur-xl shrink-0 relative z-20 shadow-[0_1px_2px_0_rgba(15,23,42,0.03)] dark:shadow-[0_2px_6px_0_rgba(0,0,0,0.3)]">
        <div className="flex items-center gap-2">
          <img 
            src="/icons/logo.png" 
            alt="TwoTab" 
            className="w-6 h-6 object-contain shrink-0 drop-shadow-xs"
          />
          <span className="font-extrabold text-sm bg-clip-text text-transparent bg-gradient-to-r from-primary to-primary/80 tracking-tight">
            TwoTab
          </span>
        </div>

        <div className="flex items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 rounded-lg border border-border/70 bg-card hover:bg-muted/70 text-primary shadow-[inset_0_1px_0_0_rgba(255,255,255,0.7),0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.3)] transition-colors"
                title={`Theme: ${themeMode} (${resolvedTheme})`}
              >
                <Palette className="w-3.5 h-3.5 text-primary" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56 p-1.5 bg-popover border-border shadow-apple-popover text-popover-foreground rounded-xl">
              <DropdownMenuItem
                onClick={(e) => setThemeMode('system', e)}
                role="menuitemradio"
                aria-checked={themeMode === 'system'}
                className={`cursor-pointer text-xs font-medium py-1.5 px-2 rounded-lg flex items-center justify-between hover:bg-muted focus:bg-muted ${
                  themeMode === 'system' ? 'text-primary font-semibold bg-primary/10' : ''
                }`}
              >
                <div className="flex items-center gap-2">
                  <Monitor className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>System Preference</span>
                </div>
                {themeMode === 'system' && <span className="text-xs text-primary font-bold">✓</span>}
              </DropdownMenuItem>

              <Separator className="my-1 bg-border/60" />

              <div className="px-2 py-0.5 text-2xs font-semibold text-muted-foreground uppercase tracking-wider">
                Dark Palettes
              </div>
              {THEME_PALETTES.filter(p => p.category === 'dark').map((palette) => (
                <DropdownMenuItem
                  key={palette.id}
                  onClick={(e) => setThemeMode(palette.id, e)}
                  role="menuitemradio"
                  aria-checked={themeMode === palette.id}
                  className={`cursor-pointer text-xs font-medium py-1 px-2 rounded-lg flex items-center justify-between hover:bg-muted focus:bg-muted ${
                    themeMode === palette.id ? 'text-primary font-semibold bg-primary/10' : ''
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <div 
                      className="w-3.5 h-3.5 rounded-full border border-white/20 flex items-center justify-center shrink-0 shadow-xs"
                      style={{ backgroundColor: palette.bgHex }}
                    >
                      <div className="w-1 h-1 rounded-full" style={{ backgroundColor: palette.accentHex }} />
                    </div>
                    <span className="truncate">{palette.name}</span>
                  </div>
                  {themeMode === palette.id && <span className="text-xs text-primary font-bold shrink-0">✓</span>}
                </DropdownMenuItem>
              ))}

              <Separator className="my-1 bg-border/60" />

              <div className="px-2 py-0.5 text-2xs font-semibold text-muted-foreground uppercase tracking-wider">
                Light Palettes
              </div>
              {THEME_PALETTES.filter(p => p.category === 'light').map((palette) => (
                <DropdownMenuItem
                  key={palette.id}
                  onClick={(e) => setThemeMode(palette.id, e)}
                  role="menuitemradio"
                  aria-checked={themeMode === palette.id}
                  className={`cursor-pointer text-xs font-medium py-1 px-2 rounded-lg flex items-center justify-between hover:bg-muted focus:bg-muted ${
                    themeMode === palette.id ? 'text-primary font-semibold bg-primary/10' : ''
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <div 
                      className="w-3.5 h-3.5 rounded-full border border-black/10 flex items-center justify-center shrink-0 shadow-xs"
                      style={{ backgroundColor: palette.bgHex }}
                    >
                      <div className="w-1 h-1 rounded-full" style={{ backgroundColor: palette.accentHex }} />
                    </div>
                    <span className="truncate">{palette.name}</span>
                  </div>
                  {themeMode === palette.id && <span className="text-xs text-primary font-bold shrink-0">✓</span>}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            variant="ghost"
            size="sm"
            onClick={handleOpenDashboard}
            className="h-7 px-2.5 text-xs font-medium text-foreground hover:text-primary rounded-lg border border-border/70 bg-card hover:bg-muted/70 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.7),0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.3)] flex items-center gap-1.5 transition-colors"
            title="Open Full Dashboard in new tab"
          >
            <span className="text-2xs">Dashboard</span>
            <ExternalLink className="w-3.5 h-3.5 text-muted-foreground" />
          </Button>
        </div>
      </header>

      {/* The result of the last save or restore, when the popup was not open to show it */}
      {notice && (
        <div
          role={notice.type === 'error' ? 'alert' : 'status'}
          className={`mx-3.5 mt-3 px-3 py-2 rounded-lg border text-xs flex items-start gap-2 shrink-0 relative z-10 ${
            notice.type === 'error' ? 'border-destructive/40 bg-destructive/10 text-foreground' : 'border-primary/30 bg-primary/10 text-foreground'
          }`}
        >
          <span className="flex-1 leading-relaxed">{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss"
            className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 2. Primary Quick-Action Controls */}
      <section className="p-3.5 pb-2 shrink-0 relative z-10">
        <div className="flex items-center gap-2">
          {/* Action 1: Save Current Tab (Secondary/Outline) */}
          <Button
            onClick={handleSaveCurrentTab}
            disabled={isSaving}
            variant="outline"
            className="btn-spring flex-1 h-9 text-xs font-semibold border border-border/80 bg-card hover:bg-muted/70 text-foreground shadow-[inset_0_1px_0_0_rgba(255,255,255,0.7),0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.3)] hover:border-primary/40 rounded-lg"
            title="Save this tab and close it"
          >
            <Plus className="w-3.5 h-3.5 mr-1 text-primary shrink-0" />
            <span className="truncate">Save Tab</span>
          </Button>

          {/* Action 2: Save Window (Primary Brand Fill) with Dropdown */}
          <div className="flex flex-1 rounded-lg shadow-sm shadow-primary/25 overflow-hidden">
            <Button
              onClick={handleSaveCurrentWindow}
              disabled={isSaving}
              variant="default"
              group="splitLeft"
              className="btn-spring flex-1 h-9 text-xs font-bold bg-gradient-to-b from-primary via-primary to-primary/95 text-primary-foreground shadow-[inset_0_1px_0_0_rgba(255,255,255,0.25)] hover:opacity-95"
              title="Save this window's tabs and close them. Pinned tabs and browser pages stay open."
            >
              <Bookmark className="w-3.5 h-3.5 mr-1 shrink-0" />
              <span className="truncate">{isSaving ? 'Saving...' : 'Save Window'}</span>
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
                  className="btn-spring h-9 w-7 bg-gradient-to-b from-primary via-primary to-primary/95 text-primary-foreground border-l border-primary-foreground/20 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.25)] hover:opacity-95"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52 p-1 bg-popover border-border shadow-apple-popover rounded-xl text-popover-foreground">
                <DropdownMenuItem
                  onClick={handleSaveCurrentWindow}
                  className="cursor-pointer py-1.5 px-2 text-xs font-medium rounded-lg flex items-center justify-between hover:bg-muted focus:bg-muted"
                >
                  <div className="flex items-center gap-2">
                    <Bookmark className="w-3.5 h-3.5 text-primary" />
                    <span>Save Current Window</span>
                  </div>
                  {shortcuts['save-window'] && (
                    <kbd className="text-2xs bg-muted/80 px-1 py-0.5 rounded font-mono text-muted-foreground">{shortcuts['save-window']}</kbd>
                  )}
                </DropdownMenuItem>

                <DropdownMenuItem
                  onClick={handleSaveAllWindows}
                  className="cursor-pointer py-1.5 px-2 text-xs font-medium rounded-lg flex items-center justify-between hover:bg-muted focus:bg-muted"
                >
                  <div className="flex items-center gap-2">
                    <Layers className="w-3.5 h-3.5 text-primary" />
                    <span>Save All Windows</span>
                  </div>
                  {shortcuts['save-all-windows'] && (
                    <kbd className="text-2xs bg-muted/80 px-1 py-0.5 rounded font-mono text-muted-foreground">{shortcuts['save-all-windows']}</kbd>
                  )}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </section>

      {/* 3. Recent Stashes Deck */}
      <section className="flex-1 flex flex-col min-h-0 px-3.5 pb-3">
        <div className="shrink-0 flex items-center justify-between py-1.5 px-0.5">
          <span className="text-2xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <Clock className="w-3 h-3 text-primary" /> Recent Collections
          </span>
          {groups.length > 0 && (
            <span className="text-2xs font-semibold text-muted-foreground bg-card px-2 py-0.5 rounded-full border border-border/60 shadow-2xs">
              {groups.length} {groups.length === 1 ? 'collection' : 'collections'}
            </span>
          )}
        </div>

        {loadState === 'loading' ? (
          // Storage answers within a frame or two; saying "no collections" meanwhile would alarm.
          <div className="flex-1" aria-busy="true" />
        ) : loadState === 'error' ? (
          <div role="alert" className="p-5 my-auto text-center border border-destructive/40 rounded-xl bg-destructive/5 space-y-2">
            <p className="text-xs font-semibold text-foreground">Your collections could not be read</p>
            <p className="text-xs text-muted-foreground leading-relaxed">They are not deleted. Close this popup and open it again.</p>
            <Button size="sm" variant="outline" onClick={loadData} className="h-7 text-xs">
              Try Again
            </Button>
          </div>
        ) : groups.length === 0 ? (
          <div className="p-5 my-auto text-center border border-dashed border-border/70 rounded-xl bg-card/20 flex flex-col items-center justify-center">
            <div className="w-10 h-10 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center mb-2 text-primary animate-float">
              <Sparkles className="w-5 h-5" />
            </div>
            <p className="text-xs font-semibold text-foreground mb-0.5">
              {archivedCount > 0 ? 'Everything is in the Archive' : 'No saved collections yet'}
            </p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {archivedCount > 0
                ? `Your ${archivedCount} archived ${archivedCount === 1 ? 'collection is' : 'collections are'} in the dashboard, under Archive.`
                : 'Save Window saves the tabs of this window and closes them. You can restore them any time.'}
            </p>
            {archivedCount === 0 && (
              <Button variant="outline" size="sm" onClick={() => showDashboard(IMPORT_HASH)} className="mt-3 h-7 text-xs">
                Import from OneTab…
              </Button>
            )}
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar space-y-2 pb-1 -mr-2.5 pr-2.5">
            {groups.slice(0, 3).map((group, idx) => (
              <div
                key={group.id}
                style={{ '--stagger-index': idx } as React.CSSProperties}
                className="animate-card-cascade card-interactive card-surface-elevated border border-border/50 dark:border-border/70 hover:border-primary/40 rounded-xl p-2.5 space-y-2 shadow-popup-card hover:shadow-popup-card-hover"
              >
                {/* Stash Header */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                    <h3 dir="auto" className="font-semibold text-xs text-foreground truncate" title={collectionName(group)}>
                      {collectionName(group)}
                    </h3>
                    <span className="text-2xs text-muted-foreground shrink-0">
                      • {getRelativeTime(group.date)}
                    </span>
                  </div>
                  <Badge variant="indigo" className="text-2xs px-1.5 py-0 h-4 shrink-0 font-medium">
                    {group.tabs.length} {group.tabs.length === 1 ? 'tab' : 'tabs'}
                  </Badge>
                </div>

                {/* Tab Previews (1–2 tabs) */}
                <div className="space-y-1 bg-muted/40 dark:bg-background/60 p-2 rounded-lg border border-border/40 shadow-[inset_0_1px_2px_rgba(0,0,0,0.03)] dark:shadow-[inset_0_1px_2px_rgba(0,0,0,0.2)]">
                  {group.tabs.slice(0, 2).map((tab, i) => {
                    const domain = getSafeDomain(tab.url);
                    return (
                      <div key={i} className="tab-row-hover flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground group/tablink">
                        <div className="w-3.5 h-3.5 rounded bg-muted/80 flex items-center justify-center shrink-0">
                          {domain ? (
                            <img
                              src={getFaviconUrl(tab.url, 16)}
                              alt=""
                              className={`w-3 h-3 opacity-90 group-hover/tablink:opacity-100 shrink-0 ${userPreferences.faviconStyle === 'monochrome' ? 'favicon-monochrome' : ''}`}
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                            />
                          ) : (
                            <Globe className="w-3 h-3 text-muted-foreground shrink-0" />
                          )}
                        </div>
                        <a dir="auto"
                          href={tab.url}
                          target="_blank"
                          rel="noreferrer"
                          className="truncate flex-1 text-2xs font-medium hover:text-primary transition-colors"
                        >
                          {tab.title || formatDisplayUrl(tab.url)}
                        </a>
                      </div>
                    );
                  })}
                  {group.tabs.length > 2 && (
                    <div className="text-2xs text-muted-foreground font-medium pl-5 pt-0.5">
                      +{group.tabs.length - 2} more {group.tabs.length - 2 === 1 ? 'tab' : 'tabs'}
                    </div>
                  )}
                </div>

                {/* Card Actions */}
                <div className="flex items-center justify-between pt-0.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setDeleteConfirm({ id: group.id, title: collectionName(group) })}
                    aria-label={`Delete ${collectionName(group)}`}
                    className="btn-spring h-6 px-2 text-2xs text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-md transition-colors"
                  >
                    <Trash2 className="w-3 h-3 mr-1" /> Delete
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => handleRestoreGroup(group)}
                    aria-label={`Restore ${collectionName(group)}, ${group.tabs.length} ${group.tabs.length === 1 ? 'tab' : 'tabs'}`}
                    disabled={restoringId !== null}
                    aria-busy={restoringId === group.id}
                    className="btn-spring h-6 px-2.5 text-2xs font-semibold bg-primary/15 hover:bg-primary/25 text-primary border border-primary/25 rounded-md shadow-2xs flex items-center gap-1 transition-colors"
                  >
                    <RotateCcw className="w-3 h-3 text-primary" /> {restoringId === group.id ? 'Restoring…' : 'Restore'}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 4. Footer & Navigation Link */}
      <footer className="p-3 border-t border-border/70 bg-card shrink-0 relative z-20">
        <Button
          variant="outline"
          onClick={handleOpenDashboard}
          className="w-full h-8 text-xs font-semibold text-foreground hover:text-primary hover:border-primary/40 bg-card hover:bg-primary/5 border border-border/70 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.7),0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.3)] transition-all flex items-center justify-center gap-1.5 group rounded-lg"
        >
          <span>View All Saved Tabs in Dashboard</span>
          <ArrowRight className="w-3.5 h-3.5 text-primary transition-transform group-hover:translate-x-0.5" />
        </Button>
      </footer>

      {/* Toast Notification Alert */}
      {message && (
        <div role={message.type === 'error' ? 'alert' : 'status'} className={`fixed bottom-14 left-1/2 -translate-x-1/2 z-50 px-3 py-1.5 rounded-xl shadow-xl backdrop-blur-xl border text-2xs font-semibold flex items-center gap-1.5 animate-toast ${
          message.type === 'success' ? 'bg-card/95 border-primary/40 text-foreground' : 'bg-card/95 border-destructive/40 text-destructive'
        }`}>
          <span>{message.type === 'success' ? '✓' : '⚠'}</span>
          <span>{message.text}</span>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PopupContent />
    </ErrorBoundary>
  );
}
