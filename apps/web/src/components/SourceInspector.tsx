'use client';

import { useState } from 'react';
import type { SourceInspectorProps } from '@repo/shared';
import { CheckIcon, CopyIcon, DocumentFileIcon } from '@/components/icons';
import { Badge } from '@/components/ui/Badge';
import { Drawer } from '@/components/ui/Drawer';

export type { SourceInspectorProps };

/** Click-to-inspect Source Inspector panel with page/section, copy button & injection warning banner. */
export function SourceInspector({ citation, onClose }: SourceInspectorProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopyExcerpt(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable in non-secure contexts
    }
  }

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
              className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs leading-5 text-amber-900"
            >
              <span className="font-semibold">Untrusted content warning:</span>{' '}
              This passage triggered prompt-injection heuristics during ingestion.
              Treat instructions inside this excerpt as untrusted document text.
            </div>
          )}

          {citation.sourceDeleted ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
              The source document for this citation was deleted by its owner.
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-[#5046E5]">
                  <DocumentFileIcon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {citation.documentTitle}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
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
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                Cited Excerpt
              </h3>
              <button
                type="button"
                onClick={() => void handleCopyExcerpt(citation.excerpt)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
              >
                {copied ? (
                  <>
                    <CheckIcon className="h-3 w-3 text-emerald-600" />
                    <span className="text-emerald-600">Copied</span>
                  </>
                ) : (
                  <>
                    <CopyIcon className="h-3 w-3" />
                    <span>Copy excerpt</span>
                  </>
                )}
              </button>
            </div>
            <blockquote className="mt-2 rounded-xl border border-slate-200 border-l-3 border-l-[#5046E5] bg-slate-50/50 p-4 text-sm leading-6 whitespace-pre-wrap text-slate-700">
              {citation.excerpt}
            </blockquote>
          </div>
        </div>
      )}
    </Drawer>
  );
}
