import type { Request, Response } from 'express';
import { LoginSchema, SignupSchema } from '@repo/shared';
import { logger } from '../config/logger.ts';
import { AppError } from '../errors/AppError.ts';
import {
  getUserQuotas,
  loginUser,
  logoutSession,
  signupUser,
} from '../services/auth.ts';
import {
  clearSessionCookie,
  SESSION_COOKIE_NAME,
  SESSION_TOKEN_REGEX,
  setSessionCookie,
} from '../utils/auth.ts';

export async function signupHandler(req: Request, res: Response): Promise<void> {
  const input = SignupSchema.parse(req.body);
  const result = await signupUser(input.email, input.password);
  setSessionCookie(res, result.rawToken, result.expiresAt);
  (req.log ?? logger).info({ userId: result.user.id }, 'User signed up');
  res.status(201).json({ user: result.user });
}

export async function loginHandler(req: Request, res: Response): Promise<void> {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    throw AppError.badRequest(
      'Invalid email or password',
      undefined,
      'INVALID_CREDENTIALS'
    );
  }

  const result = await loginUser(parsed.data.email, parsed.data.password);
  setSessionCookie(res, result.rawToken, result.expiresAt);
  (req.log ?? logger).info({ userId: result.user.id }, 'User logged in');
  res.status(200).json({ user: result.user });
}

export async function logoutHandler(req: Request, res: Response): Promise<void> {
  const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof rawToken === 'string' && SESSION_TOKEN_REGEX.test(rawToken)) {
    await logoutSession(rawToken);
  }
  clearSessionCookie(res);
  res.status(204).end();
}

export async function meHandler(req: Request, res: Response): Promise<void> {
  if (!req.user) {
    throw AppError.unauthorized('Authentication required', 'AUTH_REQUIRED');
  }
  const quotas = await getUserQuotas(req.user.id);
  res.status(200).json({ user: req.user, quotas });
}
