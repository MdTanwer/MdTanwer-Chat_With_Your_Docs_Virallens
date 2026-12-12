import { Router, type IRouter } from 'express';
import { healthCheckHandler } from '../controllers/health.ts';

export const healthRouter: IRouter = Router();

healthRouter.get('/', healthCheckHandler);
