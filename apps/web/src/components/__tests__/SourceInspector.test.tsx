import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CitationItem } from '@repo/shared';
import { SourceInspector } from '../SourceInspector';

const baseCitation: CitationItem = {
  index: 1,
  documentId: 'doc-1',
  documentTitle: 'Annual Report.pdf',
  versionId: 'ver-1',
  pageNumber: 7,
  sectionPath: 'Financials > Q4',
  excerpt: 'Revenue rose to $42M in Q4.',
  injectionFlagged: false,
  sourceDeleted: false,
};

describe('SourceInspector', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders document title, page badge, section path, and excerpt', () => {
    const onClose = vi.fn();
    render(<SourceInspector citation={baseCitation} onClose={onClose} />);

    expect(screen.getByText('Source [1]')).toBeTruthy();
    expect(screen.getByText('Annual Report.pdf')).toBeTruthy();
    expect(screen.getByText('Page 7')).toBeTruthy();
    expect(screen.getByText('Financials > Q4')).toBeTruthy();
    expect(screen.getByText('Revenue rose to $42M in Q4.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Close drawer' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders untrusted content warning when injectionFlagged is true', () => {
    render(
      <SourceInspector
        citation={{ ...baseCitation, injectionFlagged: true }}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByRole('alert').textContent).toContain(
      'Untrusted content warning'
    );
  });

  it('renders deleted source notice when sourceDeleted is true', () => {
    render(
      <SourceInspector
        citation={{
          ...baseCitation,
          sourceDeleted: true,
          documentTitle: 'Deleted document',
          excerpt: '[Source deleted]',
        }}
        onClose={vi.fn()}
      />
    );

    expect(
      screen.getByText('The source document for this citation was deleted by its owner.')
    ).toBeTruthy();
    expect(screen.getByText('[Source deleted]')).toBeTruthy();
  });
});
