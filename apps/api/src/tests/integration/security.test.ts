// Integration tests: CSP headers, Origin CSRF, 404/JSON error handling on createApp()
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { env } from '../../config/env.ts';

const app = createApp();
const allowedOrigin = env.allowedOrigins[0] ?? 'http://localhost:3000';

describe('app security & middleware wiring integration', () => {
  it('sets strict Content-Security-Policy and nosniff headers on responses', async () => {
    const res = await request(app).get('/api/unknown-route');

    const csp = res.headers['content-security-policy'];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("img-src 'self' data:");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('returns 404 JSON for unknown routes', async () => {
    const res = await request(app).get('/api/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Not found');
  });

  it('returns 400 INVALID_JSON for malformed JSON body on allowed Origin', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Origin', allowedOrigin)
      .set('Content-Type', 'application/json')
      .send('{"email": "bad"');

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_JSON');
  });

  it('blocks state-changing requests with disallowed or null Origin', async () => {
    const nullRes = await request(app)
      .post('/api/auth/logout')
      .set('Origin', 'null');
    expect(nullRes.status).toBe(403);
    expect(nullRes.body.code).toBe('CSRF_ORIGIN_NULL');

    const evilRes = await request(app)
      .post('/api/auth/logout')
      .set('Origin', 'https://attacker.example.com');
    expect(evilRes.status).toBe(403);
    expect(evilRes.body.code).toBe('CSRF_ORIGIN_INVALID');
  });
});
