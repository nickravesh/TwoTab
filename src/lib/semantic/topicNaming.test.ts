import { describe, it, expect } from 'vitest';
import { extractTabTerms, nameTopicsByKeywords } from './topicNaming';

const terms = (titles: Array<[string, string?]>) => titles.map(([t, host]) => extractTabTerms(t, host ?? 'example.com'));

/** Names topic 0 (the first `size` titles) against all of them. */
function nameFirst(titles: Array<[string, string?]>, size: number): string | null {
  return nameTopicsByKeywords(terms(titles), [Array.from({ length: size }, (_, i) => i)])[0];
}

describe('extractTabTerms', () => {
  it('lower-cases, stems and drops stop words, numbers and short words', () => {
    const t = extractTabTerms('The 10 Best Funds for Beginners in 2024 - a guide', 'example.com');
    expect([...t.keys()].filter((k) => !k.includes(' '))).toEqual(['fund']);
    expect(t.get('fund')?.surface).toBe('Funds');
  });

  it('stems plurals and -ing forms but leaves short words alone', () => {
    const keys = [...extractTabTerms('Strawberries Running Watches Classes News Bus', 'x.com').keys()];
    expect(keys).toEqual(expect.arrayContaining(['strawberry', 'runn', 'watch', 'class', 'news', 'bus']));
  });

  it('forms phrases from adjacent kept words only', () => {
    const keys = [...extractTabTerms('Board Game Night: rules of the game', 'x.com').keys()];
    expect(keys).toContain('board game');
    expect(keys).toContain('game night');
    expect(keys).not.toContain('rule game'); // "of the" sits between them
  });

  it('marks words that are part of the tab’s own host name', () => {
    const t = extractTabTerms('Python tutorial on RealPython', 'realpython.com');
    expect(t.get('python')?.inHost).toBe(true);
    expect(t.get('realpython')?.inHost).toBe(true);
  });

  it('keeps Persian words whole', () => {
    const t = extractTabTerms('طرز تهیه قورمه سبزی', 'example.ir');
    expect([...t.keys()]).toEqual(expect.arrayContaining(['طرز', 'تهیه', 'قورمه', 'سبزی', 'قورمه سبزی']));
  });

  it('handles empty input', () => {
    expect(extractTabTerms('', '').size).toBe(0);
  });
});

describe('nameTopicsByKeywords', () => {
  const OTHERS: Array<[string]> = [['Weather this week'], ['Parking permit renewal'], ['Gift ideas for kids']];

  it('names a topic after its most distinctive word', () => {
    expect(nameFirst([['Python asyncio'], ['Python typing hints'], ['Packaging in Python'], ...OTHERS], 3)).toBe('Python');
  });

  it('prefers a two-word phrase that is nearly as frequent', () => {
    expect(nameFirst([['Board game night'], ['Best board games 2024'], ['Board game cafe nearby'], ...OTHERS], 3)).toBe(
      'Board Game'
    );
  });

  it('adds a second word only when it is about as common', () => {
    const titles: Array<[string]> = [['Tokyo hotels in Japan'], ['Japan rail pass from Tokyo'], ['Tokyo food guide Japan'], ...OTHERS];
    expect(nameFirst(titles, 3)).toBe('Japan & Tokyo');
    const rare: Array<[string]> = [['Tokyo hotels'], ['Tokyo ramen'], ['Tokyo in Japan'], ['Tokyo museums'], ...OTHERS];
    expect(nameFirst(rare, 4)).toBe('Tokyo');
  });

  it('shows the most common spelling, and capitalises lower-case words', () => {
    expect(nameFirst([['macOS shortcuts'], ['macOS updates'], ['MACOS backup'], ...OTHERS], 3)).toBe('macOS');
    expect(nameFirst([['sourdough starter'], ['sourdough loaf'], ['sourdough hydration'], ...OTHERS], 3)).toBe('Sourdough');
  });

  it('ignores a site’s own name, but not a word other sites use too', () => {
    const site: Array<[string, string]> = [
      ['Bertina - shoes', 'search.bertina.ir'],
      ['Bertina - jackets', 'search.bertina.ir'],
      ['Bertina - bags', 'search.bertina.ir'],
    ];
    expect(nameFirst([...site, ...OTHERS], 3)).toBeNull();

    const shared: Array<[string, string]> = [
      ['Python basics', 'realpython.com'],
      ['Python decorators', 'docs.example.org'],
      ['Python testing', 'blog.example.net'],
    ];
    expect(nameFirst([...shared, ...OTHERS], 3)).toBe('Python');
  });

  it('returns null when no word is shared by enough of the topic', () => {
    expect(nameFirst([['Kettle'], ['Jacket'], ['Cable'], ...OTHERS], 3)).toBeNull();
  });

  it('prefers words that are rare outside the topic', () => {
    // "notes" is everywhere; "kubernetes" only in the topic.
    const titles: Array<[string]> = [
      ['Kubernetes notes'],
      ['Kubernetes pods notes'],
      ['Kubernetes ingress notes'],
      ['Meeting notes'],
      ['Garden notes'],
      ['Book notes'],
      ['Recipe notes'],
      ['Lecture notes'],
      ['Travel notes'],
    ];
    expect(nameFirst(titles, 3)).toBe('Kubernetes');
  });

  it('names several topics independently and deterministically', () => {
    const titles = terms([['Python asyncio'], ['Python typing'], ['Python packaging'], ['Bread flour'], ['Bread starter'], ['Bread oven']]);
    const topics = [
      [0, 1, 2],
      [3, 4, 5],
    ];
    expect(nameTopicsByKeywords(titles, topics)).toEqual(['Python', 'Bread']);
    expect(nameTopicsByKeywords(titles, topics)).toEqual(nameTopicsByKeywords(titles, topics));
  });
});
