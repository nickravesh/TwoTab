import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { GroupingScopeDialog } from './GroupingScopeDialog';
import { MAX_GROUPING_TABS } from '@/lib/semantic/constants';
import type { TabGroup } from '@/lib/storage';

const collection = (id: number, name: string, tabCount: number): TabGroup => ({
  id,
  name,
  date: new Date(2026, 0, id).toISOString(),
  color: 'blue',
  tabs: Array.from({ length: tabCount }, (_, i) => ({ title: `Tab ${id}-${i}`, url: `https://example.com/${id}/${i}` })),
});

describe('<GroupingScopeDialog /> tab limit', () => {
  it(`allows up to ${MAX_GROUPING_TABS} tabs and explains the limit beyond that`, () => {
    const onConfirm = vi.fn();
    const big = collection(1, 'Window Group', MAX_GROUPING_TABS - 10);
    const more = collection(2, 'Reading list', 20);
    render(<GroupingScopeDialog open onOpenChange={vi.fn()} groups={[big, more]} onConfirm={onConfirm} />);

    const organize = screen.getByRole('button', { name: /Organize/ });
    expect(organize).toHaveProperty('disabled', false);

    // Selecting the named collection takes the total over the limit.
    fireEvent.click(screen.getAllByRole('checkbox')[1]);
    expect(organize).toHaveProperty('disabled', true);
    expect(screen.getByText("5,010 tabs selected. Choose up to 5,000 at a time.")).toBeDefined();

    fireEvent.click(screen.getAllByRole('checkbox')[1]);
    expect(organize).toHaveProperty('disabled', false);
    fireEvent.click(organize);
    expect(onConfirm).toHaveBeenCalledWith([big]);
  });
});
