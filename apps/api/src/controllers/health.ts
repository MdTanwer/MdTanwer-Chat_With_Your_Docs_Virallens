import type { Request, Response } from 'express';
import { env } from '../config/env.ts';
import { logger } from '../config/logger.ts';
import { getPgvectorExtensionVersion } from '../repositories/health.ts';

export async function healthCheckHandler(
  req: Request,
  res: Response
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('Health check query timed out'));
      }, env.HEALTH_CHECK_TIMEOUT_MS);
    });

    const pgvectorVersion = await Promise.race([
      getPgvectorExtensionVersion(),
      timeoutPromise,
    ]);

    res.status(200).json({
      status: 'ok',
      database: 'connected',
      pgvector: pgvectorVersion,
    });
  } catch (err) {
    (req.log ?? logger).warn({ err }, 'Health check failed: database unreachable');
    res.status(503).json({
      status: 'error',
      database: 'disconnected',
      pgvector: null,
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}
