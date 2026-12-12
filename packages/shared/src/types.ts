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

export type DocumentStatus =
  | 'uploading'
  | 'processing'
  | 'ready'
  | 'superseded'
  | 'failed';

export interface DocumentSummaryItem {
  id: string;
  title: string;
  activeVersionId: string | null;
  versionNumber: number;
  originalFilename: string;
  fileSizeBytes: number;
  pageCount: number | null;
  status: DocumentStatus;
  errorMessage: string | null;
  summary: string | null;
  topics: string[];
  suggestedQuestions: string[];
  createdAt: string;
  updatedAt: string;
}

export interface DocumentVersionItem {
  id: string;
  versionNumber: number;
  originalFilename: string;
  fileSizeBytes: number;
  pageCount: number | null;
  status: DocumentStatus;
  isActive: boolean;
  errorMessage: string | null;
  createdAt: string;
}

export interface DocumentDetailResponse {
  document: DocumentSummaryItem;
  versions: DocumentVersionItem[];
}

export interface CitationItem {
  index: number;
  documentId: string | null;
  documentTitle: string;
  versionId: string | null;
  pageNumber: number | null;
  sectionPath: string | null;
  excerpt: string;
  injectionFlagged: boolean;
  sourceDeleted: boolean;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  abstained: boolean;
  sourceDeleted: boolean;
  unverified: boolean;
  citations: CitationItem[];
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}
