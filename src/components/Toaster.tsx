// =============================================================================
// Toaster — the one place the dashboard shows feedback
// =============================================================================
// Every view (cards, Inspector, Tools, Settings) reports through the same host,
// so a message outlives the view that raised it: closing the Inspector or
// switching tools never takes an Undo away.
//
// - Errors use role="alert", everything else role="status", so screen readers
//   announce the result without moving focus.
// - A plain message replaces the previous plain message. Messages with an
//   action (Undo, Show…) stack instead, so "Setting updated" can't push an Undo
//   out. At most MAX_ACTION_TOASTS are kept.
// - Similar undoable steps merge: removing three tabs reads "3 tabs removed" and
//   one Undo puts all three back.
// - Messages with an action stay longer (UNDO_TOAST_MS). All timers pause while
//   the pointer is over the toasts or focus is inside them.
// - ⌘/Ctrl+Z runs the newest Undo, unless the user is typing.
// - The host is portalled above dialogs. Its aria-live attribute (off: each
//   toast announces itself) keeps Radix from hiding it from screen readers
//   while a modal is open.
// =============================================================================

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { BACKUPS_HASH } from '@/lib/dashboardTab';
import { CheckCircle2, AlertTriangle, Info, Undo2, X } from 'lucide-react';

export type ToastType = 'success' | 'info' | 'error';

export interface ToastOptions {
  /** Runs the undo. Resolves to the message to show afterwards; rejects when it can't be undone. */
  undo?: () => Promise<string>;
  /** Any other single action, such as "Show" or "Re-scan". */
  action?: { label: string; onClick: () => void };
  /**
   * Joins this message with one of the same key that is still showing.
   * `text` words the combined message and `undone` the combined undo.
   */
  merge?: { key: string; text: (count: number) => string; undone: (count: number) => string };
}

interface Toast extends ToastOptions {
  id: number;
  text: string;
  type: ToastType;
  /** How many merged steps it stands for. */
  count: number;
}

export type ShowToast = (text: string, type?: ToastType, options?: ToastOptions) => void;

export const TOAST_MS = 4500;
export const ERROR_TOAST_MS = 6000;
export const UNDO_TOAST_MS = 10000;
export const MAX_ACTION_TOASTS = 3;

const hasAction = (toast: Toast) => !!(toast.undo || toast.action);

const ToastContext = createContext<{ show: ShowToast } | null>(null);

/** Shows a message in the dashboard's toast host. */
export function useToast(): { show: ShowToast } {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast() needs a <ToastProvider> above it');
  return context;
}

function addToast(current: Toast[], next: Toast): Toast[] {
  const previous = next.merge && current.find((t) => t.merge?.key === next.merge!.key && t.undo);
  if (previous && next.undo && next.merge) {
    const count = previous.count + next.count;
    const { text, undone } = next.merge;
    const undoNext = next.undo;
    const undoPrevious = previous.undo!;
    const merged: Toast = {
      ...next,
      count,
      text: text(count),
      // Newest first, so each step finds the library as it left it.
      undo: async () => {
        await undoNext();
        await undoPrevious();
        return undone(count);
      },
    };
    return [...current.filter((t) => t !== previous && hasAction(t)), merged];
  }
  if (!hasAction(next)) return [...current.filter(hasAction), next];
  return [...current.filter(hasAction).slice(-(MAX_ACTION_TOASTS - 1)), next];
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [paused, setPaused] = useState(false);
  const [undoing, setUndoing] = useState<ReadonlySet<number>>(new Set());
  const nextId = useRef(1);
  const undoingRef = useRef(new Set<number>());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const show = useCallback<ShowToast>((text, type = 'success', options = {}) => {
    if (!mounted.current) return;
    const id = nextId.current++;
    setToasts((current) => addToast(current, { id, text, type, count: 1, ...options }));
  }, []);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
    // The pointer or focus leaves with the toast, without a leave event.
    setPaused(false);
  }, []);

  const runUndo = useCallback(
    async (toast: Toast) => {
      if (!toast.undo || undoingRef.current.has(toast.id)) return;
      undoingRef.current.add(toast.id);
      setUndoing(new Set(undoingRef.current));
      let text: string;
      let type: ToastType = 'success';
      let options: ToastOptions = {};
      try {
        text = await toast.undo();
      } catch (e: any) {
        console.error('[TwoTab] Undo failed:', e);
        text = `Could not undo: ${e?.message || 'unknown error'}. A snapshot may be in Settings → Backups.`;
        type = 'error';
        options = { action: { label: 'Open Backups', onClick: () => (window.location.hash = BACKUPS_HASH) } };
      }
      undoingRef.current.delete(toast.id);
      if (!mounted.current) return;
      setUndoing(new Set(undoingRef.current));
      dismiss(toast.id);
      show(text, type, options);
    },
    [dismiss, show]
  );

  // ⌘/Ctrl+Z undoes the newest step that is still on screen.
  useEffect(() => {
    const newest = [...toasts].reverse().find((t) => t.undo);
    if (!newest) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.shiftKey || e.altKey || !(e.metaKey || e.ctrlKey)) return;
      if (e.key.toLowerCase() !== 'z' || isTyping(e.target)) return;
      e.preventDefault();
      void runUndo(newest);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toasts, runUndo]);

  const context = useMemo(() => ({ show }), [show]);

  return (
    <ToastContext.Provider value={context}>
      {children}
      {typeof document !== 'undefined' &&
        createPortal(
          <div
            data-toaster=""
            aria-live="off"
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            onFocus={() => setPaused(true)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPaused(false);
            }}
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[100] flex flex-col items-center gap-2 pointer-events-none max-w-[calc(100vw-2rem)]"
          >
            {toasts.map((toast) => (
              <ToastItem
                key={toast.id}
                toast={toast}
                paused={paused}
                undoing={undoing.has(toast.id)}
                onDismiss={dismiss}
                onUndo={runUndo}
              />
            ))}
          </div>,
          document.body
        )}
    </ToastContext.Provider>
  );
}

function ToastItem({
  toast,
  paused,
  undoing,
  onDismiss,
  onUndo,
}: {
  toast: Toast;
  paused: boolean;
  undoing: boolean;
  onDismiss: (id: number) => void;
  onUndo: (toast: Toast) => void;
}) {
  const remaining = useRef(hasAction(toast) ? UNDO_TOAST_MS : toast.type === 'error' ? ERROR_TOAST_MS : TOAST_MS);

  useEffect(() => {
    if (paused || undoing) return;
    const startedAt = Date.now();
    const timer = setTimeout(() => onDismiss(toast.id), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt));
    };
  }, [toast.id, paused, undoing, onDismiss]);

  const isError = toast.type === 'error';
  const Icon = isError ? AlertTriangle : toast.type === 'info' ? Info : CheckCircle2;
  const actionClass =
    'shrink-0 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60';

  return (
    <div
      role={isError ? 'alert' : 'status'}
      className={`animate-toast pointer-events-auto max-w-xl pl-3 pr-2 py-2 rounded-xl shadow-2xl bg-card border flex items-center gap-2.5 ${
        isError ? 'border-destructive/40 text-destructive' : 'border-primary/40 text-foreground'
      }`}
    >
      <Icon className={`w-4 h-4 shrink-0 ${isError ? 'text-destructive' : 'text-primary'}`} aria-hidden="true" />
      <span className="text-xs font-semibold">{toast.text}</span>
      {toast.undo && (
        <button type="button" onClick={() => onUndo(toast)} disabled={undoing} className={actionClass}>
          <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
          {undoing ? 'Undoing…' : 'Undo'}
        </button>
      )}
      {toast.action && (
        <button
          type="button"
          onClick={() => {
            const run = toast.action!.onClick;
            onDismiss(toast.id);
            run();
          }}
          className={actionClass}
        >
          {toast.action.label}
        </button>
      )}
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss notification"
        className="shrink-0 rounded-md p-1 text-muted-foreground hover:text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
