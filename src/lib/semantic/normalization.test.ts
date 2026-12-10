import { describe, it, expect } from 'vitest';
import type { Tab } from '../storage';
import { BOUNDARY_TABS } from '../../../tests/helpers/fixtures';
import {
  normalizeTab,
  sanitizeUrl,
  unwrapDormantTab,
  extractCleanDomain,
  cleanTabTitle,
  decodeHtmlEntities,
  extractSanitizedPathSegments,
  buildSemanticPrompt,
  hashString,
  isTrackingParameter,
} from './normalization';

describe('Normalization Engine (src/lib/semantic/normalization.ts)', () => {
  describe('1. Tracking Parameter Evaluator & Stripping', () => {
    it('identifies standard Google Analytics and UTM parameters as tracking', () => {
      expect(isTrackingParameter('utm_source')).toBe(true);
      expect(isTrackingParameter('utm_medium')).toBe(true);
      expect(isTrackingParameter('utm_campaign')).toBe(true);
      expect(isTrackingParameter('utm_content')).toBe(true);
      expect(isTrackingParameter('utm_term')).toBe(true);
      expect(isTrackingParameter('utm_id')).toBe(true);
      expect(isTrackingParameter('gclid')).toBe(true);
      expect(isTrackingParameter('gclsrc')).toBe(true);
      expect(isTrackingParameter('gbraid')).toBe(true);
      expect(isTrackingParameter('wbraid')).toBe(true);
      expect(isTrackingParameter('gad_source')).toBe(true);
      expect(isTrackingParameter('dclid')).toBe(true);
    });

    it('identifies social media tracking parameters as tracking', () => {
      expect(isTrackingParameter('fbclid')).toBe(true);
      expect(isTrackingParameter('igshid')).toBe(true);
      expect(isTrackingParameter('twclid')).toBe(true);
      expect(isTrackingParameter('msclkid')).toBe(true);
      expect(isTrackingParameter('ttclid')).toBe(true);
      expect(isTrackingParameter('si')).toBe(true);
      expect(isTrackingParameter('feature')).toBe(true);
    });

    it('identifies email and CRM automation tracking parameters as tracking', () => {
      expect(isTrackingParameter('mc_cid')).toBe(true);
      expect(isTrackingParameter('mc_eid')).toBe(true);
      expect(isTrackingParameter('_hsenc')).toBe(true);
      expect(isTrackingParameter('_hsmi')).toBe(true);
      expect(isTrackingParameter('hsa_cam')).toBe(true);
      expect(isTrackingParameter('mkt_tok')).toBe(true);
      expect(isTrackingParameter('_kx')).toBe(true);
    });

    it('identifies affiliate and e-commerce tracking noise as tracking', () => {
      expect(isTrackingParameter('irclickid')).toBe(true);
      expect(isTrackingParameter('zanpid')).toBe(true);
      expect(isTrackingParameter('aff_id')).toBe(true);
      expect(isTrackingParameter('qid')).toBe(true);
      expect(isTrackingParameter('sprefix')).toBe(true);
      expect(isTrackingParameter('crid')).toBe(true);
      expect(isTrackingParameter('sr')).toBe(true);
      expect(isTrackingParameter('dib')).toBe(true);
      expect(isTrackingParameter('dib_tag')).toBe(true);
    });

    it('protects critical functional query parameters from being stripped', () => {
      expect(isTrackingParameter('q')).toBe(false);
      expect(isTrackingParameter('query')).toBe(false);
      expect(isTrackingParameter('search')).toBe(false);
      expect(isTrackingParameter('p')).toBe(false);
      expect(isTrackingParameter('page')).toBe(false);
      expect(isTrackingParameter('id')).toBe(false);
      expect(isTrackingParameter('v')).toBe(false);
      expect(isTrackingParameter('t')).toBe(false);
      expect(isTrackingParameter('tab')).toBe(false);
      expect(isTrackingParameter('tag')).toBe(false);
      expect(isTrackingParameter('category')).toBe(false);
      expect(isTrackingParameter('sort')).toBe(false);
      expect(isTrackingParameter('filter')).toBe(false);
    });

    it('evaluates parameter names case-insensitively', () => {
      expect(isTrackingParameter('UTM_SOURCE')).toBe(true);
      expect(isTrackingParameter('GCLID')).toBe(true);
      expect(isTrackingParameter('FbClId')).toBe(true);
      expect(isTrackingParameter('Q')).toBe(false);
    });

    it('sanitizeUrl strips tracking query parameters while preserving functional parameters', () => {
      const url =
        'https://example.com/search?q=machine+learning&utm_source=twitter&page=2&fbclid=12345&category=ai';
      const result = sanitizeUrl(url);
      expect(result.cleanUrl).toBe(
        'https://example.com/search?category=ai&page=2&q=machine+learning'
      );
      expect(result.queryParams.get('q')).toBe('machine learning');
      expect(result.queryParams.get('page')).toBe('2');
      expect(result.queryParams.get('category')).toBe('ai');
      expect(result.queryParams.has('utm_source')).toBe(false);
      expect(result.queryParams.has('fbclid')).toBe(false);
    });

    it('sanitizeUrl removes hash fragment and strips default ports', () => {
      const httpResult = sanitizeUrl('http://example.com:80/path#section');
      expect(httpResult.cleanUrl).toBe('http://example.com/path');

      const httpsResult = sanitizeUrl('https://example.com:443/docs#top');
      expect(httpsResult.cleanUrl).toBe('https://example.com/docs');

      const nonDefaultResult = sanitizeUrl('http://localhost:3000/api#test');
      expect(nonDefaultResult.cleanUrl).toBe('http://localhost:3000/api');
    });
  });

  describe('2. Dormant Tab Unwrapping', () => {
    it('unwraps a standard dormant tab with URL and title', () => {
      const dormantUrl =
        'chrome-extension://twotab/dormant.html?url=https%3A%2F%2Freact.dev%2Freference&title=React+Reference';
      const unwrapped = unwrapDormantTab(dormantUrl, 'Dormant Tab');
      expect(unwrapped.cleanUrl).toBe('https://react.dev/reference');
      expect(unwrapped.cleanTitle).toBe('React Reference');
    });

    it('recursively unwraps triple-nested dormant tab wrappers', () => {
      const leaf = 'https://python.org/doc';
      const wrap1 = `chrome-extension://twotab/dormant.html?url=${encodeURIComponent(leaf)}&title=Python+Doc`;
      const wrap2 = `chrome-extension://twotab/dormant.html?url=${encodeURIComponent(wrap1)}&title=Dormant+Tab`;
      const wrap3 = `chrome-extension://twotab/dormant.html?url=${encodeURIComponent(wrap2)}&title=Opening...`;

      const unwrapped = unwrapDormantTab(wrap3, 'Dormant Tab');
      expect(unwrapped.cleanUrl).toBe(leaf);
      expect(unwrapped.cleanTitle).toBe('Python Doc');
    });

    it('handles relative dormant URLs without throwing in URL constructor', () => {
      const relativeUrl =
        '/dormant.html?url=https%3A%2F%2Fgithub.com%2Fnickravesh&title=Nick+Ravesh';
      const unwrapped = unwrapDormantTab(relativeUrl, 'Dormant Tab');
      expect(unwrapped.cleanUrl).toBe('https://github.com/nickravesh');
      expect(unwrapped.cleanTitle).toBe('Nick Ravesh');
    });

    it('decodes double-encoded dormant target URLs', () => {
      const innerTarget = 'https://example.com/search?query=hello%20world';
      // The target is encoded twice: searchParams decodes one layer and the
      // unwrapper must decode the remaining `https%3A...` layer itself.
      const dormantUrl = `chrome-extension://twotab/dormant.html?url=${encodeURIComponent(
        encodeURIComponent(innerTarget)
      )}&title=Search`;
      const unwrapped = unwrapDormantTab(dormantUrl, 'Dormant Tab');
      expect(unwrapped.cleanUrl).toBe(innerTarget);
    });

    it('preserves non-dormant regular URLs and titles verbatim', () => {
      const unwrapped = unwrapDormantTab(
        'https://developer.mozilla.org/en-US/',
        'MDN Web Docs'
      );
      expect(unwrapped.cleanUrl).toBe('https://developer.mozilla.org/en-US/');
      expect(unwrapped.cleanTitle).toBe('MDN Web Docs');
    });

    it('handles dormant tab missing url or title gracefully', () => {
      const missingUrl = 'chrome-extension://twotab/dormant.html?title=Orphan';
      const unwrapped1 = unwrapDormantTab(missingUrl, 'Dormant Tab');
      expect(unwrapped1.cleanUrl).toBe(missingUrl);
      expect(unwrapped1.cleanTitle).toBe('Orphan');

      const missingTitle =
        'chrome-extension://twotab/dormant.html?url=https%3A%2F%2Fexample.com';
      const unwrapped2 = unwrapDormantTab(missingTitle, '');
      expect(unwrapped2.cleanUrl).toBe('https://example.com');
    });
  });

  describe('3. Browser Schemes & Domain Extraction', () => {
    it('normalizes standard domains by stripping www. and mobile prefixes', () => {
      expect(extractCleanDomain('https://www.example.com/page').cleanHost).toBe('example.com');
      expect(extractCleanDomain('https://www.example.com/page').rootDomain).toBe('example.com');
      expect(extractCleanDomain('https://m.wikipedia.org/wiki/AI').cleanHost).toBe('wikipedia.org');
    });

    it('correctly extracts root domains for multi-part TLDs (co.uk, com.au, etc.)', () => {
      const bbc = extractCleanDomain('https://news.bbc.co.uk/world');
      expect(bbc.cleanHost).toBe('news.bbc.co.uk');
      expect(bbc.rootDomain).toBe('bbc.co.uk');

      const aus = extractCleanDomain('https://portal.service.gov.au/login');
      expect(aus.cleanHost).toBe('portal.service.gov.au');
      expect(aus.rootDomain).toBe('service.gov.au');
    });

    it('normalizes internal chrome://, edge://, and brave:// URLs', () => {
      const chrome = extractCleanDomain('chrome://settings/passwords');
      expect(chrome.cleanHost).toBe('chrome://settings');
      expect(chrome.rootDomain).toBe('chrome://settings');

      const edge = extractCleanDomain('edge://extensions');
      expect(edge.cleanHost).toBe('edge://extensions');

      const brave = extractCleanDomain('brave://settings/shields');
      expect(brave.cleanHost).toBe('brave://settings');
    });

    it('normalizes about:, local-file, data:, and javascript: schemes', () => {
      expect(extractCleanDomain('about:blank').cleanHost).toBe('about:blank');
      expect(extractCleanDomain('about:newtab').cleanHost).toBe('about:newtab');
      expect(extractCleanDomain('file:///Users/ali/report.pdf').cleanHost).toBe('local-file');
      expect(extractCleanDomain('data:text/html,<h1>Hello</h1>').cleanHost).toBe('data');
      expect(extractCleanDomain('javascript:alert(1)').cleanHost).toBe('javascript');
    });

    it('handles view-source: and blob: schemes by resolving target host', () => {
      expect(extractCleanDomain('view-source:https://github.com').cleanHost).toBe('github.com');
      expect(extractCleanDomain('blob:https://figma.com/3f191b7d-uuid').cleanHost).toBe('figma.com');
    });

    it('preserves non-default ports for localhost and IP addresses', () => {
      expect(extractCleanDomain('http://localhost:3000/dashboard').cleanHost).toBe('localhost:3000');
      expect(extractCleanDomain('http://192.168.1.1:8080/admin').cleanHost).toBe('192.168.1.1:8080');
      expect(extractCleanDomain('http://[::1]:8080/status').cleanHost).toBe('[::1]:8080');
    });

    it('handles empty or malformed URLs without crashing', () => {
      expect(extractCleanDomain('').cleanHost).toBe('');
      expect(extractCleanDomain('   ').cleanHost).toBe('');
    });
  });

  describe('4. Title Sanitization & Entity Decoding', () => {
    it('decodes named HTML entities cleanly', () => {
      expect(decodeHtmlEntities('AT&amp;T &quot;Wireless&quot; &lt;Docs&gt;')).toBe(
        'AT&T "Wireless" <Docs>'
      );
      expect(decodeHtmlEntities('Tom&#39;s &apos;Fast&apos; &nbsp; App')).toBe(
        "Tom's 'Fast'   App"
      );
      expect(decodeHtmlEntities('Prefix &ndash; Middle &mdash; Suffix')).toBe(
        'Prefix – Middle — Suffix'
      );
    });

    it('decodes decimal and hex numeric HTML entities', () => {
      expect(decodeHtmlEntities('Letter &#65; and &#66;')).toBe('Letter A and B');
      expect(decodeHtmlEntities('Hex &#x43; and &#x44;')).toBe('Hex C and D');
    });

    it('strips notification badge prefixes from titles', () => {
      expect(cleanTabTitle('(3) Pull Requests · facebook/react')).toBe(
        'Pull Requests · facebook/react'
      );
      expect(cleanTabTitle('[99+] Messages - Slack')).toBe('Messages - Slack');
      expect(cleanTabTitle('* Document - Google Docs')).toBe('Document - Google Docs');
    });

    it('strips common platform brand suffixes', () => {
      expect(cleanTabTitle('TwoTab Extension — GitHub')).toBe('TwoTab Extension');
      expect(cleanTabTitle('How to Learn TypeScript - YouTube')).toBe('How to Learn TypeScript');
      expect(cleanTabTitle('Machine Learning • Medium')).toBe('Machine Learning');
      expect(cleanTabTitle('Rust Language · Wikipedia')).toBe('Rust Language');
    });

    it('strips brand prefixes', () => {
      expect(cleanTabTitle('Amazon.com: Mechanical Keyboard')).toBe('Mechanical Keyboard');
      expect(cleanTabTitle('YouTube - Amazing Nature Video')).toBe('Amazing Nature Video');
    });

    it('preserves title when brand is the only content', () => {
      expect(cleanTabTitle('GitHub')).toBe('GitHub');
      expect(cleanTabTitle('YouTube')).toBe('YouTube');
      expect(cleanTabTitle('Amazon')).toBe('Amazon');
    });

    it('strips domain-specific trailing brand if matching host', () => {
      expect(cleanTabTitle('React Reference - React', 'react.dev')).toBe('React Reference');
      expect(cleanTabTitle('Python Tutorial | Python', 'python.org')).toBe('Python Tutorial');
    });

    it('collapses multiple whitespace and trims hanging punctuation', () => {
      expect(cleanTabTitle('   Multiple   Spaces   -   Title   ')).toBe(
        'Multiple Spaces - Title'
      );
      expect(cleanTabTitle('– Hanging Dash Title –')).toBe('Hanging Dash Title');
    });
  });

  describe('5. Path Segment Sanitization', () => {
    it('strips web file extensions from path segments', () => {
      const segments = extractSanitizedPathSegments('/docs/guide.html');
      expect(segments).toEqual(['docs', 'guide']);

      const phpSegments = extractSanitizedPathSegments('/api/v1/user.php');
      expect(phpSegments).toEqual(['api', 'v1', 'user']);
    });

    it('filters out UUIDs and commit hashes', () => {
      const segments = extractSanitizedPathSegments(
        '/repos/owner/commit/7a8b9c0d1e2f3a4b5c6d7e8f/items/550e8400-e29b-41d4-a716-446655440000'
      );
      expect(segments).toEqual(['repos', 'owner', 'commit', 'items']);
    });

    it('filters out pure numeric IDs and language prefixes', () => {
      const segments = extractSanitizedPathSegments('/en-US/posts/987654/overview');
      expect(segments).toEqual(['posts', 'overview']);
    });

    it('converts slug delimiters to clean spaces', () => {
      const segments = extractSanitizedPathSegments(
        '/learn/machine-learning_deep-learning.intro'
      );
      expect(segments).toEqual(['learn', 'machine learning deep learning intro']);
    });

    it('preserves semantic search query parameters in path segments', () => {
      const params = new URLSearchParams('q=quantum+computing&page=2&sort=relevance');
      const segments = extractSanitizedPathSegments('/search', params);
      expect(segments).toEqual(['search', 'q quantum computing']);
    });
  });

  describe('6. Semantic Prompt Construction', () => {
    it('formats prompt strictly following "Title: ... Domain: ... Path: ..."', () => {
      const prompt = buildSemanticPrompt(
        'FastAPI Tutorial First Steps',
        'fastapi.tiangolo.com',
        ['tutorial', 'first steps']
      );
      expect(prompt).toBe(
        'Title: FastAPI Tutorial First Steps. Domain: fastapi.tiangolo.com. Path: tutorial first steps.'
      );
    });

    it('handles empty path segments gracefully', () => {
      const prompt = buildSemanticPrompt('Home', 'example.com', []);
      expect(prompt).toBe('Title: Home. Domain: example.com.');
    });

    it('suppresses domain on multi-topic platforms without trailing placeholders', () => {
      const prompt = buildSemanticPrompt("Max's Mixtape", 'youtube.com', []);
      expect(prompt).toBe("Title: Max's Mixtape.");
    });

    it('enforces maximum character length bound (512 chars)', () => {
      const longTitle = 'A'.repeat(600);
      const prompt = buildSemanticPrompt(longTitle, 'example.com', ['test']);
      expect(prompt.length).toBeLessThanOrEqual(512);
    });
  });

  describe('7. Deterministic Cyrb53 Hash', () => {
    it('produces identical hex hash for identical input strings', () => {
      const hash1 = hashString('https://example.com/test::Test Page');
      const hash2 = hashString('https://example.com/test::Test Page');
      expect(hash1).toBe(hash2);
      expect(hash1).toMatch(/^[0-9a-f]+$/);
    });

    it('produces different hashes for different inputs', () => {
      const hash1 = hashString('https://example.com/a::A');
      const hash2 = hashString('https://example.com/b::B');
      expect(hash1).not.toBe(hash2);
    });
  });

  describe('8. Master normalizeTab Integration', () => {
    it('normalizes a full tab while strictly preserving rawTab immutability', () => {
      const originalTab: Tab = {
        title: 'TwoTab Extension - GitHub',
        url: 'https://github.com/nickravesh/TwoTab?utm_source=twitter&ref=share',
      };
      const copy = { ...originalTab };

      const meta = normalizeTab(originalTab);

      // rawTab is identical reference
      expect(meta.rawTab).toBe(originalTab);
      // Original tab properties not mutated
      expect(originalTab.title).toBe(copy.title);
      expect(originalTab.url).toBe(copy.url);

      // Normalized properties
      expect(meta.cleanUrl).toBe('https://github.com/nickravesh/TwoTab');
      expect(meta.cleanTitle).toBe('TwoTab Extension');
      expect(meta.domain).toBe('github.com');
      expect(meta.pathSegments).toEqual(['nickravesh', 'TwoTab']);
      expect(meta.semanticPrompt).toBe(
        'Title: TwoTab Extension. Domain: github.com. Path: nickravesh TwoTab.'
      );
      expect(meta.hash).toMatch(/^[0-9a-f]+$/);
    });

    it('unwraps dormant tabs inside normalizeTab', () => {
      const tab: Tab = {
        title: 'Dormant Tab',
        url: 'chrome-extension://twotab/dormant.html?url=https%3A%2F%2Fpython.org%2F3%2F&title=Python+Docs',
      };
      const meta = normalizeTab(tab);
      expect(meta.cleanUrl).toBe('https://python.org/3/');
      expect(meta.cleanTitle).toBe('Python Docs');
      expect(meta.domain).toBe('python.org');
    });

    it('falls back to domain when title is blank', () => {
      const tab: Tab = {
        title: '',
        url: 'https://api.github.com/repos/owner/project/issues',
      };
      const meta = normalizeTab(tab);
      expect(meta.cleanTitle).toBe('api.github.com');
      expect(meta.domain).toBe('api.github.com');
      expect(meta.semanticPrompt).toContain('Domain: api.github.com');
      expect(meta.semanticPrompt).toContain('Path: repos owner project issues');
    });

    it('produces identical hash for identical content regardless of stripped tracking parameters', () => {
      const tab1: Tab = {
        title: 'Deterministic Test Title',
        url: 'https://example.com/page?utm_source=twitter',
      };
      const tab2: Tab = {
        title: 'Deterministic Test Title',
        url: 'https://example.com/page?utm_source=facebook',
      };
      const norm1 = normalizeTab(tab1);
      const norm2 = normalizeTab(tab2);

      expect(norm1.cleanUrl).toBe('https://example.com/page');
      expect(norm2.cleanUrl).toBe('https://example.com/page');
      expect(norm1.hash).toBe(norm2.hash);
    });
  });

  describe('9. Boundary Inputs (normalizeTab)', () => {
    it('falls back to an "unknown" placeholder for an empty title and URL', () => {
      const meta = normalizeTab({ title: '', url: '' });
      expect(meta.cleanUrl).toBe('');
      expect(meta.cleanTitle).toBe('unknown');
      expect(meta.domain).toBe('unknown');
      expect(meta.pathSegments).toEqual([]);
      expect(meta.semanticPrompt).toBe('Title: unknown. Domain: unknown.');
    });

    it('treats whitespace-only title and URL like empty ones', () => {
      const meta = normalizeTab({ title: '   \t  \n ', url: '   ' });
      expect(meta.cleanUrl).toBe('');
      expect(meta.cleanTitle).toBe('unknown');
      expect(meta.semanticPrompt).toBe('Title: unknown. Domain: unknown.');
    });

    it('keeps a titled tab with an empty URL usable', () => {
      const meta = normalizeTab(BOUNDARY_TABS.emptyUrl);
      expect(meta.cleanTitle).toBe('Tab with Missing URL');
      expect(meta.semanticPrompt).toBe('Title: Tab with Missing URL. Domain: unknown.');
    });

    it('normalizes chrome:// and edge:// tabs to their scheme host', () => {
      const chromeTab = normalizeTab({ title: 'Settings — System', url: 'chrome://settings/system' });
      expect(chromeTab.cleanUrl).toBe('chrome://settings/system');
      expect(chromeTab.domain).toBe('chrome://settings');
      expect(chromeTab.pathSegments).toEqual(['system']);
      expect(chromeTab.semanticPrompt).toBe(
        'Title: Settings — System. Domain: chrome://settings. Path: system.'
      );

      const edgeTab = normalizeTab({ title: 'Edge Experiments', url: 'edge://flags' });
      expect(edgeTab.cleanUrl).toBe('edge://flags');
      expect(edgeTab.domain).toBe('edge://flags');
      expect(edgeTab.semanticPrompt).toBe('Title: Edge Experiments. Domain: edge://flags.');
    });

    it('marks an about:blank "New Tab" as low-information', () => {
      const meta = normalizeTab({ title: 'New Tab', url: 'about:blank' });
      expect(meta.cleanUrl).toBe('about:blank');
      expect(meta.domain).toBe('about:blank');
      expect(meta.cleanTitle).toBe('New Tab');
      expect(meta.isLowInformation).toBe(true);
    });

    it('caps deep path hierarchies at 6 segments', () => {
      const path = Array.from({ length: 35 }, (_, i) => `level${i}`).join('/');
      const meta = normalizeTab({
        title: 'Deep Nested Resource',
        url: `https://docs.enterprise.org/${path}/index.html`,
      });
      expect(meta.pathSegments).toEqual(['level0', 'level1', 'level2', 'level3', 'level4', 'level5']);
      expect(meta.semanticPrompt).not.toContain('level6');
    });

    it('caps the prompt at 512 characters for massive query strings and titles', () => {
      const massiveQuery = normalizeTab(BOUNDARY_TABS.massiveUrl);
      expect(massiveQuery.domain).toBe('example.com');
      expect(massiveQuery.semanticPrompt.length).toBe(512);
      expect(massiveQuery.semanticPrompt.startsWith('Title: Massive Query String Tab. Domain: example.com. Path: search q aaa')).toBe(true);

      const massiveTitle = normalizeTab(BOUNDARY_TABS.massiveTitle);
      expect(massiveTitle.semanticPrompt.length).toBeLessThanOrEqual(512);
      expect(massiveTitle.semanticPrompt.length).toBeGreaterThan(500);
      expect(massiveTitle.semanticPrompt.startsWith('Title: Very Long Semantic Title Very Long')).toBe(true);
    });

    it('decodes "+" as a space in a semantic query parameter', () => {
      const plain = normalizeTab({
        title: 'Search',
        url: 'https://www.google.com/search?q=rust+async+runtime',
      });
      expect(plain.cleanUrl).toBe('https://www.google.com/search?q=rust+async+runtime');
      expect(plain.pathSegments).toEqual(['search', 'q rust async runtime']);

      // An encoded "+" (%2B) is a literal plus, not a space.
      const encodedPlus = normalizeTab({
        title: 'Results',
        url: 'https://example.com/search?q=c%2B%2B+templates&page=2',
      });
      expect(encodedPlus.pathSegments).toEqual(['search', 'q c++ templates']);
    });

    it('keeps the port of localhost in the domain and drops it from the path', () => {
      const meta = normalizeTab({
        title: 'Local Dev Server',
        url: 'http://localhost:3000/dashboard/analytics',
      });
      expect(meta.cleanUrl).toBe('http://localhost:3000/dashboard/analytics');
      expect(meta.domain).toBe('localhost:3000');
      expect(meta.pathSegments).toEqual(['dashboard', 'analytics']);
    });

    it('preserves non-Latin scripts and emoji in the title and prompt', () => {
      const title = '🚀 TwoTab Local AI 分类 & グループ化! Привет мир! مرحبا بالعالم';
      const meta = normalizeTab({ title, url: 'https://i18n.example.com/welcome' });
      expect(meta.cleanTitle).toBe(title);
      expect(meta.semanticPrompt).toBe(`Title: ${title}. Domain: i18n.example.com. Path: welcome.`);
    });

    it('does not throw on malformed percent-encoding in the path', () => {
      const meta = normalizeTab({ title: 'Malformed', url: 'https://example.com/broken-%ZZ-path/test' });
      expect(meta.domain).toBe('example.com');
      expect(meta.pathSegments).toEqual(['broken %ZZ path', 'test']);
    });

    it('lower-cases the scheme and host and strips www.', () => {
      const meta = normalizeTab({ title: 'Mixed Case', url: 'HTTP://WWW.EXAMPLE.COM/Page' });
      expect(meta.cleanUrl).toBe('http://www.example.com/Page');
      expect(meta.domain).toBe('example.com');
    });

    it('strips duplicated tracking keys while keeping functional ones', () => {
      const meta = normalizeTab({
        title: 'Duplicate Tracking',
        url: 'https://example.com/page?utm_source=first&utm_source=second&keep=true',
      });
      expect(meta.cleanUrl).toBe('https://example.com/page?keep=true');
    });

    it('strips ref, source, campaign, trk and si tracking keys', () => {
      const meta = normalizeTab({
        title: 'Documentation Hub',
        url: 'https://docs.example.com/guide?ref=homepage&source=sidebar&campaign=promo&trk=direct&si=user_session_456',
      });
      expect(meta.cleanUrl).toBe('https://docs.example.com/guide');
      expect(meta.semanticPrompt).toBe('Title: Documentation Hub. Domain: docs.example.com. Path: guide.');
    });

    it('marks a title-less API root as low-information', () => {
      const meta = normalizeTab({ title: '', url: 'https://api.github.com/' });
      expect(meta.cleanTitle).toBe('api.github.com');
      expect(meta.semanticPrompt).toBe('Title: api.github.com. Domain: api.github.com.');
      expect(meta.isLowInformation).toBe(true);
    });

    it('yields a bounded, non-empty prompt and domain for anomalous real-world tabs', () => {
      const anomalousTabs: Tab[] = [
        { title: 'مدارک لازم جهت تشکیل پرونده پذیرفته شدگان کارشناسی 1404 -', url: 'https://ctb.iau.ir/file/download/page/1759565689-68e0d779c0275-69cd548d-04fb-4b32-9178-b20e5191cee0.pdf' },
        { title: 'تحریم شکن شلتر - بهترین دی ان اس ( DNS ) گیمینگ در ایران', url: 'https://www.sheltertm.com/#Plan' },
        { title: 'Pricing', url: 'https://mullvad.net/en/pricing' },
        { title: '68b51bf7c448be2b.zip — تولزچی', url: 'https://dl.toolschi.com/view.php?f=68b51bf7c448be2b.zip' },
        { title: 'Command Safety Explanation', url: 'https://chatgpt.com/c/00000000-0000-0000-0000-000000000001' },
        { title: 'قیمت و خرید ماوس بی سیم بیسوس مدل F01A B01055502833-00', url: 'https://www.digikala.com/product/dkp-12712468/%D9%85%D8%A7%D9%88%D8%B3-%D8%A8%DB%8C-%D8%B3%DB%8C%D9%85-%D8%A8%DB%8C%D8%B3%D9%88%D8%B3-%D9%85%D8%AF%D9%84-f01a-b01055502833-00/' },
        { title: 'ویدیوی آموزشی مدل OSI - بخش اول - مکتب‌خونه', url: 'https://maktabkhooneh.org/course/%D8%A2%D9%85%D9%88%D8%B2%D8%B4-%D9%86%D8%AA%D9%88%D8%B1%DA%A9-%D9%BE%D9%84%D8%A7%D8%B3-mk7044/%D9%81%D8%B5%D9%84-%D8%B3%D9%88%D9%85-%D9%85%D8%AF%D9%84-%D9%85%D8%B1%D8%AC%D8%B9-%D9%85%D9%81%D9%87%D9%88%D9%85%DB%8C-osi-ch15660/%D9%88%DB%8C%D8%AF%DB%8C%D9%88-%D9%85%D8%AF%D9%84-osi-%D8%A8%D8%AE%D8%B4-%D8%A7%D9%88%D9%84/' },
        { title: 'پاسخ_تشریحی_سوالات_آزمون_سیستم_عامل_پیشرفته_راست_چین.pdf', url: 'file:///Users/example/Downloads/exam-answers.pdf' },
      ];

      for (const tab of anomalousTabs) {
        const meta = normalizeTab(tab);
        expect(meta.semanticPrompt.length, tab.url).toBeGreaterThan(0);
        expect(meta.semanticPrompt.length, tab.url).toBeLessThanOrEqual(512);
        expect(meta.domain.length, tab.url).toBeGreaterThan(0);
      }
    });
  });

  describe('10. Semantic Information Quality (SIQ) Evaluator', () => {
    it('flags platform root homepages as low-information', () => {
      const ytTab: Tab = { title: 'YouTube', url: 'https://www.youtube.com/' };
      const igTab: Tab = { title: 'Instagram', url: 'https://www.instagram.com/' };
      const gptTab: Tab = { title: 'ChatGPT', url: 'https://chatgpt.com/' };
      const redditTab: Tab = { title: 'reddit: the front page of the internet', url: 'https://www.reddit.com/' };

      const ytMeta = normalizeTab(ytTab);
      const igMeta = normalizeTab(igTab);
      const gptMeta = normalizeTab(gptTab);
      const redditMeta = normalizeTab(redditTab);

      expect(ytMeta.isLowInformation).toBe(true);
      expect(ytMeta.informativeness).toBeLessThan(0.35);

      expect(igMeta.isLowInformation).toBe(true);
      expect(igMeta.informativeness).toBeLessThan(0.35);

      expect(gptMeta.isLowInformation).toBe(true);
      expect(gptMeta.informativeness).toBeLessThan(0.35);

      expect(redditMeta.isLowInformation).toBe(true);
      expect(redditMeta.informativeness).toBeLessThan(0.35);
    });

    it('flags generic boilerplate navigation titles as low-information', () => {
      const homeTab: Tab = { title: 'Home', url: 'https://example.com/home' };
      const loginTab: Tab = { title: 'Login - Portal', url: 'https://example.com/login' };
      const untitledTab: Tab = { title: 'Untitled', url: 'https://example.com/page' };

      const homeMeta = normalizeTab(homeTab);
      const loginMeta = normalizeTab(loginTab);
      const untitledMeta = normalizeTab(untitledTab);

      expect(homeMeta.isLowInformation).toBe(true);
      expect(loginMeta.isLowInformation).toBe(true);
      expect(untitledMeta.isLowInformation).toBe(true);
    });

    it('recognizes rich, topic-specific titles as high-information', () => {
      const tlouTab: Tab = {
        title: 'The Last of Us Part 1 — Ellie & Joel Walkthrough Chapter 1',
        url: 'https://youtube.com/watch?v=123',
      };
      const lisTab: Tab = {
        title: "Life is Strange: Max's Mixtape | Folk & Indie Pop Mix",
        url: 'https://youtube.com/watch?v=456',
      };
      const dockerTab: Tab = {
        title: 'Docker Engine Container Runtime Architecture Guide',
        url: 'https://docs.docker.com/engine',
      };

      const tlouMeta = normalizeTab(tlouTab);
      const lisMeta = normalizeTab(lisTab);
      const dockerMeta = normalizeTab(dockerTab);

      expect(tlouMeta.isLowInformation).toBe(false);
      expect(tlouMeta.informativeness).toBeGreaterThanOrEqual(0.70);

      expect(lisMeta.isLowInformation).toBe(false);
      expect(lisMeta.informativeness).toBeGreaterThanOrEqual(0.70);

      expect(dockerMeta.isLowInformation).toBe(false);
      expect(dockerMeta.informativeness).toBeGreaterThanOrEqual(0.70);
    });

    it('supplements boilerplate titles with informative path segments', () => {
      const tab: Tab = {
        title: 'Documentation',
        url: 'https://fastapi.tiangolo.com/tutorial/security/oauth2-jwt/',
      };
      const meta = normalizeTab(tab);

      // Path segments ("tutorial", "security", "oauth2", "jwt") elevate SIQ above threshold
      expect(meta.isLowInformation).toBe(false);
      expect(meta.informativeness).toBeGreaterThanOrEqual(0.35);
    });

    it('quarantines bare Pinterest pins with numeric URLs and no substantive titles', () => {
      const pinTab1: Tab = {
        title: '',
        url: 'https://nl.pinterest.com/pin/1052294269198576897/',
      };
      const pinTab2: Tab = {
        title: 'nl.pinterest.com/pin/1052294269198576898/',
        url: 'https://nl.pinterest.com/pin/1052294269198576898/',
      };
      const pinTab3: Tab = {
        title: 'Pin',
        url: 'https://www.pinterest.com/pin/987654321/',
      };

      const meta1 = normalizeTab(pinTab1);
      const meta2 = normalizeTab(pinTab2);
      const meta3 = normalizeTab(pinTab3);

      expect(meta1.isLowInformation).toBe(true);
      expect(meta1.informativeness).toBeLessThan(0.35);

      expect(meta2.isLowInformation).toBe(true);
      expect(meta2.informativeness).toBeLessThan(0.35);

      expect(meta3.isLowInformation).toBe(true);
      expect(meta3.informativeness).toBeLessThan(0.35);
    });
  });
});
