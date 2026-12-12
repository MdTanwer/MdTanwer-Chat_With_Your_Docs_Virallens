import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.ts';
import { AppError } from '../errors/AppError.ts';
import { getUserQuotaCounts } from '../repositories/user.ts';

const activeStreamsByUser = new Map<string, number>();

/** Checks whether the authenticated user is below their MAX_DOCS_PER_USER quota. */
export async function requireDocumentQuota(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  if (!req.user) {
    next(AppError.unauthorized('Authentication required', 'AUTH_REQUIRED'));
    return;
  }

  const { docsUsed } = await getUserQuotaCounts(req.user.id);
  if (docsUsed >= env.MAX_DOCS_PER_USER) {
    next(
      AppError.tooManyRequests(
        `Document limit reached (${env.MAX_DOCS_PER_USER} documents max). Delete an existing document to upload more.`,
        'DOC_QUOTA_EXCEEDED'
      )
    );
    return;
  }

  next();
}

/** Checks whether the authenticated user is below their MAX_MESSAGES_PER_DAY quota. */
export async function requireDailyMessageQuota(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  if (!req.user) {
    next(AppError.unauthorized('Authentication required', 'AUTH_REQUIRED'));
    return;
  }

  const { messagesToday } = await getUserQuotaCounts(req.user.id);
  if (messagesToday >= env.MAX_MESSAGES_PER_DAY) {
    next(
      AppError.tooManyRequests(
        `Daily message limit reached (${env.MAX_MESSAGES_PER_DAY} messages/day).`,
        'MESSAGE_QUOTA_EXCEEDED'
      )
    );
    return;
  }

  next();
}

export function acquireStreamSlot(userId: string): boolean {
  const current = activeStreamsByUser.get(userId) ?? 0;
  if (current >= env.MAX_CONCURRENT_STREAMS_PER_USER) {
    return false;
  }
  activeStreamsByUser.set(userId, current + 1);
  return true;
}

export function releaseStreamSlot(userId: string): void {
  const current = activeStreamsByUser.get(userId) ?? 0;
  if (current <= 1) {
    activeStreamsByUser.delete(userId);
  } else {
    activeStreamsByUser.set(userId, current - 1);
  }
}

/** Enforces MAX_CONCURRENT_STREAMS_PER_USER (default 2) and releases on response close/finish. */
export function requireStreamSlot(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!req.user) {
    next(AppError.unauthorized('Authentication required', 'AUTH_REQUIRED'));
    return;
  }

  const userId = req.user.id;
  if (!acquireStreamSlot(userId)) {
    next(
      AppError.tooManyRequests(
        `Too many concurrent chat streams (max ${env.MAX_CONCURRENT_STREAMS_PER_USER}).`,
        'CONCURRENT_STREAM_LIMIT'
      )
    );
    return;
  }

  let released = false;
  const releaseOnce = () => {
    if (released) return;
    released = true;
    releaseStreamSlot(userId);
  };

  res.on('close', releaseOnce);
  res.on('finish', releaseOnce);
  next();
}
