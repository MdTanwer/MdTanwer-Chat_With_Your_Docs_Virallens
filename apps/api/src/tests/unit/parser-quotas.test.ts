import { EventEmitter } from 'node:events';
import type { NextFunction, Request, Response } from 'express';
import { PDFDocument } from 'pdf-lib';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockEnv, mockGetUserQuotaCounts } = vi.hoisted(() => ({
  mockEnv: {
    DOCLING_URL: 'http://127.0.0.1:5001',
    DOCLING_TIMEOUT_MS: 5_000,
    MAX_DOCS_PER_USER: 20,
    MAX_MESSAGES_PER_DAY: 100,
    MAX_FILE_SIZE_MB: 20,
    MAX_PAGES_PER_FILE: 100,
    MAX_CONCURRENT_STREAMS_PER_USER: 2,
  },
  mockGetUserQuotaCounts: vi.fn(),
}));

vi.mock('../../config/env.ts', () => ({ env: mockEnv }));
vi.mock('../../repositories/user.ts', () => ({
  getUserQuotaCounts: mockGetUserQuotaCounts,
  findUserByEmail: vi.fn(),
  insertUser: vi.fn(),
}));

import {
  requireDailyMessageQuota,
  requireDocumentQuota,
  requireStreamSlot,
} from '../../middleware/quotas.ts';
import {
  parsePdfWithDocling,
  validatePdfBuffer,
} from '../../services/parser.ts';

async function createSamplePdfBuffer(pageCount: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) {
    doc.addPage();
  }
  const bytes = await doc.save();
  return Buffer.from(bytes);
}

describe('parser & quotas unit tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetAllMocks();
  });

  describe('services/parser.validatePdfBuffer', () => {
    it('accepts valid PDF within page and size limits (including small header offset)', async () => {
      const buf = await createSamplePdfBuffer(3);
      const res = await validatePdfBuffer(buf, 100, buf.length);
      expect(res.pageCount).toBe(3);

      const withOffset = Buffer.concat([Buffer.from('  \n'), buf]);
      const resOffset = await validatePdfBuffer(withOffset, 100);
      expect(resOffset.pageCount).toBe(3);
    });

    it('rejects empty, oversized (limit + 1), non-PDF, and corrupt PDFs', async () => {
      await expect(
        validatePdfBuffer(Buffer.alloc(0), 100)
      ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_PDF' });

      const buf = await createSamplePdfBuffer(1);
      await expect(
        validatePdfBuffer(buf, 100, buf.length - 1)
      ).rejects.toMatchObject({ statusCode: 400, code: 'PDF_TOO_LARGE' });

      await expect(
        validatePdfBuffer(Buffer.from('not a pdf'), 100)
      ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_PDF' });

      await expect(
        validatePdfBuffer(Buffer.from('%PDF-1.4\ncorrupt'), 100)
      ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_PDF' });
    });

    it('returns PDF_ENCRYPTED for encrypted PDFs', async () => {
      vi.spyOn(PDFDocument, 'load').mockRejectedValueOnce(
        new Error('Input document to `PDFDocument.load` is encrypted')
      );
      const buf = await createSamplePdfBuffer(1);

      await expect(validatePdfBuffer(buf, 100)).rejects.toMatchObject({
        statusCode: 400,
        code: 'PDF_ENCRYPTED',
      });
    });

    it('rejects PDFs exceeding MAX_PAGES_PER_FILE', async () => {
      const buf = await createSamplePdfBuffer(4);
      await expect(validatePdfBuffer(buf, 2)).rejects.toMatchObject({
        statusCode: 400,
        code: 'PDF_TOO_MANY_PAGES',
      });
    });
  });

  describe('services/parser.parsePdfWithDocling', () => {
    it('retries on 429 (respecting Retry-After) and 503, and deduplicates duplicate page numbers', async () => {
      const fetchMock = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          new Response('rate limited', {
            status: 429,
            headers: { 'Retry-After': '0' },
          })
        )
        .mockResolvedValueOnce(new Response('busy', { status: 503 }))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              document: {
                pages: [
                  {
                    page_no: 1,
                    md_content:
                      '# Quarterly Report\nRevenue increased by 25% across all regions in Q4.',
                  },
                  {
                    page_no: 1,
                    md_content:
                      'Second page content with sufficient characters to pass validation.',
                  },
                ],
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );

      const buf = await createSamplePdfBuffer(2);
      const result = await parsePdfWithDocling(buf, 2, 'q4.pdf');

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(result.pages.map((p) => p.pageNumber)).toEqual([1, 2]);
    });

    it('sends md_page_break_placeholder and splits combined md_content across page numbers', async () => {
      const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            document: {
              md_content:
                '## Page One\nFinancial revenue rose to $42M in Q4 across North America.\n<!-- page break -->\n## Page Two\nOperating expenses fell 12% year over year in Q4.',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const buf = await createSamplePdfBuffer(2);
      const result = await parsePdfWithDocling(buf, 2, 'q4.pdf');

      const init = fetchMock.mock.calls[0]?.[1];
      const formBody = init?.body as FormData;
      expect(formBody.get('md_page_break_placeholder')).toBe(
        '<!-- page break -->'
      );
      expect(result.pages).toEqual([
        {
          pageNumber: 1,
          markdown:
            '## Page One\nFinancial revenue rose to $42M in Q4 across North America.',
        },
        {
          pageNumber: 2,
          markdown:
            '## Page Two\nOperating expenses fell 12% year over year in Q4.',
        },
      ]);
    });

    it('retries network errors/timeouts and throws after retry exhaustion', async () => {
      const fetchMock = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(new TypeError('fetch failed'));

      const buf = await createSamplePdfBuffer(1);
      await expect(parsePdfWithDocling(buf, 1)).rejects.toThrow('fetch failed');
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('stops immediately without retrying when caller AbortSignal is aborted', async () => {
      const controller = new AbortController();
      const fetchMock = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementationOnce((_url, init) => {
          return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => reject(new DOMException('Aborted', 'AbortError')),
              { once: true }
            );
          });
        });

      const buf = await createSamplePdfBuffer(1);
      const parsePromise = parsePdfWithDocling(
        buf,
        1,
        'doc.pdf',
        controller.signal
      );
      controller.abort();

      await expect(parsePromise).rejects.toThrow();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('rejects empty Docling response and blank PDFs (< 50 chars/page) without retry', async () => {
      const fetchEmpty = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 }));

      const buf = await createSamplePdfBuffer(1);
      await expect(parsePdfWithDocling(buf, 1)).rejects.toMatchObject({
        statusCode: 400,
        code: 'PDF_BLANK_OR_UNREADABLE',
      });
      expect(fetchEmpty).toHaveBeenCalledTimes(1);
    });

    it('does not retry permanent 4xx errors, malformed JSON syntax, or invalid schema', async () => {
      const buf = await createSamplePdfBuffer(1);

      const fetch400 = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response('bad request', { status: 400 }));
      await expect(parsePdfWithDocling(buf, 1)).rejects.toThrow(
        'docling-serve rejected PDF with HTTP 400'
      );
      expect(fetch400).toHaveBeenCalledTimes(1);

      vi.restoreAllMocks();
      const fetchBadJson = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response('{invalid json', { status: 200 }));
      await expect(parsePdfWithDocling(buf, 1)).rejects.toThrow(
        'docling-serve returned invalid JSON'
      );
      expect(fetchBadJson).toHaveBeenCalledTimes(1);

      vi.restoreAllMocks();
      const fetchInvalidSchema = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ document: { pages: 'not-an-array' } }), {
            status: 200,
          })
        );
      await expect(parsePdfWithDocling(buf, 1)).rejects.toThrow(
        'docling-serve response failed schema validation'
      );
      expect(fetchInvalidSchema).toHaveBeenCalledTimes(1);
    });
  });

  describe('middleware/quotas', () => {
    it('enforces MAX_DOCS_PER_USER and MAX_MESSAGES_PER_DAY and forwards DB errors', async () => {
      mockGetUserQuotaCounts.mockResolvedValueOnce({
        docsUsed: 20,
        messagesToday: 0,
      });
      const nextDoc = vi.fn() as unknown as NextFunction;
      await requireDocumentQuota(
        { user: { id: 'u1' } } as Request,
        {} as Response,
        nextDoc
      );
      expect(nextDoc).toHaveBeenCalledWith(
        expect.objectContaining({ statusCode: 429, code: 'DOC_QUOTA_EXCEEDED' })
      );

      mockGetUserQuotaCounts.mockResolvedValueOnce({
        docsUsed: 1,
        messagesToday: 100,
      });
      const nextMsg = vi.fn() as unknown as NextFunction;
      await requireDailyMessageQuota(
        { user: { id: 'u1' } } as Request,
        {} as Response,
        nextMsg
      );
      expect(nextMsg).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 429,
          code: 'MESSAGE_QUOTA_EXCEEDED',
        })
      );

      const dbErr = new Error('pg connection failed');
      mockGetUserQuotaCounts.mockRejectedValueOnce(dbErr);
      await expect(
        requireDocumentQuota(
          { user: { id: 'u1' } } as Request,
          {} as Response,
          vi.fn()
        )
      ).rejects.toThrow('pg connection failed');
    });

    it('enforces independent quotas per user, releases on finish/close, and ignores duplicate close/finish', () => {
      const res1 = new EventEmitter() as unknown as Response;
      const res2 = new EventEmitter() as unknown as Response;
      const res3 = new EventEmitter() as unknown as Response;
      const res4 = new EventEmitter() as unknown as Response;
      const resOtherUser = new EventEmitter() as unknown as Response;

      const next1 = vi.fn();
      const next2 = vi.fn();
      const next3 = vi.fn();
      const next4 = vi.fn();
      const nextOther = vi.fn();

      requireStreamSlot({ user: { id: 'stream-u1' } } as Request, res1, next1);
      requireStreamSlot({ user: { id: 'stream-u1' } } as Request, res2, next2);
      requireStreamSlot({ user: { id: 'stream-u1' } } as Request, res3, next3);
      // Different user has an independent quota
      requireStreamSlot(
        { user: { id: 'stream-u2' } } as Request,
        resOtherUser,
        nextOther
      );

      expect(next1).toHaveBeenCalledWith();
      expect(next2).toHaveBeenCalledWith();
      expect(next3).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 429,
          code: 'CONCURRENT_STREAM_LIMIT',
        })
      );
      expect(nextOther).toHaveBeenCalledWith();

      // Repeated close/finish on res1 must release only 1 slot (not double-release res2's slot)
      (res1 as unknown as EventEmitter).emit('close');
      (res1 as unknown as EventEmitter).emit('finish');
      (res1 as unknown as EventEmitter).emit('close');

      // Fresh response res4 should now succeed (1 active slot from res2, 1 free)
      requireStreamSlot({ user: { id: 'stream-u1' } } as Request, res4, next4);
      expect(next4).toHaveBeenCalledWith();

      // Now res2 + res4 are active (2/2), so a new request must be rejected
      const res5 = new EventEmitter() as unknown as Response;
      const next5 = vi.fn();
      requireStreamSlot({ user: { id: 'stream-u1' } } as Request, res5, next5);
      expect(next5).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 429,
          code: 'CONCURRENT_STREAM_LIMIT',
        })
      );

      // Clean up active slots
      (res2 as unknown as EventEmitter).emit('finish');
      (res4 as unknown as EventEmitter).emit('close');
      (resOtherUser as unknown as EventEmitter).emit('close');
    });
  });
});
