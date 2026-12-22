// =============================================================================
// Text search — one matching rule for every search box
// =============================================================================
// A query is a set of words. Something matches when every word appears in it, in
// any order: "react hooks" finds "Hooks in React". "Quoted words" stay together.
//
// Case, accents and look-alike letters don't matter: "cafe" finds "Café", and
// the Persian and Arabic forms of ی and ک, and their digits, are the same.
// =============================================================================

/** Letters and digits written differently in Persian and Arabic. */
const LOOK_ALIKES: Record<string, string> = { ي: 'ی', ى: 'ی', ك: 'ک', ة: 'ه', 'ـ': '', '\u200c': '' };
for (let d = 0; d < 10; d++) {
  LOOK_ALIKES[String.fromCharCode(0x0660 + d)] = String(d);
  LOOK_ALIKES[String.fromCharCode(0x06f0 + d)] = String(d);
}

const isAscii = (text: string) => /^[\x00-\x7f]*$/.test(text);

function foldCharacter(char: string): string {
  const base = char.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  return [...base].map((c) => LOOK_ALIKES[c] ?? c).join('');
}

/** Text as search compares it. */
export function foldText(text: string): string {
  return isAscii(text) ? text.toLowerCase() : [...text].map(foldCharacter).join('');
}

/** The folded words of a query. "Quoted words" count as one. */
export function queryTerms(query: string): string[] {
  return [...foldText(query).matchAll(/"([^"]+)"|\S+/g)].map((m) => (m[1] ?? m[0]).trim()).filter((t) => t && t !== '"');
}

/** Tests whether every word of `query` appears somewhere in the given texts. */
export function createMatcher(query: string): (...texts: Array<string | undefined | null>) => boolean {
  const terms = queryTerms(query);
  return (...texts) => {
    const folded = foldText(texts.filter(Boolean).join('\n'));
    return terms.every((term) => folded.includes(term));
  };
}

/**
 * The text from just before its first match, so a match late in a long title is
 * visible where the end is cut off. Returns the text itself when it starts early.
 */
export function excerptFromMatch(text: string, query: string, lead = 28): string {
  const first = query ? findMatches(text, query)[0] : undefined;
  if (!first || first[0] <= lead) return text;
  const cut = text.lastIndexOf(' ', first[0] - 8);
  // An address has no spaces: show a little of what comes before instead.
  return `…${text.slice(cut > 0 && first[0] - cut < 40 ? cut + 1 : first[0] - 12)}`;
}

/** Where the words of `query` appear in `text`, as [start, end) ranges in order, without overlaps. */
export function findMatches(text: string, query: string): Array<[number, number]> {
  const terms = queryTerms(query);
  if (terms.length === 0) return [];

  // Folding can change the length ("ﬁ" becomes "fi"), so keep the way back.
  let folded = '';
  const origin: number[] = [];
  let at = 0;
  for (const char of text) {
    for (const c of foldCharacter(char)) {
      folded += c;
      for (let i = 0; i < c.length; i++) origin.push(at);
    }
    at += char.length;
  }
  origin.push(at);

  const ranges: Array<[number, number]> = [];
  for (const term of terms) {
    for (let i = folded.indexOf(term); i !== -1; i = folded.indexOf(term, i + term.length)) {
      const last = origin[i + term.length - 1];
      // Up to the next letter that counts, so an accent stays with its letter.
      const next = origin.slice(i + term.length).find((o) => o > last) ?? at;
      ranges.push([origin[i], next]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const previous = merged[merged.length - 1];
    if (previous && range[0] <= previous[1]) previous[1] = Math.max(previous[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}
