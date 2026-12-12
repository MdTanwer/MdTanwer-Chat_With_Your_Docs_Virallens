'use client';

import { useState } from 'react';
import type {
  CachedDocumentVersions,
  DocumentListProps,
  DocumentStatus,
  DocumentSummaryItem,
} from '@repo/shared';
import { api } from '@/lib/api';
import { Badge, type BadgeProps } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';

export type { DocumentListProps };

const STATUS_BADGE: Record<
  DocumentStatus,
  { label: string; tone: NonNullable<BadgeProps['tone']> }
> = {
  uploading: { label: 'Uploading', tone: 'neutral' },
  processing: { label: 'Processing', tone: 'warning' },
  ready: { label: 'Ready', tone: 'success' },
  superseded: { label: 'Superseded', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'danger' },
};

/** Document list sidebar with status, summary, topics, version history, version upload & delete confirmation. */
export function DocumentList({
  documents,
  selectedDocIds,
  docsUsed,
  docsLimit,
  loading,
  onToggleSelect,
  onSetSelectedDocIds,
  onOpenUpload,
  onUploadVersion,
  onRetry,
  onDelete,
  onSelectStarterQuestion,
}: DocumentListProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [versionsByDocId, setVersionsByDocId] = useState<
    Record<string, CachedDocumentVersions>
  >({});
  const [loadingVersionsId, setLoadingVersionsId] = useState<string | null>(
    null
  );
  const [confirmDeleteDoc, setConfirmDeleteDoc] =
    useState<DocumentSummaryItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const atDocQuota = docsUsed >= docsLimit;
  const readyDocIds = documents
    .filter((d) => d.status === 'ready')
    .map((d) => d.id);

  async function handleToggleExpand(doc: DocumentSummaryItem) {
    if (expandedId === doc.id) {
      setExpandedId(null);
      return;
    }

    setExpandedId(doc.id);
    const cached = versionsByDocId[doc.id];
    if (cached && cached.latestVersionNumber === doc.versionNumber) {
      return;
    }

    setLoadingVersionsId(doc.id);
    try {
      const detail = await api.documents.get(doc.id);
      setVersionsByDocId((prev) => ({
        ...prev,
        [doc.id]: {
          latestVersionNumber: doc.versionNumber,
          versions: detail.versions,
        },
      }));
    } catch {
      // Version history is non-critical; summary/actions remain usable
    } finally {
      setLoadingVersionsId((curr) => (curr === doc.id ? null : curr));
    }
  }

  async function handleConfirmDelete() {
    if (!confirmDeleteDoc) return;
    setDeleting(true);
    try {
      await onDelete(confirmDeleteDoc.id);
      setConfirmDeleteDoc(null);
    } catch {
      // Error surfaced by parent workspace banner
    } finally {
      setDeleting(false);
    }
  }

  async function handleRetry(docId: string) {
    setRetryingId(docId);
    try {
      await onRetry(docId);
    } catch {
      // Error surfaced by parent workspace banner
    } finally {
      setRetryingId(null);
    }
  }

  return (
    <>
      <aside className="flex h-full w-full flex-col border-b border-slate-200 bg-white lg:w-80 lg:shrink-0 lg:border-r lg:border-b-0">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Documents</h2>
            <p className="text-xs text-slate-500">
              {docsUsed} / {docsLimit} used
            </p>
          </div>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={atDocQuota}
            onClick={onOpenUpload}
          >
            + Upload PDF
          </Button>
        </div>

        {readyDocIds.length > 1 && onSetSelectedDocIds && (
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-4 py-2 text-[11px] text-slate-500">
            <span>
              {selectedDocIds.length > 0
                ? `${selectedDocIds.length} selected`
                : 'All ready docs in scope'}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => onSetSelectedDocIds(readyDocIds)}
                className="font-medium text-[#5046E5] hover:underline"
              >
                Select all
              </button>
              {selectedDocIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => onSetSelectedDocIds([])}
                  className="font-medium text-slate-600 hover:underline"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        )}

        <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
          {loading ? (
            <p className="px-2 py-4 text-xs text-slate-500">Loading documents…</p>
          ) : documents.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-center">
              <p className="text-xs font-medium text-slate-700">
                No PDFs uploaded yet
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Upload a PDF to start asking verified questions.
              </p>
            </div>
          ) : (
            documents.map((doc) => {
              const badge = STATUS_BADGE[doc.status];
              const isSelected = selectedDocIds.includes(doc.id);
              const isExpanded = expandedId === doc.id;
              const versions = versionsByDocId[doc.id]?.versions ?? [];

              return (
                <div
                  key={doc.id}
                  className={`rounded-xl border p-3 transition ${
                    isSelected
                      ? 'border-[#5046E5] bg-indigo-50/30'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      disabled={doc.status !== 'ready'}
                      onChange={() => onToggleSelect(doc.id)}
                      aria-label={`Include ${doc.title} in chat`}
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-[#5046E5] focus:ring-[#5046E5] disabled:opacity-40"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => void handleToggleExpand(doc)}
                          className="truncate text-left text-xs font-semibold text-slate-900 hover:text-[#5046E5]"
                          title={doc.title}
                        >
                          {doc.title}
                        </button>
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <span>v{doc.versionNumber}</span>
                        {doc.pageCount !== null && (
                          <span>{doc.pageCount} pages</span>
                        )}
                      </div>

                      {doc.status === 'failed' && doc.errorMessage && (
                        <p className="mt-1.5 text-[11px] text-rose-600">
                          {doc.errorMessage}
                        </p>
                      )}

                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {doc.status === 'failed' && (
                          <button
                            type="button"
                            disabled={retryingId === doc.id}
                            onClick={() => void handleRetry(doc.id)}
                            className="text-[11px] font-medium text-[#5046E5] hover:underline disabled:opacity-50"
                          >
                            {retryingId === doc.id ? 'Retrying…' : 'Retry'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleToggleExpand(doc)}
                          className="text-[11px] font-medium text-slate-600 hover:text-slate-900"
                        >
                          {isExpanded ? 'Hide details' : 'Details'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onUploadVersion(doc)}
                          className="text-[11px] font-medium text-slate-600 hover:text-slate-900"
                        >
                          New version
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteDoc(doc)}
                          className="text-[11px] font-medium text-rose-600 hover:text-rose-700"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-3 space-y-2.5 border-t border-slate-100 pt-2.5">
                      {doc.status === 'ready' && doc.summary && (
                        <p className="text-xs leading-5 text-slate-600">
                          {doc.summary}
                        </p>
                      )}
                      {doc.status === 'ready' && doc.topics.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {doc.topics.map((topic) => (
                            <Badge key={topic} tone="neutral">
                              {topic}
                            </Badge>
                          ))}
                        </div>
                      )}
                      {doc.status === 'ready' &&
                        doc.suggestedQuestions.length > 0 && (
                          <div className="space-y-1">
                            <p className="text-[11px] font-semibold text-slate-500">
                              Starter questions
                            </p>
                            {doc.suggestedQuestions.map((q) => (
                              <button
                                key={q}
                                type="button"
                                onClick={() => onSelectStarterQuestion(q, doc.id)}
                                className="block w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-left text-[11px] text-slate-700 transition hover:border-indigo-200 hover:bg-indigo-50/50"
                              >
                                {q}
                              </button>
                            ))}
                          </div>
                        )}

                      <div className="space-y-1">
                        <p className="text-[11px] font-semibold text-slate-500">
                          Version history
                        </p>
                        {loadingVersionsId === doc.id ? (
                          <p className="text-[11px] text-slate-400">
                            Loading versions…
                          </p>
                        ) : versions.length === 0 ? (
                          <p className="text-[11px] text-slate-400">
                            v{doc.versionNumber} · {doc.originalFilename}
                          </p>
                        ) : (
                          <ul className="space-y-1">
                            {versions.map((ver) => {
                              const verBadge = STATUS_BADGE[ver.status];
                              return (
                                <li
                                  key={ver.id}
                                  className="flex items-center justify-between gap-2 rounded-md bg-slate-50 px-2 py-1 text-[11px]"
                                >
                                  <span className="truncate text-slate-700">
                                    v{ver.versionNumber} · {ver.originalFilename}
                                  </span>
                                  <div className="flex shrink-0 items-center gap-1">
                                    {ver.isActive && (
                                      <Badge tone="indigo">Active</Badge>
                                    )}
                                    <Badge tone={verBadge.tone}>
                                      {verBadge.label}
                                    </Badge>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      <Modal
        open={confirmDeleteDoc !== null}
        title="Delete document"
        onClose={deleting ? () => {} : () => setConfirmDeleteDoc(null)}
      >
        <p className="text-sm leading-6 text-slate-600">
          This document will be removed immediately from your workspace, search,
          and chat history, and permanently purged from active storage. Automated
          disaster-recovery backups expire within 7 days.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={deleting}
            onClick={() => setConfirmDeleteDoc(null)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            loading={deleting}
            onClick={() => void handleConfirmDelete()}
          >
            Delete permanently
          </Button>
        </div>
      </Modal>
    </>
  );
}
