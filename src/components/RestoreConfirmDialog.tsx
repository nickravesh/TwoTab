import { RotateCcw } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { isRestorableUrl, shouldLazyLoadRestore, type TabGroup, type UserPreferences } from '@/lib/storage';

/** Restoring one collection asks first when it opens more tabs than this. */
export const LARGE_RESTORE = 100;

const count = (n: number, noun: string) => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`;

interface RestoreConfirmDialogProps {
  /** The whole collections to restore; null while closed. */
  groups: TabGroup[] | null;
  /** The list is what a search or color filter shows, not everything. */
  filtered?: boolean;
  prefs: UserPreferences;
  onConfirm: () => void;
  onCancel: () => void;
  className?: string;
}

/** Says how much a restore opens, how the tabs load, and what happens to the collections. */
export function RestoreConfirmDialog({ groups, filtered = false, prefs, onConfirm, onCancel, className = '' }: RestoreConfirmDialogProps) {
  const list = groups ?? [];
  const tabs = list.reduce((n, g) => n + g.tabs.filter((t) => isRestorableUrl(t.url)).length, 0);
  const one = list.length === 1;
  const them = one ? 'it' : 'them';

  return (
    <AlertDialog open={groups !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent className={`border-border bg-card shadow-apple-popover max-w-md ${className}`}>
        <AlertDialogHeader>
          <AlertDialogTitle className="text-foreground flex items-center gap-2 text-base font-semibold">
            <RotateCcw className="w-4 h-4 text-primary" />
            {one ? `Open ${count(tabs, 'tab')}?` : `Open ${count(tabs, 'tab')} from ${count(list.length, 'collection')}?`}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-muted-foreground pt-1.5 text-sm leading-relaxed">
            {filtered && 'Only the collections your search or color filter shows are restored, each with all of its tabs. '}
            {shouldLazyLoadRestore(tabs, prefs)
              ? 'They open as placeholders, and each page loads when you visit it. '
              : tabs > LARGE_RESTORE
                ? 'Every page loads at once, which can slow Chrome down. '
                : ''}
            {prefs.restoreBehavior === 'remove'
              ? `Your settings then remove ${them} from TwoTab. You can undo that right after, and a snapshot is saved first.`
              : `The ${one ? 'collection stays' : 'collections stay'} in TwoTab.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:gap-0 pt-4">
          <AlertDialogCancel className="btn-spring h-8 text-xs font-medium border-border text-foreground hover:bg-muted">Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} className="btn-spring h-8 text-xs bg-primary hover:bg-primary/90 text-primary-foreground font-medium shadow-sm">
            Open {count(tabs, 'Tab')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
