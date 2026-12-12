import type { PoolClient } from 'pg';
import { appPool } from '../db/pool.ts';
import type { UserRow } from './user.ts';

export async function insertSession(
  tokenHash: string,
  userId: string,
  expiresAt: Date,
  client?: PoolClient
): Promise<void> {
  const executor = client ?? appPool;
  await executor.query(
    `INSERT INTO sessions (id, user_id, expires_at)
     VALUES ($1, $2, $3)`,
    [tokenHash, userId, expiresAt]
  );
}

export async function findActiveUserBySessionHash(
  tokenHash: string
): Promise<UserRow | undefined> {
  const { rows } = await appPool.query<UserRow>(
    `SELECT u.id, u.email, u.created_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.id = $1 AND s.expires_at > NOW()
     LIMIT 1`,
    [tokenHash]
  );
  return rows[0];
}

export async function deleteSessionByHash(tokenHash: string): Promise<void> {
  await appPool.query('DELETE FROM sessions WHERE id = $1', [tokenHash]);
}
