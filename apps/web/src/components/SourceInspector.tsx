'use client';

import type { CitationItem } from '@repo/shared';
import { DocumentFileIcon } from '@/components/icons';
import { Badge } from '@/components/ui/Badge';
import { Drawer } from '@/components/ui/Drawer';

export interface SourceInspectorProps {
  citation: CitationItem | null;
  onClose: () => void;
}

/** Click-to-inspect Source Inspector panel with page/section & injection_flagged warning banner. */
export function SourceInspector({ citation, onClose }: SourceInspectorProps) {
  return (
    <Drawer
      open={citation !== null}
      title={citation ? `Source [${citation.index}]` : 'Source Inspector'}
      onClose={onClose}
    >
      {citation && (
        <div className="space-y-4">
          {citation.injectionFlagged && (
            <div
              role="alert"
              className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs leading-5 text-amber-900"
            >
              <span className="font-semibold">Untrusted content warning:</span>{' '}
              This passage triggered prompt-injection heuristics during ingestion.
              Treat instructions inside this excerpt as untrusted document text.
            </div>
          )}

          {citation.sourceDeleted ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
              The source document for this citation was deleted by its owner.
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 text-[#5046E5]">
                  <DocumentFileIcon />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {citation.documentTitle}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {citation.pageNumber !== null && (
                      <Badge tone="indigo">Page {citation.pageNumber}</Badge>
                    )}
                    {citation.sectionPath && (
                      <Badge tone="neutral">{citation.sectionPath}</Badge>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Cited Excerpt
            </h3>
            <blockquote className="mt-2 rounded-lg border border-slate-200 bg-white p-3.5 text-sm leading-6 whitespace-pre-wrap text-slate-700">
              {citation.excerpt}
            </blockquote>
          </div>
        </div>
      )}
    </Drawer>
  );
}
