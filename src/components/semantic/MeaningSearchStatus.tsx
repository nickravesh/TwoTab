// =============================================================================
// TwoTab Intelligent Tab Grouping — Status of search by meaning
// =============================================================================
// A one-line, non-blocking status under the header while search by meaning
// gets ready (model download or load, analysing tabs), or when it failed.
// Keyword search keeps working the whole time.
// =============================================================================

import React from 'react';
import { Button } from '@/components/ui/button';
import { AlertCircle, Loader2 } from 'lucide-react';

export type MeaningSearchState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'downloading'; percent?: number }
  | { kind: 'indexing'; done: number; total: number }
  | { kind: 'error'; message: string };

interface MeaningSearchStatusProps {
  state: MeaningSearchState;
  onCancel: () => void;
  onRetry: () => void;
}

export const MeaningSearchStatus: React.FC<MeaningSearchStatusProps> = ({ state, onCancel, onRetry }) => {
  if (state.kind === 'idle') return null;
  const busy = state.kind !== 'error';
  const text =
    state.kind === 'loading'
      ? 'Loading the on-device AI model for search by meaning…'
      : state.kind === 'downloading'
        ? `Downloading the on-device AI model${state.percent !== undefined ? ` (${Math.round(state.percent)}%)` : ''}…`
        : state.kind === 'indexing'
          ? `Preparing search by meaning: ${state.done.toLocaleString()} of ${state.total.toLocaleString()} ${
              state.total === 1 ? 'tab' : 'tabs'
            } analysed. Word search works meanwhile.`
          : `Search by meaning is unavailable: ${state.message}`;

  // The count changes many times a second. Screen readers hear each stage and
  // every tenth, not every tab.
  const fraction = state.kind === 'indexing' ? state.done / Math.max(1, state.total) : state.kind === 'downloading' ? (state.percent ?? 0) / 100 : null;
  const spoken =
    fraction === null
      ? text
      : `${state.kind === 'downloading' ? 'Downloading the AI model' : 'Preparing search by meaning'}: ${Math.floor(fraction * 10) * 10}%`;

  return (
    <div
      className={`mx-8 mt-4 -mb-4 shrink-0 flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs ${
        busy ? 'border-border bg-muted/40 text-muted-foreground' : 'border-destructive/30 bg-destructive/5 text-foreground'
      }`}
    >
      <span className="flex items-center gap-2 min-w-0">
        {busy ? (
          <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin motion-reduce:animate-none text-primary" aria-hidden="true" />
        ) : (
          <AlertCircle className="w-3.5 h-3.5 shrink-0 text-destructive" aria-hidden="true" />
        )}
        <span className="truncate" aria-hidden="true">{text}</span>
        <span role="status" className="sr-only">{spoken}</span>
      </span>
      <Button variant="ghost" size="sm" onClick={busy ? onCancel : onRetry} className="h-7 px-2 text-xs shrink-0">
        {busy ? 'Cancel' : 'Try again'}
      </Button>
    </div>
  );
};
