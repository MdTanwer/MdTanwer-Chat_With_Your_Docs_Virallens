'use client';

import { useState } from 'react';
import type {
  DocumentListProps,
  DocumentStatus,
  DocumentSummaryItem,
} from '@repo/shared';
import {
  DocumentFileIcon,
  RefreshIcon,
  TrashIcon,
  UploadCloudIcon,
} from '@/components/icons';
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

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Document list sidebar with quota bar, live status pills, scope selection & delete confirmation. */
export function DocumentList({
  documents,
  selectedDocIds,
  docsUsed,
  docsLimit,
  loading,
  onToggleSelect,
  onSetSelectedDocIds,
  onOpenUpload,
  onRetry,
  onDelete,
}: DocumentListProps) {
  const [confirmDeleteDoc, setConfirmDeleteDoc] =
    useState<DocumentSummaryItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const atDocQuota = docsUsed >= docsLimit;
  const quotaPct = Math.min(100, Math.round((docsUsed / Math.max(1, docsLimit)) * 100));
  const quotaBarColor =
    quotaPct >= 100
      ? 'bg-rose-500'
      : quotaPct >= 80
        ? 'bg-amber-500'
        : 'bg-[#5046E5]';
  const readyDocIds = documents
    .filter((d) => d.status === 'ready')
    .map((d) => d.id);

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
      <aside className="flex max-h-72 w-full flex-col border-b border-slate-200/80 bg-white lg:h-full lg:max-h-none lg:w-80 lg:shrink-0 lg:border-r lg:border-b-0">
        <div className="border-b border-slate-200/80 px-4 py-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-slate-900">
                Documents
              </h2>
              <p className="text-[11px] text-slate-500 tabular-nums">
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
          <div
            aria-hidden="true"
            className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
          >
            <div
              className={`h-full rounded-full transition-all duration-300 ${quotaBarColor}`}
              style={{ width: `${quotaPct}%` }}
            />
          </div>
        </div>

        {readyDocIds.length > 1 && onSetSelectedDocIds && (
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-4 py-2 text-[11px] text-slate-500">
            <span className="font-medium text-slate-600">
              {selectedDocIds.length > 0
                ? `${selectedDocIds.length} selected`
                : 'Searching all documents'}
            </span>
            <div className="flex gap-2.5">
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
            <div className="space-y-2.5" aria-label="Loading documents">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="animate-pulse rounded-xl border border-slate-200/80 bg-slate-50/50 p-3"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="h-7 w-7 shrink-0 rounded-lg bg-slate-200" />
                    <div className="flex-1 space-y-1.5">
                      <div className="h-3 w-3/4 rounded bg-slate-200" />
                      <div className="h-2.5 w-1/2 rounded bg-slate-200/80" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : documents.length === 0 ? (
            <div className="flex flex-col items-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center">
              <div className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-full bg-indigo-50 text-[#5046E5]">
                <UploadCloudIcon className="h-4 w-4" />
              </div>
              <p className="text-xs font-semibold text-slate-800">
                No PDFs uploaded yet
              </p>
              <p className="mt-1 text-[11px] leading-4 text-slate-500">
                Upload a PDF to start asking verified questions.
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={atDocQuota}
                onClick={onOpenUpload}
                className="mt-3"
              >
                Upload your first PDF
              </Button>
            </div>
          ) : (
            documents.map((doc) => {
              const badge = STATUS_BADGE[doc.status];
              const isSelected = selectedDocIds.includes(doc.id);
              const isPending =
                doc.status === 'processing' || doc.status === 'uploading';
              const isFailed = doc.status === 'failed';

              return (
                <div
                  key={doc.id}
                  className={`rounded-xl border p-3 transition ${
                    isSelected
                      ? 'border-[#5046E5] bg-indigo-50/35 shadow-xs'
                      : 'border-slate-200/90 bg-white hover:border-slate-300 hover:shadow-xs'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      disabled={doc.status !== 'ready'}
                      onChange={() => onToggleSelect(doc.id)}
                      aria-label={`Include ${doc.title} in chat`}
                      className="mt-1.5 h-4 w-4 rounded border-slate-300 text-[#5046E5] focus:ring-[#5046E5] disabled:opacity-40"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                              isFailed
                                ? 'bg-rose-50 text-rose-600'
                                : 'bg-indigo-50 text-[#5046E5]'
                            }`}
                          >
                            <DocumentFileIcon className="h-3.5 w-3.5" />
                          </span>
                          <p
                            className="truncate text-left text-xs font-semibold text-slate-900"
                            title={doc.title}
                          >
                            {doc.title}
                          </p>
                        </div>
                        <Badge tone={badge.tone} dot pulse={isPending}>
                          {badge.label}
                        </Badge>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-9 text-[11px] text-slate-500 tabular-nums">
                        <span>v{doc.versionNumber}</span>
                        {doc.pageCount !== null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              {doc.pageCount}{' '}
                              {doc.pageCount === 1 ? 'page' : 'pages'}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{formatFileSize(doc.fileSizeBytes)}</span>
                      </div>

                      {isPending && (() => {
                        const progressPct = Math.max(
                          0,
                          Math.min(100, doc.processingProgress ?? 5)
                        );
                        const stageLabel =
                          doc.processingStage ??
                          (doc.status === 'uploading'
                            ? 'Uploading PDF'
                            : 'Processing PDF');
                        return (
                          <div className="mt-2.5 pl-9">
                            <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                              <span className="truncate font-medium text-slate-600">
                                {stageLabel}
                              </span>
                              <span className="shrink-0 font-semibold text-[#5046E5] tabular-nums">
                                {progressPct}%
                              </span>
                            </div>
                            <div
                              role="progressbar"
                              aria-valuenow={progressPct}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-label={`${doc.title} processing progress`}
                              className="h-1.5 w-full overflow-hidden rounded-full bg-indigo-100"
                            >
                              <div
                                className="h-full rounded-full bg-[#5046E5] transition-all duration-300"
                                style={{ width: `${Math.max(4, progressPct)}%` }}
                              />
                            </div>
                          </div>
                        );
                      })()}

                      {isFailed && doc.errorMessage && (
                        <p className="mt-2 rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11px] leading-4 text-rose-700">
                          {doc.errorMessage}
                        </p>
                      )}

                      <div className="mt-2.5 flex flex-wrap items-center gap-2 pl-9">
                        {isFailed && (
                          <button
                            type="button"
                            disabled={retryingId === doc.id}
                            onClick={() => void handleRetry(doc.id)}
                            className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-[#5046E5] transition hover:bg-indigo-100 disabled:opacity-50"
                          >
                            <RefreshIcon className="h-3 w-3" />
                            <span>
                              {retryingId === doc.id ? 'Retrying…' : 'Retry'}
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteDoc(doc)}
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-rose-600 transition hover:bg-rose-50 hover:text-rose-700"
                        >
                          <TrashIcon className="h-3 w-3" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>
                  </div>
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
