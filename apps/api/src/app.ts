import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import { env } from './config/env.ts';
import { httpLogger } from './config/logger.ts';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.ts';
import { securityHeaders } from './middleware/helmet.ts';
import { apiRouter } from './routes/index.ts';

export function createApp(): Express {
  const app = express();

  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');

  app.use(httpLogger);
  app.use(securityHeaders);
  app.use(express.json({ limit: env.JSON_BODY_LIMIT }));
  app.use(cookieParser());

  app.use('/api', apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
