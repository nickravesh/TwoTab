// =============================================================================
// TwoTab Intelligent Tab Grouping — Naming a topic after a general topic name
// =============================================================================
// Keyword names come from the group's own titles, so they can be too narrow
// ("Map" for stargazing tabs) or missing, when no word is shared. Then the
// general topic name (topicLabels.ts) whose embedding is closest to the
// group's is used instead ("Astronomy").
//
// Both sides are centred with the Latin reference mean, like the tabs during
// clustering; the label vectors ship precomputed, so no model is needed.
// =============================================================================

import { TOPIC_LABELS } from './topicLabels';
import { labelListFingerprint } from './topicLabelPrompt';
import {
  TOPIC_LABEL_VECTORS_BASE64,
  TOPIC_LABEL_VECTOR_SCALE,
  TOPIC_LABEL_VECTORS_FINGERPRINT,
} from './topicLabelVectors';
import { REFERENCE_MEAN_LATIN } from './referenceVectors';
import { EXPECTED_EMBEDDING_DIM } from './constants';
import { stem, type KeywordName } from './topicNaming';

/** A keyword name shared by at least this share of the tabs is kept. */
export const STRONG_KEYWORD_SHARE = 0.5;
/**
 * A general topic names a group from this similarity (centred cosine). Below
 * it, matches on real libraries were as often wrong as right.
 */
export const TOPIC_LABEL_MIN_SCORE = 0.45;

let centredLabels: Float32Array[] | null | undefined;

/** The label vectors, centred and normalised; null if they are stale. */
function labelVectors(): Float32Array[] | null {
  if (centredLabels !== undefined) return centredLabels;
  if (TOPIC_LABEL_VECTORS_FINGERPRINT !== labelListFingerprint(TOPIC_LABELS)) {
    console.warn('[TwoTab AI] Topic name vectors are out of date; run scripts/generate-topic-label-vectors.ts.');
    return (centredLabels = null);
  }
  const binary = atob(TOPIC_LABEL_VECTORS_BASE64);
  const bytes = new Int8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = (binary.charCodeAt(i) << 24) >> 24;
  const dim = EXPECTED_EMBEDDING_DIM;
  centredLabels = TOPIC_LABELS.map((_, l) => {
    const v = new Float32Array(dim);
    let norm = 0;
    for (let d = 0; d < dim; d++) {
      v[d] = bytes[l * dim + d] / TOPIC_LABEL_VECTOR_SCALE - REFERENCE_MEAN_LATIN[d];
      norm += v[d] * v[d];
    }
    norm = Math.sqrt(norm) || 1;
    for (let d = 0; d < dim; d++) v[d] /= norm;
    return v;
  });
  return centredLabels;
}

/** The general topic names closest to a centred, normalised group centroid. */
export function nearestTopicLabels(centredCentroid: Float32Array, count = 2): Array<{ label: string; score: number }> {
  const labels = labelVectors();
  if (!labels || centredCentroid.length !== EXPECTED_EMBEDDING_DIM) return [];
  return labels
    .map((v, i) => {
      let s = 0;
      for (let d = 0; d < v.length; d++) s += v[d] * centredCentroid[d];
      return { label: TOPIC_LABELS[i], score: s };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, count);
}

const stems = (name: string) =>
  new Set(
    name
      .toLowerCase()
      .split(/[^\p{L}\p{N}+#]+/u)
      .filter(Boolean)
      .map(stem)
  );

/** Whether a general topic may replace this keyword name. */
function mayReplace(keyword: KeywordName | null, label: string): boolean {
  if (!keyword) return true;
  // A keyword name most tabs share is kept ("Python", "Kubernetes").
  if (keyword.share >= STRONG_KEYWORD_SHARE) return false;
  // The same cue in other words: "Language Models" is not "Language Learning".
  const keywordStems = stems(keyword.name);
  return ![...stems(label)].some((s) => keywordStems.has(s));
}

/**
 * Names topics from their keyword names and their closest general topics.
 * A general topic is used when it is close enough and the keyword name is
 * weak or missing ("Investing" for "Fund", "Astronomy" for "Map"). Each
 * general topic names at most one topic, the closest one, so a vague topic
 * such as "Domains and DNS" cannot swallow every untidy group.
 *
 * Returns the name of each topic, null where the caller must fall back to the
 * phrase-based namer.
 */
export function chooseTopicNames(
  keywords: Array<KeywordName | null>,
  nearest: Array<Array<{ label: string; score: number }>>
): Array<string | null> {
  const names: Array<string | null> = keywords.map((k) => k?.name ?? null);
  const candidates = nearest
    .flatMap((list, topic) => list.map((m) => ({ topic, ...m })))
    .filter((c) => c.score >= TOPIC_LABEL_MIN_SCORE && mayReplace(keywords[c.topic], c.label))
    .sort((a, b) => b.score - a.score);
  const named = new Set<number>();
  const taken = new Set<string>();
  for (const c of candidates) {
    if (named.has(c.topic) || taken.has(c.label)) continue;
    named.add(c.topic);
    taken.add(c.label);
    names[c.topic] = c.label;
  }
  return names;
}

/**
 * Makes names unique, in order (largest topic first): a repeated name gets a
 * number, "Spanish 2".
 */
export function uniqueTopicNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    let result = name;
    for (let n = 2; used.has(result.toLowerCase()); n++) result = `${name} ${n}`;
    used.add(result.toLowerCase());
    return result;
  });
}
