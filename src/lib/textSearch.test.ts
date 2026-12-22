import { describe, it, expect } from 'vitest';
import { createMatcher, excerptFromMatch, findMatches, foldText } from './textSearch';

const matches = (query: string, ...texts: string[]) => createMatcher(query)(...texts);
const marked = (text: string, query: string) => findMatches(text, query).map(([a, b]) => text.slice(a, b));

describe('createMatcher', () => {
  it('needs every word, in any order and across fields', () => {
    expect(matches('react hooks', 'Hooks in React – docs')).toBe(true);
    expect(matches('kyoto booking', 'Ryokan in Kyoto', 'https://booking.com/x')).toBe(true);
    expect(matches('react angular', 'Hooks in React')).toBe(false);
  });

  it('keeps quoted words together', () => {
    expect(matches('"hooks in react"', 'Hooks in React')).toBe(true);
    expect(matches('"react hooks"', 'Hooks in React')).toBe(false);
  });

  it('ignores case, accents and Persian or Arabic letter forms', () => {
    expect(matches('cafe munchen', 'Café in München')).toBe(true);
    expect(matches('كتاب علي', 'کتاب علی')).toBe(true);
    expect(matches('1403', 'سال ۱۴۰۳')).toBe(true);
    expect(matches('می خواهم', 'می‌خواهم')).toBe(true);
  });

  it('takes symbols literally, and an empty query matches everything', () => {
    expect(matches('c++ (', 'Learn C++ (2026)')).toBe(true);
    expect(matches('a.b', 'axb')).toBe(false);
    expect(matches('   ', 'anything')).toBe(true);
    expect(matches('"', 'anything')).toBe(true);
  });
});

describe('excerptFromMatch', () => {
  it('starts near a match that would be cut off, and leaves other text alone', () => {
    const long = 'The complete and unabridged guide to planning a trip to Kyoto in spring';
    expect(excerptFromMatch(long, 'kyoto')).toBe('…trip to Kyoto in spring');
    expect(excerptFromMatch('https://travel.example.com/search?q=ryokan+kyoto', 'kyoto')).toBe('…ch?q=ryokan+kyoto');
    expect(excerptFromMatch(long, 'complete')).toBe(long);
    expect(excerptFromMatch(long, 'osaka')).toBe(long);
    expect(excerptFromMatch(long, '')).toBe(long);
  });
});

describe('findMatches', () => {
  it('marks each word where it stands in the original text', () => {
    expect(marked('Hooks in React – React docs', 'react hooks')).toEqual(['Hooks', 'React', 'React']);
    expect(marked('Le Café du coin', 'cafe')).toEqual(['Café']);
    expect(marked('Le Cafe\u0301 du coin', 'cafe')).toEqual(['Cafe\u0301']);
    expect(marked('🍜 Ramen', 'ramen')).toEqual(['Ramen']);
    expect(marked('oﬃce', 'office')).toEqual(['oﬃce']);
  });

  it('joins overlapping words into one mark', () => {
    expect(marked('typescript', 'types script')).toEqual(['typescript']);
    expect(marked('nothing here', 'zebra')).toEqual([]);
  });

  it('folds plain text quickly and the same way', () => {
    expect(foldText('Plain ASCII')).toBe('plain ascii');
  });
});
