import { Check } from 'lucide-react';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { TAB_GROUP_COLORS } from '@/lib/colors';
import type { TabGroupColor } from '@/lib/storage';

/**
 * The nine colour tags as menu items, laid out as swatches. Real menu items, so
 * the arrow keys reach them: a plain button inside a Radix menu is skipped by
 * both Tab and the arrows.
 */
export function ColorTagMenuItems({ value, onSelect }: { value?: TabGroupColor; onSelect: (color: TabGroupColor) => void }) {
  return (
    <div role="group" aria-label="Color tag" className="grid grid-cols-5 gap-2 p-1">
      {TAB_GROUP_COLORS.map((c) => (
        <DropdownMenuItem
          key={c.id}
          role="menuitemradio"
          aria-checked={value === c.id}
          aria-label={c.label}
          title={c.label}
          onSelect={() => onSelect(c.id)}
          className="w-6 h-6 p-0 rounded-full flex items-center justify-center cursor-pointer shadow-xs transition-transform hover:scale-110 focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-popover motion-reduce:transition-none"
          style={{ backgroundColor: c.colorStyle, border: `1.5px solid ${c.borderStyle}` }}
        >
          {value === c.id && <Check className="w-3.5 h-3.5 text-primary-foreground drop-shadow" aria-hidden="true" />}
        </DropdownMenuItem>
      ))}
    </div>
  );
}
