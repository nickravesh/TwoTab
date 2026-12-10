// =============================================================================
// TwoTab Intelligent Tab Grouping — Search by meaning
// =============================================================================
// Finds saved tabs related to a query even when they share no words with it
// ("stargazing" finds "Perseid meteor shower: when to look"). The query is
// embedded like a tab titled with it, and compared with every tab's stored
// embedding. Both are centred with the reference mean of their writing
// system first, which separates topics better than raw cosine.
//
// On the labelled sample library, a minimum score of 0.25 returns about 85%
// relevant tabs and half of all relevant ones; results are ranked, so the
// best matches come first. Keyword matches are always shown as well.
// =============================================================================

import { REFERENCE_MEAN_ARABIC, REFERENCE_MEAN_LATIN } from './referenceVectors';
import { detectWritingSystem } from './clustering';
import { topicLabelPrompt } from './topicLabelPrompt';

/** A tab matches a query by meaning from this score (centred cosine). */
export const MEANING_SEARCH_MIN_SCORE = 0.25;

/** The text embedded for a query: like a tab with that title. */
export function meaningQueryPrompt(query: string): string {
  return topicLabelPrompt(query.trim().replace(/\s+/g, ' '));
}

/** Subtracts the reference mean of the text's writing system and normalises. */
export function centreForSearch(vector: Float32Array, text: string): Float32Array {
  const ref = detectWritingSystem(text) === 'arabic' ? REFERENCE_MEAN_ARABIC : REFERENCE_MEAN_LATIN;
  const out = new Float32Array(vector.length);
  let norm = 0;
  for (let d = 0; d < vector.length; d++) {
    out[d] = vector[d] - (ref[d] ?? 0);
    norm += out[d] * out[d];
  }
  norm = Math.sqrt(norm) || 1;
  for (let d = 0; d < out.length; d++) out[d] /= norm;
  return out;
}

/**
 * The centred embedding of every distinct tab (by semantic prompt), ready to
 * be searched. Built once per library change; a search is one dot product
 * per distinct tab.
 */
export class MeaningIndex {
  private readonly keys: string[] = [];
  private readonly vectors: Float32Array[] = [];

  /** `entries`: semantic prompt, the tab's text for its writing system, embedding. */
  constructor(entries: Iterable<{ key: string; text: string; embedding: Float32Array }>) {
    const seen = new Set<string>();
    for (const e of entries) {
      if (seen.has(e.key)) continue;
      seen.add(e.key);
      this.keys.push(e.key);
      this.vectors.push(centreForSearch(e.embedding, e.text));
    }
  }

  get size(): number {
    return this.keys.length;
  }

  /** Scores of the tabs that match `queryEmbedding`, by semantic prompt. */
  search(queryEmbedding: Float32Array, query: string, minScore: number = MEANING_SEARCH_MIN_SCORE): Map<string, number> {
    const q = centreForSearch(queryEmbedding, query);
    const matches = new Map<string, number>();
    this.vectors.forEach((v, i) => {
      let s = 0;
      for (let d = 0; d < v.length; d++) s += v[d] * q[d];
      if (s >= minScore) matches.set(this.keys[i], s);
    });
    return matches;
  }
}
