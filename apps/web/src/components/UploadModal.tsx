'use client';

import { useEffect, useRef, useState, type DragEvent } from 'react';
import type { DocumentSummaryItem } from '@repo/shared';
import { ApiClientError, api } from '@/lib/api';
import { DocumentFileIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;

export interface UploadModalProps {
  open: boolean;
  existingDocuments: DocumentSummaryItem[];
  targetDocument?: DocumentSummaryItem | null;
  onClose: () => void;
  onUploaded: (document: DocumentSummaryItem) => void;
}

/** PDF upload modal with 20 MB / PDF validation and filename-clash versioning prompt. */
export function UploadModal({
  open,
  existingDocuments,
  targetDocument = null,
  onClose,
  onUploaded,
}: UploadModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [clashDocument, setClashDocument] = useState<DocumentSummaryItem | null>(
    null
  );
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setSelectedFile(null);
      setClashDocument(null);
      setDragActive(false);
      setUploading(false);
      setProgress(0);
      setError(null);
    }
  }, [open]);

  function validateFile(file: File): string | null {
    const isPdfMime = file.type === 'application/pdf';
    const isPdfExt = file.name.toLowerCase().endsWith('.pdf');
    if (!isPdfMime && !isPdfExt) {
      return 'Only PDF (.pdf) files are supported.';
    }
    if (file.size === 0) {
      return 'The selected PDF file is empty.';
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      return 'File exceeds the 20 MB maximum size limit.';
    }
    return null;
  }

  function handleSelectFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    const validationError = validateFile(file);
    if (validationError) {
      setSelectedFile(null);
      setClashDocument(null);
      setError(validationError);
      return;
    }

    setSelectedFile(file);

    if (!targetDocument) {
      const normalizedName = file.name.trim().toLowerCase();
      const match =
        existingDocuments.find(
          (doc) => doc.originalFilename.trim().toLowerCase() === normalizedName
        ) ?? null;
      setClashDocument(match);
    } else {
      setClashDocument(null);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    handleSelectFile(event.dataTransfer.files[0]);
  }

  async function executeUpload(versionOfDocId: string | null) {
    if (!selectedFile) return;
    setUploading(true);
    setProgress(0);
    setError(null);

    try {
      const result = versionOfDocId
        ? await api.documents.uploadVersion(versionOfDocId, selectedFile, setProgress)
        : await api.documents.upload(selectedFile, setProgress);
      onUploaded(result.document);
      onClose();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Upload failed. Please check your connection and try again.');
      }
    } finally {
      setUploading(false);
    }
  }

  const title = targetDocument
    ? `Upload new version — ${targetDocument.title}`
    : 'Upload PDF document';

  return (
    <Modal open={open} title={title} onClose={uploading ? () => {} : onClose}>
      <div className="space-y-4">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition ${
            dragActive
              ? 'border-[#5046E5] bg-indigo-50/60'
              : 'border-slate-200 bg-slate-50/70 hover:border-slate-300'
          }`}
        >
          <div className="mb-3 rounded-full bg-indigo-50 p-3 text-[#5046E5]">
            <DocumentFileIcon />
          </div>
          <p className="text-sm font-medium text-slate-900">
            Drag & drop a PDF here, or{' '}
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={uploading}
              className="text-[#5046E5] underline-offset-2 hover:underline disabled:opacity-50"
            >
              browse files
            </button>
          </p>
          <p className="mt-1 text-xs text-slate-500">
            PDF only · Max 20 MB · Max 100 pages
          </p>
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => handleSelectFile(e.target.files?.[0])}
          />
        </div>

        {selectedFile && (
          <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs">
            <span className="truncate font-medium text-slate-800">
              {selectedFile.name}
            </span>
            <span className="ml-3 shrink-0 text-slate-500">
              {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
            </span>
          </div>
        )}

        {uploading && (
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-slate-600">
              <span>Uploading PDF…</span>
              <span>{progress}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full bg-[#5046E5] transition-all duration-150"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
          >
            {error}
          </div>
        )}

        {clashDocument && !targetDocument ? (
          <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
            <p className="text-xs font-semibold text-amber-900">
              A document named &ldquo;{clashDocument.originalFilename}&rdquo; already
              exists (v{clashDocument.versionNumber}).
            </p>
            <p className="text-xs text-amber-800">
              Upload as a new version (replaces active search once ready) or keep it as
              a separate document?
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={uploading}
                onClick={() => void executeUpload(null)}
              >
                Separate document
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={uploading}
                onClick={() => void executeUpload(clashDocument.id)}
              >
                New version (v{clashDocument.versionNumber + 1})
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={uploading}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!selectedFile}
              loading={uploading}
              onClick={() => void executeUpload(targetDocument?.id ?? null)}
            >
              {targetDocument ? 'Upload version' : 'Upload PDF'}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
