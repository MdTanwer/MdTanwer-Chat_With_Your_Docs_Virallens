import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.ts';
import { AppError } from '../errors/AppError.ts';

function getUploadRoot(): string {
  return path.resolve(env.UPLOAD_DIR);
}

/**
 * Resolves a traversal-safe disk path strictly inside UPLOAD_DIR:
 * `<UPLOAD_DIR>/<userId>/<documentId>/<versionId>.pdf`.
 * `original_filename` never touches the filesystem.
 */
export function resolveSafeStoragePath(
  userId: string,
  documentId: string,
  versionId: string
): string {
  const root = getUploadRoot();
  const safeSegments = [userId, documentId, `${versionId}.pdf`].map((seg) => {
    if (!/^[a-zA-Z0-9._-]+$/.test(seg) || seg.includes('..')) {
      throw AppError.badRequest('Invalid storage identifier', undefined, 'INVALID_STORAGE_KEY');
    }
    return seg;
  });

  const resolved = path.resolve(root, ...safeSegments);
  if (!resolved.startsWith(`${root}${path.sep}`)) {
    throw AppError.forbidden('Invalid storage path', 'PATH_TRAVERSAL_BLOCKED');
  }
  return resolved;
}

export function buildStorageKey(
  userId: string,
  documentId: string,
  versionId: string
): string {
  return path.posix.join(userId, documentId, `${versionId}.pdf`);
}

export function resolveStorageKey(storageKey: string): string {
  const root = getUploadRoot();
  const normalized = path.posix.normalize(storageKey);
  if (normalized.startsWith('..') || path.isAbsolute(normalized)) {
    throw AppError.forbidden('Invalid storage key', 'PATH_TRAVERSAL_BLOCKED');
  }
  const resolved = path.resolve(root, ...normalized.split('/'));
  if (!resolved.startsWith(`${root}${path.sep}`)) {
    throw AppError.forbidden('Invalid storage path', 'PATH_TRAVERSAL_BLOCKED');
  }
  return resolved;
}

export async function writePdfToStorage(
  userId: string,
  documentId: string,
  versionId: string,
  buffer: Buffer
): Promise<string> {
  const filePath = resolveSafeStoragePath(userId, documentId, versionId);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, buffer);
  return buildStorageKey(userId, documentId, versionId);
}

export async function readPdfFromStorage(storageKey: string): Promise<Buffer> {
  const filePath = resolveStorageKey(storageKey);
  return fs.readFile(filePath);
}

export async function deleteStorageFile(storageKey: string): Promise<void> {
  const filePath = resolveStorageKey(storageKey);
  await fs.rm(filePath, { force: true });
}

export async function deleteDocumentStorageDir(
  userId: string,
  documentId: string
): Promise<void> {
  const root = getUploadRoot();
  if (!/^[a-zA-Z0-9-]+$/.test(userId) || !/^[a-zA-Z0-9-]+$/.test(documentId)) {
    return;
  }
  const dirPath = path.resolve(root, userId, documentId);
  if (!dirPath.startsWith(`${root}${path.sep}`)) {
    return;
  }
  await fs.rm(dirPath, { recursive: true, force: true });
}
