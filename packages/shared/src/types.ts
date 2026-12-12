// Shared TypeScript interfaces currently used by the Auth flow

export interface ApiErrorResponse {
  error: string;
  code?: string;
  details?: Record<string, string[]>;
}

export interface AuthUser {
  id: string;
  email: string;
  createdAt: string;
}

export interface UserQuotas {
  docsUsed: number;
  docsLimit: number;
  messagesToday: number;
  messagesDailyLimit: number;
}

export interface AuthMeResponse {
  user: AuthUser;
  quotas: UserQuotas;
}
