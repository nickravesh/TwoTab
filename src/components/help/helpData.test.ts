import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  HELP_CATEGORIES,
  HELP_GUIDES,
  KEYBOARD_SHORTCUTS,
  CONTEXT_MENU_GUIDES,
  FAQ_ITEMS,
  searchHelpContent,
} from './helpData';

describe('Help Center Data Model & Search Indexing (helpData.ts)', () => {
  describe('Schema Integrity & Content Completeness', () => {
    it('contains all 7 expected categories with non-empty metadata', () => {
      expect(HELP_CATEGORIES.length).toBe(7);
      const categoryIds = HELP_CATEGORIES.map((c) => c.id);
      expect(categoryIds).toEqual([
        'all',
        'getting-started',
        'organization',
        'power-tools',
        'performance',
        'privacy-backups',
        'faq',
      ]);

      HELP_CATEGORIES.forEach((cat) => {
        expect(cat.label.trim().length).toBeGreaterThan(0);
        expect(cat.shortDescription.trim().length).toBeGreaterThan(0);
        expect(cat.iconName.trim().length).toBeGreaterThan(0);
      });
    });

    it('validates every HelpGuide has 3-pillar context (whatItDoes, howItWorks, whatToExpect)', () => {
      expect(HELP_GUIDES.length).toBeGreaterThan(8);

      HELP_GUIDES.forEach((guide) => {
        expect(guide.id.trim().length).toBeGreaterThan(0);
        expect(guide.title.trim().length).toBeGreaterThan(0);
        expect(guide.summary.trim().length).toBeGreaterThan(0);
        expect(guide.whatItDoes.trim().length).toBeGreaterThan(0);
        expect(guide.howItWorks.trim().length).toBeGreaterThan(0);
        expect(guide.whatToExpect.trim().length).toBeGreaterThan(0);
        expect(Array.isArray(guide.keywords)).toBe(true);
        expect(guide.keywords.length).toBeGreaterThan(0);
      });
    });

    it('covers all 4 Power Tools explicitly in HELP_GUIDES', () => {
      const powerToolIds = HELP_GUIDES.filter((g) => g.category === 'power-tools').map((g) => g.id);
      expect(powerToolIds).toContain('link-health-inspector');
      expect(powerToolIds).toContain('duplicate-cleaner');
      expect(powerToolIds).toContain('domain-sorter');
      expect(powerToolIds).toContain('stale-tabs-purifier');
    });

    it('validates keyboard shortcuts have Mac and Windows key mappings', () => {
      expect(KEYBOARD_SHORTCUTS.length).toBeGreaterThan(5);

      KEYBOARD_SHORTCUTS.forEach((sc) => {
        expect(sc.id.trim().length).toBeGreaterThan(0);
        expect(sc.action.trim().length).toBeGreaterThan(0);
        expect(sc.description.trim().length).toBeGreaterThan(0);
        if (sc.category === 'Capture') {
          // No default keys: the Help Center shows the user's live binding.
          expect([sc.macKey, sc.winKey]).toEqual(['', '']);
        } else {
          expect(sc.macKey.trim().length).toBeGreaterThan(0);
          expect(sc.winKey.trim().length).toBeGreaterThan(0);
        }
      });
    });

    it('validates context menus have triggers, behaviors, and benefits', () => {
      expect(CONTEXT_MENU_GUIDES.length).toBe(5);

      CONTEXT_MENU_GUIDES.forEach((ctx) => {
        expect(ctx.title.trim().length).toBeGreaterThan(0);
        expect(ctx.trigger.trim().length).toBeGreaterThan(0);
        expect(ctx.behavior.trim().length).toBeGreaterThan(0);
        expect(ctx.benefit.trim().length).toBeGreaterThan(0);
      });
    });

    it('validates all FAQ items have clear questions and solutions', () => {
      expect(FAQ_ITEMS.length).toBeGreaterThan(5);

      FAQ_ITEMS.forEach((faq) => {
        expect(faq.question.trim().length).toBeGreaterThan(0);
        expect(faq.answer.trim().length).toBeGreaterThan(0);
        expect(faq.keywords.length).toBeGreaterThan(0);
      });
    });
  });

  describe('searchHelpContent Search & Filtering Engine', () => {
    it('returns all guides and FAQs when query is empty and category is "all"', () => {
      const result = searchHelpContent('', 'all');
      expect(result.guides.length).toBe(HELP_GUIDES.length);
      expect(result.shortcuts.length).toBe(KEYBOARD_SHORTCUTS.length);
      expect(result.contextMenus.length).toBe(CONTEXT_MENU_GUIDES.length);
      expect(result.faqs.length).toBe(FAQ_ITEMS.length);
      expect(result.totalMatches).toBe(
        HELP_GUIDES.length + KEYBOARD_SHORTCUTS.length + CONTEXT_MENU_GUIDES.length + FAQ_ITEMS.length
      );
    });

    it('filters strictly by category when category is specified', () => {
      const result = searchHelpContent('', 'power-tools');
      expect(result.guides.length).toBe(4);
      result.guides.forEach((g) => {
        expect(g.category).toBe('power-tools');
      });
      // Shortcuts and context menus are not in power-tools
      expect(result.shortcuts.length).toBe(0);
      expect(result.contextMenus.length).toBe(0);
    });

    it('searches across titles, summaries, and keywords for "dead links"', () => {
      const result = searchHelpContent('dead links', 'all');
      expect(result.guides.some((g) => g.id === 'link-health-inspector')).toBe(true);
      expect(result.totalMatches).toBeGreaterThan(0);
    });

    it('searches for "dormant" and matches zero-bandwidth dormant restoration and FAQ', () => {
      const result = searchHelpContent('dormant', 'all');
      expect(result.guides.some((g) => g.id === 'zero-bandwidth-dormant-tabs')).toBe(true);
      expect(result.faqs.some((f) => f.id === 'faq-dormant-tabs-explanation')).toBe(true);
    });

    it('finds the capture shortcuts by action and explains why the keys do nothing by default', () => {
      expect(searchHelpContent('save current window', 'all').shortcuts.some((s) => s.id === 'save-window')).toBe(true);
      // Someone searching for the old default key lands on the FAQ.
      expect(searchHelpContent('alt+shift+w', 'all').faqs.map((f) => f.id)).toContain('faq-keyboard-shortcuts-off');
    });

    it('never advertises the unimplemented ⌘S / Ctrl+S save shortcuts', () => {
      expect(searchHelpContent('⌘S', 'all').shortcuts).toHaveLength(0);
      expect(searchHelpContent('ctrl+s', 'all').shortcuts).toHaveLength(0);
    });

    it('searches for OneTab migration and matches both guide and FAQ', () => {
      const result = searchHelpContent('onetab', 'all');
      expect(result.guides.some((g) => g.id === 'multi-format-data-hub')).toBe(true);
      expect(result.faqs.some((f) => f.id === 'faq-migrate-from-onetab')).toBe(true);
    });

    it.each([
      ['restore backup', 'automatic-rolling-backups'],
      ['remove duplicates', 'duplicate-cleaner'],
      ['how do I find broken links?', 'link-health-inspector'],
    ])('finds the guide for the question "%s"', (query, id) => {
      expect(searchHelpContent(query, 'all').guides.map((g) => g.id)).toContain(id);
    });

    it('finds the OneTab import by the words a new user types', () => {
      expect(searchHelpContent('import onetab', 'all').faqs.map((f) => f.id)).toContain('faq-migrate-from-onetab');
    });

    it('returns totalMatches: 0 for nonsensical query', () => {
      const result = searchHelpContent('xyznonexistentquery999', 'all');
      expect(result.totalMatches).toBe(0);
      expect(result.guides.length).toBe(0);
      expect(result.shortcuts.length).toBe(0);
      expect(result.faqs.length).toBe(0);
      expect(result.contextMenus.length).toBe(0);
    });
  });

  describe('Drift guards against the shipped product', () => {
    /** Returns the manifest `commands` block of wxt.config.ts. */
    function readManifestCommandsBlock(): string {
      const source = readFileSync(resolve(process.cwd(), 'wxt.config.ts'), 'utf8');
      const block = source.match(/commands:\s*\{([\s\S]*?)\n {4}\},/);
      expect(block).not.toBeNull();
      return block![1];
    }

    it('lists exactly the save commands declared in the manifest', () => {
      const ids = [...readManifestCommandsBlock().matchAll(/'([\w-]+)':\s*\{/g)].map((m) => m[1]);
      expect(ids).toEqual(['save-window', 'save-all-windows', 'save-active-tab']);
      expect(KEYBOARD_SHORTCUTS.filter((s) => s.category === 'Capture').map((s) => s.id)).toEqual(ids);
    });

    it('declares no default keys, so Chrome reserves nothing until the user chooses keys', () => {
      expect(readManifestCommandsBlock()).not.toMatch(/suggested_key/);
    });

    it('documents Intelligent Tab Grouping with its exact UI terminology', () => {
      const guide = HELP_GUIDES.find((g) => g.id === 'intelligent-tab-grouping');
      expect(guide).not.toBeUndefined();
      expect(guide!.category).toBe('organization');
      expect(guide!.steps?.join(' ')).toContain('"Group Intelligently"');
      expect(guide!.steps?.join(' ')).toContain('"Apply Grouping"');
      // The privacy promise and the one-time download must both be stated.
      expect(guide!.howItWorks).toMatch(/never sent anywhere/);
      expect(guide!.howItWorks).toMatch(/downloaded once/);
      // The preview's own section and button names.
      expect(guide!.whatToExpect).toContain('"Needs a look"');
      expect(guide!.whatToExpect).toContain('"Add to"');
      expect(searchHelpContent('group intelligently', 'all').guides.map((g) => g.id)).toContain(
        'intelligent-tab-grouping'
      );
      expect(searchHelpContent('needs a look', 'all').faqs.map((f) => f.id)).toContain('faq-ai-tabs-not-grouped');
    });

    it('documents sorting new tabs and search by meaning with their UI terms', () => {
      const sort = HELP_GUIDES.find((g) => g.id === 'sort-new-tabs')!;
      expect(sort.steps?.join(' ')).toContain('"Sort new tabs"');
      expect(sort.steps?.join(' ')).toContain('"Not now"');
      expect(sort.proTip).toContain('"Offer to sort new tabs"');
      const search = HELP_GUIDES.find((g) => g.id === 'search-by-meaning')!;
      expect(search.howItWorks).toMatch(/never sent anywhere/);
      expect(searchHelpContent('search by meaning', 'all').guides.map((g) => g.id)).toContain('search-by-meaning');
      expect(searchHelpContent('sort new tabs', 'all').guides.map((g) => g.id)).toContain('sort-new-tabs');
    });

    it('explains in the FAQ that grouping runs locally and never uploads tabs', () => {
      const faq = FAQ_ITEMS.find((f) => f.id === 'faq-ai-privacy');
      expect(faq).not.toBeUndefined();
      expect(faq!.question).toContain('Intelligent Tab Grouping');
      expect(faq!.answer).toMatch(/runs inside your browser, on your device/);
      expect(faq!.answer).toMatch(/never sent to any server/);
    });

    it('explains how to recover from mistakes with rolling backups', () => {
      const faq = FAQ_ITEMS.find((f) => f.id === 'faq-accidental-deletion-recovery');
      expect(faq).not.toBeUndefined();
      expect(faq!.answer).toMatch(/snapshot/);
      expect(faq!.steps?.[0]).toContain('Settings');
      expect(faq!.steps?.join(' ')).toContain('"Restore"');

      const guide = HELP_GUIDES.find((g) => g.id === 'automatic-rolling-backups');
      expect(guide?.howItWorks).toMatch(/every 6 hours/);
    });
  });
});
