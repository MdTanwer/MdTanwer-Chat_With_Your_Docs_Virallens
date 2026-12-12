import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { logger } from '../config/logger.ts';
import { AppError } from '../errors/AppError.ts';

export function notFoundHandler(
  _req: Request,
  _res: Response,
  next: NextFunction
): void {
  next(AppError.notFound('Not found'));
}

/**
 * Global Express error middleware.
 * Maps AppError, ZodError, and JSON parse errors into structured `ApiErrorResponse`
 * payloads while keeping 5xx responses and production logs strictly content-free.
 */
export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  const reqLog = req.log ?? logger;
  const reqId = req.id;

  if (err instanceof AppError) {
    const logMethod = err.statusCode >= 500 ? 'error' : 'warn';
    reqLog[logMethod](
      {
        reqId,
        method: req.method,
        path: req.path,
        statusCode: err.statusCode,
        code: err.code,
      },
      err.message
    );

    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      ...(err.details ? { details: err.details } : {}),
    });
    return;
  }

  if (err instanceof ZodError) {
    const details = err.flatten().fieldErrors as Record<string, string[]>;
    reqLog.warn(
      {
        reqId,
        method: req.method,
        path: req.path,
        statusCode: 400,
        code: 'VALIDATION_ERROR',
      },
      'Request validation failed'
    );

    res.status(400).json({
      error: err.issues[0]?.message ?? 'Validation failed',
      code: 'VALIDATION_ERROR',
      details,
    });
    return;
  }

  if (
    err instanceof Error &&
    'type' in err &&
    err.type === 'entity.too.large'
  ) {
    reqLog.warn(
      {
        reqId,
        method: req.method,
        path: req.path,
        statusCode: 413,
        code: 'PAYLOAD_TOO_LARGE',
      },
      'Request payload too large'
    );

    res.status(413).json({
      error: 'Request payload too large',
      code: 'PAYLOAD_TOO_LARGE',
    });
    return;
  }

  if (err instanceof SyntaxError && 'body' in err) {
    reqLog.warn(
      {
        reqId,
        method: req.method,
        path: req.path,
        statusCode: 400,
        code: 'INVALID_JSON',
      },
      'Malformed JSON request body'
    );

    res.status(400).json({
      error: 'Malformed JSON body',
      code: 'INVALID_JSON',
    });
    return;
  }

  const errObj = err instanceof Error ? err : undefined;
  const pgCode =
    errObj && 'code' in errObj && typeof errObj.code === 'string'
      ? errObj.code
      : undefined;

  reqLog.error(
    {
      reqId,
      method: req.method,
      path: req.path,
      statusCode: 500,
      errName: errObj?.name ?? 'UnknownError',
      ...(pgCode ? { pgCode } : {}),
    },
    'Unhandled server error'
  );

  res.status(500).json({
    error: 'Internal server error',
    code: 'INTERNAL_ERROR',
  });
}
