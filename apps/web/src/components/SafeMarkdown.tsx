'use client';

import { Fragment, type ReactNode } from 'react';

export interface SafeMarkdownProps {
  content: string;
  onSelectCitation?: (citationIndex: number) => void;
}

const UNSAFE_HTML_BLOCK_REGEX =
  /<(script|style)[^>]*>[\s\S]*?<\/\1>/gi;
const UNSAFE_HTML_TAG_REGEX =
  /<\/?(?:img|iframe|script|style|object|embed|svg|link|meta|form)[^>]*>/gi;

function sanitizeText(raw: string): string {
  return raw
    .replace(UNSAFE_HTML_BLOCK_REGEX, '')
    .replace(UNSAFE_HTML_TAG_REGEX, '');
}

function isSafeUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl, 'https://example.invalid');
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Renders inline formatting (**bold**, *italic*, `code`, [label](https://...), and [n] citations)
 * while stripping raw HTML tags and blocking javascript:/data: URLs.
 */
function renderInline(
  text: string,
  onSelectCitation?: (citationIndex: number) => void
): ReactNode[] {
  const cleaned = sanitizeText(text);
  const pattern =
    /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[([^\]]+)\]\(([^)]+)\)|\[(\d+)\])/g;

  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyCounter = 0;

  while ((match = pattern.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(cleaned.slice(lastIndex, match.index));
    }

    const token = match[0];
    const key = `inline-${keyCounter++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.85em] text-slate-800"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else if (match[2] && match[3]) {
      const label = match[2];
      const href = match[3].trim();
      if (isSafeUrl(href)) {
        nodes.push(
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[#5046E5] underline decoration-[#5046E5]/40 underline-offset-2 hover:text-[#4338CA]"
          >
            {label}
          </a>
        );
      } else {
        nodes.push(label);
      }
    } else if (match[4]) {
      const num = Number.parseInt(match[4], 10);
      nodes.push(
        <button
          key={key}
          type="button"
          onClick={() => onSelectCitation?.(num)}
          className="mx-0.5 inline-flex items-center rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700 ring-1 ring-indigo-200 transition hover:bg-indigo-100"
          title={`Inspect source [${num}]`}
        >
          [{num}]
        </button>
      );
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < cleaned.length) {
    nodes.push(cleaned.slice(lastIndex));
  }

  return nodes;
}

function isTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith('|') && trimmed.endsWith('|');
}

function isTableSeparator(line: string): boolean {
  return /^\|(?:\s*:?-{3,}:?\s*\|)+$/.test(line.trim());
}

function parseTableCells(line: string): string[] {
  return line
    .trim()
    .slice(1, -1)
    .split('|')
    .map((cell) => cell.trim());
}

/**
 * SafeMarkdown renderer: strips <img>, <iframe>, <script>, and javascript: URLs,
 * and supports headings, lists, code blocks, tables, and clickable [n] citations.
 */
export function SafeMarkdown({ content, onSelectCitation }: SafeMarkdownProps) {
  const lines = sanitizeText(content).split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';

    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre
          key={`block-${blockKey++}`}
          className="my-2 overflow-x-auto rounded-lg bg-slate-900 p-3 font-mono text-xs text-slate-100"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>
      );
      continue;
    }

    if (
      isTableRow(line) &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1] ?? '')
    ) {
      const headers = parseTableCells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isTableRow(lines[i] ?? '')) {
        rows.push(parseTableCells(lines[i] ?? ''));
        i += 1;
      }
      blocks.push(
        <div
          key={`block-${blockKey++}`}
          className="my-3 overflow-x-auto rounded-lg border border-slate-200"
        >
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 font-semibold text-slate-700">
              <tr>
                {headers.map((header, idx) => (
                  <th key={idx} className="px-3 py-2">
                    {renderInline(header, onSelectCitation)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-3 py-2 text-slate-700">
                      {renderInline(row[cIdx] ?? '', onSelectCitation)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    if (/^#{1,3}\s+/.test(line)) {
      const headingText = line.replace(/^#{1,3}\s+/, '');
      blocks.push(
        <h4
          key={`block-${blockKey++}`}
          className="mt-3 mb-1 text-sm font-semibold text-slate-900"
        >
          {renderInline(headingText, onSelectCitation)}
        </h4>
      );
      i += 1;
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i] ?? '')) {
        items.push((lines[i] ?? '').replace(/^\s*[-*]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul
          key={`block-${blockKey++}`}
          className="my-2 list-disc space-y-1 pl-5 text-sm leading-6 text-slate-700"
        >
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, onSelectCitation)}</li>
          ))}
        </ul>
      );
      continue;
    }

    if (line.trim() === '') {
      i += 1;
      continue;
    }

    blocks.push(
      <p key={`block-${blockKey++}`} className="my-1.5 text-sm leading-6 text-slate-700">
        <Fragment>{renderInline(line, onSelectCitation)}</Fragment>
      </p>
    );
    i += 1;
  }

  return <div className="space-y-1">{blocks}</div>;
}
