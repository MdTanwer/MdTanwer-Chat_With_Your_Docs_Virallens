import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import { AppError } from '../../errors/AppError.ts';

const {
  mockEnv,
  mockPoolClient,
  mockAppPool,
  mockFindUserByEmail,
  mockInsertUser,
  mockInsertSession,
  mockHashPassword,
} = vi.hoisted(() => {
  const poolClient = {
    query: vi.fn(),
    release: vi.fn(),
  };

  return {
    mockEnv: {
      SESSION_TTL_DAYS: 7,
      COOKIE_SECURE: false,
      ARGON2_MAX_CONCURRENCY: 4,
    },
    mockPoolClient: poolClient,
    mockAppPool: {
      connect: vi.fn().mockResolvedValue(poolClient),
    },
    mockFindUserByEmail: vi.fn(),
    mockInsertUser: vi.fn(),
    mockInsertSession: vi.fn(),
    mockHashPassword: vi.fn(),
  };
});

vi.mock('../../config/env.ts', () => ({ env: mockEnv }));
vi.mock('../../config/logger.ts', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('../../db/pool.ts', () => ({ appPool: mockAppPool }));
vi.mock('../../repositories/user.ts', () => ({
  findUserByEmail: mockFindUserByEmail,
  insertUser: mockInsertUser,
  getUserQuotaCounts: vi.fn(),
}));
vi.mock('../../repositories/session.ts', () => ({
  insertSession: mockInsertSession,
  deleteSessionByHash: vi.fn(),
}));
vi.mock('../../utils/password.ts', async () => {
  const actual = await vi.importActual<typeof import('../../utils/password.ts')>(
    '../../utils/password.ts'
  );
  return {
    ...actual,
    hashPassword: mockHashPassword,
  };
});

import { signupHandler } from '../../controllers/auth.ts';
import { signupUser } from '../../services/auth.ts';
import {
  generateSessionCredentials,
  hashSessionToken,
  normalizeEmail,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  toAuthUser,
} from '../../utils/auth.ts';
import { assertPasswordBounds } from '../../utils/password.ts';

describe('auth signup unit tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPoolClient.query.mockResolvedValue({ rows: [] });
  });

  describe('utils/auth', () => {
    it('normalizeEmail trims whitespace and lowercases', () => {
      expect(normalizeEmail('  User.Name+Tag@Example.COM  ')).toBe(
        'user.name+tag@example.com'
      );
    });

    it('toAuthUser maps UserRow to AuthUser without password_hash', () => {
      const createdAt = new Date('2026-01-01T00:00:00.000Z');
      const result = toAuthUser({
        id: 'user-1',
        email: 'user@example.com',
        created_at: createdAt,
      });

      expect(result).toEqual({
        id: 'user-1',
        email: 'user@example.com',
        createdAt: '2026-01-01T00:00:00.000Z',
      });
    });

    it('generateSessionCredentials creates a 64-char hex token and matching SHA-256 hash', () => {
      const before = Date.now();
      const creds = generateSessionCredentials();
      const expectedHash = crypto
        .createHash('sha256')
        .update(creds.rawToken)
        .digest('hex');

      expect(creds.rawToken).toMatch(/^[a-f0-9]{64}$/);
      expect(creds.tokenHash).toBe(expectedHash);
      expect(hashSessionToken(creds.rawToken)).toBe(expectedHash);

      const expectedTtlMs = mockEnv.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;
      expect(creds.expiresAt.getTime()).toBeGreaterThanOrEqual(
        before + expectedTtlMs - 1000
      );
    });

    it('setSessionCookie writes HttpOnly Lax cookie', () => {
      const cookie = vi.fn();
      const res = { cookie } as unknown as Response;
      const expiresAt = new Date('2026-01-08T00:00:00.000Z');

      setSessionCookie(res, 'raw-token-123', expiresAt);

      expect(cookie).toHaveBeenCalledWith(SESSION_COOKIE_NAME, 'raw-token-123', {
        httpOnly: true,
        secure: false,
        sameSite: 'lax',
        path: '/',
        expires: expiresAt,
      });
    });
  });

  describe('utils/password', () => {
    it('assertPasswordBounds accepts 8..128 chars and rejects out-of-bounds', () => {
      expect(() => assertPasswordBounds('ValidPass1!')).not.toThrow();

      expect(() => assertPasswordBounds('short1!')).toThrowError(AppError);
      expect(() => assertPasswordBounds('a'.repeat(129))).toThrowError(AppError);
    });
  });

  describe('services/auth.signupUser', () => {
    it('creates user and session inside a transaction and returns AuthSessionResult', async () => {
      const createdAt = new Date('2026-01-01T00:00:00.000Z');
      mockFindUserByEmail.mockResolvedValue(undefined);
      mockHashPassword.mockResolvedValue('$argon2id$hashed');
      mockInsertUser.mockResolvedValue({
        id: 'user-uuid-1',
        email: 'alice@example.com',
        created_at: createdAt,
      });
      mockInsertSession.mockResolvedValue(undefined);

      const result = await signupUser('  Alice@Example.com ', 'Password123!');

      expect(mockFindUserByEmail).toHaveBeenCalledWith('alice@example.com');
      expect(mockHashPassword).toHaveBeenCalledWith('Password123!');
      expect(mockPoolClient.query).toHaveBeenNthCalledWith(1, 'BEGIN');
      expect(mockInsertUser).toHaveBeenCalledWith(
        'alice@example.com',
        '$argon2id$hashed',
        mockPoolClient
      );
      expect(mockInsertSession).toHaveBeenCalledWith(
        expect.stringMatching(/^[a-f0-9]{64}$/),
        'user-uuid-1',
        expect.any(Date),
        mockPoolClient
      );
      expect(mockPoolClient.query).toHaveBeenNthCalledWith(2, 'COMMIT');
      expect(mockPoolClient.release).toHaveBeenCalledTimes(1);
      expect(result.user).toEqual({
        id: 'user-uuid-1',
        email: 'alice@example.com',
        createdAt: '2026-01-01T00:00:00.000Z',
      });
      expect(result.rawToken).toMatch(/^[a-f0-9]{64}$/);
    });

    it('throws 409 EMAIL_ALREADY_EXISTS on pre-check without hashing password', async () => {
      mockFindUserByEmail.mockResolvedValue({
        id: 'existing-id',
        email: 'alice@example.com',
        password_hash: 'hash',
        created_at: new Date(),
      });

      await expect(
        signupUser('alice@example.com', 'Password123!')
      ).rejects.toMatchObject({
        statusCode: 409,
        code: 'EMAIL_ALREADY_EXISTS',
      });

      expect(mockHashPassword).not.toHaveBeenCalled();
      expect(mockAppPool.connect).not.toHaveBeenCalled();
    });

    it('rolls back and maps concurrent Postgres 23505 unique violation to 409 EMAIL_ALREADY_EXISTS', async () => {
      mockFindUserByEmail.mockResolvedValue(undefined);
      mockHashPassword.mockResolvedValue('$argon2id$hashed');
      mockInsertUser.mockRejectedValue({
        code: '23505',
        constraint: 'users_email_key',
      });

      await expect(
        signupUser('alice@example.com', 'Password123!')
      ).rejects.toMatchObject({
        statusCode: 409,
        code: 'EMAIL_ALREADY_EXISTS',
      });

      expect(mockPoolClient.query).toHaveBeenCalledWith('ROLLBACK');
      expect(mockPoolClient.release).toHaveBeenCalledTimes(1);
    });

    it('rolls back and rethrows unexpected DB errors', async () => {
      mockFindUserByEmail.mockResolvedValue(undefined);
      mockHashPassword.mockResolvedValue('$argon2id$hashed');
      mockInsertUser.mockRejectedValue(new Error('db connection lost'));

      await expect(
        signupUser('alice@example.com', 'Password123!')
      ).rejects.toThrow('db connection lost');

      expect(mockPoolClient.query).toHaveBeenCalledWith('ROLLBACK');
      expect(mockPoolClient.release).toHaveBeenCalledTimes(1);
    });
  });

  describe('controllers/auth.signupHandler', () => {
    it('validates body, creates user/session, sets cookie, and returns 201', async () => {
      const createdAt = new Date('2026-01-01T00:00:00.000Z');
      mockFindUserByEmail.mockResolvedValue(undefined);
      mockHashPassword.mockResolvedValue('$argon2id$hashed');
      mockInsertUser.mockResolvedValue({
        id: 'user-uuid-2',
        email: 'bob@example.com',
        created_at: createdAt,
      });

      const json = vi.fn();
      const status = vi.fn().mockReturnValue({ json });
      const cookie = vi.fn();
      const logInfo = vi.fn();

      const req = {
        body: { email: '  Bob@Example.com ', password: 'Password123!' },
        log: { info: logInfo },
      } as unknown as Request;
      const res = { status, cookie } as unknown as Response;

      await signupHandler(req, res);

      expect(cookie).toHaveBeenCalledWith(
        SESSION_COOKIE_NAME,
        expect.stringMatching(/^[a-f0-9]{64}$/),
        expect.objectContaining({ httpOnly: true, sameSite: 'lax', path: '/' })
      );
      expect(logInfo).toHaveBeenCalledWith(
        { userId: 'user-uuid-2' },
        'User signed up'
      );
      expect(status).toHaveBeenCalledWith(201);
      expect(json).toHaveBeenCalledWith({
        user: {
          id: 'user-uuid-2',
          email: 'bob@example.com',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      });
    });

    it('throws ZodError for invalid signup body', async () => {
      const req = {
        body: { email: 'not-an-email', password: 'short' },
      } as unknown as Request;
      const res = {} as unknown as Response;

      await expect(signupHandler(req, res)).rejects.toBeInstanceOf(ZodError);
      expect(mockFindUserByEmail).not.toHaveBeenCalled();
    });
  });
});
