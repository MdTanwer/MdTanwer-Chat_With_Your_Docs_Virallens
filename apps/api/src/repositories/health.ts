import { appPool } from '../db/pool.ts';

export async function getPgvectorExtensionVersion(): Promise<string | null> {
  const { rows } = await appPool.query<{ extversion: string | null }>(
    `SELECT extversion
     FROM pg_extension
     WHERE extname = 'vector'
     LIMIT 1`
  );
  return rows[0]?.extversion ?? null;
}
