import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  extractDomainInfo,
  getDomainFaviconUrl,
  getLibraryDomainClusters,
  getDomainOrganizerSummary,
  consolidateDomain,
  autoOrganizeLibraryByDomain,
  deleteDomainTabs,
  deleteSingleTabInstance,
  getRootDomain,
  planAutoOrganize,
} from './domainOrganizer';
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

describe('Domain Sorter & Host Clustering Engine Unit & Invariant Tests', () => {
  beforeEach(() => {
    mock.local.seed({ _backupSnapshots: [], _schemaVersion: 1 });
  });

  describe('extractDomainInfo & Multi-Part TLD Parsing', () => {
    it('correctly extracts standard root domains and branded display names', () => {
      const info = extractDomainInfo('https://github.com/nickravesh/TwoTab');
      expect(info).not.toBeNull();
      expect(info?.rootDomain).toBe('github.com');
      expect(info?.hostname).toBe('github.com');
      expect(info?.displayName).toBe('GitHub');
      expect(info?.suggestedColor).toBe('purple');
    });

    it('correctly handles multi-part TLDs (.co.uk, .com.au, .co.jp)', () => {
      const bbc = extractDomainInfo('https://www.bbc.co.uk/news');
      expect(bbc).not.toBeNull();
      expect(bbc?.rootDomain).toBe('bbc.co.uk');
      expect(bbc?.displayName).toBe('BBC');

      const amazonAu = extractDomainInfo('https://amazon.com.au/product/123');
      expect(amazonAu).not.toBeNull();
      expect(amazonAu?.rootDomain).toBe('amazon.com.au');

      const japanGov = extractDomainInfo('https://sub.portal.go.jp/page');
      expect(japanGov).not.toBeNull();
      expect(japanGov?.rootDomain).toBe('portal.go.jp');
      expect(japanGov?.hostname).toBe('sub.portal.go.jp');
    });

    it('strips www., m., and mobile. prefixes cleanly', () => {
      const yt = extractDomainInfo('https://m.youtube.com/watch?v=123');
      expect(yt?.rootDomain).toBe('youtube.com');
      expect(yt?.hostname).toBe('youtube.com');
      expect(yt?.displayName).toBe('YouTube');

      const wiki = extractDomainInfo('https://www.wikipedia.org/wiki/Main_Page');
      expect(wiki?.rootDomain).toBe('wikipedia.org');
      expect(wiki?.hostname).toBe('wikipedia.org');
    });

    it('handles localhost and IP addresses safely', () => {
      const local = extractDomainInfo('http://localhost:3000/dashboard');
      expect(local?.rootDomain).toBe('localhost');
      expect(local?.displayName).toBe('Localhost');

      const ip = extractDomainInfo('http://192.168.1.1/admin');
      expect(ip?.rootDomain).toBe('192.168.1.1');
      expect(ip?.displayName).toContain('192.168.1.1');
    });

    it('gracefully rejects invalid and non-http protocols', () => {
      expect(extractDomainInfo('chrome-extension://abcdef/popup.html')).toBeNull();
      expect(extractDomainInfo('javascript:alert(1)')).toBeNull();
      expect(extractDomainInfo('about:blank')).toBeNull();
      expect(extractDomainInfo('not a valid url')).toBeNull();
      expect(extractDomainInfo('')).toBeNull();
    });

    it('generates a local Chrome favicon URL (no third-party service)', () => {
      installChromeMock({ extensionId: 'abc' });
      const fav = getDomainFaviconUrl('github.com', 32);
      expect(fav).toBe('chrome-extension://abc/_favicon/?pageUrl=https%3A%2F%2Fgithub.com%2F&size=32');
      expect(fav).not.toContain('google.com');
      expect(getDomainFaviconUrl('chrome://settings')).toBe('');
    });
  });

  describe('Library Domain Aggregator & Clustering', () => {
    const mockGroups: TabGroup[] = [
      {
        id: 1,
        name: 'Work Morning',
        date: '2026-01-01',
        tabs: [
          { title: 'Repo 1', url: 'https://github.com/nickravesh/TwoTab' },
          { title: 'Docs', url: 'https://docs.github.com/en' },
          { title: 'Video', url: 'https://youtube.com/watch?v=abc' },
        ],
      },
      {
        id: 2,
        name: 'Work Afternoon',
        date: '2026-01-02',
        tabs: [
          { title: 'Repo 2', url: 'https://github.com/nickravesh/other' },
          { title: 'Gist', url: 'https://gist.github.com/snippet' },
          { title: 'BBC UK', url: 'https://www.bbc.co.uk/news' },
        ],
      },
      {
        id: 3,
        name: 'Personal Reading',
        date: '2026-01-03',
        tabs: [
          { title: 'News', url: 'https://news.ycombinator.com' },
          { title: 'Reddit Thread', url: 'https://reddit.com/r/react' },
        ],
      },
    ];

    it('clusters tabs by root domain across multiple groups', () => {
      const clusters = getLibraryDomainClusters(mockGroups);
      expect(clusters.length).toBe(5);

      // Top cluster should be GitHub with 4 tabs across 2 groups
      const githubCluster = clusters.find((c) => c.rootDomain === 'github.com')!;
      expect(githubCluster).not.toBeUndefined();
      expect(githubCluster.totalTabs).toBe(4);
      expect(githubCluster.groupsCount).toBe(2);
      expect(githubCluster.displayName).toBe('GitHub');

      // Check subdomain breakdown
      expect(githubCluster.subdomains.length).toBe(3); // github.com (2), docs.github.com (1), gist.github.com (1)
      const docSub = githubCluster.subdomains.find((s) => s.subdomain === 'docs.github.com');
      expect(docSub?.count).toBe(1);
    });

    it('supports groupBySubdomain option', () => {
      const clusters = getLibraryDomainClusters(mockGroups, { groupBySubdomain: true });

      // In subdomain mode, docs.github.com and gist.github.com are separate clusters
      const docsCluster = clusters.find((c) => c.rootDomain === 'docs.github.com');
      const gistCluster = clusters.find((c) => c.rootDomain === 'gist.github.com');
      expect(docsCluster?.totalTabs).toBe(1);
      expect(gistCluster?.totalTabs).toBe(1);

      // The github.com cluster now holds only github.com itself
      const githubCluster = clusters.find((c) => c.rootDomain === 'github.com');
      expect(githubCluster?.totalTabs).toBe(2);
      expect(githubCluster?.instances.map((i) => i.url)).toEqual([
        'https://github.com/nickravesh/TwoTab',
        'https://github.com/nickravesh/other',
      ]);
      expect(githubCluster?.subdomains.map((s) => s.subdomain)).toEqual(['github.com']);
    });

    it('computes accurate library summary stats', () => {
      const clusters = getLibraryDomainClusters(mockGroups);
      const summary = getDomainOrganizerSummary(clusters, 8);

      expect(summary.totalDomains).toBe(5);
      expect(summary.totalTabs).toBe(8);
      expect(summary.scatteredDomainsCount).toBe(1); // Only github.com is in ≥ 2 groups
      expect(summary.topDomain?.domain).toBe('github.com');
      expect(summary.topDomain?.count).toBe(4);
    });
  });

  describe('Batch Consolidation & Rolling Backup Safeguards (consolidateDomain)', () => {
    it('moves domain tabs into a new group, removes from old groups, and prunes empty groups', async () => {
      const groups: TabGroup[] = [
        {
          id: 10,
          name: 'Mix Group A',
          date: '2026-01-01',
          tabs: [
            { title: 'GH 1', url: 'https://github.com/repo1' },
            { title: 'Keep In A', url: 'https://other.com' },
          ],
        },
        {
          id: 20,
          name: 'Solo GitHub Group',
          date: '2026-01-02',
          tabs: [
            { title: 'GH 2', url: 'https://github.com/repo2' },
          ],
        },
      ];
      mock.local.seed({ tabGroups: [...groups] });

      const clusters = getLibraryDomainClusters(groups);
      const ghCluster = clusters.find((c) => c.rootDomain === 'github.com')!;

      const result = await consolidateDomain('github.com', ghCluster.instances, {
        mode: 'move',
        targetGroupName: 'My GitHub Repos',
        targetGroupColor: 'purple',
      });

      expect(result.consolidatedCount).toBe(2);
      expect(result.affectedGroupsCount).toBe(2);
      expect(result.prunedGroupsCount).toBe(1); // Group 20 had only 1 tab and became empty

      // Storage verification
      const updated = db().tabGroups as TabGroup[];
      expect(updated.length).toBe(2); // New group + Mix Group A

      const newGroup = updated[0];
      expect(newGroup.name).toBe('My GitHub Repos');
      expect(newGroup.color).toBe('purple');
      expect(newGroup.tabs.length).toBe(2);

      const remainingGroupA = updated[1];
      expect(remainingGroupA.id).toBe(10);
      expect(remainingGroupA.tabs.length).toBe(1);
      expect(remainingGroupA.tabs[0].url).toBe('https://other.com');

      // Rolling backup check
      expect(db()._backupSnapshots.length).toBeGreaterThan(0);
    });

    it('supports copy mode without removing tabs from source groups', async () => {
      const groups: TabGroup[] = [
        {
          id: 10,
          name: 'Mix Group A',
          date: '2026-01-01',
          tabs: [
            { title: 'GH 1', url: 'https://github.com/repo1' },
            { title: 'Keep In A', url: 'https://other.com' },
          ],
        },
      ];
      mock.local.seed({ tabGroups: [...groups] });

      const clusters = getLibraryDomainClusters(groups);
      const ghCluster = clusters.find((c) => c.rootDomain === 'github.com')!;

      const result = await consolidateDomain('github.com', ghCluster.instances, {
        mode: 'copy',
        targetGroupName: 'Copied GitHub',
      });

      expect(result.consolidatedCount).toBe(1);

      const updated = db().tabGroups as TabGroup[];
      expect(updated.length).toBe(2);
      expect(updated[0].name).toBe('Copied GitHub');
      expect(updated[1].tabs.length).toBe(2); // Original group untouched
    });
  });

  describe('Auto-Organize Library Wizard (autoOrganizeLibraryByDomain)', () => {
    it('clusters entire library by domain with threshold gating and miscellaneous aggregation', async () => {
      const messyGroups: TabGroup[] = [
        {
          id: 1,
          name: 'Messy Day 1',
          date: '2026-01-01',
          tabs: [
            { title: 'GH 1', url: 'https://github.com/1' },
            { title: 'GH 2', url: 'https://github.com/2' },
            { title: 'YT 1', url: 'https://youtube.com/watch?v=1' },
            { title: 'Solo 1', url: 'https://oneoff.org/doc' },
          ],
        },
        {
          id: 2,
          name: 'Messy Day 2',
          date: '2026-01-02',
          tabs: [
            { title: 'GH 3', url: 'https://github.com/3' },
            { title: 'YT 2', url: 'https://youtube.com/watch?v=2' },
            { title: 'YT 3', url: 'https://youtube.com/watch?v=3' },
            { title: 'Solo 2', url: 'https://random-article.com/story' },
          ],
        },
      ];
      mock.local.seed({ tabGroups: [...messyGroups] });

      const result = await autoOrganizeLibraryByDomain({
        minTabsThreshold: 3,
        miscGroupName: 'Other Websites',
      });

      // GitHub has 3 tabs -> dedicated group
      // YouTube has 3 tabs -> dedicated group
      // oneoff.org (1) and random-article.com (1) -> go to 'Other Websites' (2 tabs)
      // Total new groups: 3
      expect(result.createdGroupsCount).toBe(3);
      expect(result.organizedTabsCount).toBe(8);

      const updated = db().tabGroups as TabGroup[];
      expect(updated.length).toBe(3);

      const ghGroup = updated.find((g) => g.name?.includes('GitHub'))!;
      expect(ghGroup.tabs.length).toBe(3);

      const ytGroup = updated.find((g) => g.name?.includes('YouTube'))!;
      expect(ytGroup.tabs.length).toBe(3);

      const miscGroup = updated.find((g) => g.name === 'Other Websites')!;
      expect(miscGroup.tabs.length).toBe(2);

      // Verify rolling backup created
      expect(db()._backupSnapshots.length).toBeGreaterThan(0);
    });
  });

  describe('Domain Tab Deletion (deleteDomainTabs)', () => {
    it('deletes all tabs of a domain and prunes empty groups', async () => {
      const groups: TabGroup[] = [
        {
          id: 1,
          name: 'G1',
          date: '2026-01-01',
          tabs: [
            { title: 'Delete Me', url: 'https://spam.com/1' },
            { title: 'Stay', url: 'https://keep.com' },
          ],
        },
        {
          id: 2,
          name: 'G2',
          date: '2026-01-02',
          tabs: [
            { title: 'Delete Me Too', url: 'https://spam.com/2' },
          ],
        },
      ];
      mock.local.seed({ tabGroups: [...groups] });

      const clusters = getLibraryDomainClusters(groups);
      const spamCluster = clusters.find((c) => c.rootDomain === 'spam.com')!;

      const result = await deleteDomainTabs(spamCluster.instances);
      expect(result.deletedCount).toBe(2);
      expect(result.cleanedGroupsCount).toBe(1); // G2 emptied and pruned

      const updated = db().tabGroups as TabGroup[];
      expect(updated.length).toBe(1);
      expect(updated[0].id).toBe(1);
      expect(updated[0].tabs.length).toBe(1);
      expect(updated[0].tabs[0].url).toBe('https://keep.com');
    });
  });

  describe('Existing Group Target Consolidation', () => {
    it('merges domain tabs into an existing group when targetGroupId is provided', async () => {
      const groups: TabGroup[] = [
        {
          id: 101,
          date: '2026-01-01',
          name: 'Existing Dev Hub',
          tabs: [{ title: 'Existing Tab', url: 'https://dev.to/article' }],
        },
        {
          id: 102,
          date: '2026-01-01',
          name: 'Old Group',
          tabs: [
            { title: 'GH Repo', url: 'https://github.com/nickravesh/TwoTab' },
            { title: 'Leave this here', url: 'https://news.ycombinator.com' },
          ],
        },
      ];
      mock.local.seed({ tabGroups: [...groups] });

      const clusters = getLibraryDomainClusters(groups);
      const ghCluster = clusters.find((c) => c.rootDomain === 'github.com')!;

      const result = await consolidateDomain('github.com', ghCluster.instances, {
        mode: 'move',
        targetGroupId: 101,
      });

      expect(result.consolidatedCount).toBe(1);
      const updated = db().tabGroups as TabGroup[];
      const targetGroup = updated.find((g) => g.id === 101)!;
      expect(targetGroup.tabs.length).toBe(2);
      expect(targetGroup.tabs[1].url).toBe('https://github.com/nickravesh/TwoTab');

      const oldGroup = updated.find((g) => g.id === 102)!;
      expect(oldGroup.tabs.length).toBe(1);
      expect(oldGroup.tabs[0].url).toBe('https://news.ycombinator.com');
    });
  });

  describe('Single Tab Deletion (deleteSingleTabInstance)', () => {
    it('removes a single tab from a group and prunes empty groups', async () => {
      const groups: TabGroup[] = [
        {
          id: 50,
          date: '2026-01-01',
          name: 'Solo Tab Group',
          tabs: [{ title: 'Single Tab', url: 'https://example.com' }],
        },
        {
          id: 51,
          date: '2026-01-01',
          name: 'Multi Tab Group',
          tabs: [
            { title: 'Keep 1', url: 'https://keep1.com' },
            { title: 'Remove 2', url: 'https://remove2.com' },
          ],
        },
      ];
      mock.local.seed({ tabGroups: [...groups] });

      // Remove from multi tab group
      const res1 = await deleteSingleTabInstance(51, 1, 'https://remove2.com');
      expect(res1.success).toBe(true);
      expect(res1.remainingTabsCount).toBe(1);

      let updated = db().tabGroups as TabGroup[];
      expect(updated.find((g) => g.id === 51)?.tabs.length).toBe(1);

      // Remove from solo tab group -> should prune the group
      const res2 = await deleteSingleTabInstance(50, 0, 'https://example.com');
      expect(res2.success).toBe(true);
      expect(res2.remainingTabsCount).toBe(0);

      updated = db().tabGroups as TabGroup[];
      expect(updated.find((g) => g.id === 50)).toBeUndefined();
    });
  });
});

// =============================================================================
// Audit remediation regressions
// =============================================================================
describe('Domain Sorter audit remediation', () => {
  it('keeps sites apart that share a national suffix', () => {
    for (const [host, root] of [
      ['ce.sharif.ac.ir', 'sharif.ac.ir'],
      ['www.ut.ac.ir', 'ut.ac.ir'],
      ['map.naver.co.kr', 'naver.co.kr'],
      ['news.qq.com.cn', 'qq.com.cn'],
      ['www.korea.go.kr', 'korea.go.kr'],
      ['economie.gouv.fr', 'economie.gouv.fr'],
      ['www.gob.mx', 'www.gob.mx'],
    ]) {
      expect(getRootDomain(host), host).toBe(root);
    }
    // Ordinary sites are unaffected.
    expect(getRootDomain('docs.python.org')).toBe('python.org');
    expect(getRootDomain('fa.wikipedia.org')).toBe('wikipedia.org');
    expect(getRootDomain('news.varzesh3.ir')).toBe('varzesh3.ir');
    expect(getRootDomain('ac.ir')).toBe('ac.ir');
  });

  it('treats hosting-platform subdomains as separate sites', () => {
    expect(getRootDomain('alice.github.io')).toBe('alice.github.io');
    expect(getRootDomain('docs.my-app.vercel.app')).toBe('my-app.vercel.app');
    expect(getRootDomain('foo.blogspot.com')).toBe('foo.blogspot.com');
    expect(getRootDomain('api.github.com')).toBe('github.com');
    expect(getRootDomain('news.bbc.co.uk')).toBe('bbc.co.uk');
    expect(extractDomainInfo('https://alice.github.io/blog')?.rootDomain).toBe('alice.github.io');
  });

  it('planAutoOrganize counts unique tabs and keeps the newest source date', () => {
    const groups: TabGroup[] = [
      { id: 1, date: '2026-01-01T00:00:00.000Z', tabs: [
        { title: 'A', url: 'https://github.com/a' },
        { title: 'A again', url: 'https://github.com/a' },
        { title: 'B', url: 'https://github.com/b' },
      ] },
      { id: 2, date: '2026-03-01T00:00:00.000Z', tabs: [{ title: 'C', url: 'https://github.com/c' }, { title: 'X', url: 'https://x.org' }] },
    ];
    const plan = planAutoOrganize(groups, { minTabsThreshold: 3 });
    expect(plan.totalTabs).toBe(5);
    expect(plan.duplicatesRemoved).toBe(1);
    expect(plan.domainGroupsCount).toBe(1);
    expect(plan.groups[0]).toMatchObject({ rootDomain: 'github.com', date: '2026-03-01T00:00:00.000Z' });
    expect(plan.groups[0].tabs).toHaveLength(3);
    expect(plan.groups[1]).toMatchObject({ rootDomain: null, date: '2026-03-01T00:00:00.000Z' });
  });

  it('autoOrganizeLibraryByDomain writes exactly the planned groups from fresh storage', async () => {
    mock.local.seed({ tabGroups: [
      { id: 1, date: '2026-01-01T00:00:00.000Z', name: 'Old', tabs: [
        { title: 'A', url: 'https://github.com/a' },
        { title: 'B', url: 'https://github.com/b' },
        { title: 'C', url: 'https://github.com/c' },
      ] },
    ] });
    const result = await autoOrganizeLibraryByDomain({ minTabsThreshold: 3 });
    expect(result).toMatchObject({ createdGroupsCount: 1, organizedTabsCount: 3, duplicatesRemoved: 0 });
    expect(db().tabGroups[0]).toMatchObject({ name: 'GitHub (github.com)', date: '2026-01-01T00:00:00.000Z' });
    expect(db()._backupSnapshots).toHaveLength(1);
  });

  it('deleteSingleTabInstance verifies the URL and skips stale references', async () => {
    mock.local.seed({ tabGroups: [
      { id: 1, date: '2026-01-01', tabs: [{ title: 'Keep', url: 'https://keep.com' }, { title: 'Del', url: 'https://del.com' }] },
    ] });
    // Index 0 now holds a different URL: the matching tab (index 1) is removed instead.
    expect((await deleteSingleTabInstance(1, 0, 'https://del.com')).success).toBe(true);
    expect(db().tabGroups[0].tabs).toEqual([{ title: 'Keep', url: 'https://keep.com' }]);
    // Nothing matches any more: no change.
    expect((await deleteSingleTabInstance(1, 0, 'https://del.com')).success).toBe(false);
    expect(db().tabGroups[0].tabs).toHaveLength(1);
  });

  it('consolidating into a collection that no longer exists changes nothing', async () => {
    mock.local.seed({ tabGroups: [{ id: 1, date: '2026-01-01', tabs: [{ title: 'A', url: 'https://github.com/a' }] }] });
    const res = await consolidateDomain('github.com', [
      { groupId: 1, groupName: 'G', groupDate: '2026-01-01', tabIndex: 0, title: 'A', url: 'https://github.com/a' },
    ], { mode: 'move', targetGroupId: 999 });
    expect(res.newGroupId).toBe(0);
    expect(db().tabGroups[0].tabs).toHaveLength(1);
  });
});

// =============================================================================
// Invariants, archive isolation and failure paths
// =============================================================================
describe('Domain Sorter invariants and safety', () => {
  const urlsOf = (groups: TabGroup[]) => groups.flatMap((g) => g.tabs.map((t) => t.url)).sort();

  describe('autoOrganizeLibraryByDomain keeps every tab', () => {
    const library = (): TabGroup[] => [
      { id: 1, name: 'Mixed', date: '2026-01-01T00:00:00.000Z', color: 'red', tabs: [
        { title: 'GH 1', url: 'https://github.com/1' },
        { title: 'GH 2', url: 'https://docs.github.com/2' },
        { title: 'Settings', url: 'chrome://settings/' },
        { title: 'Local file', url: 'file:///Users/me/notes.txt' },
        { title: 'Garbage', url: 'not a url at all' },
      ] },
      { id: 2, name: 'More', date: '2026-02-01T00:00:00.000Z', tabs: [
        { title: 'GH 3', url: 'https://gist.github.com/3' },
        { title: 'Extension page', url: 'chrome-extension://abc/page.html' },
        { title: 'Blank', url: 'about:blank' },
        { title: 'Solo', url: 'https://solo.org/x' },
      ] },
    ];

    it('every saved URL survives, including chrome://, file:// and invalid URLs', async () => {
      mock.local.seed({ tabGroups: library() });

      const result = await autoOrganizeLibraryByDomain({ minTabsThreshold: 3, miscGroupName: 'Other' });

      const stored = mock.local.tabGroups;
      const total = library().reduce((n, g) => n + g.tabs.length, 0);
      expect(result).toMatchObject({ createdGroupsCount: 2, organizedTabsCount: total, duplicatesRemoved: 0 });
      expect(stored.reduce((n, g) => n + g.tabs.length, 0)).toBe(total);
      expect(urlsOf(stored)).toEqual(urlsOf(library()));
      expect(stored.find((g) => g.name === 'Other')!.tabs.map((t) => t.title).sort()).toEqual(
        ['Blank', 'Extension page', 'Garbage', 'Local file', 'Settings', 'Solo'].sort()
      );
    });

    it('only drops exact duplicate URLs, and reports them', async () => {
      const groups = library();
      groups[1].tabs.push({ title: 'GH 1 again', url: 'https://github.com/1' });
      mock.local.seed({ tabGroups: groups });

      const result = await autoOrganizeLibraryByDomain({ minTabsThreshold: 3 });

      const stored = mock.local.tabGroups;
      expect(result.duplicatesRemoved).toBe(1);
      expect(stored.reduce((n, g) => n + g.tabs.length, 0)).toBe(10 - 1);
      expect(new Set(urlsOf(stored))).toEqual(new Set(urlsOf(groups)));
    });

    it('snapshots the original library first', async () => {
      mock.local.seed({ tabGroups: library() });
      await autoOrganizeLibraryByDomain({ minTabsThreshold: 3 });
      const snaps = mock.local.snapshots;
      expect(snaps).toHaveLength(1);
      expect(snaps[0].data.tabGroups).toEqual(library());
    });
  });

  describe('archived groups', () => {
    const archived = (): TabGroup[] => [
      { id: 9, name: 'Archived GitHub', date: '2025-01-01T00:00:00.000Z', tabs: [
        { title: 'Old GH', url: 'https://github.com/old' },
        { title: 'Old GH 2', url: 'https://github.com/old2' },
        { title: 'Old GH 3', url: 'https://github.com/old3' },
      ] },
    ];
    const active = (): TabGroup[] => [
      { id: 1, date: '2026-01-01T00:00:00.000Z', tabs: [
        { title: 'GH', url: 'https://github.com/a' },
        { title: 'Other', url: 'https://other.com' },
      ] },
    ];

    it('auto-organize leaves the archive untouched', async () => {
      mock.local.seed({ tabGroups: active(), archivedGroups: archived() });
      await autoOrganizeLibraryByDomain({ minTabsThreshold: 1 });
      expect(mock.local.archivedGroups).toEqual(archived());
      // New ids never collide with archived ids
      expect(mock.local.tabGroups.map((g) => g.id)).not.toContain(9);
    });

    it('consolidateDomain and deleteDomainTabs leave the archive untouched', async () => {
      mock.local.seed({ tabGroups: active(), archivedGroups: archived() });
      const instances = getLibraryDomainClusters([...active(), ...archived()]).find((c) => c.rootDomain === 'github.com')!.instances;

      await consolidateDomain('github.com', instances, { mode: 'move', targetGroupName: 'All GitHub' });
      expect(mock.local.archivedGroups).toEqual(archived());

      await deleteDomainTabs(instances);
      expect(mock.local.archivedGroups).toEqual(archived());
    });
  });

  it('an empty active library causes no write', async () => {
    mock.local.seed({ tabGroups: [], archivedGroups: [] });
    const result = await autoOrganizeLibraryByDomain();
    expect(result).toEqual({ createdGroupsCount: 0, organizedTabsCount: 0, duplicatesRemoved: 0 });
    expect(mock.local.writeCount).toBe(0);
  });

  it('copy mode into an existing targetGroupId appends new URLs once and leaves the sources intact', async () => {
    const groups: TabGroup[] = [
      { id: 101, name: 'Dev Hub', date: '2026-01-01', tabs: [{ title: 'Already here', url: 'https://github.com/a' }] },
      { id: 102, name: 'Source', date: '2026-01-02', tabs: [
        { title: 'A', url: 'https://github.com/a' },
        { title: 'B', url: 'https://github.com/b' },
        { title: 'Other', url: 'https://other.com' },
      ] },
      { id: 103, name: 'Source 2', date: '2026-01-03', tabs: [{ title: 'B again', url: 'https://github.com/b' }] },
    ];
    mock.local.seed({ tabGroups: groups });
    const instances = getLibraryDomainClusters(groups).find((c) => c.rootDomain === 'github.com')!.instances;

    const result = await consolidateDomain('github.com', instances, { mode: 'copy', targetGroupId: 101 });

    expect(result).toMatchObject({ newGroupId: 101, consolidatedCount: 1, prunedGroupsCount: 0 });
    const stored = mock.local.tabGroups;
    expect(stored.find((g) => g.id === 101)!.tabs).toEqual([
      { title: 'Already here', url: 'https://github.com/a' },
      { title: 'B', url: 'https://github.com/b' },
    ]);
    expect(stored.find((g) => g.id === 102)).toEqual(groups[1]);
    expect(stored.find((g) => g.id === 103)).toEqual(groups[2]);
    expect(stored).toHaveLength(3);
  });

  it('a failed write rejects and leaves the library unchanged', async () => {
    const groups: TabGroup[] = [
      { id: 1, date: '2026-01-01T00:00:00.000Z', tabs: [
        { title: 'A', url: 'https://github.com/a' },
        { title: 'B', url: 'https://github.com/b' },
        { title: 'C', url: 'https://github.com/c' },
      ] },
    ];
    mock.local.seed({ tabGroups: groups });
    mock.local.failWritesWith = 'QUOTA_BYTES quota exceeded';
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      await expect(autoOrganizeLibraryByDomain({ minTabsThreshold: 3 })).rejects.toThrow('QUOTA_BYTES quota exceeded');
    } finally {
      errorSpy.mockRestore();
    }
    expect(mock.local.tabGroups).toEqual(groups);
  });
});
