import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatDisplayUrl } from '@/lib/storage';

export interface ReviewLink {
  url: string;
  title: string;
  /** Names of the collections that hold it. */
  collections: string[];
  /** The address it now leads to, for redirects. */
  target?: string;
  /** Why it is worth a second look. Such links start unticked. */
  concern?: string;
}

export interface ReviewAction {
  /** Button text for the number of ticked links, e.g. "Update 3 Links". */
  label: (count: number) => string;
  run: (urls: string[]) => Promise<void>;
  tone?: 'primary' | 'outline' | 'destructive';
}

interface LinkReviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  icon: ReactNode;
  title: string;
  description: string;
  links: ReviewLink[];
  actions: ReviewAction[];
}

const linksLabel = (n: number) => `${n} ${n === 1 ? 'link' : 'links'}`;

/**
 * Lists links with a checkbox each, so an action never touches a link the user
 * has not been able to see and untick. Links with a concern start unticked.
 */
export function LinkReviewDialog({ open, onOpenChange, icon, title, description, links, actions }: LinkReviewDialogProps) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [running, setRunning] = useState<number | null>(null);

  // Start fresh each time it opens; later scan updates don't move the ticks.
  useEffect(() => {
    if (open) setTicked(new Set(links.filter((l) => !l.concern).map((l) => l.url)));
  }, [open]);

  const chosen = links.filter((l) => ticked.has(l.url));
  const allTicked = links.length > 0 && chosen.length === links.length;

  const toggle = (url: string) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(url)) next.add(url);
      return next;
    });

  const run = async (index: number) => {
    setRunning(index);
    try {
      await actions[index].run(chosen.map((l) => l.url));
    } finally {
      setRunning(null);
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => running === null && onOpenChange(next)}>
      <DialogContent className="sm:max-w-[640px] p-0 gap-0 flex flex-col max-h-[80vh] overflow-hidden rounded-2xl bg-card border-border shadow-xl">
        <DialogHeader className="shrink-0 p-6 pb-4 space-y-2 border-b border-border">
          <DialogTitle className="flex items-center gap-2 text-base font-bold text-foreground tracking-tight">
            {icon}
            {title}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground leading-relaxed">{description}</DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar scroll-fade-bottom p-6 space-y-2">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setTicked(new Set(allTicked ? [] : links.map((l) => l.url)))}
              className="text-xs font-medium text-primary hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {allTicked ? 'Select none' : 'Select all'}
            </button>
          </div>
          <ul className="space-y-1.5">
            {links.map((link) => (
              <li key={link.url}>
                <label className="flex items-start gap-2.5 px-2.5 py-2 rounded-lg border border-border/60 bg-card hover:bg-muted/40 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={ticked.has(link.url)}
                    onChange={() => toggle(link.url)}
                    className="mt-0.5 w-4 h-4 rounded border-border accent-primary cursor-pointer shrink-0"
                  />
                  <span className="min-w-0 flex-1 space-y-0.5">
                    <span dir="auto" className="block font-medium text-foreground truncate">{link.title}</span>
                    <span className="block text-muted-foreground break-all">{formatDisplayUrl(link.url)}</span>
                    {link.target && (
                      <span className="flex items-start gap-1 text-info break-all">
                        <ArrowRight className="w-3.5 h-3.5 mt-px shrink-0" aria-label="now leads to" />
                        {formatDisplayUrl(link.target)}
                      </span>
                    )}
                    {link.concern && <span className="block text-warning">{link.concern}</span>}
                    <span className="block text-muted-foreground">In {link.collections.join(', ')}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>

        <DialogFooter className="shrink-0 bg-card border-t border-border px-6 py-4 relative z-10 flex sm:justify-between items-center gap-2">
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {chosen.length} of {linksLabel(links.length)} selected
          </p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={running !== null} className="rounded-lg text-xs">
              Cancel
            </Button>
            {actions.map((action, i) => (
              <Button
                key={i}
                size="sm"
                variant={action.tone === 'destructive' ? 'destructive' : action.tone === 'outline' ? 'outline' : 'default'}
                onClick={() => run(i)}
                disabled={chosen.length === 0 || running !== null}
                aria-busy={running === i}
                className="rounded-lg text-xs gap-1.5"
              >
                {running === i && <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                {action.label(chosen.length)}
              </Button>
            ))}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
