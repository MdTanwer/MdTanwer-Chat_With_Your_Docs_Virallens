import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.ts';
import { AppError } from '../errors/AppError.ts';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function parseOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * CSRF protection for cookie-authenticated endpoints:
 * verifies Origin (or Referer origin) matches ALLOWED_ORIGIN and rejects `Origin: null`.
 */
export function originCheck(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const originHeader = req.get('origin');
  const refererHeader = req.get('referer');

  if (originHeader?.trim() === 'null') {
    next(AppError.forbidden('Forbidden: null origin is not allowed', 'CSRF_ORIGIN_NULL'));
    return;
  }

  const candidateOrigin = originHeader
    ? parseOrigin(originHeader)
    : refererHeader
      ? parseOrigin(refererHeader)
      : null;

  if (!candidateOrigin || !env.allowedOriginSet.has(candidateOrigin)) {
    next(AppError.forbidden('Forbidden: invalid request origin', 'CSRF_ORIGIN_INVALID'));
    return;
  }

  next();
}
