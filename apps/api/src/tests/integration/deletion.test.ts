import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../../config/env.ts';
import { runMigrations } from '../../db/migrate.ts';
import { closePools } from '../../db/pool.ts';
import { withTenantDb } from '../../db/tenant.ts';
import {
  createDocumentWithVersion,
  listActiveDocuments,
  purgeSoftDeletedDocument,
  softDeleteDocumentAndMaskCitations,
} from '../../repositories/document.ts';
import { insertUser } from '../../repositories/user.ts';

describe('Two-stage document deletion & citation masking integration', () => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const email = `deletion-${suffix}@example.com`;
  let userId = '';

  beforeAll(async () => {
    await runMigrations();
    const adminPool = new Pool({
      connectionString: env.MIGRATION_DATABASE_URL ?? env.DATABASE_URL,
    });
    try {
      const client = await adminPool.connect();
      try {
        const user = await insertUser(email, '$argon2id$dummy', client);
        if (!user) throw new Error('Failed to insert test user');
        userId = user.id;
      } finally {
        client.release();
      }
    } finally {
      await adminPool.end();
    }
  });

  afterAll(async () => {
    if (userId) {
      const adminPool = new Pool({
        connectionString: env.MIGRATION_DATABASE_URL ?? env.DATABASE_URL,
      });
      try {
        await adminPool.query('DELETE FROM users WHERE id = $1', [userId]);
      } finally {
        await adminPool.end();
      }
    }
    await closePools();
  });

  it('soft-deletes immediately, masks message citations, and purges DB rows', async () => {
    const created = await createDocumentWithVersion({
      userId,
      title: 'Confidential',
      originalFilename: 'confidential.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 100,
      contentHash: 'hash-del',
      storageKey: `${userId}/doc/v1.pdf`,
      embeddingModel: env.EMBEDDING_MODEL,
      pageCount: 1,
    });
    const docId = created.document.id;

    // Seed a conversation + assistant message citing this document
    const msgId = await withTenantDb(userId, async (client) => {
      const convRes = await client.query<{ id: string }>(
        `INSERT INTO conversations (user_id, title) VALUES ($1, 'Test Chat') RETURNING id`,
        [userId]
      );
      const convId = convRes.rows[0]!.id;
      const citations = JSON.stringify([
        {
          index: 1,
          documentId: docId,
          documentTitle: 'Confidential',
          versionId: created.versionId,
          pageNumber: 1,
          sectionPath: 'Root',
          excerpt: 'Secret financial figure $99M',
          injectionFlagged: false,
          sourceDeleted: false,
        },
      ]);
      const msgRes = await client.query<{ id: string }>(
        `INSERT INTO messages (conversation_id, user_id, role, content, cited_document_ids, citations)
         VALUES ($1, $2, 'assistant', 'Revenue was $99M [1].', $3::uuid[], $4::jsonb)
         RETURNING id`,
        [convId, userId, [docId], citations]
      );
      return msgRes.rows[0]!.id;
    });

    const deleted = await softDeleteDocumentAndMaskCitations(userId, docId);
    expect(deleted).toBe(true);

    // Document vanishes from active listing immediately
    const activeDocs = await listActiveDocuments(userId);
    expect(activeDocs.some((d) => d.id === docId)).toBe(false);

    // Cited excerpt, message content, version is_active, and conversation title are scrubbed
    const maskedState = await withTenantDb(userId, async (client) => {
      const msgRes = await client.query<{
        content: string;
        source_deleted: boolean;
        citations: Array<{
          documentTitle: string;
          excerpt: string;
          sourceDeleted: boolean;
        }>;
      }>('SELECT content, source_deleted, citations FROM messages WHERE id = $1', [
        msgId,
      ]);

      const verRes = await client.query<{ is_active: boolean }>(
        'SELECT is_active FROM document_versions WHERE id = $1',
        [created.versionId]
      );

      const convRes = await client.query<{ title: string }>(
        'SELECT title FROM conversations WHERE id = (SELECT conversation_id FROM messages WHERE id = $1)',
        [msgId]
      );

      return {
        msg: msgRes.rows[0],
        ver: verRes.rows[0],
        conv: convRes.rows[0],
      };
    });

    expect(maskedState.msg?.source_deleted).toBe(true);
    expect(maskedState.msg?.content).toBe(
      '[Answer removed because a source document was deleted]'
    );
    expect(maskedState.msg?.citations[0]?.documentTitle).toBe('Deleted document');
    expect(maskedState.msg?.citations[0]?.excerpt).toBe('[Source deleted]');
    expect(maskedState.msg?.citations[0]?.sourceDeleted).toBe(true);
    expect(maskedState.ver?.is_active).toBe(false);
    expect(maskedState.conv?.title).toBe('Chat (source deleted)');

    // Stage 2 purge removes document + versions + chunks rows
    const purged = await purgeSoftDeletedDocument(userId, docId);
    expect(purged).toBe(true);
  });
});
