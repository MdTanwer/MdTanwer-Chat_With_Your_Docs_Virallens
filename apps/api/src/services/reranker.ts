import type { RerankableChunk, RerankedChunk } from '@repo/shared';
import { env } from '../config/env.ts';
import { runRerank } from './onnx-pool.ts';
import { fitPassageToRerankerLimit } from './tokenizer.ts';

export type { RerankableChunk, RerankedChunk };

export interface RerankOptions {
  maxCandidates?: number;
}

/**
 * Scores up to `maxCandidates` (query, chunk) pairs with Xenova/bge-reranker-base:
 * - Enforces the 512-token combined sequence limit via the reranker tokenizer
 * - Validates score count and finiteness (no NaN/Infinity or silent zero fallbacks)
 * - Returns candidates sorted descending by `rerankScore`
 */
export async function rerankChunks<T extends RerankableChunk>(
  query: string,
  chunks: T[],
  options: RerankOptions = {}
): Promise<Array<RerankedChunk<T>>> {
  if (chunks.length === 0) return [];

  const limit = Math.max(1, options.maxCandidates ?? env.RERANK_MAX_CANDIDATES);
  const candidates = chunks.slice(0, limit);

  const boundedPassages = await Promise.all(
    candidates.map((c) => fitPassageToRerankerLimit(query, c.content))
  );

  const scores = await runRerank(query, boundedPassages);

  if (scores.length !== candidates.length) {
    throw new Error(
      `Reranker score count mismatch: expected ${candidates.length}, got ${scores.length}`
    );
  }

  for (let i = 0; i < scores.length; i += 1) {
    if (!Number.isFinite(scores[i])) {
      throw new Error(
        `Invalid reranker score at index ${i}: ${String(scores[i])}`
      );
    }
  }

  return candidates
    .map((chunk, idx) => ({
      ...chunk,
      rerankScore: scores[idx] as number,
    }))
    .sort((a, b) => b.rerankScore - a.rerankScore);
}

/**
 * Calibrated abstention gate (order-independent): abstains when no chunks exist
 * or when both max cross-encoder score and max cosine similarity fall below
 * thresholds calibrated on eval/golden.jsonl.
 */
export function shouldAbstain(
  chunks: Array<{ rerankScore: number; cosineSimilarity?: number }>
): boolean {
  if (chunks.length === 0) return true;
  const maxRerank = Math.max(...chunks.map((c) => c.rerankScore));
  const maxCosine = Math.max(...chunks.map((c) => c.cosineSimilarity ?? 0));

  return (
    maxRerank < env.RERANK_ABSTENTION_THRESHOLD &&
    maxCosine < env.COSINE_ABSTENTION_THRESHOLD
  );
}
