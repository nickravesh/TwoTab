import { ShieldCheck } from 'lucide-react';

/** The same promise in every confirmation dialog of the Tools. */
export function SnapshotNote() {
  return (
    <p className="p-2.5 bg-muted/40 rounded-xl border border-border/70 flex items-start gap-2 text-xs text-muted-foreground">
      <ShieldCheck className="w-3.5 h-3.5 mt-px text-success shrink-0" aria-hidden="true" />
      You can undo this right after. A snapshot is also saved first, in Settings → Backups.
    </p>
  );
}
