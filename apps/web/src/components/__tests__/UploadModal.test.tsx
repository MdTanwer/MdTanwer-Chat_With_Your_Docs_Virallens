import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentSummaryItem } from '@repo/shared';

const { mockUpload, mockUploadVersion } = vi.hoisted(() => ({
  mockUpload: vi.fn(),
  mockUploadVersion: vi.fn(),
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      ...actual.api,
      documents: {
        ...actual.api.documents,
        upload: mockUpload,
        uploadVersion: mockUploadVersion,
      },
    },
  };
});

import { UploadModal } from '../UploadModal';

const existingDoc: DocumentSummaryItem = {
  id: 'doc-1',
  title: 'report.pdf',
  activeVersionId: 'ver-1',
  versionNumber: 1,
  originalFilename: 'report.pdf',
  fileSizeBytes: 1024,
  pageCount: 5,
  status: 'ready',
  errorMessage: null,
  summary: null,
  topics: [],
  suggestedQuestions: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('UploadModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('rejects non-PDF files client-side', () => {
    const { container } = render(
      <UploadModal
        open={true}
        existingDocuments={[]}
        onClose={vi.fn()}
        onUploaded={vi.fn()}
      />
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const txtFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [txtFile] } });

    expect(screen.getByRole('alert').textContent).toBe(
      'Only PDF (.pdf) files are supported.'
    );
  });

  it('prompts New version vs Separate document on filename clash and uploads new version', async () => {
    const updatedDoc = { ...existingDoc, versionNumber: 2 };
    mockUploadVersion.mockResolvedValue({ document: updatedDoc });
    const onUploaded = vi.fn();
    const onClose = vi.fn();

    const { container } = render(
      <UploadModal
        open={true}
        existingDocuments={[existingDoc]}
        onClose={onClose}
        onUploaded={onUploaded}
      />
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const pdfFile = new File(['%PDF-1.4'], 'report.pdf', {
      type: 'application/pdf',
    });
    fireEvent.change(input, { target: { files: [pdfFile] } });

    expect(
      screen.getByText(/A document named .*report\.pdf.* already exists/i)
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'New version (v2)' }));

    await waitFor(() => {
      expect(mockUploadVersion).toHaveBeenCalledWith(
        'doc-1',
        pdfFile,
        expect.any(Function)
      );
      expect(onUploaded).toHaveBeenCalledWith(updatedDoc);
      expect(onClose).toHaveBeenCalled();
    });
  });
});
