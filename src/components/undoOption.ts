import { restoreRemovedTabs, undoLibraryChange, type LibraryUndo, type RemovedTabsUndo } from '@/lib/storage';
import type { ToastOptions } from './Toaster';

/**
 * Toast options whose Undo reverses a bulk change and then refreshes the view.
 * It reverses only what that change touched, so anything saved meanwhile
 * stays, and it refuses when those collections were edited since.
 */
export function undoOption(undo: LibraryUndo | null | undefined, doneText: string, refresh?: () => unknown): ToastOptions {
  if (!undo || undo.changes.length === 0) return {};
  return {
    undo: async () => {
      await undoLibraryChange(undo);
      await refresh?.();
      return doneText;
    },
  };
}

/**
 * Toast options whose Undo puts removed tabs back where they were. Works tab by
 * tab, so it succeeds even when their collections were edited since.
 */
export function undoRemovalOption(undo: RemovedTabsUndo | undefined, refresh?: () => unknown): ToastOptions {
  if (!undo || undo.groups.length === 0) return {};
  return {
    undo: async () => {
      const { restoredCount } = await restoreRemovedTabs(undo);
      await refresh?.();
      return `Restored ${restoredCount} ${restoredCount === 1 ? 'tab' : 'tabs'}`;
    },
  };
}
