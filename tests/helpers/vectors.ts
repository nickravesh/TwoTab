/**
 * Deterministic synthetic embeddings for tests.
 *
 * These helpers produce reproducible 384-d unit vectors so clustering and
 * naming tests can control cosine similarity exactly, without loading the
 * real model. They are test utilities only: production math lives in
 * src/lib/semantic/similarity.ts and is what the tests exercise.
 */

export const EMBEDDING_DIMENSIONS = 384;

// ---------------------------------------------------------------------------
// 1. Deterministic PRNG & Hashing (Mulberry32 + FNV-1a)
// ---------------------------------------------------------------------------

export function fnv1a(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// 2. Vector Math Utilities
// ---------------------------------------------------------------------------

export function computeL2Norm(vec: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < vec.length; i++) {
    sum += vec[i] * vec[i];
  }
  return Math.sqrt(sum);
}

function l2NormalizeLocal(vec: Float32Array): Float32Array {
  const norm = computeL2Norm(vec);
  const out = new Float32Array(vec.length);
  if (norm < 1e-12 || isNaN(norm)) {
    return out; // Zero vector fallback
  }
  const invNorm = 1.0 / norm;
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i] * invNorm;
  }
  return out;
}

export function dot(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) {
    throw new Error(`Dimension mismatch: ${a.length} vs ${b.length}`);
  }
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
  }
  // Numerical clamp to [-1.0, 1.0]
  if (isNaN(dot)) return 0.0;
  return Math.max(-1.0, Math.min(1.0, dot));
}

// ---------------------------------------------------------------------------
// 3. Synthetic Embedding Generator
// ---------------------------------------------------------------------------

/**
 * Pre-defined orthogonal base seeds for standard topic clusters.
 */
const TOPIC_SEEDS: Record<string, number> = {
  python: 10001,
  react: 20002,
  machine_learning: 30003,
  recipes: 40004,
  shopping: 50005,
  github: 60006,
  general: 70007,
};

export function getBaseTopicVector(topic: string, dimensions = EMBEDDING_DIMENSIONS): Float32Array {
  const seed = TOPIC_SEEDS[topic.toLowerCase()] ?? fnv1a(topic);
  const prng = mulberry32(seed);
  const raw = new Float32Array(dimensions);
  for (let i = 0; i < dimensions; i++) {
    raw[i] = prng() * 2 - 1;
  }
  return l2NormalizeLocal(raw);
}

/**
 * Generates a deterministic 384-dimensional unit embedding from text.
 * If topic is specified, blends the topic base vector with text-specific noise
 * to achieve high within-topic similarity (~0.85 - 0.95) and low cross-topic similarity (<0.3).
 */
export function generateDeterministicEmbedding(
  text: string,
  options?: { topic?: string; coherence?: number; dimensions?: number }
): Float32Array {
  const dims = options?.dimensions ?? EMBEDDING_DIMENSIONS;
  const coherence = options?.coherence ?? 0.88;
  const textSeed = fnv1a(text);
  const prng = mulberry32(textSeed);

  const textNoise = new Float32Array(dims);
  for (let i = 0; i < dims; i++) {
    textNoise[i] = prng() * 2 - 1;
  }
  const normNoise = l2NormalizeLocal(textNoise);

  if (!options?.topic) {
    return normNoise;
  }

  const baseTopic = getBaseTopicVector(options.topic, dims);
  const blended = new Float32Array(dims);
  for (let i = 0; i < dims; i++) {
    blended[i] = coherence * baseTopic[i] + (1 - coherence) * normNoise[i];
  }
  return l2NormalizeLocal(blended);
}

/**
 * Generates a pair of unit vectors with an exact target dot-product cosine similarity.
 */
export function generateControlledVectorPair(
  targetSimilarity: number,
  dimensions = EMBEDDING_DIMENSIONS
): [Float32Array, Float32Array] {
  if (targetSimilarity < -1.0 || targetSimilarity > 1.0) {
    throw new Error(`Target similarity must be in [-1.0, 1.0], got ${targetSimilarity}`);
  }

  const u = new Float32Array(dimensions);
  u[0] = 1.0; // Unit vector along axis 0

  const v = new Float32Array(dimensions);
  v[0] = targetSimilarity;
  const remainder = Math.sqrt(Math.max(0, 1 - targetSimilarity * targetSimilarity));
  v[1] = remainder;

  return [l2NormalizeLocal(u), l2NormalizeLocal(v)];
}

/**
 * Generates three unit vectors A, B, C to test anti-chaining:
 * sim(A, B) = simAB (e.g. 0.85)
 * sim(B, C) = simBC (e.g. 0.85)
 * sim(A, C) = simAC (e.g. 0.50)
 * Note: simAC must satisfy the spherical triangle inequality:
 * cos(theta_AB + theta_BC) <= simAC <= cos(abs(theta_AB - theta_BC))
 */
export function generateChainingTriad(
  simAB = 0.85,
  simBC = 0.85,
  simAC = 0.50,
  dimensions = EMBEDDING_DIMENSIONS
): [Float32Array, Float32Array, Float32Array] {
  const a = new Float32Array(dimensions);
  a[0] = 1.0;

  const b = new Float32Array(dimensions);
  b[0] = simAB;
  b[1] = Math.sqrt(Math.max(0, 1 - simAB * simAB));

  const c = new Float32Array(dimensions);
  c[0] = simAC;
  const b1 = b[1];
  if (b1 > 1e-6) {
    c[1] = (simBC - simAB * simAC) / b1;
  } else {
    c[1] = 0;
  }
  const used = c[0] * c[0] + c[1] * c[1];
  c[2] = Math.sqrt(Math.max(0, 1 - used));

  return [l2NormalizeLocal(a), l2NormalizeLocal(b), l2NormalizeLocal(c)];
}


// ---------------------------------------------------------------------------
// Realistic topic embeddings for the topic engine
// ---------------------------------------------------------------------------

/**
 * A synthetic embedding shaped like a real one: real sentence embeddings share
 * a large common component (the mean of typical tabs), and the topic engine
 * subtracts it before comparing. This adds that component, so the centring in
 * `clusterTabs` behaves as it does on real data.
 *
 * Same topic → centred cosine ~0.75; different topics or no topic → ~0.
 */
export function topicEmbedding(
  text: string,
  topic: string | null,
  commonComponent: ArrayLike<number>,
  options?: { coherence?: number }
): Float32Array {
  const dims = commonComponent.length;
  const coherence = options?.coherence ?? 0.88;
  const specific = topic
    ? generateDeterministicEmbedding(text, { topic, coherence, dimensions: dims })
    : generateDeterministicEmbedding(text, { dimensions: dims });
  const v = new Float32Array(dims);
  for (let i = 0; i < dims; i++) v[i] = commonComponent[i] + 0.9 * specific[i];
  return l2NormalizeLocal(v);
}
