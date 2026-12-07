// =============================================================================
// TwoTab Import Parsers — pure, side-effect-free text format readers
// =============================================================================
// Converts pasted or uploaded text into an intermediate list of groups that
// storage.ts then validates, ids and writes. Supported inputs:
//   - Netscape HTML bookmark files (including TwoTab's own HTML export)
//   - CSV with a URL column (including TwoTab's own CSV export)
//   - Markdown link outlines (including TwoTab's own Markdown exports)
//   - OneTab / plain text: "url | title" lines, bare URLs, blank-line groups
// =============================================================================

import type { Tab, TabGroupColor } from './storage';

export type TextImportFormat = 'html-bookmarks' | 'csv' | 'markdown' | 'plain';

export interface ParsedImportGroup {
  name?: string;
  date?: string;
  color?: TabGroupColor;
  archived: boolean;
  tabs: Tab[];
}

const SCHEME_URL = /^(?:https?|chrome|edge):\/\/\S+$/i;
const BARE_DOMAIN_URL = /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i;

/**
 * Normalises a candidate URL from imported text. Returns null when the value
 * is not URL-like (prose, markup, CSV fragments). Bare domains get https://.
 */
export function normaliseImportedUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value || /\s/.test(value)) return null;
  if (SCHEME_URL.test(value)) return value;
  if (BARE_DOMAIN_URL.test(value)) return `https://${value}`;
  return null;
}

export function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&amp;/g, '&');
}

export function detectTextImportFormat(text: string): TextImportFormat {
  const head = text.slice(0, 2000).trimStart();
  if (/^<!DOCTYPE\s+NETSCAPE-Bookmark-file/i.test(head) || /<DT>\s*<A\s[^>]*HREF=/i.test(head)) {
    return 'html-bookmarks';
  }
  const firstLine = head.split(/\r?\n/, 1)[0] ?? '';
  if (firstLine.includes(',') && /(^|,)\s*"?url"?\s*(,|$)/i.test(firstLine)) {
    return 'csv';
  }
  if (/^\s*(?:[-*•]\s*)?\[[^\]]+\]\(https?:\/\//m.test(head) || /^#{1,3}\s+\S/m.test(head)) {
    return 'markdown';
  }
  return 'plain';
}

// -----------------------------------------------------------------------------
// HTML bookmarks
// -----------------------------------------------------------------------------

const TWOTAB_HTML_ROOT = 'TwoTab Collections';
const TWOTAB_HTML_ARCHIVE = 'Archive';

export function parseHtmlBookmarks(text: string): ParsedImportGroup[] {
  const tokenRe = /<H3\b[^>]*>([\s\S]*?)<\/H3>|<DL\b[^>]*>|<\/DL>|<A\b([^>]*)>([\s\S]*?)<\/A>/gi;
  const folderStack: string[] = [];
  let pendingFolder: string | null = null;
  const groups = new Map<string, ParsedImportGroup>();
  const order: string[] = [];

  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(text)) !== null) {
    const token = match[0];
    if (match[1] !== undefined) {
      pendingFolder = decodeHtmlEntities(match[1].replace(/<[^>]+>/g, '').trim());
    } else if (/^<DL/i.test(token)) {
      folderStack.push(pendingFolder ?? '');
      pendingFolder = null;
    } else if (/^<\/DL/i.test(token)) {
      folderStack.pop();
    } else if (match[2] !== undefined) {
      const hrefMatch = /HREF\s*=\s*"([^"]*)"/i.exec(match[2]) || /HREF\s*=\s*'([^']*)'/i.exec(match[2]);
      const url = hrefMatch ? normaliseImportedUrl(decodeHtmlEntities(hrefMatch[1])) : null;
      if (!url) continue;
      const title = decodeHtmlEntities(match[3].replace(/<[^>]+>/g, '').trim()) || url;

      const path = folderStack.filter(Boolean);
      const key = path.join('\u0000');
      if (!groups.has(key)) {
        const archived =
          path.length >= 3 && path[path.length - 3] === TWOTAB_HTML_ROOT && path[path.length - 2] === TWOTAB_HTML_ARCHIVE;
        const name = path[path.length - 1];
        groups.set(key, {
          name: name && name !== TWOTAB_HTML_ROOT ? name : undefined,
          archived,
          tabs: [],
        });
        order.push(key);
      }
      groups.get(key)!.tabs.push({ title, url });
    }
  }

  return order.map((k) => groups.get(k)!).filter((g) => g.tabs.length > 0);
}

// -----------------------------------------------------------------------------
// CSV
// -----------------------------------------------------------------------------

/** RFC 4180 CSV reader: quoted fields, doubled quotes, CRLF, embedded newlines. */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

export function parseCsvImport(text: string): ParsedImportGroup[] {
  const rows = parseCsvRows(text);
  if (rows.length < 2) return [];

  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const urlCol = col('url', 'link', 'href');
  if (urlCol === -1) return [];
  const titleCol = col('tab title', 'title', 'name');
  const groupCol = col('group name', 'group', 'collection', 'folder');
  const sectionCol = col('section');
  const dateCol = col('saved date', 'date');

  const groups: ParsedImportGroup[] = [];
  let currentKey: string | null = null;

  for (const row of rows.slice(1)) {
    const url = normaliseImportedUrl(row[urlCol] ?? '');
    if (!url) continue;
    const title = (titleCol >= 0 ? row[titleCol] : '')?.trim() || url;
    const groupName = groupCol >= 0 ? row[groupCol]?.trim() : '';
    const section = sectionCol >= 0 ? row[sectionCol]?.trim().toLowerCase() : '';
    const date = dateCol >= 0 ? row[dateCol]?.trim() : '';
    const key = `${section}\u0000${groupName}\u0000${date}`;

    if (key !== currentKey) {
      groups.push({
        name: groupName || undefined,
        date: date || undefined,
        archived: section === 'archived',
        tabs: [],
      });
      currentKey = key;
    }
    groups[groups.length - 1].tabs.push({ title, url });
  }
  return groups;
}

// -----------------------------------------------------------------------------
// Markdown
// -----------------------------------------------------------------------------

const MD_LINK = /^\s*(?:[-*•]\s*)?\[([^\]]*)\]\((\S+?)\)\s*$/;

function cleanMarkdownHeading(raw: string): string {
  return raw
    .replace(/\s+—\s+\*[^*]*\*.*$/, '') // " — *date* (N tabs)"
    .replace(/\s*\(\d+\s+tabs?\)\s*$/i, '')
    .trim();
}

export function parseMarkdownImport(text: string): ParsedImportGroup[] {
  const groups: ParsedImportGroup[] = [];
  let archivedSection = false;
  let current: ParsedImportGroup | null = null;

  const startGroup = (name?: string): ParsedImportGroup => {
    const group: ParsedImportGroup = { name, archived: archivedSection, tabs: [] };
    groups.push(group);
    return group;
  };

  for (const line of text.split(/\r?\n/)) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(line.trim());
    if (heading) {
      const title = heading[2].trim();
      if (/^📂\s*Active Tab Groups/i.test(title)) {
        archivedSection = false;
        current = null;
        continue;
      }
      if (/^📦\s*Archived Groups/i.test(title)) {
        archivedSection = true;
        current = null;
        continue;
      }
      if (heading[1].length === 1 && /^TwoTab\b/i.test(title)) continue;
      current = startGroup(cleanMarkdownHeading(title) || undefined);
      continue;
    }

    const link = MD_LINK.exec(line);
    if (link) {
      const url = normaliseImportedUrl(link[2]);
      if (!url) continue;
      const target: ParsedImportGroup = current ?? startGroup(undefined);
      current = target;
      target.tabs.push({ title: link[1].trim() || url, url });
      continue;
    }

    if (line.trim() === '' && current && current.tabs.length > 0 && current.name === undefined) {
      // A blank line ends an anonymous link block (OneTab-style grouping).
      current = null;
    }
  }

  return groups.filter((g) => g.tabs.length > 0);
}

// -----------------------------------------------------------------------------
// OneTab / plain text
// -----------------------------------------------------------------------------

export function parsePlainTextImport(text: string): ParsedImportGroup[] {
  const groups: ParsedImportGroup[] = [];
  for (const block of text.split(/\r?\n\s*\r?\n/)) {
    const tabs: Tab[] = [];
    for (const rawLine of block.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;

      let urlPart = line;
      let titlePart = '';
      const md = MD_LINK.exec(line);
      if (md) {
        urlPart = md[2];
        titlePart = md[1];
      } else if (line.includes(' | ')) {
        const idx = line.indexOf(' | ');
        urlPart = line.slice(0, idx);
        titlePart = line.slice(idx + 3);
      } else if (line.includes('|')) {
        const idx = line.indexOf('|');
        urlPart = line.slice(0, idx);
        titlePart = line.slice(idx + 1);
      }

      const url = normaliseImportedUrl(urlPart);
      if (!url) continue;
      tabs.push({ url, title: titlePart.trim() || url });
    }
    if (tabs.length > 0) groups.push({ archived: false, tabs });
  }
  return groups;
}

/** Detects the format and parses it into intermediate groups. */
export function parseTextImport(text: string): { format: TextImportFormat; groups: ParsedImportGroup[] } {
  const format = detectTextImportFormat(text);
  switch (format) {
    case 'html-bookmarks':
      return { format, groups: parseHtmlBookmarks(text) };
    case 'csv':
      return { format, groups: parseCsvImport(text) };
    case 'markdown':
      return { format, groups: parseMarkdownImport(text) };
    default:
      return { format, groups: parsePlainTextImport(text) };
  }
}
