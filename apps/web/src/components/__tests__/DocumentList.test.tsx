import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentSummaryItem } from '@repo/shared';

const { mockGetDocument } = vi.hoisted(() => ({
  mockGetDocument: vi.fn(),
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      ...actual.api,
      documents: {
        ...actual.api.documents,
        get: mockGetDocument,
      },
    },
  };
});

import { DocumentList } from '../DocumentList';

const readyDoc: DocumentSummaryItem = {
  id: 'doc-1',
  title: 'Q4 Financials',
  activeVersionId: 'ver-2',
  versionNumber: 2,
  originalFilename: 'q4-v2.pdf',
  fileSizeBytes: 2048,
  pageCount: 12,
  status: 'ready',
  errorMessage: null,
  summary: 'Strong Q4 revenue growth.',
  topics: ['Revenue', 'Margins'],
  suggestedQuestions: ['What was Q4 revenue?'],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
};

const failedDoc: DocumentSummaryItem = {
  id: 'doc-2',
  title: 'Scan',
  activeVersionId: null,
  versionNumber: 1,
  originalFilename: 'scan.pdf',
  fileSizeBytes: 1024,
  pageCount: 2,
  status: 'failed',
  errorMessage: 'This PDF appears to be blank or unreadable.',
  summary: null,
  topics: [],
  suggestedQuestions: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('DocumentList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders document statuses, quota count, and handles Retry on failed docs', async () => {
    const onRetry = vi.fn().mockResolvedValue(undefined);

    render(
      <DocumentList
        documents={[readyDoc, failedDoc]}
        selectedDocIds={[]}
        docsUsed={2}
        docsLimit={20}
        loading={false}
        onToggleSelect={vi.fn()}
        onOpenUpload={vi.fn()}
        onUploadVersion={vi.fn()}
        onRetry={onRetry}
        onDelete={vi.fn()}
        onSelectStarterQuestion={vi.fn()}
      />
    );

    expect(screen.getByText('2 / 20 used')).toBeTruthy();
    expect(screen.getByText('Ready')).toBeTruthy();
    expect(screen.getByText('Failed')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(onRetry).toHaveBeenCalledWith('doc-2');
    });
  });

  it('fetches and displays version history, summary, topics, and starter questions on expand', async () => {
    const onSelectStarterQuestion = vi.fn();
    mockGetDocument.mockResolvedValue({
      document: readyDoc,
      versions: [
        {
          id: 'ver-2',
          versionNumber: 2,
          originalFilename: 'q4-v2.pdf',
          fileSizeBytes: 2048,
          pageCount: 12,
          status: 'ready',
          isActive: true,
          errorMessage: null,
          createdAt: '2026-01-02T00:00:00.000Z',
        },
        {
          id: 'ver-1',
          versionNumber: 1,
          originalFilename: 'q4-v1.pdf',
          fileSizeBytes: 1800,
          pageCount: 10,
          status: 'superseded',
          isActive: false,
          errorMessage: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });

    render(
      <DocumentList
        documents={[readyDoc]}
        selectedDocIds={[]}
        docsUsed={1}
        docsLimit={20}
        loading={false}
        onToggleSelect={vi.fn()}
        onOpenUpload={vi.fn()}
        onUploadVersion={vi.fn()}
        onRetry={vi.fn()}
        onDelete={vi.fn()}
        onSelectStarterQuestion={onSelectStarterQuestion}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Details' }));

    expect(await screen.findByText('Strong Q4 revenue growth.')).toBeTruthy();
    expect(screen.getByText('Revenue')).toBeTruthy();
    expect(await screen.findByText('v2 · q4-v2.pdf')).toBeTruthy();
    expect(screen.getByText('v1 · q4-v1.pdf')).toBeTruthy();
    expect(screen.getByText('Active')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'What was Q4 revenue?' }));
    expect(onSelectStarterQuestion).toHaveBeenCalledWith(
      'What was Q4 revenue?',
      'doc-1'
    );
  });

  it('shows README 7-day backup expiry copy in delete confirmation modal and calls onDelete', async () => {
    const onDelete = vi.fn().mockResolvedValue(undefined);

    render(
      <DocumentList
        documents={[readyDoc]}
        selectedDocIds={[]}
        docsUsed={1}
        docsLimit={20}
        loading={false}
        onToggleSelect={vi.fn()}
        onOpenUpload={vi.fn()}
        onUploadVersion={vi.fn()}
        onRetry={vi.fn()}
        onDelete={onDelete}
        onSelectStarterQuestion={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(
      screen.getByText(/Automated disaster-recovery backups expire within 7 days/i)
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Delete permanently' }));
    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledWith('doc-1');
    });
  });
});
