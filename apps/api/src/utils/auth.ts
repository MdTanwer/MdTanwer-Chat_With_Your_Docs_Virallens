import crypto from 'node:crypto';
import type { Response } from 'express';
import type { AuthUser } from '@repo/shared';
import { env } from '../config/env.ts';
import type { UserRow } from '../repositories/user.ts';

export const SESSION_COOKIE_NAME = 'sid';
export const SESSION_TOKEN_REGEX = /^[a-f0-9]{64}$/i;

function getSessionCookieOptions() {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax' as const,
    path: '/',
  };
}

export function setSessionCookie(
  res: Response,
  rawToken: string,
  expiresAt: Date
): void {
  res.cookie(SESSION_COOKIE_NAME, rawToken, {
    ...getSessionCookieOptions(),
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, getSessionCookieOptions());
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function toAuthUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    email: row.email,
    createdAt: row.created_at.toISOString(),
  };
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function generateSessionCredentials(): {
  rawToken: string;
  tokenHash: string;
  expiresAt: Date;
} {
  const rawToken = crypto.randomBytes(32).toString('hex');
  return {
    rawToken,
    tokenHash: hashSessionToken(rawToken),
    expiresAt: new Date(
      Date.now() + env.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000
    ),
  };
}
