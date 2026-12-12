import crypto from 'node:crypto';
import argon2 from 'argon2';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@repo/shared';
import { env } from '../config/env.ts';
import { AppError } from '../errors/AppError.ts';

// Explicit OWASP-aligned Argon2id parameters (64 MiB, 3 iterations, 1 thread per hash)
const ARGON2_OPTIONS: argon2.Options & { type: typeof argon2.argon2id } = {
  type: argon2.argon2id,
  memoryCost: 65_536,
  timeCost: 3,
  parallelism: 1,
};

// Bound concurrent Argon2id operations to prevent CPU/RAM exhaustion under load
let activeArgon2Ops = 0;

async function withArgon2Limit<T>(fn: () => Promise<T>): Promise<T> {
  if (activeArgon2Ops >= env.ARGON2_MAX_CONCURRENCY) {
    throw AppError.tooManyRequests(
      'Authentication service is busy. Please try again shortly.',
      'AUTH_BUSY'
    );
  }
  activeArgon2Ops += 1;
  try {
    return await fn();
  } finally {
    activeArgon2Ops -= 1;
  }
}

// Lazily computed random Argon2id hash to equalize timing when login email does not exist
let dummyPasswordHashPromise: Promise<string> | undefined;

function getDummyPasswordHash(): Promise<string> {
  if (!dummyPasswordHashPromise) {
    dummyPasswordHashPromise = argon2
      .hash(crypto.randomBytes(32).toString('hex'), ARGON2_OPTIONS)
      .catch((err) => {
        dummyPasswordHashPromise = undefined;
        throw err;
      });
  }
  return dummyPasswordHashPromise;
}

export function assertPasswordBounds(password: string): void {
  if (
    password.length < PASSWORD_MIN_LENGTH ||
    password.length > PASSWORD_MAX_LENGTH
  ) {
    throw AppError.badRequest(
      `Password must be between ${PASSWORD_MIN_LENGTH} and ${PASSWORD_MAX_LENGTH} characters`,
      undefined,
      'INVALID_PASSWORD_LENGTH'
    );
  }
}

export function hashPassword(password: string): Promise<string> {
  return withArgon2Limit(() => argon2.hash(password, ARGON2_OPTIONS));
}

export function verifyPassword(
  passwordHash: string,
  password: string
): Promise<boolean> {
  return withArgon2Limit(() => argon2.verify(passwordHash, password));
}

export async function verifyDummyPassword(password: string): Promise<void> {
  await withArgon2Limit(async () =>
    argon2.verify(await getDummyPasswordHash(), password)
  );
}
