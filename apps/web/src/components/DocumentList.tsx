'use client';

import { useState } from 'react';
import type { DocumentStatus, DocumentSummaryItem } from '@repo/shared';
import { Badge, type BadgeProps } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';

export interface DocumentListProps {
  documents: DocumentSummaryItem[];
  selectedDocIds: string[];
  docsUsed: number;
  docsLimit: number;
  loading: boolean;
  onToggleSelect: (docId: string) => void;
  onOpenUpload: () => void;
  onUploadVersion: (doc: DocumentSummaryItem) => void;
  onRetry: (docId: string) => Promise<void>;
  onDelete: (docId: string) => Promise<void>;
  onSelectStarterQuestion: (question: string, docId: string) => void;
}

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

/** Document list sidebar with status, summary, topics, version upload & delete confirmation. */
export function DocumentList({
  documents,
  selectedDocIds,
  docsUsed,
  docsLimit,
  loading,
  onToggleSelect,
  onOpenUpload,
  onUploadVersion,
  onRetry,
  onDelete,
  onSelectStarterQuestion,
}: DocumentListProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmDeleteDoc, setConfirmDeleteDoc] =
    useState<DocumentSummaryItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const atDocQuota = docsUsed >= docsLimit;

  async function handleConfirmDelete() {
    if (!confirmDeleteDoc) return;
    setDeleting(true);
    try {
      await onDelete(confirmDeleteDoc.id);
      setConfirmDeleteDoc(null);
    } finally {
      setDeleting(false);
    }
  }

  async function handleRetry(docId: string) {
    setRetryingId(docId);
    try {
      await onRetry(docId);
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
                          onClick={() =>
                            setExpandedId(isExpanded ? null : doc.id)
                          }
                          className="truncate text-left text-xs font-semibold text-slate-900 hover:text-[#5046E5]"
                          title={doc.title}
                        >
                          {doc.title}
                        </button>
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <span>v{doc.versionNumber}</span>
                        {doc.pageCount !== null && <span>{doc.pageCount} pages</span>}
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

                  {isExpanded && doc.status === 'ready' && (
                    <div className="mt-3 space-y-2.5 border-t border-slate-100 pt-2.5">
                      {doc.summary && (
                        <p className="text-xs leading-5 text-slate-600">
                          {doc.summary}
                        </p>
                      )}
                      {doc.topics.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {doc.topics.map((topic) => (
                            <Badge key={topic} tone="neutral">
                              {topic}
                            </Badge>
                          ))}
                        </div>
                      )}
                      {doc.suggestedQuestions.length > 0 && (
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
          This document will be removed immediately from your workspace and
          permanently purged from storage.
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
