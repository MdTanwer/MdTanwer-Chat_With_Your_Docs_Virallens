import { z } from 'zod';
import type { ParsedPage } from '@repo/shared';
import { env } from '../config/env.ts';
import { logger } from '../config/logger.ts';
import {
  activateVersionWithChunks,
  isDocumentDeleted,
  markVersionFailed,
} from '../repositories/document.ts';
import { chunkDocumentPages } from '../services/chunker.ts';
import { embedDocumentChunks } from '../services/embeddings.ts';
import { generateCompletion } from '../services/llm.ts';
import { parsePdfWithDocling } from '../services/parser.ts';
import { sanitizeDocumentText } from '../services/sanitizer.ts';
import { readPdfFromStorage } from '../utils/storage.ts';
import {
  getBoss,
  QUEUE_INGEST_DOCUMENT,
  type IngestJobPayload,
} from './boss.ts';

const DiscoveryMetadataSchema = z.object({
  summary: z.string().min(1),
  topics: z.array(z.string()).max(6).default([]),
  suggestedQuestions: z.array(z.string()).max(3).default([]),
});

async function generateDiscoveryMetadata(
  title: string,
  sampleText: string
): Promise<{
  summary: string | null;
  topics: string[];
  suggestedQuestions: string[];
}> {
  if (!sampleText.trim()) {
    return { summary: null, topics: [], suggestedQuestions: [] };
  }

  try {
    const raw = await generateCompletion(
      [
        {
          role: 'system',
          content:
            'You extract concise document discovery metadata. Return ONLY valid JSON with keys: "summary" (2-3 sentences), "topics" (array of 3-5 short topic strings), and "suggestedQuestions" (array of 3 concise questions answerable by the document).',
        },
        {
          role: 'user',
          content: `Document title: ${title}\n\nExcerpt:\n${sampleText.slice(0, env.DISCOVERY_MAX_EXCERPT_CHARS)}`,
        },
      ],
      {
        maxTokens: env.DISCOVERY_MAX_TOKENS,
        temperature: env.DISCOVERY_TEMPERATURE,
        timeoutMs: env.DISCOVERY_TIMEOUT_MS,
        maxRetries: env.DISCOVERY_MAX_RETRIES,
      }
    );

    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return { summary: null, topics: [], suggestedQuestions: [] };
    }
    const parsed = DiscoveryMetadataSchema.safeParse(JSON.parse(jsonMatch[0]));
    if (!parsed.success) {
      return { summary: null, topics: [], suggestedQuestions: [] };
    }

    return {
      summary: parsed.data.summary.trim(),
      topics: parsed.data.topics.slice(0, 5),
      suggestedQuestions: parsed.data.suggestedQuestions.slice(0, 3),
    };
  } catch (err) {
    logger.warn({ err }, 'Auto-discovery metadata generation skipped');
    return { summary: null, topics: [], suggestedQuestions: [] };
  }
}

export async function processIngestionJob(
  payload: IngestJobPayload
): Promise<void> {
  const {
    userId,
    documentId,
    versionId,
    storageKey,
    pageCount,
    title,
    originalFilename,
  } = payload;

  try {
    if (await isDocumentDeleted(userId, documentId)) {
      logger.info({ documentId, versionId }, 'Skipping ingestion for deleted document');
      return;
    }

    const pdfBuffer = await readPdfFromStorage(storageKey);
    const parsed = await parsePdfWithDocling(
      pdfBuffer,
      pageCount,
      originalFilename
    );

    if (await isDocumentDeleted(userId, documentId)) {
      return;
    }

    const sanitizedPages: ParsedPage[] = [];
    const flaggedPages = new Set<number>();

    for (const page of parsed.pages) {
      const result = sanitizeDocumentText(page.markdown);
      if (result.injectionFlagged) {
        flaggedPages.add(page.pageNumber);
      }
      sanitizedPages.push({
        pageNumber: page.pageNumber,
        markdown: result.sanitizedText,
      });
    }

    const chunks = await chunkDocumentPages(title, sanitizedPages);
    if (chunks.length === 0) {
      await markVersionFailed(
        userId,
        versionId,
        'No extractable text chunks found in PDF.'
      );
      return;
    }

    const embeddings = await embedDocumentChunks(
      chunks.map((c) => c.contextualContent)
    );

    if (await isDocumentDeleted(userId, documentId)) {
      return;
    }

    const sampleText = chunks
      .slice(0, 5)
      .map((c) => c.rawContent)
      .join('\n\n');
    const discovery = await generateDiscoveryMetadata(title, sampleText);

    const injectionFlaggedByChunk = chunks.map((c) =>
      flaggedPages.has(c.pageNumber)
    );

    const cutover = await activateVersionWithChunks({
      userId,
      documentId,
      versionId,
      chunks,
      embeddings,
      injectionFlaggedByChunk,
      summary: discovery.summary,
      topics: discovery.topics,
      suggestedQuestions: discovery.suggestedQuestions,
    });

    logger.info(
      { documentId, versionId, activated: cutover.activated, reason: cutover.reason },
      'Ingestion job finished'
    );
  } catch (err) {
    const safeMsg =
      err instanceof Error ? err.message : 'PDF ingestion failed';
    logger.error({ documentId, versionId, err, reason: safeMsg }, 'Ingestion job failed');
    await markVersionFailed(userId, versionId, safeMsg).catch(() => undefined);
    throw err;
  }
}

export async function registerIngestionWorker(): Promise<void> {
  const boss = getBoss();
  await boss.createQueue(QUEUE_INGEST_DOCUMENT);
  await boss.work<IngestJobPayload>(
    QUEUE_INGEST_DOCUMENT,
    async (jobs) => {
      for (const job of jobs) {
        await processIngestionJob(job.data);
      }
    }
  );
}
