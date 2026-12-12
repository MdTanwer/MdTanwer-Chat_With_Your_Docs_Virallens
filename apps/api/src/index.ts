import { createApp } from './app.ts';
import { env } from './config/env.ts';
import { logger } from './config/logger.ts';
import { closePools } from './db/pool.ts';
import { assertEmbeddingModelConsistency } from './services/embeddings.ts';
import { shutdownOnnxPool } from './services/onnx-pool.ts';
import { getBoss, stopBoss } from './workers/boss.ts';
import { registerIngestionWorker } from './workers/ingestion.ts';
import { registerPurgeWorker } from './workers/purge.ts';

const app = createApp();

async function bootstrap() {
  await assertEmbeddingModelConsistency();

  const boss = getBoss();
  await boss.start();
  await registerIngestionWorker();
  await registerPurgeWorker();
  logger.info('pg-boss ingestion and purge workers started');
}

void bootstrap().catch((err) => {
  logger.fatal({ err }, 'Failed to bootstrap API workers');
  process.exit(1);
});

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT }, 'API server listening');
});

let isShuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;

  logger.info({ signal }, 'Received shutdown signal, closing server');

  const forceExitTimer = setTimeout(() => {
    logger.error('Graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, env.SHUTDOWN_TIMEOUT_MS);
  forceExitTimer.unref();

  server.close(async (closeErr) => {
    if (closeErr) {
      logger.error({ err: closeErr }, 'Error closing HTTP server');
    }
    try {
      await stopBoss();
      await shutdownOnnxPool();
      await closePools();
      clearTimeout(forceExitTimer);
      process.exit(closeErr ? 1 : 0);
    } catch (poolErr) {
      logger.error({ err: poolErr }, 'Error closing database pools');
      clearTimeout(forceExitTimer);
      process.exit(1);
    }
  });
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  void shutdown('unhandledRejection');
});

process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  process.exit(1);
});
