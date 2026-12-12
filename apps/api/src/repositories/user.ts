import type { PoolClient } from 'pg';
import { appPool } from '../db/pool.ts';
import { withTenantDb } from '../db/tenant.ts';

export interface UserRow {
  id: string;
  email: string;
  created_at: Date;
}

export interface UserWithPasswordRow extends UserRow {
  password_hash: string;
}

export interface UserQuotaCounts {
  docsUsed: number;
  messagesToday: number;
}

export async function insertUser(
  email: string,
  passwordHash: string,
  client: PoolClient
): Promise<UserRow | undefined> {
  const { rows } = await client.query<UserRow>(
    `INSERT INTO users (email, password_hash)
     VALUES ($1, $2)
     RETURNING id, email, created_at`,
    [email, passwordHash]
  );
  return rows[0];
}

export async function findUserByEmail(
  email: string
): Promise<UserWithPasswordRow | undefined> {
  const { rows } = await appPool.query<UserWithPasswordRow>(
    `SELECT id, email, password_hash, created_at
     FROM users
     WHERE email = $1
     LIMIT 1`,
    [email]
  );
  return rows[0];
}

export async function getUserQuotaCounts(
  userId: string
): Promise<UserQuotaCounts> {
  return withTenantDb(userId, async (client) => {
    const { rows } = await client.query<{
      docs_used: number;
      messages_today: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM documents WHERE user_id = $1 AND deleted_at IS NULL) AS docs_used,
         COALESCE(
           (SELECT message_count FROM daily_usage WHERE user_id = $1 AND usage_date = CURRENT_DATE LIMIT 1),
           0
         ) AS messages_today`,
      [userId]
    );

    return {
      docsUsed: rows[0]?.docs_used ?? 0,
      messagesToday: rows[0]?.messages_today ?? 0,
    };
  });
}
