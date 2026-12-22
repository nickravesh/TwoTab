// =============================================================================
// TwoTab Intelligent Tab Grouping — Review moves of new tabs
// =============================================================================
// Shows where TwoTab proposes to move tabs of recently saved windows: one
// section per destination collection, every tab ticked by default. Only the
// ticked tabs are moved; the rest, and tabs that fit no collection, stay
// where they are.
// =============================================================================

import React, { useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ChevronDown, ChevronRight, FolderInput, Loader2 } from 'lucide-react';
import { type TabGroup, formatDisplayUrl } from '@/lib/storage';
import { collectionName } from '@/lib/collectionName';
import type { SortProposal, TabMove } from '@/lib/semantic/tabSorting';

interface SortTabsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  proposal: SortProposal | null;
  /** The active collections, to show names. */
  groups: TabGroup[];
  /** Moves the ticked tabs; resolves true when done, so the dialog closes. */
  onApply: (moves: TabMove[]) => Promise<boolean>;
}

const tabsLabel = (n: number) => `${n} ${n === 1 ? 'tab' : 'tabs'}`;
const keyOf = (m: Pick<TabMove, 'fromGroupId' | 'tabIndex'>) => `${m.fromGroupId}:${m.tabIndex}`;

export const SortTabsDialog: React.FC<SortTabsDialogProps> = ({ open, onOpenChange, proposal, groups, onApply }) => {
  const moves = proposal?.moves ?? [];
  const staying = proposal?.staying ?? [];
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [showStaying, setShowStaying] = useState(false);
  const [isApplying, setIsApplying] = useState(false);

  useEffect(() => {
    if (open) {
      setTicked(new Set(moves.map(keyOf)));
      setShowStaying(false);
      setIsApplying(false);
    }
  }, [open, proposal]);

  const nameOf = useMemo(() => new Map(groups.map((g) => [g.id, collectionName(g)])), [groups]);
  const sections = useMemo(() => {
    const byDestination = new Map<number, TabMove[]>();
    for (const m of moves) {
      const list = byDestination.get(m.toGroupId) ?? [];
      list.push(m);
      byDestination.set(m.toGroupId, list);
    }
    return [...byDestination.entries()];
  }, [moves]);

  const chosen = moves.filter((m) => ticked.has(keyOf(m)));
  const total = moves.length + staying.length;

  const toggle = (key: string) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const toggleAll = (keys: string[], select: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      for (const k of keys) {
        if (select) next.add(k);
        else next.delete(k);
      }
      return next;
    });

  const apply = async () => {
    setIsApplying(true);
    try {
      if (await onApply(chosen)) onOpenChange(false);
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !isApplying && onOpenChange(next)}>
      <DialogContent className="sm:max-w-[560px] p-0 gap-0 flex flex-col max-h-[80vh] overflow-hidden rounded-2xl bg-card border-border shadow-xl">
        <DialogHeader className="shrink-0 p-6 pb-4 space-y-2.5 border-b border-border">
          <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
            <FolderInput className="w-5 h-5" />
          </div>
          <DialogTitle className="text-base font-bold text-foreground tracking-tight">Sort new tabs</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground leading-relaxed">
            {moves.length > 0
              ? 'These tabs from your recent saves look like they belong in collections you named. Untick any you want to leave where they are.'
              : `None of the ${tabsLabel(total)} clearly fits one of your named collections, so they stay where they are.`}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar scroll-fade-bottom p-6 space-y-5">
          {sections.map(([destinationId, list]) => {
            const keys = list.map(keyOf);
            const allTicked = keys.every((k) => ticked.has(k));
            const headingId = `sort-destination-${destinationId}`;
            return (
              <section key={destinationId} aria-labelledby={headingId} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <h3 id={headingId} className="text-xs font-semibold text-foreground truncate">
                    Move to {nameOf.get(destinationId) ?? 'a collection'}{' '}
                    <span className="font-normal text-muted-foreground">({tabsLabel(list.length)})</span>
                  </h3>
                  <button
                    type="button"
                    onClick={() => toggleAll(keys, !allTicked)}
                    className="shrink-0 text-[11px] font-medium text-primary hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {allTicked ? 'Select none' : 'Select all'}
                  </button>
                </div>
                <ul className="space-y-1">
                  {list.map((m) => (
                    <li key={keyOf(m)}>
                      <label className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg border border-border/60 bg-card hover:bg-muted/40 cursor-pointer text-xs">
                        <input
                          type="checkbox"
                          checked={ticked.has(keyOf(m))}
                          onChange={() => toggle(keyOf(m))}
                          className="w-4 h-4 rounded border-border accent-primary cursor-pointer shrink-0"
                        />
                        <span className="min-w-0 flex-1">
                          <span dir="auto" className="block font-medium text-foreground truncate">{m.tab.title || m.tab.url}</span>
                          <span className="block text-[11px] text-muted-foreground truncate">
                            {formatDisplayUrl(m.tab.url)} · from {nameOf.get(m.fromGroupId) ?? 'a saved window'}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}

          {staying.length > 0 && (
            <section className="space-y-1.5">
              <button
                type="button"
                onClick={() => setShowStaying((v) => !v)}
                aria-expanded={showStaying}
                aria-controls="sort-staying-list"
                className="flex items-center gap-1 text-xs font-semibold text-foreground rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {showStaying ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                Staying where they are ({tabsLabel(staying.length)})
              </button>
              {showStaying && (
                <ul id="sort-staying-list" className="space-y-1 pl-4">
                  {staying.map((s) => (
                    <li dir="auto" key={keyOf(s)} className="text-xs text-muted-foreground truncate">
                      {s.tab.title || s.tab.url}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>

        <DialogFooter className="shrink-0 bg-card border-t border-border px-6 py-4 relative z-10 flex sm:justify-between items-center gap-2">
          <p className="text-[11px] text-muted-foreground" aria-live="polite">
            {moves.length > 0 ? `${chosen.length} of ${tabsLabel(moves.length)} selected` : ''}
          </p>
          <div className="flex items-center gap-2">
            {moves.length > 0 ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                  disabled={isApplying}
                  className="rounded-lg text-xs"
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  onClick={apply}
                  disabled={chosen.length === 0 || isApplying}
                  aria-busy={isApplying}
                  className="rounded-lg text-xs gap-1.5"
                >
                  {isApplying && <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                  Move {tabsLabel(chosen.length)}
                </Button>
              </>
            ) : (
              <Button size="sm" onClick={() => onOpenChange(false)} className="rounded-lg text-xs">
                Done
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
