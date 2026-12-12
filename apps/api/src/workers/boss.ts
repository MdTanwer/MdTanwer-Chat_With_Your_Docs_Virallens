import { PgBoss } from 'pg-boss';
import type { IngestJobPayload, PurgeJobPayload } from '@repo/shared';
import { env } from '../config/env.ts';
import { logger } from '../config/logger.ts';

export const QUEUE_INGEST_DOCUMENT = 'ingest-document';
export const QUEUE_PURGE_DOCUMENT = 'purge-document';
export const QUEUE_SWEEP_DELETED_DOCUMENTS = 'sweep-deleted-documents';

export type { IngestJobPayload, PurgeJobPayload };

let bossInstance: PgBoss | null = null;

export function getBoss(): PgBoss {
  if (!bossInstance) {
    bossInstance = new PgBoss({
      connectionString: env.PGBOSS_DATABASE_URL ?? env.DATABASE_URL,
      schema: 'pgboss',
      createSchema: false,
    });
    bossInstance.on('error', (err) => {
      logger.error({ err }, 'pg-boss error');
    });
  }
  return bossInstance;
}

export async function enqueueIngestionJob(
  payload: IngestJobPayload
): Promise<string | null> {
  const boss = getBoss();
  return boss.send(QUEUE_INGEST_DOCUMENT, payload, {
    retryLimit: 3,
    retryBackoff: true,
    expireInSeconds: 1800,
  });
}

export async function enqueuePurgeJob(
  payload: PurgeJobPayload
): Promise<string | null> {
  const boss = getBoss();
  return boss.send(QUEUE_PURGE_DOCUMENT, payload, {
    retryLimit: 5,
    retryBackoff: true,
    expireInSeconds: 600,
  });
}

export async function stopBoss(): Promise<void> {
  if (bossInstance) {
    await bossInstance.stop();
    bossInstance = null;
  }
}
