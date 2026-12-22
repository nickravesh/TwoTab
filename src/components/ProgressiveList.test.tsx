import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ProgressiveList } from './ProgressiveList';

const items = Array.from({ length: 250 }, (_, i) => `row ${i}`);
const list = (props: Partial<React.ComponentProps<typeof ProgressiveList<string>>> = {}) => (
  <ProgressiveList items={items} step={100} {...props}>
    {(item) => <p key={item}>{item}</p>}
  </ProgressiveList>
);
const rows = () => screen.getAllByText(/^row \d+$/).length;

describe('ProgressiveList', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('draws the first rows and says how many are left', () => {
    render(list({ auto: false }));
    expect(rows()).toBe(100);
    fireEvent.click(screen.getByRole('button', { name: 'Show 100 more tabs (150 left)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show 50 more tabs (50 left)' }));
    expect(rows()).toBe(250);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('has no button when everything fits', () => {
    render(list({ items: items.slice(0, 100) }));
    expect(rows()).toBe(100);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('always draws the rows a caller needs, such as a focused one', () => {
    const { rerender } = render(list({ auto: false }));
    rerender(list({ auto: false, minVisible: 131 }));
    expect(rows()).toBe(200);
  });

  it('adds rows while its end is in view', () => {
    const seen: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
          seen.push(callback);
        }
        observe() {}
        disconnect() {}
      }
    );
    render(list());
    expect(rows()).toBe(100);
    act(() => seen.at(-1)!([{ isIntersecting: false }]));
    expect(rows()).toBe(100);
    act(() => seen.at(-1)!([{ isIntersecting: true }]));
    expect(rows()).toBe(200);
    act(() => seen.at(-1)!([{ isIntersecting: true }]));
    expect(rows()).toBe(250);
  });
});
