import { logger } from '../config/logger.ts';
import {
  findStaleSoftDeletedDocuments,
  purgeSoftDeletedDocument,
} from '../repositories/document.ts';
import { deleteDocumentStorageDir } from '../utils/storage.ts';
import {
  enqueuePurgeJob,
  getBoss,
  QUEUE_PURGE_DOCUMENT,
  QUEUE_SWEEP_DELETED_DOCUMENTS,
  type PurgeJobPayload,
} from './boss.ts';

export async function processPurgeJob(payload: PurgeJobPayload): Promise<void> {
  const { userId, documentId } = payload;
  await deleteDocumentStorageDir(userId, documentId);
  const purged = await purgeSoftDeletedDocument(userId, documentId);
  logger.info({ documentId, purged }, 'Purge job completed');
}

export async function sweepStaleSoftDeletedDocuments(): Promise<number> {
  const stale = await findStaleSoftDeletedDocuments();
  for (const item of stale) {
    await enqueuePurgeJob(item);
  }
  if (stale.length > 0) {
    logger.info({ count: stale.length }, 'Re-enqueued stale deleted documents for purge');
  }
  return stale.length;
}

export async function registerPurgeWorker(): Promise<void> {
  const boss = getBoss();
  await boss.createQueue(QUEUE_PURGE_DOCUMENT);
  await boss.work<PurgeJobPayload>(
    QUEUE_PURGE_DOCUMENT,
    async (jobs) => {
      for (const job of jobs) {
        await processPurgeJob(job.data);
      }
    }
  );

  await boss.createQueue(QUEUE_SWEEP_DELETED_DOCUMENTS);
  await boss.schedule(QUEUE_SWEEP_DELETED_DOCUMENTS, '*/5 * * * *');
  await boss.work(QUEUE_SWEEP_DELETED_DOCUMENTS, async () => {
    await sweepStaleSoftDeletedDocuments();
  });
}
