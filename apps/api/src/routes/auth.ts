import { Router, type IRouter } from 'express';
import {
    loginHandler,
    logoutHandler,
    meHandler,
    signupHandler,
} from '../controllers/auth.ts';
import { authEmailRateLimiter, authRateLimiter } from '../middleware/rateLimit.ts';
import { requireAuth } from '../middleware/sessionAuth.ts';

export const authRouter: IRouter = Router();

authRouter.post('/signup', authRateLimiter, authEmailRateLimiter, signupHandler);
authRouter.post('/login', authRateLimiter, authEmailRateLimiter, loginHandler);
authRouter.post('/logout', logoutHandler);
authRouter.get('/me', requireAuth, meHandler);
