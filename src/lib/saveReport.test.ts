import { describe, it, expect } from 'vitest';
import { describeSave, emptyReport, type SaveReport } from './saveReport';

const text = (fields: Partial<SaveReport>) => describeSave({ ...emptyReport(), ...fields }).text;

describe('describeSave', () => {
  it('says how much was saved, and what stayed open and why', () => {
    expect(text({ status: 'success', count: 1, collections: 1 })).toBe('Saved 1 tab');
    expect(text({ status: 'success', count: 12, collections: 3 })).toBe('Saved 12 tabs in 3 collections');
    expect(text({ status: 'success', count: 4, collections: 1, pinned: 2, browserPages: 1 })).toBe('Saved 4 tabs. 3 left open (2 pinned, 1 browser page)');
  });

  it('mentions what went wrong after the tabs were saved', () => {
    expect(text({ status: 'success', count: 4, collections: 1, stillOpen: true })).toBe('Saved 4 tabs. Some could not be closed and are still open');
    expect(text({ status: 'success', count: 4, collections: 1, failedWindows: 2 })).toBe('Saved 4 tabs. 2 windows could not be saved');
  });

  it('explains why nothing was saved', () => {
    expect(text({ pinned: 2 })).toBe('Nothing was saved: pinned tabs are protected.');
    expect(text({ browserPages: 1 })).toBe("Nothing was saved: 1 browser page can't be saved.");
    expect(text({ pinned: 1, browserPages: 2 })).toBe("Nothing was saved: 1 pinned and 2 browser pages can't be saved.");
    expect(text({})).toBe('Nothing was saved: there are no web pages here.');
  });
});
