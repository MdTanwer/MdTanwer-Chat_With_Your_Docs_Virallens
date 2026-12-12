import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockEnv,
  mockIsDocumentDeleted,
  mockActivateVersionWithChunks,
  mockMarkVersionFailed,
  mockSoftDelete,
  mockEnqueuePurge,
  mockReadPdfFromStorage,
  mockParsePdfWithDocling,
  mockSanitizeDocumentText,
  mockChunkDocumentPages,
  mockEmbedDocumentChunks,
  mockGenerateCompletion,
} = vi.hoisted(() => ({
  mockEnv: {
    UPLOAD_DIR: '/data/uploads',
    EMBEDDING_MODEL: 'Xenova/bge-base-en-v1.5',
    MAX_FILE_SIZE_MB: 20,
    DISCOVERY_MAX_EXCERPT_CHARS: 2000,
    DISCOVERY_MAX_TOKENS: 250,
    DISCOVERY_TEMPERATURE: 0.1,
    DISCOVERY_TIMEOUT_MS: 30_000,
    DISCOVERY_MAX_RETRIES: 0,
  },
  mockIsDocumentDeleted: vi.fn(),
  mockActivateVersionWithChunks: vi.fn(),
  mockMarkVersionFailed: vi.fn(),
  mockSoftDelete: vi.fn(),
  mockEnqueuePurge: vi.fn(),
  mockReadPdfFromStorage: vi.fn(),
  mockParsePdfWithDocling: vi.fn(),
  mockSanitizeDocumentText: vi.fn(),
  mockChunkDocumentPages: vi.fn(),
  mockEmbedDocumentChunks: vi.fn(),
  mockGenerateCompletion: vi.fn(),
}));

vi.mock('../../config/env.ts', () => ({ env: mockEnv }));
vi.mock('../../config/logger.ts', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('../../repositories/document.ts', () => ({
  isDocumentDeleted: mockIsDocumentDeleted,
  activateVersionWithChunks: mockActivateVersionWithChunks,
  markVersionFailed: mockMarkVersionFailed,
  softDeleteDocumentAndMaskCitations: mockSoftDelete,
  purgeSoftDeletedDocument: vi.fn(),
}));
vi.mock('../../workers/boss.ts', () => ({
  getBoss: vi.fn(),
  QUEUE_INGEST_DOCUMENT: 'ingest-document',
  QUEUE_PURGE_DOCUMENT: 'purge-document',
  enqueuePurgeJob: mockEnqueuePurge,
  enqueueIngestionJob: vi.fn(),
}));
vi.mock('../../utils/storage.ts', async () => {
  const actual = await vi.importActual<typeof import('../../utils/storage.ts')>(
    '../../utils/storage.ts'
  );
  return {
    ...actual,
    readPdfFromStorage: mockReadPdfFromStorage,
  };
});
vi.mock('../../services/parser.ts', () => ({
  parsePdfWithDocling: mockParsePdfWithDocling,
  validatePdfBuffer: vi.fn(),
}));
vi.mock('../../services/sanitizer.ts', () => ({
  sanitizeDocumentText: mockSanitizeDocumentText,
}));
vi.mock('../../services/chunker.ts', () => ({
  chunkDocumentPages: mockChunkDocumentPages,
}));
vi.mock('../../services/embeddings.ts', () => ({
  embedDocumentChunks: mockEmbedDocumentChunks,
}));
vi.mock('../../services/llm.ts', () => ({
  generateCompletion: mockGenerateCompletion,
}));

import { deleteDocumentForUser } from '../../services/deletion.ts';
import { resolveSafeStoragePath, resolveStorageKey } from '../../utils/storage.ts';
import { processIngestionJob } from '../../workers/ingestion.ts';

describe('ingestion, deletion & storage unit tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetAllMocks();
  });

  describe('utils/storage', () => {
    it('builds traversal-safe paths inside UPLOAD_DIR and blocks path traversal', () => {
      const safe = resolveSafeStoragePath('user-1', 'doc-1', 'ver-1');
      expect(safe).toBe(
        path.resolve('/data/uploads', 'user-1', 'doc-1', 'ver-1.pdf')
      );

      expect(() =>
        resolveSafeStoragePath('../etc', 'doc-1', 'ver-1')
      ).toThrow();
      expect(() => resolveStorageKey('../../etc/passwd')).toThrow();
    });
  });

  describe('workers/ingestion.processIngestionJob', () => {
    const basePayload = {
      userId: 'user-1',
      documentId: 'doc-1',
      versionId: 'ver-1',
      storageKey: 'user-1/doc-1/ver-1.pdf',
      pageCount: 1,
      title: 'Report',
      originalFilename: 'report.pdf',
    };

    it('skips ingestion immediately if document was soft-deleted', async () => {
      mockIsDocumentDeleted.mockResolvedValueOnce(true);

      await processIngestionJob(basePayload);

      expect(mockReadPdfFromStorage).not.toHaveBeenCalled();
      expect(mockActivateVersionWithChunks).not.toHaveBeenCalled();
    });

    it('runs parse -> sanitize -> chunk -> embed -> discovery -> atomic cutover', async () => {
      mockIsDocumentDeleted.mockResolvedValue(false);
      mockReadPdfFromStorage.mockResolvedValue(Buffer.from('%PDF-1.4'));
      mockParsePdfWithDocling.mockResolvedValue({
        pageCount: 1,
        pages: [{ pageNumber: 1, markdown: 'Clean content here.' }],
      });
      mockSanitizeDocumentText.mockReturnValue({
        sanitizedText: 'Clean content here.',
        injectionFlagged: true,
        matchedPatterns: ['ignore_instructions'],
      });
      mockChunkDocumentPages.mockResolvedValue([
        {
          chunkIndex: 0,
          pageNumber: 1,
          sectionPath: null,
          blockType: 'text',
          rawContent: 'Clean content here.',
          contextualContent: '[Document: Report | Section: Root | Page: 1]\nClean content here.',
          tokenCount: 4,
          contentHash: 'hash',
        },
      ]);
      mockEmbedDocumentChunks.mockResolvedValue([new Array(768).fill(0.1)]);
      mockGenerateCompletion.mockResolvedValue(
        JSON.stringify({
          summary: 'A short summary.',
          topics: ['Finance'],
          suggestedQuestions: ['What is the summary?'],
        })
      );
      mockActivateVersionWithChunks.mockResolvedValue({ activated: true });

      await processIngestionJob(basePayload);

      expect(mockActivateVersionWithChunks).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          documentId: 'doc-1',
          versionId: 'ver-1',
          injectionFlaggedByChunk: [true],
          summary: 'A short summary.',
          topics: ['Finance'],
          suggestedQuestions: ['What is the summary?'],
        })
      );
    });
  });

  describe('services/deletion.deleteDocumentForUser', () => {
    it('throws 404 when document does not exist and enqueues purge when soft-deleted', async () => {
      mockSoftDelete.mockResolvedValueOnce(false);
      await expect(
        deleteDocumentForUser('user-1', 'missing-doc')
      ).rejects.toMatchObject({
        statusCode: 404,
        code: 'DOCUMENT_NOT_FOUND',
      });
      expect(mockEnqueuePurge).not.toHaveBeenCalled();

      mockSoftDelete.mockResolvedValueOnce(true);
      await deleteDocumentForUser('user-1', 'doc-1');
      expect(mockEnqueuePurge).toHaveBeenCalledWith({
        userId: 'user-1',
        documentId: 'doc-1',
      });
    });
  });
});
