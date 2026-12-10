import { describe, it, expect } from 'vitest';
import { TOPIC_LABELS } from './topicLabels';
import { labelListFingerprint, topicLabelPrompt } from './topicLabelPrompt';
import { TOPIC_LABEL_VECTORS_FINGERPRINT, TOPIC_LABEL_VECTORS_BASE64 } from './topicLabelVectors';
import { EXPECTED_EMBEDDING_DIM } from './constants';
import {
  nearestTopicLabels,
  chooseTopicNames,
  uniqueTopicNames,
  TOPIC_LABEL_MIN_SCORE,
  STRONG_KEYWORD_SHARE,
} from './topicLabelMatch';

describe('general topic names', () => {
  it('ships vectors generated from the current list (run scripts/generate-topic-label-vectors.ts after editing it)', () => {
    expect(TOPIC_LABEL_VECTORS_FINGERPRINT).toBe(labelListFingerprint(TOPIC_LABELS));
    expect(atob(TOPIC_LABEL_VECTORS_BASE64).length).toBe(TOPIC_LABELS.length * EXPECTED_EMBEDDING_DIM);
    expect(new Set(TOPIC_LABELS).size).toBe(TOPIC_LABELS.length);
    expect(topicLabelPrompt('Astronomy')).toBe('Title: Astronomy.');
  });

  it('finds the topic name closest to a group', () => {
    // A topic's own (centred) vector is closest to itself.
    const [first] = nearestTopicLabels(new Float32Array(EXPECTED_EMBEDDING_DIM).fill(0), 1);
    expect(first.score).toBe(0);
    const probe = TOPIC_LABELS.indexOf('Astronomy');
    const own = nearestTopicLabels(unitVectorOf(probe), 2);
    expect(own[0].label).toBe('Astronomy');
    expect(own[0].score).toBeGreaterThan(0.99);
    expect(own[1].score).toBeLessThan(own[0].score);
    expect(nearestTopicLabels(new Float32Array(10))).toEqual([]);
  });

  describe('chooseTopicNames', () => {
    const near = (label: string, score: number) => [{ label, score }];
    const high = TOPIC_LABEL_MIN_SCORE + 0.1;

    it('keeps a keyword name most tabs share', () => {
      expect(chooseTopicNames([{ name: 'Python', share: STRONG_KEYWORD_SHARE }], [near('Programming', 0.9)])).toEqual(['Python']);
    });

    it('replaces a weak keyword name with a close general topic', () => {
      expect(chooseTopicNames([{ name: 'Fund', share: 0.3 }], [near('Investing', high)])).toEqual(['Investing']);
    });

    it('keeps the keyword name when the general topic shares a word with it', () => {
      expect(chooseTopicNames([{ name: 'Language Models', share: 0.4 }], [near('Language Learning', 0.9)])).toEqual([
        'Language Models',
      ]);
    });

    it('needs a close match', () => {
      expect(chooseTopicNames([{ name: 'Map', share: 0.4 }], [near('Astronomy', TOPIC_LABEL_MIN_SCORE - 0.01)])).toEqual(['Map']);
      expect(chooseTopicNames([null], [near('Astronomy', TOPIC_LABEL_MIN_SCORE - 0.01)])).toEqual([null]);
      expect(chooseTopicNames([null], [near('Photography', high)])).toEqual(['Photography']);
      expect(chooseTopicNames([null], [[]])).toEqual([null]);
    });

    it('gives each general topic only to its closest group', () => {
      const names = chooseTopicNames(
        [null, { name: 'Trello', share: 0.4 }, null],
        [near('Domains and DNS', 0.5), near('Domains and DNS', 0.7), near('Recipes', 0.6)]
      );
      expect(names).toEqual([null, 'Domains and DNS', 'Recipes']);
    });
  });

  it('numbers repeated names, keeping the first one plain', () => {
    expect(uniqueTopicNames(['Spanish', 'Python', 'spanish', 'Spanish'])).toEqual(['Spanish', 'Python', 'spanish 2', 'Spanish 3']);
  });
});

/** The decoded, centred vector of topic `index`, recovered through nearestTopicLabels' own decoding. */
function unitVectorOf(index: number): Float32Array {
  // Probe each axis once to read the centred label vector back.
  const v = new Float32Array(EXPECTED_EMBEDDING_DIM);
  for (let d = 0; d < EXPECTED_EMBEDDING_DIM; d++) {
    const axis = new Float32Array(EXPECTED_EMBEDDING_DIM);
    axis[d] = 1;
    v[d] = nearestTopicLabels(axis, TOPIC_LABELS.length).find((m) => m.label === TOPIC_LABELS[index])!.score;
  }
  return v;
}
