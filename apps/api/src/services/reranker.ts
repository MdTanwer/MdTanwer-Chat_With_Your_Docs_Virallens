import { env } from '../config/env.ts';
import { runRerank } from './onnx-pool.ts';

export interface RerankableChunk {
  content: string;
  cosineSimilarity?: number;
}

export type RerankedChunk<T extends RerankableChunk> = T & {
  rerankScore: number;
};

/** Scores (query, chunk) pairs with Xenova/bge-reranker-base and sorts descending. */
export async function rerankChunks<T extends RerankableChunk>(
  query: string,
  chunks: T[]
): Promise<Array<RerankedChunk<T>>> {
  if (chunks.length === 0) return [];

  const scores = await runRerank(
    query,
    chunks.map((c) => c.content)
  );

  return chunks
    .map((chunk, idx) => ({
      ...chunk,
      rerankScore: scores[idx] ?? 0,
    }))
    .sort((a, b) => b.rerankScore - a.rerankScore);
}

/**
 * Calibrated abstention gate: abstains when no chunks exist or when both
 * the top cross-encoder score and max cosine similarity fall below thresholds.
 */
export function shouldAbstain(
  chunks: Array<{ rerankScore: number; cosineSimilarity?: number }>
): boolean {
  if (chunks.length === 0) return true;
  const topRerank = chunks[0]?.rerankScore ?? 0;
  const maxCosine = Math.max(
    ...chunks.map((c) => c.cosineSimilarity ?? 0)
  );

  return (
    topRerank < env.RERANK_ABSTENTION_THRESHOLD &&
    maxCosine < env.COSINE_ABSTENTION_THRESHOLD
  );
}
