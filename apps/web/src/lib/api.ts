import type {
  ApiErrorResponse,
  AuthUser,
  LoginInput,
  SignupInput,
} from '@repo/shared';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: Record<string, string[]>;

  constructor(status: number, body: ApiErrorResponse) {
    super(body.error);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = body.code;
    this.details = body.details;
  }
}

async function requestJson<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

  if (!response.ok) {
    let payload: ApiErrorResponse = {
      error: `Request failed with status ${response.status}`,
    };
    try {
      const parsed = (await response.json()) as Partial<ApiErrorResponse>;
      if (parsed && typeof parsed.error === 'string') {
        payload = {
          error: parsed.error,
          code: parsed.code,
          details: parsed.details,
        };
      }
    } catch {
      // Ignore non-JSON error responses (e.g., 502 from reverse proxy when API is offline)
    }
    throw new ApiClientError(response.status, payload);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export const api = {
  auth: {
    login(input: LoginInput): Promise<{ user: AuthUser }> {
      return requestJson<{ user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    signup(input: SignupInput): Promise<{ user: AuthUser }> {
      return requestJson<{ user: AuthUser }>('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    logout(): Promise<void> {
      return requestJson<void>('/api/auth/logout', { method: 'POST' });
    },
  },
};
