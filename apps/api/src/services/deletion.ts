import { AppError } from '../errors/AppError.ts';
import { softDeleteDocumentAndMaskCitations } from '../repositories/document.ts';
import { enqueuePurgeJob } from '../workers/boss.ts';

/**
 * Stage 1 of two-stage deletion:
 * Immediately soft-deletes the document (`deleted_at = NOW()`), masks citations
 * in chat messages, and enqueues an idempotent async purge job.
 */
export async function deleteDocumentForUser(
  userId: string,
  documentId: string
): Promise<void> {
  const deleted = await softDeleteDocumentAndMaskCitations(userId, documentId);
  if (!deleted) {
    throw AppError.notFound('Document not found', 'DOCUMENT_NOT_FOUND');
  }

  await enqueuePurgeJob({ userId, documentId });
}
