import crypto from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../../config/env.ts';
import { runMigrations } from '../../db/migrate.ts';
import { closePools } from '../../db/pool.ts';
import {
  activateVersionWithChunks,
  createDocumentWithVersion,
  createNewDocumentVersion,
  getDocumentWithVersions,
} from '../../repositories/document.ts';
import { insertUser } from '../../repositories/user.ts';

describe('Document versioning & atomic cutover integration', () => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const email = `versioning-${suffix}@example.com`;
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

  it('refuses to activate an older version when a higher version_number is already active', async () => {
    const v1 = await createDocumentWithVersion({
      userId,
      title: 'Policy',
      originalFilename: 'policy.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 100,
      contentHash: 'hash-v1',
      storageKey: `${userId}/doc/v1.pdf`,
      embeddingModel: env.EMBEDDING_MODEL,
      pageCount: 1,
    });

    const v2 = await createNewDocumentVersion({
      userId,
      documentId: v1.document.id,
      originalFilename: 'policy.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 120,
      contentHash: 'hash-v2',
      storageKey: `${userId}/doc/v2.pdf`,
      embeddingModel: env.EMBEDDING_MODEL,
      pageCount: 1,
    });

    const chunk = {
      chunkIndex: 0,
      pageNumber: 1,
      sectionPath: 'Root',
      blockType: 'text' as const,
      rawContent: 'Version 2 policy text.',
      contextualContent: '[Document: Policy | Section: Root | Page: 1]\nVersion 2 policy text.',
      tokenCount: 5,
      contentHash: crypto.createHash('sha256').update('v2').digest('hex'),
    };
    const vec = new Array(env.EMBEDDING_DIMENSIONS).fill(0.01);

    const cutoverV2 = await activateVersionWithChunks({
      userId,
      documentId: v1.document.id,
      versionId: v2.versionId,
      chunks: [chunk],
      embeddings: [vec],
      injectionFlaggedByChunk: [false],
      summary: 'V2 summary',
      topics: ['Policy'],
      suggestedQuestions: ['What changed in v2?'],
    });
    expect(cutoverV2).toEqual({ activated: true });

    // Out-of-order late finish of v1 must be refused and marked superseded
    const cutoverV1 = await activateVersionWithChunks({
      userId,
      documentId: v1.document.id,
      versionId: v1.versionId,
      chunks: [{ ...chunk, rawContent: 'Stale v1 text.' }],
      embeddings: [vec],
      injectionFlaggedByChunk: [false],
      summary: 'V1 summary',
      topics: [],
      suggestedQuestions: [],
    });
    expect(cutoverV1).toEqual({
      activated: false,
      reason: 'superseded_by_newer_version',
    });

    const detail = await getDocumentWithVersions(userId, v1.document.id);
    expect(detail?.document.activeVersionId).toBe(v2.versionId);
    expect(detail?.document.versionNumber).toBe(2);
    expect(detail?.versions.find((v) => v.id === v1.versionId)?.status).toBe(
      'superseded'
    );
  });
});
