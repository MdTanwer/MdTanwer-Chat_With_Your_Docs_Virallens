import crypto from 'node:crypto';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { env } from '../../config/env.ts';
import { appPool } from '../../db/pool.ts';
import { hashSessionToken, SESSION_COOKIE_NAME } from '../../utils/auth.ts';

const app = createApp();
const allowedOrigin = env.allowedOrigins[0] ?? 'http://localhost:3000';
const createdUserIds: string[] = [];
const adminPool = new Pool({
  connectionString: env.MIGRATION_DATABASE_URL ?? env.DATABASE_URL,
});

function uniqueEmail(prefix = 'session-test'): string {
  return `${prefix}-${crypto.randomUUID()}@example.com`;
}

function extractSessionCookie(setCookieHeader: string[] | undefined): {
  cookieHeader: string;
  rawToken: string;
} {
  const cookieLine = (setCookieHeader ?? []).find((entry) =>
    entry.startsWith(`${SESSION_COOKIE_NAME}=`)
  );
  if (!cookieLine) {
    throw new Error(`Missing ${SESSION_COOKIE_NAME} Set-Cookie header`);
  }
  const cookieHeader = cookieLine.split(';')[0] ?? '';
  const rawToken = cookieHeader.slice(`${SESSION_COOKIE_NAME}=`.length);
  return { cookieHeader, rawToken };
}

describe('sessionAuth (requireAuth) & /api/auth/me integration', () => {
  afterEach(async () => {
    if (createdUserIds.length === 0) return;
    const ids = createdUserIds.splice(0, createdUserIds.length);
    await adminPool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids]);
  });

  afterAll(async () => {
    await adminPool.end();
    await appPool.end();
  });

  it('rejects missing or malformed session cookie with 401 AUTH_REQUIRED', async () => {
    const missing = await request(app).get('/api/auth/me');
    expect(missing.status).toBe(401);
    expect(missing.body.code).toBe('AUTH_REQUIRED');

    const malformed = await request(app)
      .get('/api/auth/me')
      .set('Cookie', `${SESSION_COOKIE_NAME}=not-64-hex`);
    expect(malformed.status).toBe(401);
    expect(malformed.body.code).toBe('AUTH_REQUIRED');
  });

  it('authenticates valid session on GET /api/auth/me and returns user + quotas', async () => {
    const email = uniqueEmail('me-ok');
    const signup = await request(app)
      .post('/api/auth/signup')
      .set('Origin', allowedOrigin)
      .send({ email, password: 'Password123!' });

    expect(signup.status).toBe(201);
    createdUserIds.push(signup.body.user.id);

    const { cookieHeader } = extractSessionCookie(
      signup.headers['set-cookie'] as unknown as string[] | undefined
    );

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookieHeader);

    expect(meRes.status).toBe(200);
    expect(meRes.body.user).toEqual(signup.body.user);
    expect(meRes.body.quotas).toEqual({
      docsUsed: 0,
      docsLimit: env.MAX_DOCS_PER_USER,
      messagesToday: 0,
      messagesDailyLimit: env.MAX_MESSAGES_PER_DAY,
    });
  });

  it('rejects expired session in Postgres with 401 SESSION_INVALID', async () => {
    const email = uniqueEmail('expired');
    const signup = await request(app)
      .post('/api/auth/signup')
      .set('Origin', allowedOrigin)
      .send({ email, password: 'Password123!' });

    expect(signup.status).toBe(201);
    createdUserIds.push(signup.body.user.id);

    const { cookieHeader, rawToken } = extractSessionCookie(
      signup.headers['set-cookie'] as unknown as string[] | undefined
    );

    await adminPool.query(
      "UPDATE sessions SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1",
      [hashSessionToken(rawToken)]
    );

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookieHeader);

    expect(meRes.status).toBe(401);
    expect(meRes.body.code).toBe('SESSION_INVALID');
  });

  it('revokes session on POST /api/auth/logout and rejects subsequent /api/auth/me', async () => {
    const email = uniqueEmail('logout');
    const signup = await request(app)
      .post('/api/auth/signup')
      .set('Origin', allowedOrigin)
      .send({ email, password: 'Password123!' });

    expect(signup.status).toBe(201);
    createdUserIds.push(signup.body.user.id);

    const { cookieHeader, rawToken } = extractSessionCookie(
      signup.headers['set-cookie'] as unknown as string[] | undefined
    );

    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Origin', allowedOrigin)
      .set('Cookie', cookieHeader);

    expect(logoutRes.status).toBe(204);

    const dbCheck = await appPool.query('SELECT id FROM sessions WHERE id = $1', [
      hashSessionToken(rawToken),
    ]);
    expect(dbCheck.rows).toHaveLength(0);

    const meAfterLogout = await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookieHeader);

    expect(meAfterLogout.status).toBe(401);
    expect(meAfterLogout.body.code).toBe('SESSION_INVALID');
  });
});
