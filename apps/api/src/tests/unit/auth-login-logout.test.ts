import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockEnv,
  mockFindUserByEmail,
  mockGetUserQuotaCounts,
  mockInsertSession,
  mockDeleteSessionByHash,
  mockVerifyPassword,
  mockVerifyDummyPassword,
} = vi.hoisted(() => ({
  mockEnv: {
    SESSION_TTL_DAYS: 7,
    COOKIE_SECURE: false,
    MAX_DOCS_PER_USER: 20,
    MAX_MESSAGES_PER_DAY: 100,
    ARGON2_MAX_CONCURRENCY: 4,
  },
  mockFindUserByEmail: vi.fn(),
  mockGetUserQuotaCounts: vi.fn(),
  mockInsertSession: vi.fn(),
  mockDeleteSessionByHash: vi.fn(),
  mockVerifyPassword: vi.fn(),
  mockVerifyDummyPassword: vi.fn(),
}));

vi.mock('../../config/env.ts', () => ({ env: mockEnv }));
vi.mock('../../config/logger.ts', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('../../db/pool.ts', () => ({ appPool: { connect: vi.fn() } }));
vi.mock('../../repositories/user.ts', () => ({
  findUserByEmail: mockFindUserByEmail,
  insertUser: vi.fn(),
  getUserQuotaCounts: mockGetUserQuotaCounts,
}));
vi.mock('../../repositories/session.ts', () => ({
  insertSession: mockInsertSession,
  deleteSessionByHash: mockDeleteSessionByHash,
}));
vi.mock('../../utils/password.ts', async () => {
  const actual = await vi.importActual<typeof import('../../utils/password.ts')>(
    '../../utils/password.ts'
  );
  return {
    ...actual,
    verifyPassword: mockVerifyPassword,
    verifyDummyPassword: mockVerifyDummyPassword,
  };
});

import {
  loginHandler,
  logoutHandler,
  meHandler,
} from '../../controllers/auth.ts';
import {
  getUserQuotas,
  loginUser,
  logoutSession,
} from '../../services/auth.ts';
import {
  clearSessionCookie,
  hashSessionToken,
  SESSION_COOKIE_NAME,
} from '../../utils/auth.ts';

describe('auth login, logout, and me unit tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('utils/auth.clearSessionCookie', () => {
    it('clears the session cookie with matching attributes', () => {
      const clearCookie = vi.fn();
      const res = { clearCookie } as unknown as Response;

      clearSessionCookie(res);

      expect(clearCookie).toHaveBeenCalledWith(SESSION_COOKIE_NAME, {
        httpOnly: true,
        secure: false,
        sameSite: 'lax',
        path: '/',
      });
    });
  });

  describe('services/auth.loginUser', () => {
    it('verifies password, creates hashed session, and returns AuthSessionResult', async () => {
      const createdAt = new Date('2026-01-01T00:00:00.000Z');
      mockFindUserByEmail.mockResolvedValue({
        id: 'user-1',
        email: 'alice@example.com',
        password_hash: '$argon2id$hash',
        created_at: createdAt,
      });
      mockVerifyPassword.mockResolvedValue(true);
      mockInsertSession.mockResolvedValue(undefined);

      const result = await loginUser('  Alice@Example.com ', 'Password123!');

      expect(mockFindUserByEmail).toHaveBeenCalledWith('alice@example.com');
      expect(mockVerifyPassword).toHaveBeenCalledWith(
        '$argon2id$hash',
        'Password123!'
      );
      expect(mockInsertSession).toHaveBeenCalledWith(
        expect.stringMatching(/^[a-f0-9]{64}$/),
        'user-1',
        expect.any(Date),
        undefined
      );
      expect(result.user).toEqual({
        id: 'user-1',
        email: 'alice@example.com',
        createdAt: '2026-01-01T00:00:00.000Z',
      });
      expect(result.rawToken).toMatch(/^[a-f0-9]{64}$/);
    });

    it('runs verifyDummyPassword and throws 401 INVALID_CREDENTIALS when user is missing', async () => {
      mockFindUserByEmail.mockResolvedValue(undefined);
      mockVerifyDummyPassword.mockResolvedValue(undefined);

      await expect(
        loginUser('missing@example.com', 'Password123!')
      ).rejects.toMatchObject({
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password',
      });

      expect(mockVerifyDummyPassword).toHaveBeenCalledWith('Password123!');
      expect(mockInsertSession).not.toHaveBeenCalled();
    });

    it('throws 401 INVALID_CREDENTIALS when password is wrong', async () => {
      mockFindUserByEmail.mockResolvedValue({
        id: 'user-1',
        email: 'alice@example.com',
        password_hash: '$argon2id$hash',
        created_at: new Date(),
      });
      mockVerifyPassword.mockResolvedValue(false);

      await expect(
        loginUser('alice@example.com', 'WrongPass1!')
      ).rejects.toMatchObject({
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password',
      });

      expect(mockInsertSession).not.toHaveBeenCalled();
    });
  });

  describe('services/auth.logoutSession & getUserQuotas', () => {
    it('hashes rawToken and deletes session', async () => {
      const rawToken = 'a'.repeat(64);
      await logoutSession(rawToken);
      expect(mockDeleteSessionByHash).toHaveBeenCalledWith(
        hashSessionToken(rawToken)
      );
    });

    it('combines DB quota counts with configured limits', async () => {
      mockGetUserQuotaCounts.mockResolvedValue({
        docsUsed: 3,
        messagesToday: 12,
      });

      const quotas = await getUserQuotas('user-1');

      expect(quotas).toEqual({
        docsUsed: 3,
        docsLimit: 20,
        messagesToday: 12,
        messagesDailyLimit: 100,
      });
    });
  });

  describe('controllers/auth (loginHandler, logoutHandler, meHandler)', () => {
    it('loginHandler rejects invalid body with generic 400 INVALID_CREDENTIALS', async () => {
      const req = { body: { email: 'bad', password: '123' } } as unknown as Request;
      const res = {} as unknown as Response;

      await expect(loginHandler(req, res)).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password',
      });
      expect(mockFindUserByEmail).not.toHaveBeenCalled();
    });

    it('loginHandler sets cookie and returns 200 with user on valid credentials', async () => {
      const createdAt = new Date('2026-01-01T00:00:00.000Z');
      mockFindUserByEmail.mockResolvedValue({
        id: 'user-1',
        email: 'alice@example.com',
        password_hash: '$argon2id$hash',
        created_at: createdAt,
      });
      mockVerifyPassword.mockResolvedValue(true);

      const json = vi.fn();
      const status = vi.fn().mockReturnValue({ json });
      const cookie = vi.fn();
      const logInfo = vi.fn();

      const req = {
        body: { email: 'alice@example.com', password: 'Password123!' },
        log: { info: logInfo },
      } as unknown as Request;
      const res = { status, cookie } as unknown as Response;

      await loginHandler(req, res);

      expect(cookie).toHaveBeenCalledWith(
        SESSION_COOKIE_NAME,
        expect.stringMatching(/^[a-f0-9]{64}$/),
        expect.objectContaining({ httpOnly: true, sameSite: 'lax', path: '/' })
      );
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith({
        user: {
          id: 'user-1',
          email: 'alice@example.com',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      });
    });

    it('logoutHandler deletes valid session token, clears cookie, and returns 204', async () => {
      const rawToken = 'c'.repeat(64);
      const end = vi.fn();
      const status = vi.fn().mockReturnValue({ end });
      const clearCookie = vi.fn();

      await logoutHandler(
        { cookies: { [SESSION_COOKIE_NAME]: rawToken } } as unknown as Request,
        { status, clearCookie } as unknown as Response
      );

      expect(mockDeleteSessionByHash).toHaveBeenCalledWith(
        hashSessionToken(rawToken)
      );
      expect(clearCookie).toHaveBeenCalledWith(
        SESSION_COOKIE_NAME,
        expect.objectContaining({ httpOnly: true, sameSite: 'lax', path: '/' })
      );
      expect(status).toHaveBeenCalledWith(204);
      expect(end).toHaveBeenCalled();
    });

    it('logoutHandler skips DB delete for malformed cookie token and still clears cookie', async () => {
      const end = vi.fn();
      const status = vi.fn().mockReturnValue({ end });
      const clearCookie = vi.fn();

      await logoutHandler(
        { cookies: { [SESSION_COOKIE_NAME]: 'not-hex' } } as unknown as Request,
        { status, clearCookie } as unknown as Response
      );

      expect(mockDeleteSessionByHash).not.toHaveBeenCalled();
      expect(clearCookie).toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(204);
    });

    it('meHandler throws 401 AUTH_REQUIRED when req.user is missing and returns user + quotas otherwise', async () => {
      await expect(
        meHandler({} as Request, {} as Response)
      ).rejects.toMatchObject({ statusCode: 401, code: 'AUTH_REQUIRED' });

      mockGetUserQuotaCounts.mockResolvedValue({ docsUsed: 1, messagesToday: 2 });
      const json = vi.fn();
      const status = vi.fn().mockReturnValue({ json });
      const user = {
        id: 'user-1',
        email: 'alice@example.com',
        createdAt: '2026-01-01T00:00:00.000Z',
      };

      await meHandler(
        { user } as unknown as Request,
        { status } as unknown as Response
      );

      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith({
        user,
        quotas: {
          docsUsed: 1,
          docsLimit: 20,
          messagesToday: 2,
          messagesDailyLimit: 100,
        },
      });
    });
  });
});
