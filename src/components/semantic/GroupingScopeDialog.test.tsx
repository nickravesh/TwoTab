import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { GroupingScopeDialog } from './GroupingScopeDialog';
import { LARGE_GROUPING_SELECTION } from '@/lib/semantic/constants';
import type { TabGroup } from '@/lib/storage';

const collection = (id: number, name: string, tabCount: number): TabGroup => ({
  id,
  name,
  date: new Date(2026, 0, id).toISOString(),
  color: 'blue',
  tabs: Array.from({ length: tabCount }, (_, i) => ({ title: `Tab ${id}-${i}`, url: `https://example.com/${id}/${i}` })),
});

describe('<GroupingScopeDialog /> large selections', () => {
  it('has no upper limit, and says when a selection will take a while', () => {
    const onConfirm = vi.fn();
    const small = collection(1, 'Window Group', LARGE_GROUPING_SELECTION - 10);
    const huge = collection(2, 'Reading list', 20_000);
    render(<GroupingScopeDialog open onOpenChange={vi.fn()} groups={[small, huge]} onConfirm={onConfirm} />);

    expect(screen.getByText('990 tabs from 1 collection')).toBeDefined();
    expect(screen.queryByText(/several minutes/)).toBeNull();

    fireEvent.click(screen.getAllByRole('checkbox')[1]);
    expect(
      screen.getByText('20,990 tabs from 2 collections. This can take several minutes; you will see progress and can cancel.')
    ).toBeDefined();

    const organize = screen.getByRole('button', { name: /Organize/ });
    expect(organize).toHaveProperty('disabled', false);
    fireEvent.click(organize);
    expect(onConfirm).toHaveBeenCalledWith([small, huge]);
  });
});
