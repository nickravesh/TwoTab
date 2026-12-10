// Embeddings for the evaluations, computed with the extension's own model in
// Node and cached on disk (.cache/, gitignored) by prompt hash.
import fs from 'fs';
import path from 'path';
import { pipeline, env } from '@huggingface/transformers';
import { hashString } from '@/lib/semantic/normalization';
import { MODEL_ID, MODEL_DTYPE } from '@/lib/semantic/constants';

// Configure offline model loading
env.allowLocalModels = false;

interface CachedEmbedding {
  prompt: string;
  vector: number[];
}

export async function getOrComputeRealEmbeddings(
  prompts: string[],
  cacheFilePath: string,
  onProgress?: (done: number, total: number) => void
): Promise<Float32Array[]> {
  const cacheDir = path.dirname(cacheFilePath);
  if (!fs.existsSync(cacheDir)) {
    fs.mkdirSync(cacheDir, { recursive: true });
  }

  let cache: Record<string, CachedEmbedding> = {};
  if (fs.existsSync(cacheFilePath)) {
    try {
      cache = JSON.parse(fs.readFileSync(cacheFilePath, 'utf-8'));
    } catch {
      cache = {};
    }
  }

  const hashes = prompts.map((p) => hashString(p));
  const missingIndices: number[] = [];

  for (let i = 0; i < prompts.length; i++) {
    const h = hashes[i];
    if (!cache[h] || !cache[h].vector || cache[h].vector.length !== 384) {
      missingIndices.push(i);
    }
  }

  if (missingIndices.length > 0) {
    console.log(`[Eval] Need to compute embeddings for ${missingIndices.length} prompts (${prompts.length - missingIndices.length} cached)...`);
    // The same model and weights as the extension.
    const extractor = await pipeline('feature-extraction', MODEL_ID, {
      dtype: MODEL_DTYPE,
    });

    let doneCount = prompts.length - missingIndices.length;
    for (let m = 0; m < missingIndices.length; m++) {
      const idx = missingIndices[m];
      const p = prompts[idx];
      const h = hashes[idx];

      const output = await extractor(p, { pooling: 'mean', normalize: true });
      const flat = Array.from(output.data.slice(0, 384)) as number[];
      cache[h] = { prompt: p, vector: flat };

      if (output && typeof (output as any).dispose === 'function') {
        (output as any).dispose();
      }

      doneCount++;
      if (m % 100 === 0 || m === missingIndices.length - 1) {
        onProgress?.(doneCount, prompts.length);
        console.log(`[Eval] Progress: ${doneCount} / ${prompts.length} (${Math.round((doneCount / prompts.length) * 100)}%)`);
      }
    }

    fs.writeFileSync(cacheFilePath, JSON.stringify(cache));
    console.log(`[Eval] Saved updated embeddings cache to ${cacheFilePath}`);
  } else {
    console.log(`[Eval] All ${prompts.length} embeddings loaded from cache.`);
  }

  return hashes.map((h) => new Float32Array(cache[h].vector));
}

