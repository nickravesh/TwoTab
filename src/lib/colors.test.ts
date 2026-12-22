import { describe, it, expect, beforeEach } from 'vitest';
import { TAB_GROUP_COLORS, TAB_GROUP_COLOR_HSL, getTabGroupColorOption } from './colors';
import { importData, type TabGroupColor } from './storage';
import { installChromeMock, type ChromeMock } from '../../tests/helpers/chromeMock';

/** Chrome's native tab-group colors (chrome.tabGroups.Color). */
const CHROME_TAB_GROUP_COLORS: TabGroupColor[] = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];

describe('TAB_GROUP_COLORS', () => {
  it('has unique ids and unique labels', () => {
    const ids = TAB_GROUP_COLORS.map((c) => c.id);
    const labels = TAB_GROUP_COLORS.map((c) => c.label);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('covers exactly Chrome\'s native tab-group colors', () => {
    expect(TAB_GROUP_COLORS.map((c) => c.id).sort()).toEqual([...CHROME_TAB_GROUP_COLORS].sort());
  });

  it('every option has a label and HSL swatch styles', () => {
    for (const c of TAB_GROUP_COLORS) {
      expect(c.label.trim()).not.toBe('');
      expect(c.colorStyle).toMatch(/^hsl\(\d+ \d+% \d+%\)$/);
      expect(c.borderStyle).toMatch(/^hsl\(\d+ \d+% \d+%\)$/);
      expect(TAB_GROUP_COLOR_HSL[c.id]).toBe(c.colorStyle);
    }
  });
});

describe('getTabGroupColorOption', () => {
  it('returns the option for a known color', () => {
    expect(getTabGroupColorOption('yellow')).toEqual(TAB_GROUP_COLORS.find((c) => c.id === 'yellow'));
    expect(getTabGroupColorOption('yellow')?.label).toBe('Amber');
    expect(getTabGroupColorOption('grey')?.label).toBe('Slate');
  });

  it('returns undefined for unknown, empty or missing colors', () => {
    expect(getTabGroupColorOption('magenta')).toBeUndefined();
    expect(getTabGroupColorOption('Blue')).toBeUndefined();
    expect(getTabGroupColorOption('')).toBeUndefined();
    expect(getTabGroupColorOption(null)).toBeUndefined();
    expect(getTabGroupColorOption(undefined)).toBeUndefined();
  });
});

// storage.ts derives VALID_GROUP_COLORS (not exported) from TAB_GROUP_COLORS to
// sanitise imported colors. It is checked here through importData: a color
// survives an import exactly when it is in that list.
describe('import color validation matches TAB_GROUP_COLORS', () => {
  let mock: ChromeMock;
  beforeEach(() => {
    mock = installChromeMock({ local: { tabGroups: [], archivedGroups: [] } });
  });

  const importedColors = async (colors: string[]) => {
    const payload = {
      tabGroups: colors.map((color, i) => ({ id: i + 1, date: '2026-01-01T00:00:00.000Z', color, tabs: [{ title: 'T', url: `https://${i}.com` }] })),
    };
    expect((await importData(JSON.stringify(payload), 'replace')).success).toBe(true);
    return mock.local.tabGroups.map((g) => g.color ?? null);
  };

  it('keeps every TAB_GROUP_COLORS id', async () => {
    const ids = TAB_GROUP_COLORS.map((c) => c.id);
    expect(await importedColors(ids)).toEqual(ids);
  });

  it('drops colors that are not in TAB_GROUP_COLORS', async () => {
    expect(await importedColors(['magenta', 'Blue', 'none', 'gray', ''])).toEqual([null, null, null, null, null]);
  });
});
