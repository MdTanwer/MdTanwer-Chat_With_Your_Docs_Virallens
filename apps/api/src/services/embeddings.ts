import { env } from '../config/env.ts';
import { appPool } from '../db/pool.ts';
import { runEmbed } from './onnx-pool.ts';

export const BGE_QUERY_PREFIX =
  'Represent this sentence for searching relevant passages: ';

function validateVectors(vectors: number[][]): number[][] {
  for (const vec of vectors) {
    if (vec.length !== env.EMBEDDING_DIMENSIONS) {
      throw new Error(
        `Embedding dimension mismatch: expected ${env.EMBEDDING_DIMENSIONS}, got ${vec.length}`
      );
    }
  }
  return vectors;
}

const EMBED_BATCH_SIZE = 8;

/** Embeds document chunks without the BGE query instruction prefix. */
export async function embedDocumentChunks(
  texts: string[],
  onProgress?: (completed: number, total: number) => void | Promise<void>,
  signal?: AbortSignal
): Promise<number[][]> {
  if (signal?.aborted) {
    throw new DOMException('Embedding aborted', 'AbortError');
  }
  if (texts.length === 0) return [];
  if (!onProgress || texts.length <= EMBED_BATCH_SIZE) {
    const vectors = validateVectors(await runEmbed(texts));
    if (signal?.aborted) {
      throw new DOMException('Embedding aborted', 'AbortError');
    }
    await onProgress?.(texts.length, texts.length);
    return vectors;
  }

  const allVectors: number[][] = [];
  for (let start = 0; start < texts.length; start += EMBED_BATCH_SIZE) {
    if (signal?.aborted) {
      throw new DOMException('Embedding aborted', 'AbortError');
    }
    const batch = texts.slice(start, start + EMBED_BATCH_SIZE);
    const batchVectors = validateVectors(await runEmbed(batch));
    allVectors.push(...batchVectors);
    await onProgress(Math.min(start + batch.length, texts.length), texts.length);
  }
  return allVectors;
}

/** Embeds a user search query with the BGE retrieval prefix and 768-d validation. */
export async function embedSearchQuery(query: string): Promise<number[]> {
  const [vector] = validateVectors(await runEmbed([`${BGE_QUERY_PREFIX}${query}`]));
  if (!vector) {
    throw new Error('Failed to generate query embedding');
  }
  return vector;
}

/**
 * Startup guard: fails fast if any ready document_versions row was indexed
 * with a different embedding_model than the configured EMBEDDING_MODEL.
 */
export async function assertEmbeddingModelConsistency(): Promise<void> {
  const { rows } = await appPool.query<{ embedding_model: string }>(
    `SELECT DISTINCT embedding_model
     FROM document_versions
     WHERE status = 'ready'`
  );

  for (const row of rows) {
    if (row.embedding_model !== env.EMBEDDING_MODEL) {
      throw new Error(
        `Embedding model mismatch in DB: found "${row.embedding_model}", expected "${env.EMBEDDING_MODEL}"`
      );
    }
  }
}
