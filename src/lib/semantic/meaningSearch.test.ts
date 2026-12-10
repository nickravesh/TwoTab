import { describe, it, expect } from 'vitest';
import { MeaningIndex, meaningQueryPrompt, centreForSearch, MEANING_SEARCH_MIN_SCORE } from './meaningSearch';
import { topicEmbedding } from '../../../tests/helpers/vectors';
import { REFERENCE_MEAN_LATIN } from './referenceVectors';

const vec = (text: string, topic: string | null) => topicEmbedding(text, topic, REFERENCE_MEAN_LATIN);

describe('search by meaning', () => {
  it('embeds a query like a tab with that title', () => {
    expect(meaningQueryPrompt('  star   maps ')).toBe('Title: star maps.');
  });

  it('centres a vector with its writing system and keeps it unit length', () => {
    const c = centreForSearch(vec('anything', 'x'), 'Anything');
    expect(Math.hypot(...c)).toBeCloseTo(1, 5);
  });

  it('finds related tabs, not unrelated ones, and indexes each tab once', () => {
    const index = new MeaningIndex([
      { key: 'meteor', text: 'Perseid meteor shower', embedding: vec('meteor', 'astronomy') },
      { key: 'telescope', text: 'Choosing a telescope', embedding: vec('telescope', 'astronomy') },
      { key: 'telescope', text: 'Choosing a telescope', embedding: vec('telescope', 'astronomy') },
      { key: 'bread', text: 'Rye bread recipe', embedding: vec('bread', 'baking') },
    ]);
    expect(index.size).toBe(3);
    const scores = index.search(vec('stargazing', 'astronomy'), 'stargazing');
    expect([...scores.keys()].sort()).toEqual(['meteor', 'telescope']);
    for (const s of scores.values()) expect(s).toBeGreaterThanOrEqual(MEANING_SEARCH_MIN_SCORE);
    expect(index.search(vec('stargazing', 'astronomy'), 'stargazing', 1.01).size).toBe(0);
  });
});
