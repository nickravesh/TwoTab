// =============================================================================
// ToolToast — the feedback toast shared by the Tools
// =============================================================================
// A short message after an action, optionally with an Undo button.
//
// - Errors use role="alert", everything else role="status", so screen readers
//   announce the result without moving focus.
// - A toast with Undo stays up longer (UNDO_TOAST_MS) and its timer pauses
//   while the pointer is over it or focus is inside it, so the user is never
//   racing a timer to reach the button.
// - Undo runs once; the toast then reports the outcome.
// =============================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, Info, Undo2, X } from 'lucide-react';

export type ToolToastType = 'success' | 'info' | 'error';

export interface ToolToastState {
  id: number;
  text: string;
  type: ToolToastType;
  /** Runs the undo. Resolves to the message to show afterwards. */
  undo?: () => Promise<string>;
}

export const TOAST_MS = 4500;
export const ERROR_TOAST_MS = 6000;
export const UNDO_TOAST_MS = 10000;

export function useToolToast() {
  const [toast, setToast] = useState<ToolToastState | null>(null);
  const nextId = useRef(1);

  const show = useCallback((text: string, type: ToolToastType = 'success', options: { undo?: ToolToastState['undo'] } = {}) => {
    setToast({ id: nextId.current++, text, type, undo: options.undo });
  }, []);

  const dismiss = useCallback(() => setToast(null), []);

  return { toast, show, dismiss };
}

interface ToolToastProps {
  toast: ToolToastState | null;
  onDismiss: () => void;
  /** Shows the outcome of the undo (or its failure) in place of the toast. */
  onUndoResult: (text: string, type: ToolToastType) => void;
}

export function ToolToast({ toast, onDismiss, onUndoResult }: ToolToastProps) {
  const [paused, setPaused] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const remaining = useRef(0);
  const startedAt = useRef(0);

  // A new toast gets a fresh timer.
  useEffect(() => {
    if (!toast) return;
    remaining.current = toast.undo ? UNDO_TOAST_MS : toast.type === 'error' ? ERROR_TOAST_MS : TOAST_MS;
    setPaused(false);
    setUndoing(false);
  }, [toast]);

  useEffect(() => {
    if (!toast || paused || undoing) return;
    startedAt.current = Date.now();
    const timer = setTimeout(onDismiss, remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt.current));
    };
  }, [toast, paused, undoing, onDismiss]);

  if (!toast) return null;

  const handleUndo = async () => {
    if (!toast.undo || undoing) return;
    setUndoing(true);
    try {
      onUndoResult(await toast.undo(), 'success');
    } catch (e: any) {
      console.error('[TwoTab] Undo failed:', e);
      onUndoResult(`Could not undo: ${e?.message || 'unknown error'}. A backup is in Settings → Rolling Backups.`, 'error');
    }
  };

  const Icon = toast.type === 'error' ? AlertTriangle : toast.type === 'info' ? Info : CheckCircle2;

  return (
    <div
      role={toast.type === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPaused(false);
      }}
      className={`fixed bottom-6 right-6 z-50 max-w-md pl-3 pr-2 py-2 rounded-xl shadow-2xl bg-card border text-foreground flex items-center gap-2.5 animate-in fade-in slide-in-from-bottom-3 duration-200 ${
        toast.type === 'error' ? 'border-destructive/40 text-destructive' : 'border-primary/40'
      }`}
    >
      <Icon className={`w-4 h-4 shrink-0 ${toast.type === 'error' ? 'text-destructive' : 'text-primary'}`} aria-hidden="true" />
      <span className="text-xs font-semibold">{toast.text}</span>
      {toast.undo && (
        <button
          type="button"
          onClick={handleUndo}
          disabled={undoing}
          className="ml-1 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        >
          <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
          {undoing ? 'Undoing…' : 'Undo'}
        </button>
      )}
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="rounded-md p-1 text-muted-foreground hover:text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
