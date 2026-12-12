import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockEnv,
  mockLogger,
  mockValidatePdfBuffer,
  mockWritePdfToStorage,
  mockDeleteStorageFile,
  mockCreateDocumentWithVersion,
  mockCreateNewDocumentVersion,
  mockResetFailedVersionForRetry,
  mockGetDocumentWithVersions,
  mockMarkVersionFailed,
  mockEnqueueIngestionJob,
  mockDeleteDocumentForUser,
} = vi.hoisted(() => ({
  mockEnv: {
    MAX_FILE_SIZE_MB: 20,
    EMBEDDING_MODEL: 'Xenova/bge-base-en-v1.5',
    UPLOAD_DIR: '/data/uploads',
  },
  mockLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  mockValidatePdfBuffer: vi.fn(),
  mockWritePdfToStorage: vi.fn(),
  mockDeleteStorageFile: vi.fn(),
  mockCreateDocumentWithVersion: vi.fn(),
  mockCreateNewDocumentVersion: vi.fn(),
  mockResetFailedVersionForRetry: vi.fn(),
  mockGetDocumentWithVersions: vi.fn(),
  mockMarkVersionFailed: vi.fn(),
  mockEnqueueIngestionJob: vi.fn(),
  mockDeleteDocumentForUser: vi.fn(),
}));

vi.mock('../../config/env.ts', () => ({ env: mockEnv }));
vi.mock('../../config/logger.ts', () => ({ logger: mockLogger }));
vi.mock('../../services/parser.ts', () => ({
  validatePdfBuffer: mockValidatePdfBuffer,
  parsePdfWithDocling: vi.fn(),
}));
vi.mock('../../utils/storage.ts', () => ({
  writePdfToStorage: mockWritePdfToStorage,
  deleteStorageFile: mockDeleteStorageFile,
}));
vi.mock('../../repositories/document.ts', () => ({
  listActiveDocuments: vi.fn(),
  getDocumentWithVersions: mockGetDocumentWithVersions,
  createDocumentWithVersion: mockCreateDocumentWithVersion,
  createNewDocumentVersion: mockCreateNewDocumentVersion,
  resetFailedVersionForRetry: mockResetFailedVersionForRetry,
  markVersionFailed: mockMarkVersionFailed,
}));
vi.mock('../../workers/boss.ts', () => ({
  enqueueIngestionJob: mockEnqueueIngestionJob,
}));
vi.mock('../../services/deletion.ts', () => ({
  deleteDocumentForUser: mockDeleteDocumentForUser,
}));

import {
  deleteDocumentHandler,
  retryDocumentHandler,
  sanitizeOriginalFilename,
  uploadDocumentHandler,
  uploadVersionHandler,
} from '../../controllers/documents.ts';

function makeMockRes() {
  const json = vi.fn();
  const end = vi.fn();
  const status = vi.fn().mockReturnValue({ json, end });
  return { res: { status } as unknown as Response, status, json, end };
}

describe('documents controller unit tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetAllMocks();
  });

  it('sanitizeOriginalFilename strips traversal segments and control chars', () => {
    expect(sanitizeOriginalFilename('../../dir\\evil\x00name.pdf')).toBe(
      'evilname.pdf'
    );
    expect(sanitizeOriginalFilename('   ')).toBe('document.pdf');
  });

  it('uploadDocumentHandler sanitizes filename, inserts DB, enqueues job, and logs audit info', async () => {
    mockValidatePdfBuffer.mockResolvedValue({ pageCount: 3 });
    mockWritePdfToStorage.mockResolvedValue('user-1/doc-1/ver-1.pdf');
    mockCreateDocumentWithVersion.mockResolvedValue({
      versionId: 'ver-1',
      document: {
        id: 'doc-1',
        title: 'evilname',
        versionNumber: 1,
      },
    });
    mockEnqueueIngestionJob.mockResolvedValue('job-1');

    const logInfo = vi.fn();
    const { res, status, json } = makeMockRes();
    const req = {
      user: { id: 'user-1', email: 'u@example.com', createdAt: '' },
      file: {
        originalname: '../../evil\x00name.pdf',
        buffer: Buffer.from('%PDF-1.4'),
        size: 1234,
      },
      log: { info: logInfo, error: vi.fn() },
    } as unknown as Request;

    await uploadDocumentHandler(req, res);

    expect(mockCreateDocumentWithVersion).toHaveBeenCalledWith(
      expect.objectContaining({
        originalFilename: 'evilname.pdf',
        title: 'evilname',
        pageCount: 3,
      })
    );
    expect(mockEnqueueIngestionJob).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        documentId: 'doc-1',
        versionId: 'ver-1',
        originalFilename: 'evilname.pdf',
      })
    );
    expect(logInfo).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        documentId: 'doc-1',
        versionId: 'ver-1',
        pageCount: 3,
        fileSizeBytes: 1234,
      }),
      'Document uploaded'
    );
    expect(status).toHaveBeenCalledWith(201);
    expect(json).toHaveBeenCalledWith({
      document: { id: 'doc-1', title: 'evilname', versionNumber: 1 },
    });
  });

  it('cleans up orphaned PDF file when DB insert fails in uploadDocumentHandler or uploadVersionHandler', async () => {
    mockValidatePdfBuffer.mockResolvedValue({ pageCount: 1 });
    mockWritePdfToStorage.mockResolvedValue('user-1/doc-1/ver-1.pdf');
    mockDeleteStorageFile.mockResolvedValue(undefined);
    mockCreateDocumentWithVersion.mockRejectedValue(new Error('DB insert failed'));

    const req1 = {
      user: { id: 'user-1' },
      file: { originalname: 'a.pdf', buffer: Buffer.from('%PDF-1.4'), size: 10 },
      log: { info: vi.fn(), error: vi.fn() },
    } as unknown as Request;

    await expect(uploadDocumentHandler(req1, makeMockRes().res)).rejects.toThrow(
      'DB insert failed'
    );
    expect(mockDeleteStorageFile).toHaveBeenCalledWith('user-1/doc-1/ver-1.pdf');

    mockCreateNewDocumentVersion.mockRejectedValue(new Error('Document not found'));
    const req2 = {
      user: { id: 'user-1' },
      params: { id: '11111111-1111-4111-8111-111111111111' },
      file: { originalname: 'b.pdf', buffer: Buffer.from('%PDF-1.4'), size: 10 },
      log: { info: vi.fn(), error: vi.fn() },
    } as unknown as Request;

    await expect(uploadVersionHandler(req2, makeMockRes().res)).rejects.toThrow(
      'Document not found'
    );
    expect(mockDeleteStorageFile).toHaveBeenCalledTimes(2);
  });

  it('marks version failed if enqueueIngestionJob throws after DB insert', async () => {
    mockValidatePdfBuffer.mockResolvedValue({ pageCount: 2 });
    mockWritePdfToStorage.mockResolvedValue('user-1/doc-1/ver-1.pdf');
    mockCreateDocumentWithVersion.mockResolvedValue({
      versionId: 'ver-1',
      document: { id: 'doc-1', title: 'doc', versionNumber: 1 },
    });
    mockEnqueueIngestionJob.mockRejectedValue(new Error('pg-boss unavailable'));
    mockMarkVersionFailed.mockResolvedValue(undefined);

    const logError = vi.fn();
    const req = {
      user: { id: 'user-1' },
      file: { originalname: 'doc.pdf', buffer: Buffer.from('%PDF-1.4'), size: 50 },
      log: { info: vi.fn(), error: logError },
    } as unknown as Request;

    await expect(uploadDocumentHandler(req, makeMockRes().res)).rejects.toThrow(
      'pg-boss unavailable'
    );
    expect(mockMarkVersionFailed).toHaveBeenCalledWith(
      'user-1',
      'ver-1',
      'Failed to enqueue ingestion job. Please retry.'
    );
    expect(logError).toHaveBeenCalled();
  });

  it('retryDocumentHandler and deleteDocumentHandler log structured audit events', async () => {
    const docId = '11111111-1111-4111-8111-111111111111';
    mockResetFailedVersionForRetry.mockResolvedValue({
      versionId: 'ver-2',
      storageKey: 'user-1/doc/ver-2.pdf',
      pageCount: 2,
      title: 'doc',
      originalFilename: 'doc.pdf',
    });
    mockEnqueueIngestionJob.mockResolvedValue('job-2');
    mockGetDocumentWithVersions.mockResolvedValue({
      document: { id: docId, status: 'processing' },
      versions: [],
    });

    const retryLog = vi.fn();
    await retryDocumentHandler(
      {
        user: { id: 'user-1' },
        params: { id: docId },
        log: { info: retryLog, error: vi.fn() },
      } as unknown as Request,
      makeMockRes().res
    );
    expect(retryLog).toHaveBeenCalledWith(
      { userId: 'user-1', documentId: docId, versionId: 'ver-2' },
      'Document ingestion retried'
    );

    mockDeleteDocumentForUser.mockResolvedValue(undefined);
    const delLog = vi.fn();
    const delRes = makeMockRes();
    await deleteDocumentHandler(
      {
        user: { id: 'user-1' },
        params: { id: docId },
        log: { info: delLog, error: vi.fn() },
      } as unknown as Request,
      delRes.res
    );
    expect(delLog).toHaveBeenCalledWith(
      { userId: 'user-1', documentId: docId },
      'Document soft-deleted'
    );
    expect(delRes.status).toHaveBeenCalledWith(204);
  });
});
