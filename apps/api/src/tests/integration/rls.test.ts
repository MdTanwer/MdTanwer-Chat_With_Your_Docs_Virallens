import request from 'supertest';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { env } from '../../config/env.ts';
import { runMigrations } from '../../db/migrate.ts';
import { appPool, closePools } from '../../db/pool.ts';
import { withTenantDb } from '../../db/tenant.ts';

const app = createApp();
const ALLOWED_ORIGIN = 'http://localhost:3000';

describe('Foundation: Health, Auth, CSRF, and PostgreSQL FORCE RLS', () => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const emailA = `user-a-${suffix}@example.com`;
  const emailB = `user-b-${suffix}@example.com`;
  const password = 'correct-horse-battery-staple';
  let userAId = '';
  let userBId = '';

  beforeAll(async () => {
    await runMigrations();
  });

  afterAll(async () => {
    if (env.MIGRATION_DATABASE_URL && (userAId || userBId)) {
      const cleanupPool = new Pool({
        connectionString: env.MIGRATION_DATABASE_URL,
      });
      try {
        await cleanupPool.query(
          'DELETE FROM users WHERE email = ANY($1::text[])',
          [[emailA, emailB]]
        );
      } finally {
        await cleanupPool.end();
      }
    }
    await closePools();
  });

  it('reports healthy database and pgvector extension on GET /api/health', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toBeTruthy();
    expect(res.body.status).toBe('ok');
    expect(res.body.database).toBe('connected');
    expect(res.body.pgvector).toBeTruthy();
  });

  it('returns structured global error payloads for 404 and Zod validation failures', async () => {
    const notFoundRes = await request(app).get('/api/does-not-exist');
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body).toEqual({
      error: 'Not found',
      code: 'NOT_FOUND',
    });

    const validationRes = await request(app)
      .post('/api/auth/signup')
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: 'not-an-email', password: 'short' });
    expect(validationRes.status).toBe(400);
    expect(validationRes.body.code).toBe('VALIDATION_ERROR');
    expect(validationRes.body.details).toBeDefined();
  });

  it('rejects state-changing requests with missing Origin or Origin: null (CSRF)', async () => {
    const missingOrigin = await request(app)
      .post('/api/auth/login')
      .send({ email: emailA, password });
    expect(missingOrigin.status).toBe(403);

    const nullOrigin = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'null')
      .send({ email: emailA, password });
    expect(nullOrigin.status).toBe(403);
  });

  it('supports signup, session cookie auth on /me, logout revocation, and login', async () => {
    const signupA = await request(app)
      .post('/api/auth/signup')
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: emailA, password });

    expect(signupA.status).toBe(201);
    expect(signupA.body.user.email).toBe(emailA);
    userAId = signupA.body.user.id;

    const cookiesA = signupA.headers['set-cookie'];
    expect(cookiesA).toBeDefined();
    expect(cookiesA[0]).toContain('HttpOnly');

    // Duplicate email rejected with 409
    const dupRes = await request(app)
      .post('/api/auth/signup')
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: emailA, password });
    expect(dupRes.status).toBe(409);

    // /api/auth/me works with cookie
    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookiesA);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.id).toBe(userAId);
    expect(meRes.body.quotas.docsLimit).toBeGreaterThan(0);

    // Logout revokes session immediately
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', cookiesA);
    expect(logoutRes.status).toBe(204);

    const revokedMe = await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookiesA);
    expect(revokedMe.status).toBe(401);

    // Invalid password rejected generically
    const badLogin = await request(app)
      .post('/api/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: emailA, password: 'wrong-password-123' });
    expect(badLogin.status).toBe(401);
    expect(badLogin.body.error).toBe('Invalid email or password');

    // Valid login issues fresh session
    const goodLogin = await request(app)
      .post('/api/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: emailA, password });
    expect(goodLogin.status).toBe(200);

    // Signup User B for RLS tests
    const signupB = await request(app)
      .post('/api/auth/signup')
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: emailB, password });
    expect(signupB.status).toBe(201);
    userBId = signupB.body.user.id;
  });

  it('enforces PostgreSQL FORCE RLS and composite FK isolation across tenants', async () => {
    // Insert a document as User A
    const docAId = await withTenantDb(userAId, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO documents (user_id, title)
         VALUES ($1, $2)
         RETURNING id`,
        [userAId, 'Tenant A Secret.pdf']
      );
      return rows[0].id;
    });

    // Querying without tenant context as app_user returns 0 rows
    const noTenantRes = await appPool.query(
      'SELECT id FROM documents WHERE id = $1',
      [docAId]
    );
    expect(noTenantRes.rowCount).toBe(0);

    // Querying as User B returns 0 rows
    const userBSeeA = await withTenantDb(userBId, async (client) => {
      const res = await client.query(
        'SELECT id FROM documents WHERE id = $1',
        [docAId]
      );
      return res.rowCount;
    });
    expect(userBSeeA).toBe(0);

    // Composite FK rejects linking User B's child version to User A's document
    await expect(
      withTenantDb(userBId, async (client) => {
        await client.query(
          `INSERT INTO document_versions (
            document_id, user_id, version_number, original_filename,
            mime_type, file_size_bytes, content_hash, storage_key,
            embedding_model, status
          ) VALUES ($1, $2, 1, 'evil.pdf', 'application/pdf', 100, 'abc', 'key', 'Xenova/bge-base-en-v1.5', 'uploading')`,
          [docAId, userBId]
        );
      })
    ).rejects.toThrow();
  });

  it('returns 400 INVALID_JSON for malformed JSON and 413 PAYLOAD_TOO_LARGE for >1mb payloads', async () => {
    const badJsonRes = await request(app)
      .post('/api/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send('{"email":');
    expect(badJsonRes.status).toBe(400);
    expect(badJsonRes.body.code).toBe('INVALID_JSON');

    const oversizedPayload = JSON.stringify({ data: 'a'.repeat(1_100_000) });
    const tooLargeRes = await request(app)
      .post('/api/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send(oversizedPayload);
    expect(tooLargeRes.status).toBe(413);
    expect(tooLargeRes.body.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('rejects malformed session cookies and supports case-insensitive email login', async () => {
    const badCookieRes = await request(app)
      .get('/api/auth/me')
      .set('Cookie', ['sid=not-a-valid-64-char-hex-token']);
    expect(badCookieRes.status).toBe(401);
    expect(badCookieRes.body.code).toBe('AUTH_REQUIRED');

    const upperLogin = await request(app)
      .post('/api/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: emailA.toUpperCase(), password });
    expect(upperLogin.status).toBe(200);
    expect(upperLogin.body.user.email).toBe(emailA);
  });
});
