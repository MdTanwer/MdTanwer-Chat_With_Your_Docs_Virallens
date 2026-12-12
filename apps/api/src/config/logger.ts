import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import pino from 'pino';
import { pinoHttp } from 'pino-http';
import { env } from './env.ts';

function resolveLogLevel(): pino.LevelWithSilent {
  if (env.LOG_LEVEL) return env.LOG_LEVEL;
  if (env.NODE_ENV === 'test') return 'silent';
  return env.NODE_ENV === 'production' ? 'info' : 'debug';
}

function sanitizeErrorForLog(err: unknown): Record<string, unknown> {
  if (!(err instanceof Error)) {
    return { type: 'UnknownError' };
  }
  const pgErr = err as Error & { code?: unknown; statusCode?: unknown };
  return {
    type: err.name,
    ...(typeof pgErr.statusCode === 'number'
      ? { statusCode: pgErr.statusCode }
      : {}),
    ...(typeof pgErr.code === 'string' ? { code: pgErr.code } : {}),
    // Never emit SQL statements, stack traces, or user content in production stdout logs
    ...(env.NODE_ENV === 'development' ? { message: err.message } : {}),
  };
}

/**
 * Production-grade structured JSON logger with automatic redaction of
 * credentials, session cookies, embeddings, chunk text, and SQL details.
 */
export const logger = pino({
  level: resolveLogLevel(),
  base: {
    service: 'api',
    env: env.NODE_ENV,
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      '*.password',
      '*.passwordHash',
      '*.rawToken',
      '*.token',
      '*.embedding',
      '*.rawContent',
      '*.contextualContent',
      '*.chunkText',
    ],
    censor: '[REDACTED]',
  },
  serializers: {
    err: sanitizeErrorForLog,
  },
  ...(env.NODE_ENV === 'development'
    ? {
      transport: {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'SYS:standard',
          ignore: 'pid,hostname',
        },
      },
    }
    : {}),
});

/** HTTP request/response logger middleware with X-Request-Id correlation. */
export const httpLogger = pinoHttp({
  logger,
  genReqId(req: IncomingMessage, res: ServerResponse) {
    const existing = req.headers['x-request-id'];
    const reqId =
      typeof existing === 'string' && existing.trim().length > 0
        ? existing.trim().slice(0, 128)
        : crypto.randomUUID();
    res.setHeader('X-Request-Id', reqId);
    return reqId;
  },
  customLogLevel(_req, res, err) {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  customProps(req) {
    const maybeAuthReq = req as IncomingMessage & { user?: { id: string } };
    return maybeAuthReq.user ? { userId: maybeAuthReq.user.id } : {};
  },
  autoLogging: {
    ignore: (req) => req.url?.split('?')[0] === '/api/health',
  },
});
