import crypto from 'node:crypto';
import { Pool } from 'pg';
import type {
  DocumentChunk,
  DocumentDetailResponse,
  DocumentStatus,
  DocumentSummaryItem,
  DocumentVersionItem,
} from '@repo/shared';
import { env } from '../config/env.ts';
import { withTenantDb } from '../db/tenant.ts';
import { AppError } from '../errors/AppError.ts';

interface DocumentSummaryRow {
  id: string;
  title: string;
  active_version_id: string | null;
  version_number: number;
  original_filename: string;
  file_size_bytes: string | number;
  page_count: number | null;
  status: DocumentStatus;
  error_message: string | null;
  summary: string | null;
  topics: string[] | null;
  suggested_questions: string[] | null;
  created_at: Date;
  updated_at: Date;
}

interface DocumentVersionRow {
  id: string;
  version_number: number;
  original_filename: string;
  file_size_bytes: string | number;
  page_count: number | null;
  status: DocumentStatus;
  is_active: boolean;
  error_message: string | null;
  created_at: Date;
}

function toDocumentSummary(row: DocumentSummaryRow): DocumentSummaryItem {
  return {
    id: row.id,
    title: row.title,
    activeVersionId: row.active_version_id,
    versionNumber: row.version_number,
    originalFilename: row.original_filename,
    fileSizeBytes: Number(row.file_size_bytes),
    pageCount: row.page_count,
    status: row.status,
    errorMessage: row.error_message,
    summary: row.summary,
    topics: row.topics ?? [],
    suggestedQuestions: row.suggested_questions ?? [],
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function toDocumentVersion(row: DocumentVersionRow): DocumentVersionItem {
  return {
    id: row.id,
    versionNumber: row.version_number,
    originalFilename: row.original_filename,
    fileSizeBytes: Number(row.file_size_bytes),
    pageCount: row.page_count,
    status: row.status,
    isActive: row.is_active,
    errorMessage: row.error_message,
    createdAt: row.created_at.toISOString(),
  };
}

export async function listActiveDocuments(
  userId: string
): Promise<DocumentSummaryItem[]> {
  return withTenantDb(userId, async (client) => {
    const { rows } = await client.query<DocumentSummaryRow>(
      `SELECT
         d.id,
         d.title,
         d.active_version_id,
         v.version_number,
         v.original_filename,
         v.file_size_bytes,
         v.page_count,
         v.status,
         v.error_message,
         v.summary,
         v.topics,
         v.suggested_questions,
         d.created_at,
         d.updated_at
       FROM documents d
       JOIN LATERAL (
         SELECT *
         FROM document_versions dv
         WHERE dv.document_id = d.id AND dv.user_id = d.user_id
         ORDER BY dv.is_active DESC, dv.version_number DESC
         LIMIT 1
       ) v ON TRUE
       WHERE d.user_id = $1 AND d.deleted_at IS NULL
       ORDER BY d.updated_at DESC`,
      [userId]
    );
    return rows.map(toDocumentSummary);
  });
}

export async function getDocumentWithVersions(
  userId: string,
  documentId: string
): Promise<DocumentDetailResponse | null> {
  return withTenantDb(userId, async (client) => {
    const summaryRes = await client.query<DocumentSummaryRow>(
      `SELECT
         d.id,
         d.title,
         d.active_version_id,
         v.version_number,
         v.original_filename,
         v.file_size_bytes,
         v.page_count,
         v.status,
         v.error_message,
         v.summary,
         v.topics,
         v.suggested_questions,
         d.created_at,
         d.updated_at
       FROM documents d
       JOIN LATERAL (
         SELECT *
         FROM document_versions dv
         WHERE dv.document_id = d.id AND dv.user_id = d.user_id
         ORDER BY dv.is_active DESC, dv.version_number DESC
         LIMIT 1
       ) v ON TRUE
       WHERE d.id = $1 AND d.user_id = $2 AND d.deleted_at IS NULL
       LIMIT 1`,
      [documentId, userId]
    );

    const docRow = summaryRes.rows[0];
    if (!docRow) return null;

    const versionsRes = await client.query<DocumentVersionRow>(
      `SELECT
         id, version_number, original_filename, file_size_bytes,
         page_count, status, is_active, error_message, created_at
       FROM document_versions
       WHERE document_id = $1 AND user_id = $2
       ORDER BY version_number DESC`,
      [documentId, userId]
    );

    return {
      document: toDocumentSummary(docRow),
      versions: versionsRes.rows.map(toDocumentVersion),
    };
  });
}

export async function createDocumentWithVersion(params: {
  userId: string;
  documentId?: string;
  versionId?: string;
  title: string;
  originalFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  contentHash: string;
  storageKey: string;
  embeddingModel: string;
  pageCount: number;
}): Promise<{ document: DocumentSummaryItem; versionId: string }> {
  const documentId = params.documentId ?? crypto.randomUUID();
  const versionId = params.versionId ?? crypto.randomUUID();

  return withTenantDb(params.userId, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      params.userId,
    ]);
    const countRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM documents
       WHERE user_id = $1 AND deleted_at IS NULL`,
      [params.userId]
    );
    if ((countRes.rows[0]?.cnt ?? 0) >= env.MAX_DOCS_PER_USER) {
      throw AppError.tooManyRequests(
        `Document limit reached (${env.MAX_DOCS_PER_USER} documents max). Delete an existing document to upload more.`,
        'DOC_QUOTA_EXCEEDED'
      );
    }

    const docRes = await client.query<{
      id: string;
      title: string;
      active_version_id: string | null;
      created_at: Date;
      updated_at: Date;
    }>(
      `INSERT INTO documents (id, user_id, title)
       VALUES ($1, $2, $3)
       RETURNING id, title, active_version_id, created_at, updated_at`,
      [documentId, params.userId, params.title]
    );
    const doc = docRes.rows[0];
    if (!doc) throw AppError.internal('Failed to create document');

    const verRes = await client.query<DocumentVersionRow>(
      `INSERT INTO document_versions (
         id, document_id, user_id, version_number, original_filename,
         mime_type, file_size_bytes, content_hash, storage_key,
         embedding_model, page_count, status, is_active
       ) VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8, $9, $10, 'processing', FALSE)
       RETURNING id, version_number, original_filename, file_size_bytes,
                 page_count, status, is_active, error_message, created_at`,
      [
        versionId,
        documentId,
        params.userId,
        params.originalFilename,
        params.mimeType,
        params.fileSizeBytes,
        params.contentHash,
        params.storageKey,
        params.embeddingModel,
        params.pageCount,
      ]
    );
    const ver = verRes.rows[0];
    if (!ver) throw AppError.internal('Failed to create document version');

    return {
      versionId: ver.id,
      document: {
        id: doc.id,
        title: doc.title,
        activeVersionId: doc.active_version_id,
        versionNumber: ver.version_number,
        originalFilename: ver.original_filename,
        fileSizeBytes: Number(ver.file_size_bytes),
        pageCount: ver.page_count,
        status: ver.status,
        errorMessage: ver.error_message,
        summary: null,
        topics: [],
        suggestedQuestions: [],
        createdAt: doc.created_at.toISOString(),
        updatedAt: doc.updated_at.toISOString(),
      },
    };
  });
}

export async function createNewDocumentVersion(params: {
  userId: string;
  documentId: string;
  versionId?: string;
  originalFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  contentHash: string;
  storageKey: string;
  embeddingModel: string;
  pageCount: number;
}): Promise<{ document: DocumentSummaryItem; versionId: string }> {
  const versionId = params.versionId ?? crypto.randomUUID();

  return withTenantDb(params.userId, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      params.userId,
    ]);
    const countRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM documents
       WHERE user_id = $1 AND deleted_at IS NULL`,
      [params.userId]
    );
    if ((countRes.rows[0]?.cnt ?? 0) >= env.MAX_DOCS_PER_USER) {
      throw AppError.tooManyRequests(
        `Document limit reached (${env.MAX_DOCS_PER_USER} documents max). Delete an existing document to upload more.`,
        'DOC_QUOTA_EXCEEDED'
      );
    }

    const docRes = await client.query<{
      id: string;
      title: string;
      active_version_id: string | null;
      created_at: Date;
    }>(
      `SELECT id, title, active_version_id, created_at
       FROM documents
       WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
       FOR UPDATE`,
      [params.documentId, params.userId]
    );
    const doc = docRes.rows[0];
    if (!doc) {
      throw AppError.notFound('Document not found', 'DOCUMENT_NOT_FOUND');
    }

    const maxRes = await client.query<{ cnt: number; next_ver: number }>(
      `SELECT COUNT(*)::int AS cnt, COALESCE(MAX(version_number), 0) + 1 AS next_ver
       FROM document_versions
       WHERE document_id = $1 AND user_id = $2`,
      [params.documentId, params.userId]
    );
    if ((maxRes.rows[0]?.cnt ?? 0) >= env.MAX_VERSIONS_PER_DOCUMENT) {
      throw AppError.tooManyRequests(
        `Maximum of ${env.MAX_VERSIONS_PER_DOCUMENT} versions per document reached.`,
        'VERSION_LIMIT_EXCEEDED'
      );
    }
    const nextVersion = maxRes.rows[0]?.next_ver ?? 1;

    const verRes = await client.query<DocumentVersionRow>(
      `INSERT INTO document_versions (
         id, document_id, user_id, version_number, original_filename,
         mime_type, file_size_bytes, content_hash, storage_key,
         embedding_model, page_count, status, is_active
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'processing', FALSE)
       RETURNING id, version_number, original_filename, file_size_bytes,
                 page_count, status, is_active, error_message, created_at`,
      [
        versionId,
        params.documentId,
        params.userId,
        nextVersion,
        params.originalFilename,
        params.mimeType,
        params.fileSizeBytes,
        params.contentHash,
        params.storageKey,
        params.embeddingModel,
        params.pageCount,
      ]
    );
    const ver = verRes.rows[0];
    if (!ver) throw AppError.internal('Failed to create document version');

    const updatedRes = await client.query<{ updated_at: Date }>(
      `UPDATE documents SET updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING updated_at`,
      [params.documentId, params.userId]
    );

    return {
      versionId: ver.id,
      document: {
        id: doc.id,
        title: doc.title,
        activeVersionId: doc.active_version_id,
        versionNumber: ver.version_number,
        originalFilename: ver.original_filename,
        fileSizeBytes: Number(ver.file_size_bytes),
        pageCount: ver.page_count,
        status: ver.status,
        errorMessage: ver.error_message,
        summary: null,
        topics: [],
        suggestedQuestions: [],
        createdAt: doc.created_at.toISOString(),
        updatedAt: (updatedRes.rows[0]?.updated_at ?? new Date()).toISOString(),
      },
    };
  });
}

export async function resetFailedVersionForRetry(
  userId: string,
  documentId: string
): Promise<{
  versionId: string;
  storageKey: string;
  pageCount: number;
  originalFilename: string;
  title: string;
} | null> {
  return withTenantDb(userId, async (client) => {
    const res = await client.query<{
      id: string;
      storage_key: string;
      page_count: number | null;
      original_filename: string;
      title: string;
    }>(
      `UPDATE document_versions dv
       SET status = 'processing', error_message = NULL
       FROM documents d
       WHERE dv.document_id = d.id
         AND dv.user_id = d.user_id
         AND d.id = $1
         AND d.user_id = $2
         AND d.deleted_at IS NULL
         AND dv.status = 'failed'
         AND dv.id = (
           SELECT id FROM document_versions
           WHERE document_id = $1 AND user_id = $2
           ORDER BY version_number DESC
           LIMIT 1
         )
       RETURNING dv.id, dv.storage_key, dv.page_count, dv.original_filename, d.title`,
      [documentId, userId]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      versionId: row.id,
      storageKey: row.storage_key,
      pageCount: row.page_count ?? 1,
      originalFilename: row.original_filename,
      title: row.title,
    };
  });
}

export async function markVersionFailed(
  userId: string,
  versionId: string,
  errorMessage: string
): Promise<void> {
  await withTenantDb(userId, async (client) => {
    await client.query(
      `UPDATE document_versions
       SET status = 'failed', error_message = $3
       WHERE id = $1 AND user_id = $2`,
      [versionId, userId, errorMessage.slice(0, 500)]
    );
  });
}

export async function isDocumentDeleted(
  userId: string,
  documentId: string
): Promise<boolean> {
  return withTenantDb(userId, async (client) => {
    const { rows } = await client.query<{ deleted: boolean }>(
      `SELECT (deleted_at IS NOT NULL) AS deleted
       FROM documents
       WHERE id = $1 AND user_id = $2
       LIMIT 1`,
      [documentId, userId]
    );
    return rows[0]?.deleted ?? true;
  });
}

/**
 * Single ACID transaction cutover:
 * 1. Aborts if document was soft-deleted mid-ingestion.
 * 2. Refuses to activate an older version if a higher version_number is already active.
 * 3. Upserts chunks idempotently (`ON CONFLICT (version_id, chunk_index)`).
 * 4. Marks prior active versions `superseded`, sets new version `ready` + `is_active = TRUE`.
 */
export async function activateVersionWithChunks(params: {
  userId: string;
  documentId: string;
  versionId: string;
  chunks: DocumentChunk[];
  embeddings: number[][];
  injectionFlaggedByChunk: boolean[];
  summary: string | null;
  topics: string[];
  suggestedQuestions: string[];
}): Promise<{ activated: boolean; reason?: string }> {
  if (params.chunks.length !== params.embeddings.length) {
    throw new Error('Chunk and embedding counts do not match');
  }

  return withTenantDb(params.userId, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      params.userId,
    ]);
    const countRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM documents
       WHERE user_id = $1 AND deleted_at IS NULL`,
      [params.userId]
    );
    if ((countRes.rows[0]?.cnt ?? 0) >= env.MAX_DOCS_PER_USER) {
      throw AppError.tooManyRequests(
        `Document limit reached (${env.MAX_DOCS_PER_USER} documents max). Delete an existing document to upload more.`,
        'DOC_QUOTA_EXCEEDED'
      );
    }

    const docRes = await client.query<{ deleted_at: Date | null }>(
      `SELECT deleted_at
       FROM documents
       WHERE id = $1 AND user_id = $2
       FOR UPDATE`,
      [params.documentId, params.userId]
    );
    const doc = docRes.rows[0];
    if (!doc || doc.deleted_at !== null) {
      return { activated: false, reason: 'document_deleted' };
    }

    const verRes = await client.query<{ version_number: number }>(
      `SELECT version_number
       FROM document_versions
       WHERE id = $1 AND document_id = $2 AND user_id = $3`,
      [params.versionId, params.documentId, params.userId]
    );
    const targetVersion = verRes.rows[0];
    if (!targetVersion) {
      return { activated: false, reason: 'version_missing' };
    }

    const activeHigherRes = await client.query<{ version_number: number }>(
      `SELECT version_number
       FROM document_versions
       WHERE document_id = $1 AND user_id = $2
         AND is_active = TRUE AND version_number > $3
       LIMIT 1`,
      [params.documentId, params.userId, targetVersion.version_number]
    );
    if (activeHigherRes.rows[0]) {
      await client.query(
        `UPDATE document_versions
         SET status = 'superseded', is_active = FALSE
         WHERE id = $1 AND user_id = $2`,
        [params.versionId, params.userId]
      );
      return { activated: false, reason: 'superseded_by_newer_version' };
    }

    for (let i = 0; i < params.chunks.length; i += 1) {
      const chunk = params.chunks[i];
      const vec = params.embeddings[i];
      if (!chunk || !vec) continue;
      const vectorLiteral = `[${vec.join(',')}]`;

      await client.query(
        `INSERT INTO document_chunks (
           document_id, version_id, user_id, chunk_index, content_hash,
           page_number, section_path, block_type, raw_content,
           contextual_content, token_count, injection_flagged, embedding
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::vector)
         ON CONFLICT (version_id, chunk_index) DO UPDATE SET
           content_hash = EXCLUDED.content_hash,
           page_number = EXCLUDED.page_number,
           section_path = EXCLUDED.section_path,
           block_type = EXCLUDED.block_type,
           raw_content = EXCLUDED.raw_content,
           contextual_content = EXCLUDED.contextual_content,
           token_count = EXCLUDED.token_count,
           injection_flagged = EXCLUDED.injection_flagged,
           embedding = EXCLUDED.embedding`,
        [
          params.documentId,
          params.versionId,
          params.userId,
          chunk.chunkIndex,
          chunk.contentHash,
          chunk.pageNumber,
          chunk.sectionPath,
          chunk.blockType,
          chunk.rawContent,
          chunk.contextualContent,
          chunk.tokenCount,
          params.injectionFlaggedByChunk[i] ?? false,
          vectorLiteral,
        ]
      );
    }

    await client.query(
      `UPDATE document_versions
       SET status = 'superseded', is_active = FALSE
       WHERE document_id = $1 AND user_id = $2
         AND is_active = TRUE AND id <> $3`,
      [params.documentId, params.userId, params.versionId]
    );

    await client.query(
      `UPDATE document_versions
       SET status = 'ready',
           is_active = TRUE,
           error_message = NULL,
           summary = $3,
           topics = $4,
           suggested_questions = $5
       WHERE id = $1 AND user_id = $2`,
      [
        params.versionId,
        params.userId,
        params.summary,
        params.topics,
        params.suggestedQuestions,
      ]
    );

    await client.query(
      `UPDATE documents
       SET active_version_id = $3, updated_at = NOW()
       WHERE id = $1 AND user_id = $2`,
      [params.documentId, params.userId, params.versionId]
    );

    return { activated: true };
  });
}

export async function softDeleteDocumentAndMaskCitations(
  userId: string,
  documentId: string
): Promise<boolean> {
  return withTenantDb(userId, async (client) => {
    const delRes = await client.query<{ id: string }>(
      `UPDATE documents
       SET deleted_at = NOW(), active_version_id = NULL, updated_at = NOW()
       WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
       RETURNING id`,
      [documentId, userId]
    );
    if (!delRes.rows[0]) {
      return false;
    }

    await client.query(
      `UPDATE document_versions
       SET is_active = FALSE
       WHERE document_id = $1 AND user_id = $2 AND is_active = TRUE`,
      [documentId, userId]
    );

    await client.query(
      `WITH updated_msgs AS (
         UPDATE messages
         SET source_deleted = TRUE,
             content = CASE
               WHEN role = 'assistant' THEN '[Answer removed because a source document was deleted]'
               ELSE content
             END,
             citations = COALESCE(
               (
                 SELECT jsonb_agg(
                   CASE
                     WHEN elem->>'documentId' = $1::text THEN
                       jsonb_set(
                         jsonb_set(
                           jsonb_set(elem, '{sourceDeleted}', 'true'::jsonb, true),
                           '{documentTitle}', '"Deleted document"'::jsonb, true
                         ),
                         '{excerpt}', '"[Source deleted]"'::jsonb, true
                       )
                     ELSE elem
                   END
                 )
                 FROM jsonb_array_elements(citations) AS elem
               ),
               '[]'::jsonb
             )
         WHERE user_id = $2
           AND ($1::uuid = ANY(cited_document_ids) OR citations::text LIKE '%' || $1 || '%')
         RETURNING conversation_id
       )
       UPDATE conversations
       SET title = 'Chat (source deleted)', updated_at = NOW()
       WHERE user_id = $2
         AND id IN (SELECT DISTINCT conversation_id FROM updated_msgs)`,
      [documentId, userId]
    );

    return true;
  });
}

export async function purgeSoftDeletedDocument(
  userId: string,
  documentId: string
): Promise<boolean> {
  return withTenantDb(userId, async (client) => {
    const lockRes = await client.query<{ id: string }>(
      `SELECT id
       FROM documents
       WHERE id = $1 AND user_id = $2 AND deleted_at IS NOT NULL
       FOR UPDATE`,
      [documentId, userId]
    );
    if (!lockRes.rows[0]) {
      return false;
    }

    await client.query(
      `DELETE FROM document_chunks
       WHERE document_id = $1 AND user_id = $2`,
      [documentId, userId]
    );

    await client.query(
      `UPDATE documents
       SET active_version_id = NULL
       WHERE id = $1 AND user_id = $2`,
      [documentId, userId]
    );

    await client.query(
      `DELETE FROM document_versions
       WHERE document_id = $1 AND user_id = $2`,
      [documentId, userId]
    );

    const res = await client.query<{ id: string }>(
      `DELETE FROM documents
       WHERE id = $1 AND user_id = $2 AND deleted_at IS NOT NULL
       RETURNING id`,
      [documentId, userId]
    );
    return Boolean(res.rows[0]);
  });
}

/**
 * Finds soft-deleted documents older than 5 minutes so the periodic purge sweeper
 * can re-enqueue any deletions missed due to an API/worker crash.
 */
export async function findStaleSoftDeletedDocuments(
  limit = 50
): Promise<Array<{ documentId: string; userId: string }>> {
  if (!env.MIGRATION_DATABASE_URL) {
    return [];
  }
  const adminPool = new Pool({ connectionString: env.MIGRATION_DATABASE_URL });
  try {
    const { rows } = await adminPool.query<{ id: string; user_id: string }>(
      `SELECT id, user_id
       FROM documents
       WHERE deleted_at IS NOT NULL
         AND deleted_at < NOW() - INTERVAL '5 minutes'
       ORDER BY deleted_at ASC
       LIMIT $1`,
      [limit]
    );
    return rows.map((r) => ({ documentId: r.id, userId: r.user_id }));
  } finally {
    await adminPool.end();
  }
}
