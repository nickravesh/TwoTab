// =============================================================================
// TwoTab Intelligent Tab Grouping — "Sort new tabs" prompt on the dashboard
// =============================================================================
// Shown above the collections when windows were saved since the user last
// sorted and the on-device model is already downloaded. Nothing runs until
// the user chooses "Sort new tabs"; "Not now" hides it until the next save.
// From then on the banner also has "Don't offer again".
// =============================================================================

import React from 'react';
import { Button } from '@/components/ui/button';
import { FolderInput, X } from 'lucide-react';

interface SortNewTabsBannerProps {
  tabCount: number;
  busy?: boolean;
  onSort: () => void;
  onDismiss: () => void;
  /** Given once the user has said "Not now" before: turns the offer off for good. */
  onTurnOff?: () => void;
}

export const SortNewTabsBanner: React.FC<SortNewTabsBannerProps> = ({ tabCount, busy, onSort, onDismiss, onTurnOff }) => (
  <div
    role="region"
    aria-label="New tabs to sort"
    className="mx-8 mt-6 -mb-2 shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3"
  >
    <div className="flex items-start gap-3 min-w-0">
      <FolderInput className="w-4 h-4 text-primary mt-0.5 shrink-0" aria-hidden="true" />
      <p className="text-xs text-foreground leading-relaxed">
        You saved {tabCount} {tabCount === 1 ? 'tab' : 'tabs'} since you last sorted.{' '}
        <span className="text-muted-foreground">TwoTab can suggest which of your named collections they belong in.</span>
      </p>
    </div>
    <div className="flex flex-wrap items-center justify-end gap-2 shrink-0 self-end sm:self-auto">
      {onTurnOff && (
        <Button variant="ghost" size="sm" onClick={onTurnOff} className="h-8 text-xs text-muted-foreground hover:text-foreground">
          Don't offer again
        </Button>
      )}
      <Button variant="ghost" size="sm" onClick={onDismiss} className="h-8 text-xs gap-1 text-muted-foreground hover:text-foreground">
        <X className="w-3.5 h-3.5" aria-hidden="true" />
        Not now
      </Button>
      <Button size="sm" onClick={onSort} disabled={busy} aria-busy={busy} className="h-8 text-xs gap-1.5">
        <FolderInput className="w-3.5 h-3.5" aria-hidden="true" />
        Sort new tabs
      </Button>
    </div>
  </div>
);
