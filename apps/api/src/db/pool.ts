import { Pool } from 'pg';
import { env } from '../config/env.ts';
import { logger } from '../config/logger.ts';

/** Runtime application pool running as non-superuser `app_user` (subject to RLS). */
export const appPool = new Pool({
  connectionString: env.DATABASE_URL,
  max: env.DB_POOL_MAX,
  idleTimeoutMillis: env.DB_IDLE_TIMEOUT_MS,
  connectionTimeoutMillis: env.DB_CONNECTION_TIMEOUT_MS,
  statement_timeout: env.DB_STATEMENT_TIMEOUT_MS,
});

appPool.on('error', (err) => {
  logger.error({ err }, 'Unexpected PostgreSQL pool error');
});

export async function closePools(): Promise<void> {
  await appPool.end();
}
