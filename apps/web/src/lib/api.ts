import axios, { AxiosError, type AxiosRequestConfig } from 'axios';
import type {
  ApiErrorResponse,
  AuthMeResponse,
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

export const apiClient = axios.create({
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    if (error instanceof AxiosError && error.response) {
      const { status, data } = error.response;
      const parsed = data as Partial<ApiErrorResponse> | undefined;
      const payload: ApiErrorResponse =
        parsed && typeof parsed.error === 'string'
          ? {
              error: parsed.error,
              code: parsed.code,
              details: parsed.details,
            }
          : { error: `Request failed with status ${status}` };

      return Promise.reject(new ApiClientError(status, payload));
    }
    return Promise.reject(error);
  }
);

async function requestJson<T>(config: AxiosRequestConfig): Promise<T> {
  const response = await apiClient.request<T>(config);
  return response.data;
}

export const api = {
  auth: {
    login(input: LoginInput): Promise<{ user: AuthUser }> {
      return requestJson<{ user: AuthUser }>({
        url: '/api/auth/login',
        method: 'POST',
        data: input,
      });
    },
    signup(input: SignupInput): Promise<{ user: AuthUser }> {
      return requestJson<{ user: AuthUser }>({
        url: '/api/auth/signup',
        method: 'POST',
        data: input,
      });
    },
    logout(): Promise<void> {
      return requestJson<void>({
        url: '/api/auth/logout',
        method: 'POST',
      });
    },
    me(): Promise<AuthMeResponse> {
      return requestJson<AuthMeResponse>({
        url: '/api/auth/me',
        method: 'GET',
      });
    },
  },
};
