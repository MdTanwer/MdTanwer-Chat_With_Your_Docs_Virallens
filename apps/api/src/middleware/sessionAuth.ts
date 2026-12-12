import type { NextFunction, Request, Response } from 'express';
import type { AuthUser } from '@repo/shared';
import { AppError } from '../errors/AppError.ts';
import { findActiveUserBySessionHash } from '../repositories/session.ts';
import {
  hashSessionToken,
  SESSION_COOKIE_NAME,
  SESSION_TOKEN_REGEX,
  toAuthUser,
} from '../utils/auth.ts';

export { SESSION_COOKIE_NAME };

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/** Authenticates the request using the HttpOnly opaque `sid` session cookie. */
export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof rawToken !== 'string' || !SESSION_TOKEN_REGEX.test(rawToken)) {
    next(AppError.unauthorized('Authentication required', 'AUTH_REQUIRED'));
    return;
  }

  const tokenHash = hashSessionToken(rawToken);
  const row = await findActiveUserBySessionHash(tokenHash);
  if (!row) {
    next(AppError.unauthorized('Invalid or expired session', 'SESSION_INVALID'));
    return;
  }

  req.user = toAuthUser(row);
  next();
}
