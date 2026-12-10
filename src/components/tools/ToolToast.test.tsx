import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ToolToast, useToolToast, TOAST_MS, ERROR_TOAST_MS, UNDO_TOAST_MS, type ToolToastState } from './ToolToast';

let api: ReturnType<typeof useToolToast>;
function Harness() {
  api = useToolToast();
  return <ToolToast toast={api.toast} onDismiss={api.dismiss} onUndoResult={api.show} />;
}

const show = (...args: Parameters<ReturnType<typeof useToolToast>['show']>) =>
  act(() => {
    api.show(...args);
  });
const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe('ToolToast', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('announces success as status and errors as alert, and hides after their timeouts', () => {
    vi.useFakeTimers();
    render(<Harness />);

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
    render(<Harness />);
    show('Saved');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('keeps an Undo toast up longer and pauses its timer while hovered or focused', () => {
    vi.useFakeTimers();
    render(<Harness />);
    show('Removed 1 tab', 'success', { undo: async () => 'Restored' });
    const toast = screen.getByRole('status');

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
    render(<Harness />);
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
    render(<Harness />);
    show('Removed 1 tab', 'success', { undo: () => Promise.reject(new Error('disk full')) });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    });

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Could not undo: disk full');
    expect(alert.textContent).toContain('Rolling Backups');
  });

  it('renders nothing without a toast', () => {
    const { container } = render(<ToolToast toast={null as ToolToastState | null} onDismiss={() => {}} onUndoResult={() => {}} />);
    expect(container.innerHTML).toBe('');
  });
});
