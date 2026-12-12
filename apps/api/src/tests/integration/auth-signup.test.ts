import crypto from 'node:crypto';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { env } from '../../config/env.ts';
import { appPool } from '../../db/pool.ts';
import { SESSION_COOKIE_NAME } from '../../utils/auth.ts';

const app = createApp();
const allowedOrigin = env.allowedOrigins[0] ?? 'http://localhost:3000';
const createdUserIds: string[] = [];
const adminPool = new Pool({
  connectionString: env.MIGRATION_DATABASE_URL ?? env.DATABASE_URL,
});

function uniqueEmail(prefix = 'signup-test'): string {
  return `${prefix}-${crypto.randomUUID()}@example.com`;
}

function extractSessionCookie(setCookieHeader: string[] | undefined): {
  rawToken: string;
  cookieLine: string;
} {
  const cookieLine = (setCookieHeader ?? []).find((entry) =>
    entry.startsWith(`${SESSION_COOKIE_NAME}=`)
  );
  if (!cookieLine) {
    throw new Error(`Missing ${SESSION_COOKIE_NAME} Set-Cookie header`);
  }
  const valuePart = cookieLine.split(';')[0] ?? '';
  const rawToken = valuePart.slice(`${SESSION_COOKIE_NAME}=`.length);
  return { rawToken, cookieLine };
}

describe('POST /api/auth/signup integration', () => {
  afterEach(async () => {
    if (createdUserIds.length === 0) return;
    const ids = createdUserIds.splice(0, createdUserIds.length);
    await adminPool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids]);
  });

  afterAll(async () => {
    await adminPool.end();
    await appPool.end();
  });

  it('creates user, hashes password with Argon2id, stores hashed session, and sets HttpOnly cookie', async () => {
    const rawEmail = `  ${uniqueEmail('HappyPath').toUpperCase()}  `;
    const normalizedEmail = rawEmail.trim().toLowerCase();

    const res = await request(app)
      .post('/api/auth/signup')
      .set('Origin', allowedOrigin)
      .send({ email: rawEmail, password: 'Password123!' });

    expect(res.status).toBe(201);
    expect(res.body.user).toEqual({
      id: expect.any(String),
      email: normalizedEmail,
      createdAt: expect.any(String),
    });
    expect(res.body.user.password_hash).toBeUndefined();

    createdUserIds.push(res.body.user.id);

    const { rawToken, cookieLine } = extractSessionCookie(
      res.headers['set-cookie'] as unknown as string[] | undefined
    );
    expect(rawToken).toMatch(/^[a-f0-9]{64}$/);
    expect(cookieLine).toContain('HttpOnly');
    expect(cookieLine).toContain('SameSite=Lax');
    expect(cookieLine).toContain('Path=/');

    const userResult = await appPool.query<{
      id: string;
      email: string;
      password_hash: string;
    }>('SELECT id, email, password_hash FROM users WHERE id = $1', [
      res.body.user.id,
    ]);
    expect(userResult.rows).toHaveLength(1);
    expect(userResult.rows[0]?.email).toBe(normalizedEmail);
    expect(userResult.rows[0]?.password_hash).toMatch(/^\$argon2id\$/);

    const expectedTokenHash = crypto
      .createHash('sha256')
      .update(rawToken)
      .digest('hex');
    const sessionResult = await appPool.query<{ id: string; user_id: string }>(
      'SELECT id, user_id FROM sessions WHERE id = $1',
      [expectedTokenHash]
    );
    expect(sessionResult.rows).toHaveLength(1);
    expect(sessionResult.rows[0]?.user_id).toBe(res.body.user.id);
  });

  it('returns 409 EMAIL_ALREADY_EXISTS for duplicate email (case-insensitive)', async () => {
    const email = uniqueEmail('dup');

    const first = await request(app)
      .post('/api/auth/signup')
      .set('Origin', allowedOrigin)
      .send({ email, password: 'Password123!' });
    expect(first.status).toBe(201);
    createdUserIds.push(first.body.user.id);

    const second = await request(app)
      .post('/api/auth/signup')
      .set('Origin', allowedOrigin)
      .send({ email: `  ${email.toUpperCase()} `, password: 'Password123!' });

    expect(second.status).toBe(409);
    expect(second.body.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('returns 400 for invalid email or weak password without creating DB rows', async () => {
    const badEmailRes = await request(app)
      .post('/api/auth/signup')
      .set('Origin', allowedOrigin)
      .send({ email: 'not-an-email', password: 'Password123!' });
    expect(badEmailRes.status).toBe(400);

    const noSymbolEmail = uniqueEmail('weak-pass');
    const weakPassRes = await request(app)
      .post('/api/auth/signup')
      .set('Origin', allowedOrigin)
      .send({ email: noSymbolEmail, password: 'onlyletters' });
    expect(weakPassRes.status).toBe(400);

    const check = await appPool.query('SELECT id FROM users WHERE email = $1', [
      noSymbolEmail,
    ]);
    expect(check.rows).toHaveLength(0);
  });

  it('rejects requests with disallowed or null Origin (CSRF check)', async () => {
    const email = uniqueEmail('csrf');

    const disallowed = await request(app)
      .post('/api/auth/signup')
      .set('Origin', 'https://evil.example.com')
      .send({ email, password: 'Password123!' });
    expect(disallowed.status).toBe(403);

    const nullOrigin = await request(app)
      .post('/api/auth/signup')
      .set('Origin', 'null')
      .send({ email, password: 'Password123!' });
    expect(nullOrigin.status).toBe(403);
  });
});
