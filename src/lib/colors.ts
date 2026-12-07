// =============================================================================
// TwoTab group color tags — the single source of truth
// =============================================================================
// Keys are Chrome's native tab-group color names, so they can be passed
// straight to chrome.tabGroups.update. Labels are what the UI shows.
// =============================================================================

import type { TabGroupColor } from './storage';

export interface TabGroupColorOption {
  id: TabGroupColor;
  label: string;
  /** Swatch fill. */
  colorStyle: string;
  /** Swatch outline (slightly darker). */
  borderStyle: string;
}

export const TAB_GROUP_COLORS: readonly TabGroupColorOption[] = [
  { id: 'grey', label: 'Slate', colorStyle: 'hsl(220 10% 55%)', borderStyle: 'hsl(220 10% 45%)' },
  { id: 'blue', label: 'Blue', colorStyle: 'hsl(217 91% 60%)', borderStyle: 'hsl(217 91% 50%)' },
  { id: 'purple', label: 'Purple', colorStyle: 'hsl(271 91% 65%)', borderStyle: 'hsl(271 91% 55%)' },
  { id: 'pink', label: 'Pink', colorStyle: 'hsl(330 85% 65%)', borderStyle: 'hsl(330 85% 55%)' },
  { id: 'red', label: 'Red', colorStyle: 'hsl(0 84% 60%)', borderStyle: 'hsl(0 84% 50%)' },
  { id: 'orange', label: 'Orange', colorStyle: 'hsl(25 95% 53%)', borderStyle: 'hsl(25 95% 45%)' },
  { id: 'yellow', label: 'Amber', colorStyle: 'hsl(45 93% 47%)', borderStyle: 'hsl(45 93% 40%)' },
  { id: 'green', label: 'Emerald', colorStyle: 'hsl(152 76% 40%)', borderStyle: 'hsl(152 76% 32%)' },
  { id: 'cyan', label: 'Cyan', colorStyle: 'hsl(188 86% 45%)', borderStyle: 'hsl(188 86% 38%)' },
];

/** Swatch fill by color key. */
export const TAB_GROUP_COLOR_HSL: Readonly<Record<TabGroupColor, string>> = Object.fromEntries(
  TAB_GROUP_COLORS.map((c) => [c.id, c.colorStyle])
) as Record<TabGroupColor, string>;

export function getTabGroupColorOption(color?: string | null): TabGroupColorOption | undefined {
  return TAB_GROUP_COLORS.find((c) => c.id === color);
}
