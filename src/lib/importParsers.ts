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

// Any "scheme://" address: web pages, local files, browser and extension pages.
const SCHEME_URL = /^[a-z][a-z0-9+.-]*:\/\/\S+$/i;
/** Addresses that run code or embed content; never imported as tabs. */
const UNSAFE_SCHEME = /^(?:javascript|vbscript|data|blob):/i;
const BARE_DOMAIN_URL = /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i;
const BARE_IPV4_URL = /^(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?(?:[/?#]\S*)?$/;

/**
 * The page behind a tab-suspender placeholder, such as
 * `chrome-extension://…/suspended.html#ttl=Title&uri=https://…` or
 * `chrome-extension://…/park.html?url=https%3A%2F%2F…`. Those placeholders only
 * work in the extension that made them, so the page itself is what to keep.
 * Any other URL is returned unchanged.
 */
export function unwrapSuspendedUrl(url: string): string {
  if (!/^(?:chrome|moz)-extension:\/\//i.test(url)) return url;
  // `uri=` holds the raw address and comes last, so it runs to the end.
  const raw = /[#?&]uri=(.+)$/i.exec(url)?.[1] ?? /[#?&]url=([^&#]+)/i.exec(url)?.[1];
  if (!raw) return url;
  let target = raw;
  if (!/^[a-z]+:\/\//i.test(target)) {
    try {
      target = decodeURIComponent(raw);
    } catch {
      return url;
    }
  }
  return /^(?:https?|file):\/\/\S+$/i.test(target) ? target : url;
}

/**
 * Normalises a candidate URL from imported text. Returns null when the value
 * is not URL-like (prose, markup, CSV fragments). Bare domains get https://,
 * and suspended tabs are replaced by the page they stand for.
 */
export function normaliseImportedUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value || /\s/.test(value) || UNSAFE_SCHEME.test(value)) return null;
  if (SCHEME_URL.test(value)) return unwrapSuspendedUrl(value);
  if (BARE_DOMAIN_URL.test(value)) return `https://${value}`;
  if (BARE_IPV4_URL.test(value)) return `http://${value}`;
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
  // Only real Markdown links make a paste "markdown"; a heading alone does not
  // (plain URL lists often start with a "# Notes" line).
  if (/^\s*(?:[-*•]\s*)?\[[^\]]*\]\([a-z][a-z0-9+.-]*:\/\//im.test(head)) {
    return 'markdown';
  }
  return 'plain';
}

// -----------------------------------------------------------------------------
// HTML bookmarks
// -----------------------------------------------------------------------------

const TWOTAB_HTML_ROOT = 'TwoTab Collections';
const TWOTAB_HTML_ARCHIVE = 'Archive';

/**
 * Every parser takes an optional `skipped` list and adds to it each entry it
 * could not read as a tab, so an import can say exactly what it left out.
 */
export function parseHtmlBookmarks(text: string, skipped: string[] = []): ParsedImportGroup[] {
  const tokenRe = /<H3\b[^>]*>([\s\S]*?)<\/H3>|<DL\b[^>]*>|<\/DL>|<A\b([^>]*)>([\s\S]*?)<\/A>/gi;
  // One entry per open <DL>. Each folder occurrence gets its own group, so
  // sibling folders with the same name (e.g. several "Window Group"s) stay
  // separate groups.
  const stack: Array<{ name: string; group: ParsedImportGroup | null }> = [];
  let pendingFolder: string | null = null;
  const groups: ParsedImportGroup[] = [];

  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(text)) !== null) {
    const token = match[0];
    if (match[1] !== undefined) {
      pendingFolder = decodeHtmlEntities(match[1].replace(/<[^>]+>/g, '').trim());
    } else if (/^<DL/i.test(token)) {
      stack.push({ name: pendingFolder ?? '', group: null });
      pendingFolder = null;
    } else if (/^<\/DL/i.test(token)) {
      stack.pop();
    } else if (match[2] !== undefined) {
      const hrefMatch = /HREF\s*=\s*"([^"]*)"/i.exec(match[2]) || /HREF\s*=\s*'([^']*)'/i.exec(match[2]);
      const url = hrefMatch ? normaliseImportedUrl(decodeHtmlEntities(hrefMatch[1])) : null;
      const label = decodeHtmlEntities(match[3].replace(/<[^>]+>/g, '').trim());
      if (!url) {
        skipped.push([label, hrefMatch ? decodeHtmlEntities(hrefMatch[1]) : ''].filter(Boolean).join(' | '));
        continue;
      }
      const title = label || url;

      if (stack.length === 0) stack.push({ name: '', group: null });
      const frame = stack[stack.length - 1];
      if (!frame.group) {
        const path = stack.map((f) => f.name).filter(Boolean);
        const archived =
          path.length >= 3 && path[path.length - 3] === TWOTAB_HTML_ROOT && path[path.length - 2] === TWOTAB_HTML_ARCHIVE;
        frame.group = {
          name: frame.name && frame.name !== TWOTAB_HTML_ROOT ? frame.name : undefined,
          archived,
          tabs: [],
        };
        groups.push(frame.group);
      }
      frame.group.tabs.push({ title, url });
    }
  }

  return groups.filter((g) => g.tabs.length > 0);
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

export function parseCsvImport(text: string, skipped: string[] = []): ParsedImportGroup[] {
  const rows = parseCsvRows(text);
  if (rows.length < 2) return [];

  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const urlCol = col('url', 'link', 'href');
  if (urlCol === -1) return [];
  const titleCol = col('tab title', 'title', 'name');
  const groupCol = col('collection', 'group name', 'group', 'folder');
  const sectionCol = col('section');
  const dateCol = col('saved date', 'date');

  const groups: ParsedImportGroup[] = [];
  let currentKey: string | null = null;

  for (const row of rows.slice(1)) {
    const url = normaliseImportedUrl(row[urlCol] ?? '');
    if (!url) {
      skipped.push(row.join(', '));
      continue;
    }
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

/** Lines TwoTab's own Markdown exports add under a heading. */
const MD_EXPORT_NOTE = /^\*(?:Exported on|Created:) .*\*$/;

export function parseMarkdownImport(text: string, skipped: string[] = []): ParsedImportGroup[] {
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
      // "Groups": exports made before collections had one name everywhere.
      if (/^📂\s*Active (?:Collections|Tab Groups)/i.test(title)) {
        archivedSection = false;
        current = null;
        continue;
      }
      if (/^📦\s*Archived (?:Collections|Groups)/i.test(title)) {
        archivedSection = true;
        current = null;
        continue;
      }
      if (heading[1].length === 1 && /^TwoTab\b/i.test(title)) continue;
      current = startGroup(cleanMarkdownHeading(title) || undefined);
      continue;
    }

    // Markdown links, plus bare URLs / "url | title" lines and bullets
    const tab = parseLooseUrlLine(line);
    if (tab) {
      const target: ParsedImportGroup = current ?? startGroup(undefined);
      current = target;
      target.tabs.push(tab);
      continue;
    }

    if (line.trim() === '' && current && current.tabs.length > 0 && current.name === undefined) {
      // A blank line ends an anonymous link block (OneTab-style grouping).
      current = null;
    } else if (line.trim() !== '' && !MD_EXPORT_NOTE.test(line.trim())) {
      skipped.push(line.trim());
    }
  }

  return groups.filter((g) => g.tabs.length > 0);
}

// -----------------------------------------------------------------------------
// OneTab / plain text
// -----------------------------------------------------------------------------

/**
 * Parses one line of a URL list: a Markdown link, "url | title", "url|title"
 * or a bare URL, optionally as a list item ("- ", "* ", "• "). Returns null
 * when the line holds no URL.
 */
export function parseLooseUrlLine(rawLine: string): Tab | null {
  const line = rawLine.trim().replace(/^[-*•]\s+(?!\[)/, '');
  if (!line) return null;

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
  if (!url) return null;
  return { url, title: titlePart.trim() || url };
}

export function parsePlainTextImport(text: string, skipped: string[] = []): ParsedImportGroup[] {
  const groups: ParsedImportGroup[] = [];
  for (const block of text.split(/\r?\n\s*\r?\n/)) {
    const tabs: Tab[] = [];
    for (const rawLine of block.split(/\r?\n/)) {
      const tab = parseLooseUrlLine(rawLine);
      if (tab) tabs.push(tab);
      else if (rawLine.trim()) skipped.push(rawLine.trim());
    }
    if (tabs.length > 0) groups.push({ archived: false, tabs });
  }
  return groups;
}

export interface ParsedTextImport {
  format: TextImportFormat;
  groups: ParsedImportGroup[];
  /** Entries that hold no usable address, in order, as they were written. */
  skipped: string[];
}

/** Detects the format and parses it into intermediate groups. */
export function parseTextImport(text: string): ParsedTextImport {
  const format = detectTextImportFormat(text);
  const skipped: string[] = [];
  const parse = {
    'html-bookmarks': parseHtmlBookmarks,
    csv: parseCsvImport,
    markdown: parseMarkdownImport,
    plain: parsePlainTextImport,
  }[format];
  return { format, groups: parse(text, skipped), skipped };
}
