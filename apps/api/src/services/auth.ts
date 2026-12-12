import type { PoolClient } from 'pg';
import type { AuthUser } from '@repo/shared';
import { env } from '../config/env.ts';
import { appPool } from '../db/pool.ts';
import { AppError } from '../errors/AppError.ts';
import {
  deleteSessionByHash,
  insertSession,
} from '../repositories/session.ts';
import {
  findUserByEmail,
  getUserQuotaCounts,
  insertUser,
} from '../repositories/user.ts';
import {
  generateSessionCredentials,
  hashSessionToken,
  normalizeEmail,
  toAuthUser,
} from '../utils/auth.ts';
import {
  assertPasswordBounds,
  hashPassword,
  verifyDummyPassword,
  verifyPassword,
} from '../utils/password.ts';

export interface AuthSessionResult {
  user: AuthUser;
  rawToken: string;
  expiresAt: Date;
}

export interface UserQuotas {
  docsUsed: number;
  docsLimit: number;
  messagesToday: number;
  messagesDailyLimit: number;
}

const EMAIL_UNIQUE_CONSTRAINT = 'users_email_key';

async function createSession(
  userId: string,
  client?: PoolClient
): Promise<{
  rawToken: string;
  expiresAt: Date;
}> {
  const { rawToken, tokenHash, expiresAt } = generateSessionCredentials();
  await insertSession(tokenHash, userId, expiresAt, client);
  return { rawToken, expiresAt };
}

export async function signupUser(
  email: string,
  password: string
): Promise<AuthSessionResult> {
  assertPasswordBounds(password);
  const normalizedEmail = normalizeEmail(email);

  // Fast pre-check avoids expensive Argon2id hashing on obvious duplicate signups
  const existing = await findUserByEmail(normalizedEmail);
  if (existing) {
    throw AppError.conflict(
      'An account with this email already exists',
      'EMAIL_ALREADY_EXISTS'
    );
  }

  const passwordHash = await hashPassword(password);

  const client = await appPool.connect();
  try {
    await client.query('BEGIN');
    const row = await insertUser(normalizedEmail, passwordHash, client);
    if (!row) {
      throw AppError.internal('Failed to create user');
    }

    const { rawToken, expiresAt } = await createSession(row.id, client);
    await client.query('COMMIT');

    return {
      user: toAuthUser(row),
      rawToken,
      expiresAt,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const pgError = error as { code?: string; constraint?: string };
    if (
      pgError.code === '23505' &&
      pgError.constraint === EMAIL_UNIQUE_CONSTRAINT
    ) {
      throw AppError.conflict(
        'An account with this email already exists',
        'EMAIL_ALREADY_EXISTS'
      );
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function loginUser(
  email: string,
  password: string
): Promise<AuthSessionResult> {
  assertPasswordBounds(password);
  const normalizedEmail = normalizeEmail(email);
  const row = await findUserByEmail(normalizedEmail);

  if (!row) {
    await verifyDummyPassword(password);
    throw AppError.unauthorized(
      'Invalid email or password',
      'INVALID_CREDENTIALS'
    );
  }

  const valid = await verifyPassword(row.password_hash, password);
  if (!valid) {
    throw AppError.unauthorized(
      'Invalid email or password',
      'INVALID_CREDENTIALS'
    );
  }

  const { rawToken, expiresAt } = await createSession(row.id);

  return {
    user: toAuthUser(row),
    rawToken,
    expiresAt,
  };
}

export async function logoutSession(rawToken: string): Promise<void> {
  const tokenHash = hashSessionToken(rawToken);
  await deleteSessionByHash(tokenHash);
}

export async function getUserQuotas(userId: string): Promise<UserQuotas> {
  const counts = await getUserQuotaCounts(userId);
  return {
    docsUsed: counts.docsUsed,
    docsLimit: env.MAX_DOCS_PER_USER,
    messagesToday: counts.messagesToday,
    messagesDailyLimit: env.MAX_MESSAGES_PER_DAY,
  };
}
