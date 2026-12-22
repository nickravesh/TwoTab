import { useEffect, useRef, useState, type ReactNode } from 'react';

interface ProgressiveListProps<T> {
  items: readonly T[];
  /** Rows drawn at first, and added each time. */
  step: number;
  /** Rows up to this many are always drawn (a focused row must exist). */
  minVisible?: number;
  /** False: only the button adds rows, for lists that are part of a longer page. */
  auto?: boolean;
  /** What a row is, for the button: "Show 100 more tabs (2,900 left)". */
  noun?: string;
  children: (item: T, index: number) => ReactNode;
}

/**
 * Draws the first rows of a long list and adds more when its end scrolls into
 * view. A library can hold thousands of tabs in one collection (a OneTab
 * import, for example); drawing them all at once freezes the page for seconds.
 * To start over when a filter changes, give the list a `key`.
 */
export function ProgressiveList<T>({ items, step, minVisible = 0, auto = true, noun = 'tabs', children }: ProgressiveListProps<T>) {
  const [limit, setLimit] = useState(step);
  const shown = Math.min(items.length, Math.max(limit, Math.ceil(minVisible / step) * step));
  const left = items.length - shown;
  const endRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const end = endRef.current;
    if (!auto || !end || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setLimit(shown + step);
    });
    // Observed anew after each step: an end that is still in view reports again.
    observer.observe(end);
    return () => observer.disconnect();
  }, [auto, shown, step, left]);

  return (
    <>
      {items.slice(0, shown).map(children)}
      {left > 0 && (
        <button
          ref={endRef}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setLimit(shown + step);
          }}
          className="col-span-full w-full shrink-0 rounded-lg px-2 py-1.5 text-2xs font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Show {Math.min(step, left).toLocaleString()} more {noun} ({left.toLocaleString()} left)
        </button>
      )}
    </>
  );
}
