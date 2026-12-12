import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';
import type {
  ParsedPage,
  ParsedPdfResult,
  PdfValidationResult,
} from '@repo/shared';
import { env } from '../config/env.ts';
import { AppError } from '../errors/AppError.ts';

export type { ParsedPdfResult, PdfValidationResult };

const PDF_MAGIC_PREFIX = '%PDF-';
const PDF_HEADER_SCAN_BYTES = 1024;
const MIN_CHARS_PER_PAGE = 50;
const DOCLING_MAX_RETRIES = 2;
const MAX_DOCLING_RESPONSE_CHARS = 10_000_000;
const MAX_CONCURRENT_PARSE_JOBS = 2;

const DoclingPageSchema = z.object({
  page_no: z.number().int().positive().optional(),
  md_content: z.string().optional(),
});

const DoclingConvertResponseSchema = z.object({
  document: z
    .object({
      md_content: z.string().optional(),
      pages: z.array(DoclingPageSchema).optional(),
    })
    .optional(),
  md_content: z.string().optional(),
});

class NonRetryableParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableParseError';
  }
}

let activeParseJobs = 0;
const parseWaitQueue: Array<() => void> = [];

async function withParseConcurrency<T>(
  fn: () => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    throw new DOMException('Parsing aborted', 'AbortError');
  }
  if (activeParseJobs >= MAX_CONCURRENT_PARSE_JOBS) {
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const idx = parseWaitQueue.indexOf(wake);
        if (idx >= 0) parseWaitQueue.splice(idx, 1);
        reject(new DOMException('Parsing aborted', 'AbortError'));
      };
      const wake = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      parseWaitQueue.push(wake);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
  if (signal?.aborted) {
    const next = parseWaitQueue.shift();
    next?.();
    throw new DOMException('Parsing aborted', 'AbortError');
  }
  activeParseJobs += 1;
  try {
    return await fn();
  } finally {
    activeParseJobs -= 1;
    const next = parseWaitQueue.shift();
    next?.();
  }
}

/**
 * Validates raw PDF bytes (size limit, `%PDF-` within first 1024 bytes, non-encrypted,
 * parseable via pdf-lib) and enforces the per-file page limit before calling docling-serve.
 */
export async function validatePdfBuffer(
  buffer: Buffer,
  maxPages = env.MAX_PAGES_PER_FILE,
  maxBytes = env.MAX_FILE_SIZE_MB * 1024 * 1024
): Promise<PdfValidationResult> {
  if (buffer.length === 0) {
    throw AppError.badRequest(
      'The uploaded PDF file is empty.',
      undefined,
      'INVALID_PDF'
    );
  }

  if (buffer.length > maxBytes) {
    throw AppError.badRequest(
      `PDF exceeds the maximum size limit of ${Math.round(maxBytes / (1024 * 1024))} MB.`,
      undefined,
      'PDF_TOO_LARGE'
    );
  }

  const headerSlice = buffer.subarray(0, PDF_HEADER_SCAN_BYTES).toString('latin1');
  if (!headerSlice.includes(PDF_MAGIC_PREFIX)) {
    throw AppError.badRequest(
      'Only valid PDF (.pdf) files are supported.',
      undefined,
      'INVALID_PDF'
    );
  }

  let pageCount: number;
  try {
    const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: false });
    pageCount = pdfDoc.getPageCount();
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('encrypt') || msg.includes('password')) {
      throw AppError.badRequest(
        'Password-protected PDFs are not supported.',
        undefined,
        'PDF_ENCRYPTED'
      );
    }
    throw AppError.badRequest(
      'The uploaded PDF appears to be corrupt or unreadable.',
      undefined,
      'INVALID_PDF'
    );
  }

  if (pageCount < 1) {
    throw AppError.badRequest(
      'The uploaded PDF contains no pages.',
      undefined,
      'INVALID_PDF'
    );
  }

  if (pageCount > maxPages) {
    throw AppError.badRequest(
      `PDF exceeds the maximum limit of ${maxPages} pages (found ${pageCount}).`,
      undefined,
      'PDF_TOO_MANY_PAGES'
    );
  }

  return { pageCount };
}

function extractPagesFromDocling(
  payload: z.infer<typeof DoclingConvertResponseSchema>
): ParsedPage[] {
  const docPages = payload.document?.pages;
  if (Array.isArray(docPages) && docPages.length > 0) {
    const seen = new Set<number>();
    return docPages.map((p, idx) => {
      const candidate = p.page_no ?? idx + 1;
      const pageNumber = seen.has(candidate) ? idx + 1 : candidate;
      seen.add(pageNumber);
      return {
        pageNumber,
        markdown: p.md_content ?? '',
      };
    });
  }

  const combinedMd = payload.document?.md_content ?? payload.md_content ?? '';
  if (!combinedMd.trim()) {
    return [];
  }

  const parts = combinedMd.split(/\f|<!--\s*page\s*break\s*-->/i);
  return parts.map((md, idx) => ({
    pageNumber: idx + 1,
    markdown: md.trim(),
  }));
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const seconds = Number(headerVal);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 10_000);
  }
  return null;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Sleep aborted', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Sleep aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Sends binary multipart/form-data to self-hosted docling-serve (SSRF-safe),
 * retries only transient failures (429, 5xx, network/timeout) respecting Retry-After,
 * validates response JSON via Zod, and rejects blank/unreadable PDFs (< 50 chars/page after OCR).
 */
export async function parsePdfWithDocling(
  buffer: Buffer,
  pageCount: number,
  filename = 'document.pdf',
  signal?: AbortSignal
): Promise<ParsedPdfResult> {
  return withParseConcurrency(async () => {
    const endpoint = `${env.DOCLING_URL.replace(/\/+$/, '')}/v1/convert/file`;

    let lastError: unknown;
    for (let attempt = 0; attempt <= DOCLING_MAX_RETRIES; attempt += 1) {
      if (signal?.aborted) {
        throw new DOMException('Parsing aborted', 'AbortError');
      }
      try {
        const formData = new FormData();
        const blob = new Blob([new Uint8Array(buffer)], {
          type: 'application/pdf',
        });
        formData.append('files', blob, filename);
        formData.append('to_formats', 'md');
        formData.append('do_ocr', 'true');
        formData.append('do_table_structure', 'true');
        formData.append('md_page_break_placeholder', '<!-- page break -->');

        const fetchSignal = signal
          ? AbortSignal.any([AbortSignal.timeout(env.DOCLING_TIMEOUT_MS), signal])
          : AbortSignal.timeout(env.DOCLING_TIMEOUT_MS);

        const response = await fetch(endpoint, {
          method: 'POST',
          body: formData,
          signal: fetchSignal,
        });

        const isTransientStatus =
          response.status === 429 || response.status >= 500;
        if (isTransientStatus && attempt < DOCLING_MAX_RETRIES) {
          const retryAfter = parseRetryAfterMs(
            response.headers.get('retry-after')
          );
          const jitter = Math.floor(Math.random() * 200);
          await sleep(retryAfter ?? 500 * 2 ** attempt + jitter, signal);
          continue;
        }

        if (!response.ok) {
          if (response.status >= 400 && response.status < 500 && response.status !== 429) {
            throw new NonRetryableParseError(
              `docling-serve rejected PDF with HTTP ${response.status}`
            );
          }
          throw new Error(`docling-serve returned HTTP ${response.status}`);
        }

        const rawText = await response.text();
        if (rawText.length > MAX_DOCLING_RESPONSE_CHARS) {
          throw new NonRetryableParseError(
            'docling-serve response exceeded maximum allowed size'
          );
        }

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawText);
        } catch {
          throw new NonRetryableParseError(
            'docling-serve returned invalid JSON'
          );
        }

        const validated = DoclingConvertResponseSchema.safeParse(parsedJson);
        if (!validated.success) {
          throw new NonRetryableParseError(
            'docling-serve response failed schema validation'
          );
        }

        const pages = extractPagesFromDocling(validated.data);
        const totalChars = pages.reduce(
          (sum, p) => sum + p.markdown.trim().length,
          0
        );

        // README.md requirement: reject truly blank/corrupt PDFs yielding < 50 chars/page after OCR
        if (
          pages.length === 0 ||
          totalChars / Math.max(1, pageCount) < MIN_CHARS_PER_PAGE
        ) {
          throw AppError.badRequest(
            'This PDF appears to be blank or unreadable.',
            undefined,
            'PDF_BLANK_OR_UNREADABLE'
          );
        }

        return { pageCount, pages };
      } catch (err) {
        if (
          signal?.aborted ||
          err instanceof AppError ||
          err instanceof NonRetryableParseError
        ) {
          throw err;
        }
        lastError = err;
        if (attempt < DOCLING_MAX_RETRIES) {
          const jitter = Math.floor(Math.random() * 200);
          await sleep(500 * 2 ** attempt + jitter, signal);
          continue;
        }
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Failed to parse PDF with docling-serve');
  }, signal);
}
