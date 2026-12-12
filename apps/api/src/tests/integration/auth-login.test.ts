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

function uniqueEmail(prefix = 'login-test'): string {
  return `${prefix}-${crypto.randomUUID()}@example.com`;
}

function extractSessionCookie(setCookieHeader: string[] | undefined): string {
  const cookieLine = (setCookieHeader ?? []).find((entry) =>
    entry.startsWith(`${SESSION_COOKIE_NAME}=`)
  );
  if (!cookieLine) {
    throw new Error(`Missing ${SESSION_COOKIE_NAME} Set-Cookie header`);
  }
  return (cookieLine.split(';')[0] ?? '').slice(`${SESSION_COOKIE_NAME}=`.length);
}

describe('POST /api/auth/login integration', () => {
  afterEach(async () => {
    if (createdUserIds.length === 0) return;
    const ids = createdUserIds.splice(0, createdUserIds.length);
    await adminPool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids]);
  });

  afterAll(async () => {
    await adminPool.end();
    await appPool.end();
  });

  it('logs in with case-insensitive/trimmed email, stores hashed session, and sets HttpOnly cookie', async () => {
    const email = uniqueEmail('valid');
    const signup = await request(app)
      .post('/api/auth/signup')
      .set('Origin', allowedOrigin)
      .send({ email, password: 'Password123!' });
    expect(signup.status).toBe(201);
    createdUserIds.push(signup.body.user.id);

    const loginRes = await request(app)
      .post('/api/auth/login')
      .set('Origin', allowedOrigin)
      .send({ email: `  ${email.toUpperCase()} `, password: 'Password123!' });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user).toEqual(signup.body.user);

    const rawToken = extractSessionCookie(
      loginRes.headers['set-cookie'] as unknown as string[] | undefined
    );
    expect(rawToken).toMatch(/^[a-f0-9]{64}$/);

    const sessionRow = await appPool.query<{ user_id: string }>(
      'SELECT user_id FROM sessions WHERE id = $1',
      [hashSessionToken(rawToken)]
    );
    expect(sessionRow.rows).toHaveLength(1);
    expect(sessionRow.rows[0]?.user_id).toBe(signup.body.user.id);
  });

  it('returns identical generic 401 INVALID_CREDENTIALS for wrong password and unknown email', async () => {
    const email = uniqueEmail('wrong-pass');
    const signup = await request(app)
      .post('/api/auth/signup')
      .set('Origin', allowedOrigin)
      .send({ email, password: 'Password123!' });
    expect(signup.status).toBe(201);
    createdUserIds.push(signup.body.user.id);

    const wrongPass = await request(app)
      .post('/api/auth/login')
      .set('Origin', allowedOrigin)
      .send({ email, password: 'WrongPassword1!' });

    const unknownEmail = await request(app)
      .post('/api/auth/login')
      .set('Origin', allowedOrigin)
      .send({ email: uniqueEmail('missing'), password: 'Password123!' });

    expect(wrongPass.status).toBe(401);
    expect(wrongPass.body.code).toBe('INVALID_CREDENTIALS');
    expect(wrongPass.body.error).toBe('Invalid email or password');

    expect(unknownEmail.status).toBe(401);
    expect(unknownEmail.body.code).toBe('INVALID_CREDENTIALS');
    expect(unknownEmail.body.error).toBe('Invalid email or password');
  });

  it('returns 400 INVALID_CREDENTIALS for malformed login body', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Origin', allowedOrigin)
      .send({ email: 'not-an-email', password: 'short' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_CREDENTIALS');
    expect(res.body.error).toBe('Invalid email or password');
  });
});
