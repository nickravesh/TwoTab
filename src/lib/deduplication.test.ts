import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  normalizeUrl,
  normalizeTitle,
  findDuplicateClusters,
  findDuplicateGroups,
  cleanAllDuplicates,
  removeSpecificInstances,
  mergeGroups,
  getDeduplicationSummary,
  pickInstanceToKeep,
} from './deduplication';
import { type TabGroup } from './storage';
import { installChromeMock, type ChromeMock } from '../../tests/helpers/chromeMock';

// =============================================================================
// Chrome Storage Mock
// =============================================================================

let mock: ChromeMock;
/** A deep copy of everything in chrome.storage.local. */
const db = (): Record<string, any> => mock.local.data;

beforeEach(() => {
  mock = installChromeMock();
});

describe('Deduplication Engine Unit & Invariant Tests', () => {
  beforeEach(() => {
    mock.local.seed({ _backupSnapshots: [], _schemaVersion: 1 });
  });

  describe('URL Normalization Engine (normalizeUrl)', () => {
    it('strips all marketing and analytics tracking parameters (utm_*, fbclid, gclid, etc.)', () => {
      const dirtyUrl = 'https://github.com/nickravesh/TwoTab?utm_source=twitter&utm_medium=social&utm_campaign=launch&fbclid=IwAR0xyz&ref=producthunt';
      const clean = normalizeUrl(dirtyUrl);
      expect(clean).toBe('https://github.com/nickravesh/TwoTab');
      expect(clean).not.toContain('utm_source');
      expect(clean).not.toContain('fbclid');
      expect(clean).not.toContain('ref');
    });

    it('strictly preserves functional query parameters (search query, pagination, IDs)', () => {
      const searchUrl = 'https://www.google.com/search?q=react+state&p=2&utm_source=chrome';
      const clean = normalizeUrl(searchUrl);
      expect(clean).toContain('p=2');
      expect(clean).toContain('q=react+state');
      expect(clean).not.toContain('utm_source');
      expect(clean.startsWith('https://google.com/search')).toBe(true);
    });

    it('canonicalizes YouTube URLs and shorteners', () => {
      const shortUrl = 'https://youtu.be/dQw4w9WgXcQ?si=abcdef123&t=45s';
      const clean = normalizeUrl(shortUrl);
      expect(clean).toBe('https://youtube.com/watch?t=45&v=dQw4w9WgXcQ');

      const fullUrl = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&feature=share&t=0s';
      const cleanFull = normalizeUrl(fullUrl);
      expect(cleanFull).toBe('https://youtube.com/watch?v=dQw4w9WgXcQ');
    });

    it('canonicalizes Wikipedia mobile subdomains and Twitter/X handles', () => {
      const wikiMobile = 'https://en.m.wikipedia.org/wiki/React_(software)?utm_source=mobile';
      const cleanWiki = normalizeUrl(wikiMobile);
      expect(cleanWiki).toBe('https://en.wikipedia.org/wiki/React_(software)');

      const twitterMobile = 'https://mobile.twitter.com/shadcn/status/12345';
      const cleanTwitter = normalizeUrl(twitterMobile);
      expect(cleanTwitter).toBe('https://x.com/shadcn/status/12345');
    });

    it('normalizes trailing slashes and default ports, and keeps the section', () => {
      expect(normalizeUrl('http://example.com:80/docs/')).toBe('https://example.com/docs');
      expect(normalizeUrl('http://example.com:80/docs/#section-1')).toBe('https://example.com/docs#section-1');
      // A highlight from a search result is not a place in the page.
      expect(normalizeUrl('https://example.com/docs#:~:text=hello')).toBe('https://example.com/docs');
      expect(normalizeUrl('https://example.com/docs#')).toBe('https://example.com/docs');
    });

    it('two timestamps of one video, or two sections of one page, are not duplicates; at most they share a title', () => {
      const library: TabGroup[] = [
        { id: 1, name: 'Lectures', date: '2026-01-01', tabs: [
          { title: 'Linear Algebra, Lecture 7 - YouTube', url: 'https://www.youtube.com/watch?v=abc&t=600s' },
          { title: 'Linear Algebra, Lecture 7 - YouTube', url: 'https://www.youtube.com/watch?v=abc&t=2400s' },
          { title: 'Linear Algebra, Lecture 7 - YouTube', url: 'https://youtu.be/abc?t=600' },
        ] },
      ];
      const clusters = findDuplicateClusters(library);
      const sameMoment = clusters.filter((c) => c.matchType !== 'fuzzy_title');
      expect(sameMoment.map((c) => c.instances.map((i) => i.originalUrl))).toEqual([
        ['https://www.youtube.com/watch?v=abc&t=600s', 'https://youtu.be/abc?t=600'],
      ]);

      const twoMoments = [{ ...library[0], tabs: library[0].tabs.slice(0, 2) }];
      expect(findDuplicateClusters(twoMoments).map((c) => c.matchType)).toEqual(['fuzzy_title']);
    });
  });

  describe('Title Normalization (normalizeTitle)', () => {
    it('strips common platform branding suffixes and lowercases', () => {
      expect(normalizeTitle('Building React Apps - YouTube')).toBe('building react apps');
      expect(normalizeTitle('TwoTab Extension | GitHub')).toBe('twotab extension');
      expect(normalizeTitle('Quantum Computing - Wikipedia')).toBe('quantum computing');
    });
  });

  describe('Duplicate Cluster Detection (findDuplicateClusters)', () => {
    const mockGroups: TabGroup[] = [
      {
        id: 101,
        name: 'Project Alpha (Oldest)',
        date: '2026-01-01T10:00:00Z',
        color: 'blue',
        tabs: [
          { title: 'TwoTab Repo - GitHub', url: 'https://github.com/nickravesh/TwoTab' },
          { title: 'Google Docs', url: 'https://docs.google.com/document/d/123' },
          { title: 'Unique Tab 1', url: 'https://site-a.com' },
        ],
      },
      {
        id: 102,
        name: 'Project Beta (Newest)',
        date: '2026-06-01T10:00:00Z',
        color: 'purple',
        tabs: [
          { title: 'TwoTab Extension', url: 'https://github.com/nickravesh/TwoTab?utm_source=newsletter' },
          { title: 'Google Docs Reference', url: 'https://docs.google.com/document/d/123?utm_source=mail' },
          { title: 'YouTube Tutorial', url: 'https://youtu.be/dQw4w9WgXcQ' },
        ],
      },
      {
        id: 103,
        name: 'Project Gamma (Largest)',
        date: '2026-03-01T10:00:00Z',
        color: 'green',
        tabs: [
          { title: 'TwoTab on GitHub', url: 'https://www.github.com/nickravesh/TwoTab/' },
          { title: 'YouTube Video', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&feature=share' },
          { title: 'Extra 1', url: 'https://extra1.com' },
          { title: 'Extra 2', url: 'https://extra2.com' },
          { title: 'Extra 3', url: 'https://extra3.com' },
        ],
      },
    ];

    it('correctly identifies duplicate clusters with mixed tracking and shortener variants', () => {
      const clusters = findDuplicateClusters(mockGroups);

      // We expect 3 duplicate clusters:
      // 1. GitHub repo (3 copies)
      // 2. Google Docs (2 copies)
      // 3. YouTube video (2 copies)
      expect(clusters.length).toBe(3);

      const githubCluster = clusters.find((c) => c.canonicalUrl.includes('github.com/nickravesh/TwoTab'));
      expect(githubCluster).toBeDefined();
      expect(githubCluster!.totalCopies).toBe(3);
      expect(githubCluster!.instances[0].groupId).toBe(101); // Oldest
      expect(githubCluster!.instances[0].isOldest).toBe(true);
      expect(githubCluster!.instances[2].groupId).toBe(102); // Newest
      expect(githubCluster!.instances[2].isNewest).toBe(true);

      const ytCluster = clusters.find((c) => c.canonicalUrl.includes('youtube.com/watch?v=dQw4w9WgXcQ'));
      expect(ytCluster).toBeDefined();
      expect(ytCluster!.totalCopies).toBe(2);
    });

    it('returns empty array when no duplicates exist', () => {
      const uniqueGroups: TabGroup[] = [
        {
          id: 1,
          name: 'G1',
          date: '2026-01-01',
          tabs: [{ title: 'Site 1', url: 'https://site1.com' }],
        },
        {
          id: 2,
          name: 'G2',
          date: '2026-01-02',
          tabs: [{ title: 'Site 2', url: 'https://site2.com' }],
        },
      ];
      expect(findDuplicateClusters(uniqueGroups)).toEqual([]);
    });
  });

  describe('Group-Level Similarity Matrix (findDuplicateGroups)', () => {
    it('calculates Jaccard similarity index across tab groups', () => {
      const groupA: TabGroup = {
        id: 1,
        name: 'React Research A',
        date: '2026-01-01',
        tabs: [
          { title: 'Doc 1', url: 'https://react.dev/learn' },
          { title: 'Doc 2', url: 'https://react.dev/reference' },
          { title: 'Doc 3', url: 'https://react.dev/community' },
        ],
      };

      const groupB: TabGroup = {
        id: 2,
        name: 'React Research B',
        date: '2026-02-01',
        tabs: [
          { title: 'Doc 1', url: 'https://react.dev/learn?utm_source=twitter' },
          { title: 'Doc 2', url: 'https://react.dev/reference' },
          { title: 'Doc 3', url: 'https://react.dev/community' },
        ],
      };

      const pairs = findDuplicateGroups([groupA, groupB], 0.7);
      expect(pairs.length).toBe(1);
      expect(pairs[0].similarityScore).toBe(1.0); // 100% overlap
      expect(pairs[0].sharedTabsCount).toBe(3);
    });
  });

  describe('Batch Deduplication & Safety Actions (cleanAllDuplicates)', () => {
    const initialGroups: TabGroup[] = [
      {
        id: 101,
        name: 'Group 1 (Oldest, 2 tabs)',
        date: '2026-01-01T10:00:00Z',
        tabs: [
          { title: 'GitHub', url: 'https://github.com/nickravesh/TwoTab' },
          { title: 'Keep In G1', url: 'https://keep-in-g1.com' },
        ],
      },
      {
        id: 102,
        name: 'Group 2 (Newest, 1 duplicate tab only)',
        date: '2026-06-01T10:00:00Z',
        tabs: [
          { title: 'GitHub Copy', url: 'https://github.com/nickravesh/TwoTab?utm_source=test' },
        ],
      },
    ];

    it('keeps oldest instance and automatically garbage-collects empty groups', async () => {
      mock.local.seed({ tabGroups: [...initialGroups] });

      const clusters = findDuplicateClusters(initialGroups);
      expect(clusters.length).toBe(1);

      const result = await cleanAllDuplicates('keep_oldest', clusters);
      expect(result.removedCount).toBe(1);
      expect(result.cleanedGroupsCount).toBe(1); // Group 102 had only 1 tab and was removed

      // Verify storage state
      const updated = db().tabGroups as TabGroup[];
      expect(updated.length).toBe(1);
      expect(updated[0].id).toBe(101);
      expect(updated[0].tabs.length).toBe(2);

      // Verify rolling backup snapshot was recorded
      expect(db()._backupSnapshots.length).toBeGreaterThan(0);
    });

    it('supports keep_newest strategy', async () => {
      mock.local.seed({ tabGroups: [
        {
          id: 101,
          name: 'Old',
          date: '2026-01-01',
          tabs: [
            { title: 'Shared', url: 'https://shared.com' },
            { title: 'Old Extra', url: 'https://extra-old.com' },
          ],
        },
        {
          id: 102,
          name: 'New',
          date: '2026-06-01',
          tabs: [
            { title: 'Shared', url: 'https://shared.com' },
            { title: 'New Extra', url: 'https://extra-new.com' },
          ],
        },
      ] });

      const clusters = findDuplicateClusters(db().tabGroups);
      await cleanAllDuplicates('keep_newest', clusters);

      const updated = db().tabGroups as TabGroup[];
      const oldGroup = updated.find((g) => g.id === 101)!;
      const newGroup = updated.find((g) => g.id === 102)!;

      expect(oldGroup.tabs.length).toBe(1);
      expect(oldGroup.tabs[0].url).toBe('https://extra-old.com');
      expect(newGroup.tabs.length).toBe(2);
      expect(newGroup.tabs.some((t) => t.url === 'https://shared.com')).toBe(true);
    });

    it('supports keep_largest strategy by preserving tab in the group with most tabs', async () => {
      mock.local.seed({ tabGroups: [
        {
          id: 101,
          name: 'Small Group',
          date: '2026-01-01',
          tabs: [
            { title: 'Duplicate Tab', url: 'https://example.com/page' },
          ],
        },
        {
          id: 102,
          name: 'Large Group',
          date: '2026-02-01',
          tabs: [
            { title: 'Duplicate Tab Copy', url: 'https://example.com/page?utm_source=twitter' },
            { title: 'Extra 1', url: 'https://extra1.com' },
            { title: 'Extra 2', url: 'https://extra2.com' },
          ],
        },
      ] });

      const clusters = findDuplicateClusters(db().tabGroups);
      const result = await cleanAllDuplicates('keep_largest', clusters);

      expect(result.removedCount).toBe(1);
      expect(result.cleanedGroupsCount).toBe(1); // Small group had only 1 tab and was cleanly pruned

      const updated = db().tabGroups as TabGroup[];
      expect(updated.length).toBe(1);
      expect(updated[0].id).toBe(102);
      expect(updated[0].tabs.some((t) => t.url.includes('example.com/page'))).toBe(true);
    });
  });

  describe('Selective Instance Removal & Group Merging', () => {
    it('removeSpecificInstances removes targeted tabs cleanly', async () => {
      const groups: TabGroup[] = [
        {
          id: 1,
          name: 'G1',
          date: '2026-01-01',
          tabs: [
            { title: 'T1', url: 'https://site1.com' },
            { title: 'T2', url: 'https://site2.com' },
          ],
        },
      ];
      mock.local.seed({ tabGroups: [...groups] });

      await removeSpecificInstances([{ groupId: 1, url: 'https://site1.com' }]);

      const updated = db().tabGroups as TabGroup[];
      expect(updated[0].tabs.length).toBe(1);
      expect(updated[0].tabs[0].url).toBe('https://site2.com');
    });

    it('mergeGroups combines tabs without duplicates and deletes source group container', async () => {
      const groups: TabGroup[] = [
        {
          id: 1,
          name: 'Source Group',
          date: '2026-01-01',
          tabs: [
            { title: 'Shared', url: 'https://shared.com' },
            { title: 'Source Exclusive', url: 'https://source.com' },
          ],
        },
        {
          id: 2,
          name: 'Target Group',
          date: '2026-02-01',
          tabs: [
            { title: 'Shared', url: 'https://shared.com' },
            { title: 'Target Exclusive', url: 'https://target.com' },
          ],
        },
      ];
      mock.local.seed({ tabGroups: [...groups] });

      await mergeGroups(1, 2);

      const updated = db().tabGroups as TabGroup[];
      expect(updated.length).toBe(1);
      expect(updated[0].id).toBe(2);
      expect(updated[0].tabs.length).toBe(3); // Shared, Target Exclusive, Source Exclusive
    });
  });

  describe('Amazon Mirror Normalization & Tier 4 Fuzzy Title Matching', () => {
    it('canonicalizes Amazon product URLs by stripping descriptive slug before /dp/ASIN', () => {
      const verboseUrl = 'https://www.amazon.com/Apple-MacBook-Air-13-inch-M3-Chip/dp/B0CX23V25D/ref=sr_1_1?crid=123&keywords=macbook&qid=1700000000';
      const clean = normalizeUrl(verboseUrl);
      expect(clean).toBe('https://amazon.com/dp/B0CX23V25D');
    });

    it('clusters tabs with identical normalized title and same domain under Tier 4 fuzzy_title', () => {
      const groups: TabGroup[] = [
        {
          id: 1,
          name: 'Research Session A',
          date: '2026-01-01',
          tabs: [
            { title: 'Next.js 15 Deep Dive Tutorial - YouTube', url: 'https://youtube.com/watch?v=aaa111' },
          ],
        },
        {
          id: 2,
          name: 'Research Session B',
          date: '2026-02-01',
          tabs: [
            { title: 'Next.js 15 Deep Dive Tutorial', url: 'https://youtube.com/watch?v=bbb222' },
          ],
        },
      ];

      const clusters = findDuplicateClusters(groups);
      expect(clusters.length).toBe(1);
      expect(clusters[0].matchType).toBe('fuzzy_title');
      expect(clusters[0].representativeTitle).toContain('Next.js 15 Deep Dive Tutorial');
    });

    it('cleans multiple duplicate copies inside the exact same group correctly', async () => {
      const singleGroupWithDuplicates: TabGroup[] = [
        {
          id: 99,
          name: 'Group with repeated tabs',
          date: '2026-01-01',
          tabs: [
            { title: 'Doc 1', url: 'https://example.com/doc' },
            { title: 'Doc 1 Copy', url: 'https://example.com/doc?utm_source=twitter' },
            { title: 'Doc 1 Another Copy', url: 'https://example.com/doc/?fbclid=1' },
            { title: 'Unique Tab', url: 'https://example.com/unique' },
          ],
        },
      ];
      mock.local.seed({ tabGroups: [...singleGroupWithDuplicates] });

      const clusters = findDuplicateClusters(singleGroupWithDuplicates);
      expect(clusters.length).toBe(1);
      expect(clusters[0].totalCopies).toBe(3);

      const result = await cleanAllDuplicates('keep_oldest', clusters);
      expect(result.removedCount).toBe(2);

      const updated = db().tabGroups as TabGroup[];
      expect(updated[0].tabs.length).toBe(2); // Kept 1 copy of doc + 1 unique
      expect(updated[0].tabs[0].url).toBe('https://example.com/doc');
      expect(updated[0].tabs[1].url).toBe('https://example.com/unique');
    });

    it('generates strictly unique cluster IDs without collision across different URLs', () => {
      const groups: TabGroup[] = [
        {
          id: 1,
          name: 'Group 1',
          date: '2026-01-01',
          tabs: [
            { title: 'Google', url: 'https://google.com' },
            { title: 'GitHub', url: 'https://github.com' },
            { title: 'YouTube', url: 'https://youtube.com' },
          ],
        },
        {
          id: 2,
          name: 'Group 2',
          date: '2026-01-02',
          tabs: [
            { title: 'Google Duplicate', url: 'https://google.com/?utm_source=safari' },
            { title: 'GitHub Duplicate', url: 'https://github.com/?ref=homepage' },
            { title: 'YouTube Duplicate', url: 'https://youtube.com/?feature=share' },
          ],
        },
      ];

      const clusters = findDuplicateClusters(groups);
      expect(clusters.length).toBe(3);

      const clusterIds = clusters.map((c) => c.id);
      const uniqueIds = new Set(clusterIds);
      expect(uniqueIds.size).toBe(3); // Zero ID collision!
    });
  });
});

// =============================================================================
// Audit remediation regressions
// =============================================================================
describe('Deduplication audit remediation', () => {
  it('keeps app-route fragments so different Gmail threads are not duplicates', () => {
    expect(normalizeUrl('https://mail.google.com/mail/u/0/#inbox/FMfcA')).toBe('https://mail.google.com/mail/u/0#inbox/FMfcA');
    expect(normalizeUrl('https://mail.google.com/mail/u/0/#inbox/AAA')).not.toBe(normalizeUrl('https://mail.google.com/mail/u/0/#inbox/BBB'));
    expect(normalizeUrl('https://app.com/#/settings')).toBe('https://app.com/#/settings');
    expect(normalizeUrl('https://app.com/#!/page')).toBe('https://app.com/#!/page');
    expect(normalizeUrl('https://docs.com/guide#install')).toBe('https://docs.com/guide#install');
  });

  it('strips trailing slashes from the path even when a query follows', () => {
    expect(normalizeUrl('https://x.com/a/?q=1')).toBe(normalizeUrl('https://x.com/a?q=1'));
    expect(normalizeUrl('https://example.com/')).toBe('https://example.com/');
  });

  it('collapses known mobile mirrors only', () => {
    expect(normalizeUrl('https://m.youtube.com/watch?v=abc')).toBe('https://youtube.com/watch?v=abc');
    expect(normalizeUrl('https://m.example.com/page')).toBe('https://m.example.com/page');
  });

  it('cleanAllDuplicates verifies tabs by URL, so stale analysis cannot delete the wrong tab', async () => {
    const analysed: TabGroup[] = [
      { id: 1, date: '2026-01-01T00:00:00Z', tabs: [{ title: 'A', url: 'https://a.com' }] },
      { id: 2, date: '2026-01-02T00:00:00Z', tabs: [{ title: 'A', url: 'https://a.com' }, { title: 'Keep me', url: 'https://keep.com' }] },
    ];
    const clusters = findDuplicateClusters(analysed);

    // Storage changed after analysis: group 2's tabs were reordered.
    mock.local.seed({ tabGroups: [
      analysed[0],
      { ...analysed[1], tabs: [{ title: 'Keep me', url: 'https://keep.com' }, { title: 'A', url: 'https://a.com' }] },
    ] });

    const result = await cleanAllDuplicates('keep_oldest', clusters);

    expect(result.removedCount).toBe(1);
    expect(db().tabGroups[1].tabs).toEqual([{ title: 'Keep me', url: 'https://keep.com' }]);
    expect(db()._backupSnapshots).toHaveLength(1);
  });

  it('skips duplicates that no longer exist instead of deleting something else', async () => {
    const analysed: TabGroup[] = [
      { id: 1, date: '2026-01-01T00:00:00Z', tabs: [{ title: 'A', url: 'https://a.com' }] },
      { id: 2, date: '2026-01-02T00:00:00Z', tabs: [{ title: 'A', url: 'https://a.com' }] },
    ];
    const clusters = findDuplicateClusters(analysed);
    mock.local.seed({ tabGroups: [analysed[0], { ...analysed[1], tabs: [{ title: 'Other', url: 'https://other.com' }] }] });

    const result = await cleanAllDuplicates('keep_oldest', clusters);

    expect(result.removedCount).toBe(0);
    expect(db().tabGroups[1].tabs).toEqual([{ title: 'Other', url: 'https://other.com' }]);
  });

  it('mergeGroups reports how many tabs were added and returns null for missing groups', async () => {
    mock.local.seed({ tabGroups: [
      { id: 1, date: '2026-01-01T00:00:00Z', tabs: [{ title: 'A', url: 'https://a.com' }, { title: 'B', url: 'https://b.com' }] },
      { id: 2, date: '2026-01-02T00:00:00Z', tabs: [{ title: 'A', url: 'https://a.com/' }] },
    ] });
    expect(await mergeGroups(1, 2)).toMatchObject({ mergedCount: 1 });
    expect(db().tabGroups).toHaveLength(1);
    expect(await mergeGroups(1, 2)).toBeNull();
  });
});

// =============================================================================
// Summary, tie-breaks, archive isolation and failure paths
// =============================================================================
describe('Deduplication summary, edge cases and safety', () => {
  const MB35 = 35 * 1024 * 1024;

  describe('getDeduplicationSummary', () => {
    it('counts scanned tabs, duplicate copies and match types', () => {
      const groups: TabGroup[] = [
        { id: 1, date: '2026-01-01T00:00:00Z', tabs: [
          { title: 'Exact', url: 'https://exact.com/a' },
          { title: 'Canonical', url: 'https://canon.com/page' },
          { title: 'Next.js 15 Deep Dive Tutorial - YouTube', url: 'https://youtube.com/watch?v=aaa' },
          { title: 'Unique', url: 'https://unique.com' },
        ] },
        { id: 2, date: '2026-02-01T00:00:00Z', tabs: [
          { title: 'Exact', url: 'https://exact.com/a' },
          { title: 'Canonical', url: 'https://www.canon.com/page?utm_source=x' },
          { title: 'Next.js 15 Deep Dive Tutorial', url: 'https://youtube.com/watch?v=bbb' },
        ] },
        { id: 3, date: '2026-03-01T00:00:00Z', tabs: [{ title: 'Exact again', url: 'https://exact.com/a' }] },
      ];
      const clusters = findDuplicateClusters(groups);
      const pairs = findDuplicateGroups(groups, 0.1);

      const summary = getDeduplicationSummary(groups, clusters, pairs);

      expect(summary).toEqual({
        totalTabsScanned: 8,
        totalDuplicateTabs: 4, // exact: 2 extra copies, canonical: 1, fuzzy title: 1
        uniqueClustersCount: 3,
        exactMatchesCount: 1,
        canonicalMatchesCount: 1,
        fuzzyTitleMatchesCount: 1,
        duplicateGroupsCount: pairs.length,
        estimatedMemorySavedBytes: 4 * MB35,
      });
      expect(pairs.length).toBeGreaterThan(0);
    });

    it('reports zeros for an empty library', () => {
      expect(getDeduplicationSummary([], [], [])).toEqual({
        totalTabsScanned: 0,
        totalDuplicateTabs: 0,
        uniqueClustersCount: 0,
        exactMatchesCount: 0,
        canonicalMatchesCount: 0,
        fuzzyTitleMatchesCount: 0,
        duplicateGroupsCount: 0,
        estimatedMemorySavedBytes: 0,
      });
    });
  });

  describe('keep_largest tie-break', () => {
    it('keeps the copy in the oldest group when the largest groups are the same size', async () => {
      // Listed newest first so array order cannot decide the winner.
      const groups: TabGroup[] = [
        { id: 2, name: 'Newer', date: '2026-02-01T00:00:00Z', tabs: [{ title: 'Dup', url: 'https://dup.com' }, { title: 'N', url: 'https://n.com' }] },
        { id: 1, name: 'Older', date: '2026-01-01T00:00:00Z', tabs: [{ title: 'Dup', url: 'https://dup.com' }, { title: 'O', url: 'https://o.com' }] },
      ];
      mock.local.seed({ tabGroups: groups });

      const result = await cleanAllDuplicates('keep_largest', findDuplicateClusters(groups));

      expect(result).toMatchObject({ removedCount: 1, cleanedGroupsCount: 0 });
      const stored = mock.local.tabGroups;
      expect(stored.find((g) => g.id === 1)!.tabs.map((t) => t.url)).toEqual(['https://dup.com', 'https://o.com']);
      expect(stored.find((g) => g.id === 2)!.tabs.map((t) => t.url)).toEqual(['https://n.com']);
    });

    it('pickInstanceToKeep prefers the larger group over the older one', () => {
      const groups: TabGroup[] = [
        { id: 1, date: '2026-01-01T00:00:00Z', tabs: [{ title: 'Dup', url: 'https://dup.com' }] },
        { id: 2, date: '2026-02-01T00:00:00Z', tabs: [{ title: 'Dup', url: 'https://dup.com' }, { title: 'X', url: 'https://x.com' }] },
      ];
      const [cluster] = findDuplicateClusters(groups);
      const sizes = new Map(groups.map((g) => [g.id, g.tabs.length]));
      expect(pickInstanceToKeep(cluster, 'keep_largest', sizes).groupId).toBe(2);
      expect(pickInstanceToKeep(cluster, 'keep_oldest', sizes).groupId).toBe(1);
      expect(pickInstanceToKeep(cluster, 'keep_newest', sizes).groupId).toBe(2);
    });
  });

  describe('findDuplicateGroups', () => {
    const a: TabGroup = { id: 1, name: 'A', date: '2026-01-01T00:00:00Z', tabs: [
      { title: 'Shared page', url: 'https://shared.com/page?utm_source=a' },
      { title: 'A1', url: 'https://a1.com' },
      { title: 'A2', url: 'https://a2.com' },
    ] };
    const b: TabGroup = { id: 2, name: 'B', date: '2026-02-01T00:00:00Z', tabs: [
      { title: 'Shared (B title)', url: 'https://www.shared.com/page' },
      { title: 'B1', url: 'https://b1.com' },
      { title: 'B2', url: 'https://b2.com' },
    ] };

    it('ignores pairs below the similarity threshold', () => {
      // 1 shared of 5 unique URLs = 0.2
      expect(findDuplicateGroups([a, b], 0.7)).toEqual([]);
      expect(findDuplicateGroups([a, b], 0.21)).toEqual([]);
    });

    it('reports the shared tabs (as saved in the first group) at or above the threshold', () => {
      const pairs = findDuplicateGroups([a, b], 0.2);
      expect(pairs).toHaveLength(1);
      expect(pairs[0]).toMatchObject({
        groupA: { id: 1, name: 'A', tabCount: 3 },
        groupB: { id: 2, name: 'B', tabCount: 3 },
        similarityScore: 0.2,
        sharedTabsCount: 1,
        totalUniqueTabsCount: 5,
        sharedTabs: [{ title: 'Shared page', url: 'https://shared.com/page?utm_source=a' }],
      });
    });

    it('returns no pairs for fewer than two groups or groups without tabs', () => {
      expect(findDuplicateGroups([a], 0)).toEqual([]);
      expect(findDuplicateGroups([a, { id: 3, date: '2026-01-01', tabs: [] }], 0)).toEqual([]);
    });
  });

  describe('mergeGroups', () => {
    const groups = (): TabGroup[] => [
      { id: 1, name: 'Source', date: '2026-01-01T00:00:00Z', tabs: [{ title: 'S', url: 'https://s.com' }, { title: 'Shared', url: 'https://shared.com' }] },
      { id: 2, name: 'Target', date: '2026-02-01T00:00:00Z', tabs: [{ title: 'Shared', url: 'https://shared.com/' }] },
    ];

    it('returns null and writes nothing when merging a group into itself', async () => {
      mock.local.seed({ tabGroups: groups() });
      expect(await mergeGroups(1, 1)).toBeNull();
      expect(mock.local.writeCount).toBe(0);
      expect(mock.local.tabGroups).toEqual(groups());
    });

    it('snapshots the library as it was before the merge', async () => {
      mock.local.seed({ tabGroups: groups() });
      expect(await mergeGroups(1, 2)).toMatchObject({ mergedCount: 1 });

      expect(mock.local.tabGroups).toEqual([
        { ...groups()[1], tabs: [{ title: 'Shared', url: 'https://shared.com/' }, { title: 'S', url: 'https://s.com' }] },
      ]);
      const snaps = mock.local.snapshots;
      expect(snaps).toHaveLength(1);
      expect(snaps[0].data.tabGroups).toEqual(groups());
    });

    it('does not merge archived groups', async () => {
      mock.local.seed({ tabGroups: [groups()[1]], archivedGroups: [groups()[0]] });
      expect(await mergeGroups(1, 2)).toBeNull();
      expect(mock.local.writeCount).toBe(0);
      expect(mock.local.archivedGroups).toEqual([groups()[0]]);
    });
  });

  describe('archived groups', () => {
    it('cleanAllDuplicates and removeSpecificInstances leave the archive untouched', async () => {
      const active: TabGroup[] = [
        { id: 1, date: '2026-01-01T00:00:00Z', tabs: [{ title: 'Dup', url: 'https://dup.com' }, { title: 'K', url: 'https://k.com' }] },
        { id: 2, date: '2026-02-01T00:00:00Z', tabs: [{ title: 'Dup', url: 'https://dup.com' }, { title: 'L', url: 'https://l.com' }] },
      ];
      const archived: TabGroup[] = [
        { id: 3, date: '2025-01-01T00:00:00Z', tabs: [{ title: 'Dup', url: 'https://dup.com' }, { title: 'L', url: 'https://l.com' }] },
      ];
      mock.local.seed({ tabGroups: active, archivedGroups: archived });

      // Clusters computed over everything, including the archived group.
      const clusters = findDuplicateClusters([...active, ...archived]);
      await cleanAllDuplicates('keep_newest', clusters);
      expect(mock.local.archivedGroups).toEqual(archived);
      expect(mock.local.tabGroups.find((g) => g.id === 2)!.tabs).toHaveLength(2);

      await removeSpecificInstances([{ groupId: 3, tabIndex: 0, url: 'https://dup.com' }]);
      expect(mock.local.archivedGroups).toEqual(archived);
    });
  });

  describe('normalizeUrl on unusual input', () => {
    it('returns an empty string for empty or non-string input', () => {
      expect(normalizeUrl('')).toBe('');
      expect(normalizeUrl('   ')).toBe('');
      expect(normalizeUrl(null as unknown as string)).toBe('');
      expect(normalizeUrl(42 as unknown as string)).toBe('');
    });

    it('returns invalid URLs trimmed but otherwise unchanged', () => {
      expect(normalizeUrl('  not a url  ')).toBe('not a url');
      expect(normalizeUrl('example.com/page?utm_source=x')).toBe('example.com/page?utm_source=x');
    });

    it('leaves non-http(s) URLs unchanged', () => {
      expect(normalizeUrl('chrome://settings/?utm_source=x')).toBe('chrome://settings/?utm_source=x');
      expect(normalizeUrl('ftp://www.example.com/file/')).toBe('ftp://www.example.com/file/');
      expect(normalizeUrl('file:///Users/me/notes.txt#top')).toBe('file:///Users/me/notes.txt#top');
    });
  });

  describe('write failures', () => {
    it('cleanAllDuplicates rejects and leaves the library unchanged', async () => {
      const groups: TabGroup[] = [
        { id: 1, date: '2026-01-01T00:00:00Z', tabs: [{ title: 'Dup', url: 'https://dup.com' }] },
        { id: 2, date: '2026-02-01T00:00:00Z', tabs: [{ title: 'Dup', url: 'https://dup.com' }] },
      ];
      mock.local.seed({ tabGroups: groups });
      mock.local.failWritesWith = 'QUOTA_BYTES quota exceeded';
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      try {
        await expect(cleanAllDuplicates('keep_oldest', findDuplicateClusters(groups))).rejects.toThrow('QUOTA_BYTES quota exceeded');
      } finally {
        errorSpy.mockRestore();
      }
      expect(mock.local.tabGroups).toEqual(groups);
    });
  });
});

describe('findDuplicateGroups on a large library', () => {
  it('compares two 3,000-tab copies quickly', () => {
    const tabs = Array.from({ length: 3000 }, (_, i) => ({ title: `Page ${i}`, url: `https://site${i % 40}.com/page/${i}?utm_source=x` }));
    const started = performance.now();
    const pairs = findDuplicateGroups([
      { id: 1, date: '2026-01-01', name: 'Import', tabs },
      { id: 2, date: '2026-01-02', name: 'Import again', tabs: tabs.map((t) => ({ ...t, url: t.url.replace('?utm_source=x', '') })) },
      { id: 3, date: '2026-01-03', name: 'Small', tabs: tabs.slice(0, 5) },
    ]);
    expect(pairs.map((p) => [p.groupA.id, p.groupB.id, p.sharedTabsCount, p.similarityScore])).toEqual([[1, 2, 3000, 1]]);
    expect(pairs[0].sharedTabs[0]).toEqual({ title: 'Page 0', url: 'https://site0.com/page/0?utm_source=x' });
    // Normalizing every address again per shared page took about 30 s.
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
