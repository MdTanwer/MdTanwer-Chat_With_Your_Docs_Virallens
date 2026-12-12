import { AppError } from '../errors/AppError.ts';
import { softDeleteDocumentAndMaskCitations } from '../repositories/document.ts';
import { enqueuePurgeJob } from '../workers/boss.ts';
import { cancelActiveIngestion } from '../workers/ingestion.ts';

/**
 * Stage 1 of two-stage deletion:
 * Immediately soft-deletes the document (`deleted_at = NOW()`), aborts any
 * in-flight ingestion job for that document, masks citations in chat messages,
 * and enqueues an idempotent async purge job.
 */
export async function deleteDocumentForUser(
  userId: string,
  documentId: string
): Promise<void> {
  const deleted = await softDeleteDocumentAndMaskCitations(userId, documentId);
  if (!deleted) {
    throw AppError.notFound('Document not found', 'DOCUMENT_NOT_FOUND');
  }

  cancelActiveIngestion(documentId);
  await enqueuePurgeJob({ userId, documentId });
}
