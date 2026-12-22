// =============================================================================
// TwoTab Intelligent Tab Grouping — Choose which collections to organize
// =============================================================================
// The first step of Intelligent Grouping. Collections with an automatic name
// (saved windows, imports) are selected by default; collections the user
// named are listed separately and left alone unless the user selects them.
// Only the selected collections are scanned and changed.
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
import { Sparkles } from 'lucide-react';
import { type TabGroup, getRelativeTime } from '@/lib/storage';
import { collectionName } from '@/lib/collectionName';
import { defaultGroupingScope, hasAutomaticName } from '@/lib/semantic/scope';
import { LARGE_GROUPING_SELECTION } from '@/lib/semantic/constants';

interface GroupingScopeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** All active collections. */
  groups: TabGroup[];
  /** Called with the selected collections, in library order. */
  onConfirm: (selected: TabGroup[]) => void;
}

const tabsLabel = (n: number) => `${n} ${n === 1 ? 'tab' : 'tabs'}`;

interface SectionProps {
  title: string;
  hint: string;
  groups: TabGroup[];
  selected: Set<number>;
  onToggle: (id: number) => void;
  onToggleAll: (ids: number[], select: boolean) => void;
}

const ScopeSection: React.FC<SectionProps> = ({ title, hint, groups, selected, onToggle, onToggleAll }) => {
  if (groups.length === 0) return null;
  const ids = groups.map((g) => g.id);
  const allSelected = ids.every((id) => selected.has(id));
  const headingId = `scope-${title.replace(/\W+/g, '-').toLowerCase()}`;

  return (
    <section aria-labelledby={headingId} className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          <h3 id={headingId} className="text-xs font-semibold text-foreground">
            {title}
          </h3>
          <p className="text-[11px] text-muted-foreground">{hint}</p>
        </div>
        <button
          type="button"
          onClick={() => onToggleAll(ids, !allSelected)}
          className="shrink-0 text-[11px] font-medium text-primary hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {allSelected ? 'Select none' : 'Select all'}
        </button>
      </div>
      <ul className="space-y-1">
        {groups.map((group) => {
          const count = group.tabs?.length ?? 0;
          return (
            <li key={group.id}>
              <label className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg border border-border/60 bg-card hover:bg-muted/40 cursor-pointer text-xs">
                <input
                  type="checkbox"
                  checked={selected.has(group.id)}
                  onChange={() => onToggle(group.id)}
                  className="w-4 h-4 rounded border-border accent-primary cursor-pointer shrink-0"
                />
                <span dir="auto" className="font-medium text-foreground truncate flex-1 min-w-0">
                  {collectionName(group)}
                </span>
                <span className="text-muted-foreground shrink-0">{tabsLabel(count)}</span>
                <span className="text-muted-foreground shrink-0 hidden sm:inline">· {getRelativeTime(group.date)}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

export const GroupingScopeDialog: React.FC<GroupingScopeDialogProps> = ({ open, onOpenChange, groups, onConfirm }) => {
  const [selected, setSelected] = useState<Set<number>>(() => defaultGroupingScope(groups));

  // Start from the default selection each time the dialog opens.
  useEffect(() => {
    if (open) setSelected(defaultGroupingScope(groups));
  }, [open]);

  const automatic = useMemo(() => groups.filter(hasAutomaticName), [groups]);
  const named = useMemo(() => groups.filter((g) => !hasAutomaticName(g)), [groups]);
  const chosen = useMemo(() => groups.filter((g) => selected.has(g.id)), [groups, selected]);
  const chosenTabs = chosen.reduce((sum, g) => sum + (g.tabs?.length ?? 0), 0);
  const isLarge = chosenTabs >= LARGE_GROUPING_SELECTION;

  const toggle = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAll = (ids: number[], select: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (select) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px] p-0 gap-0 flex flex-col max-h-[80vh] overflow-hidden rounded-2xl bg-card border-border shadow-xl">
        <DialogHeader className="shrink-0 p-6 pb-4 space-y-2.5 border-b border-border">
          <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
            <Sparkles className="w-5 h-5" />
          </div>
          <DialogTitle className="text-base font-bold text-foreground tracking-tight">
            Choose collections to organize
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground leading-relaxed">
            TwoTab groups related tabs from the collections you choose. You review every group before anything
            changes, and tabs that fit no group stay where they are.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar scroll-fade-bottom p-6 space-y-5">
          <ScopeSection
            title="Unsorted collections"
            hint="Saved windows and imports that you have not named."
            groups={automatic}
            selected={selected}
            onToggle={toggle}
            onToggleAll={toggleAll}
          />
          <ScopeSection
            title="Your named collections"
            hint="Left as they are unless you select them."
            groups={named}
            selected={selected}
            onToggle={toggle}
            onToggleAll={toggleAll}
          />
        </div>

        <DialogFooter className="shrink-0 bg-card border-t border-border px-6 py-4 relative z-10 flex sm:justify-between items-center gap-2">
          <p className="text-[11px] text-muted-foreground" aria-live="polite">
            {chosen.length === 0
              ? 'Select at least one collection.'
              : chosenTabs < 2
                ? 'Select collections with at least 2 tabs in total.'
                : `${chosenTabs.toLocaleString()} ${chosenTabs === 1 ? 'tab' : 'tabs'} from ${chosen.length} ${
                    chosen.length === 1 ? 'collection' : 'collections'
                  }${isLarge ? '. This can take several minutes; you will see progress and can cancel.' : ''}`}
          </p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} className="rounded-lg text-xs">
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={chosenTabs < 2}
              onClick={() => {
                onOpenChange(false);
                onConfirm(chosen);
              }}
              className="rounded-lg text-xs gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90 font-medium"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Organize
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
