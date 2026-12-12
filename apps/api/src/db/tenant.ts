import type { PoolClient } from 'pg';
import { appPool } from './pool.ts';

/**
 * Runs a tenant-scoped database unit inside a short transaction with
 * `SET LOCAL app.current_user_id` so PostgreSQL FORCE ROW LEVEL SECURITY
 * restricts every read/write to the authenticated user.
 */
export async function withTenantDb<T>(
  userId: string,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await appPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.current_user_id', $1, true)", [
      userId,
    ]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
