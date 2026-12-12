import rateLimit from 'express-rate-limit';
import { env } from '../config/env.ts';
import { AppError } from '../errors/AppError.ts';
import { normalizeEmail } from '../utils/auth.ts';

function normalizeIp(rawIp: string | undefined): string {
  if (!rawIp) return 'unknown';
  return rawIp.startsWith('::ffff:') ? rawIp.slice(7) : rawIp;
}

function createAuthRateLimiter(keyGenerator: (req: Parameters<typeof rateLimit>[0] extends never ? never : import('express').Request) => string) {
  return rateLimit({
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
    max: env.AUTH_RATE_LIMIT_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator,
    handler: (_req, _res, next) => {
      next(
        AppError.tooManyRequests(
          'Too many authentication attempts. Please try again later.',
          'RATE_LIMITED'
        )
      );
    },
  });
}

/** Rate limiter for /api/auth/* keyed by normalized client IP to prevent Argon2 DoS. */
export const authRateLimiter = createAuthRateLimiter((req) => normalizeIp(req.ip));

/** Rate limiter for /api/auth/login and /api/auth/signup keyed by normalized email to prevent IP-rotation brute force. */
export const authEmailRateLimiter = createAuthRateLimiter((req) => {
  const rawEmail = (req.body as { email?: unknown } | undefined)?.email;
  if (typeof rawEmail === 'string' && rawEmail.trim().length > 0) {
    return `email:${normalizeEmail(rawEmail)}`;
  }
  return `ip:${normalizeIp(req.ip)}`;
});
