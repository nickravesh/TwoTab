import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SortTabsDialog } from './SortTabsDialog';
import type { TabGroup } from '@/lib/storage';
import type { SortProposal } from '@/lib/semantic/tabSorting';

const groups: TabGroup[] = [
  { id: 1, name: 'Window Group', date: '2026-01-02T00:00:00.000Z', tabs: [] },
  { id: 2, name: 'Python', date: '2026-01-01T00:00:00.000Z', tabs: [] },
];
const python = { title: 'Python typing', url: 'https://docs.python.org/3/library/typing.html' };
const bill = { title: 'Electricity bill', url: 'https://pay.example-utility.com/' };

describe('<SortTabsDialog />', () => {
  it('lists proposed moves with their origin, and keeps the rest out of the way', async () => {
    const proposal: SortProposal = {
      moves: [{ fromGroupId: 1, tabIndex: 0, tab: python, toGroupId: 2, score: 0.6 }],
      staying: [{ fromGroupId: 1, tabIndex: 1, tab: bill }],
    };
    const onApply = vi.fn().mockResolvedValue(true);
    const onOpenChange = vi.fn();
    render(<SortTabsDialog open onOpenChange={onOpenChange} proposal={proposal} groups={groups} onApply={onApply} />);

    screen.getByRole('heading', { name: /Move to Python \(1 tab\)/ });
    screen.getByText(/docs\.python\.org.*from Saved Collection/);
    expect(screen.queryByText('Electricity bill')).toBeNull();

    const disclosure = screen.getByRole('button', { name: /Staying where they are \(1 tab\)/ });
    expect(disclosure.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(disclosure);
    screen.getByText('Electricity bill');

    // Select none disables the move.
    fireEvent.click(screen.getByRole('button', { name: 'Select none' }));
    expect((screen.getByRole('button', { name: 'Move 0 tabs' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move 1 tab' }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onApply).toHaveBeenCalledWith(proposal.moves);
  });

  it('says so when nothing fits, with only a Done button', () => {
    const onOpenChange = vi.fn();
    render(
      <SortTabsDialog
        open
        onOpenChange={onOpenChange}
        proposal={{ moves: [], staying: [{ fromGroupId: 1, tabIndex: 0, tab: bill }] }}
        groups={groups}
        onApply={vi.fn()}
      />
    );
    screen.getByText('None of the 1 tab clearly fits one of your named collections, so they stay where they are.');
    expect(screen.queryByRole('button', { name: /^Move/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('stays open when moving fails', async () => {
    const onOpenChange = vi.fn();
    render(
      <SortTabsDialog
        open
        onOpenChange={onOpenChange}
        proposal={{ moves: [{ fromGroupId: 1, tabIndex: 0, tab: python, toGroupId: 2, score: 0.6 }], staying: [] }}
        groups={groups}
        onApply={vi.fn().mockResolvedValue(false)}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Move 1 tab' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Move 1 tab' }) as HTMLButtonElement).disabled).toBe(false));
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
