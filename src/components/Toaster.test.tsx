import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ToastProvider, useToast, TOAST_MS, ERROR_TOAST_MS, UNDO_TOAST_MS, MAX_ACTION_TOASTS, type ShowToast } from './Toaster';
import { Dialog, DialogContent, DialogTitle } from './ui/dialog';

let api: { show: ShowToast };
function Harness() {
  api = useToast();
  return <input aria-label="A text field" />;
}
const renderHost = () => render(<Harness />, { wrapper: ToastProvider });

const show = (...args: Parameters<ShowToast>) =>
  act(() => {
    api.show(...args);
  });
const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe('Toaster over a dialog', () => {
  it('using a message does not close the dialog; a click outside still does', async () => {
    const onOpenChange = vi.fn();
    render(
      <>
        <Harness />
        <Dialog open onOpenChange={onOpenChange}>
          <DialogContent>
            <DialogTitle>Open dialog</DialogTitle>
          </DialogContent>
        </Dialog>
      </>,
      { wrapper: ToastProvider }
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0)); // Radix listens from the next tick
    });
    show('Removed 1 tab', 'success', { undo: async () => 'Restored' });

    // The message is still offered to screen readers although the dialog is modal.
    const undo = screen.getByRole('button', { name: /Undo/ });
    fireEvent.pointerDown(undo);
    await act(async () => {
      fireEvent.click(undo);
    });
    screen.getByText('Restored');
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.pointerDown(document.body);
    fireEvent.click(document.body);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('Toaster', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('announces success as status and errors as alert, and hides after their timeouts', () => {
    vi.useFakeTimers();
    renderHost();

    show('Saved');
    expect(screen.getByRole('status').textContent).toContain('Saved');
    advance(TOAST_MS - 1);
    expect(screen.queryByRole('status')).not.toBeNull();
    advance(1);
    expect(screen.queryByRole('status')).toBeNull();

    show('Broke', 'error');
    expect(screen.getByRole('alert').textContent).toContain('Broke');
    advance(ERROR_TOAST_MS - 1);
    expect(screen.queryByRole('alert')).not.toBeNull();
    advance(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('can be dismissed with its close button', () => {
    renderHost();
    show('Saved');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('keeps an Undo toast up longer and pauses its timer while hovered or focused', () => {
    vi.useFakeTimers();
    renderHost();
    show('Removed 1 tab', 'success', { undo: async () => 'Restored' });
    const toast = document.querySelector('[data-toaster]')!;

    advance(UNDO_TOAST_MS - 2000);
    fireEvent.mouseEnter(toast);
    advance(60_000);
    expect(screen.queryByRole('status')).not.toBeNull();
    fireEvent.mouseLeave(toast);

    fireEvent.focus(screen.getByRole('button', { name: 'Undo' }));
    advance(60_000);
    expect(screen.queryByRole('status')).not.toBeNull();
    fireEvent.blur(screen.getByRole('button', { name: 'Undo' }));

    // Only the time left before pausing remains.
    advance(1999);
    expect(screen.queryByRole('status')).not.toBeNull();
    advance(1);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('runs Undo once and shows its result', async () => {
    let resolveUndo!: (text: string) => void;
    const undo = vi.fn(() => new Promise<string>((r) => (resolveUndo = r)));
    renderHost();
    show('Removed 1 tab', 'success', { undo });

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    const busy = screen.getByRole('button', { name: 'Undoing…' }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    fireEvent.click(busy);
    expect(undo).toHaveBeenCalledTimes(1);

    await act(async () => resolveUndo('Restored 1 tab'));
    expect(screen.getByRole('status').textContent).toContain('Restored 1 tab');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('reports a failed Undo as an alert pointing to the backups', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderHost();
    show('Removed 1 tab', 'success', { undo: () => Promise.reject(new Error('disk full')) });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    });

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Could not undo: disk full');
    expect(alert.textContent).toContain('Settings → Backups');
  });

  it('a plain message replaces the last plain message but never an Undo', () => {
    renderHost();
    show('Tab removed', 'success', { undo: async () => 'Tab restored' });
    show('Setting updated');
    show('Copied');
    expect(screen.getAllByRole('status').map((t) => t.textContent)).toEqual([
      expect.stringContaining('Tab removed'),
      expect.stringContaining('Copied'),
    ]);
    screen.getByRole('button', { name: 'Undo' });
  });

  it('keeps only the newest messages with an action', () => {
    renderHost();
    for (let i = 1; i <= MAX_ACTION_TOASTS + 1; i++) show(`Step ${i}`, 'success', { undo: async () => 'Undone' });
    expect(screen.queryByText('Step 1')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Undo' })).toHaveLength(MAX_ACTION_TOASTS);
  });

  it('merges similar steps, and one Undo reverses them all, newest first', async () => {
    renderHost();
    const order: number[] = [];
    const merge = { key: 'remove', text: (n: number) => `${n} tabs removed`, undone: (n: number) => `${n} tabs restored` };
    for (const i of [1, 2, 3]) {
      show('Tab removed', 'success', {
        merge,
        undo: async () => {
          order.push(i);
          return 'Tab restored';
        },
      });
    }
    screen.getByText('3 tabs removed');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    });
    expect(order).toEqual([3, 2, 1]);
    screen.getByText('3 tabs restored');
  });

  it('Ctrl/Cmd+Z runs the newest Undo, except while typing', async () => {
    renderHost();
    const first = vi.fn(async () => 'First undone');
    const second = vi.fn(async () => 'Second undone');
    show('First', 'success', { undo: first });
    show('Second', 'success', { undo: second });

    fireEvent.keyDown(screen.getByLabelText('A text field'), { key: 'z', ctrlKey: true });
    expect(second).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    screen.getByText('Second undone');
  });

  it('runs another action once and closes the message', () => {
    renderHost();
    const onClick = vi.fn();
    show('3 lines were not imported', 'success', { action: { label: 'Show', onClick } });
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
