import { describe, it, expect } from 'vitest';
import {
  normaliseImportedUrl,
  decodeHtmlEntities,
  detectTextImportFormat,
  parseHtmlBookmarks,
  parseCsvRows,
  parseCsvImport,
  parseMarkdownImport,
  parsePlainTextImport,
  parseTextImport,
} from './importParsers';

describe('normaliseImportedUrl', () => {
  it('accepts scheme URLs and bare domains', () => {
    expect(normaliseImportedUrl('https://a.com/x?y=1')).toBe('https://a.com/x?y=1');
    expect(normaliseImportedUrl('chrome://settings')).toBe('chrome://settings');
    expect(normaliseImportedUrl('  example.co.uk/path  ')).toBe('https://example.co.uk/path');
    expect(normaliseImportedUrl('localhost.test:8080/a')).toBe('https://localhost.test:8080/a');
  });

  it('rejects prose, markup and CSV fragments', () => {
    expect(normaliseImportedUrl('Read this. Then that.')).toBeNull();
    expect(normaliseImportedUrl('<DT><A HREF="https://a.com">')).toBeNull();
    expect(normaliseImportedUrl('"Active","Group"')).toBeNull();
    expect(normaliseImportedUrl('javascript:alert(1)')).toBeNull();
    expect(normaliseImportedUrl('')).toBeNull();
  });
});

describe('decodeHtmlEntities', () => {
  it('decodes the entities TwoTab escapes, ampersand last', () => {
    expect(decodeHtmlEntities('&lt;b&gt; &quot;x&quot; &#039;y&#039; &amp;amp;')).toBe('<b> "x" \'y\' &amp;');
  });
});

describe('detectTextImportFormat', () => {
  it('detects each supported format', () => {
    expect(detectTextImportFormat('<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL>')).toBe('html-bookmarks');
    expect(detectTextImportFormat('"Section","Group Name","Tab Title","URL","Saved Date"\n')).toBe('csv');
    expect(detectTextImportFormat('title,url\nA,https://a.com')).toBe('csv');
    expect(detectTextImportFormat('- [A](https://a.com)')).toBe('markdown');
    expect(detectTextImportFormat('## Group\n')).toBe('markdown');
    expect(detectTextImportFormat('https://a.com | A')).toBe('plain');
  });
});

describe('parseHtmlBookmarks', () => {
  it('maps folders to groups and ignores anchors without usable URLs', () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3>Bookmarks Bar</H3>
  <DL><p>
    <DT><A HREF="https://a.com" ADD_DATE="1">A &amp; B</A>
    <DT><A HREF="javascript:void(0)">Bad</A>
    <DT><H3>Nested</H3>
    <DL><p>
      <DT><A HREF="https://n.com">N</A>
    </DL><p>
  </DL><p>
</DL><p>`;
    const groups = parseHtmlBookmarks(html);
    expect(groups).toEqual([
      { name: 'Bookmarks Bar', archived: false, tabs: [{ title: 'A & B', url: 'https://a.com' }] },
      { name: 'Nested', archived: false, tabs: [{ title: 'N', url: 'https://n.com' }] },
    ]);
  });
});

describe('CSV parsing', () => {
  it('handles quotes, doubled quotes, CRLF and embedded newlines', () => {
    expect(parseCsvRows('a,"b ""q"", c","line\nbreak"\r\n1,2,3\r\n')).toEqual([
      ['a', 'b "q", c', 'line\nbreak'],
      ['1', '2', '3'],
    ]);
  });

  it('accepts generic CSV with a url column', () => {
    const groups = parseCsvImport('Title,URL\nA,https://a.com\nB,not a url\n');
    expect(groups).toEqual([{ name: undefined, date: undefined, archived: false, tabs: [{ title: 'A', url: 'https://a.com' }] }]);
  });

  it('returns nothing without a url column', () => {
    expect(parseCsvImport('a,b\n1,2')).toEqual([]);
  });
});

describe('parseMarkdownImport', () => {
  it('reads a single-group Inspector export', () => {
    const md = '## Reading List (2 tabs)\n*Created: 1/1/2026*\n\n- [One](https://one.com)\n- [Two](https://two.com)';
    expect(parseMarkdownImport(md)).toEqual([
      { name: 'Reading List', archived: false, tabs: [
        { title: 'One', url: 'https://one.com' },
        { title: 'Two', url: 'https://two.com' },
      ] },
    ]);
  });

  it('splits anonymous link blocks on blank lines', () => {
    const groups = parseMarkdownImport('- [A](https://a.com)\n\n- [B](https://b.com)');
    expect(groups.map((g) => g.tabs.length)).toEqual([1, 1]);
  });
});

describe('parsePlainTextImport', () => {
  it('parses OneTab lines, pipes without spaces and blank-line groups', () => {
    const groups = parsePlainTextImport('https://a.com | A | still title\nb.com|B\n\nhttps://c.com');
    expect(groups).toEqual([
      { archived: false, tabs: [
        { url: 'https://a.com', title: 'A | still title' },
        { url: 'https://b.com', title: 'B' },
      ] },
      { archived: false, tabs: [{ url: 'https://c.com', title: 'https://c.com' }] },
    ]);
  });
});

describe('parseTextImport', () => {
  it('returns the detected format with the groups', () => {
    expect(parseTextImport('https://a.com').format).toBe('plain');
    expect(parseTextImport('https://a.com').groups).toHaveLength(1);
  });
});
