'use client';

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type {
  ChatMessage,
  ChatPaneProps,
  CitationItem,
  ConversationSummary,
  DocumentSummaryItem,
} from '@repo/shared';
import { SafeMarkdown } from '@/components/SafeMarkdown';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';

export type { ChatPaneProps };

const MAX_QUESTION_CHARS = 2000;

/** SSE streaming chat pane with inline citation badges & verification warning pills. */
export function ChatPane({
  conversations,
  activeConversationId,
  messages,
  readyDocuments,
  selectedDocIds,
  streaming,
  streamError,
  messagesToday,
  messagesDailyLimit,
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  onSendQuestion,
  onStopStreaming,
  onInspectCitation,
}: ChatPaneProps) {
  const [question, setQuestion] = useState('');
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const hasReadyDocs = readyDocuments.length > 0;
  const atMessageQuota = messagesToday >= messagesDailyLimit;
  const starterQuestions = readyDocuments
    .flatMap((d) => d.suggestedQuestions)
    .slice(0, 3);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streaming]);

  async function submitQuestion() {
    const trimmed = question.trim();
    if (!trimmed || streaming || !hasReadyDocs || atMessageQuota) return;
    setQuestion('');
    await onSendQuestion(trimmed);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitQuestion();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submitQuestion();
    }
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-slate-50/50">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <div className="flex items-center gap-2">
          <select
            aria-label="Active conversation"
            value={activeConversationId ?? ''}
            onChange={(e) => onSelectConversation(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 focus:border-[#5046E5] focus:outline-none"
          >
            {conversations.length === 0 ? (
              <option value="">New Chat</option>
            ) : (
              conversations.map((conv) => (
                <option key={conv.id} value={conv.id}>
                  {conv.title}
                </option>
              ))
            )}
          </select>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={streaming}
            onClick={() => void onNewConversation()}
          >
            + New chat
          </Button>
          {activeConversationId && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={streaming}
              onClick={() => void onDeleteConversation(activeConversationId)}
            >
              Delete chat
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span>
            {selectedDocIds.length > 0
              ? `Scoped to ${selectedDocIds.length} doc(s)`
              : `Searching all ${readyDocuments.length} ready doc(s)`}
          </span>
          <span>·</span>
          <span>
            {messagesToday} / {messagesDailyLimit} msgs today
          </span>
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-6 sm:px-6">
        {messages.length === 0 ? (
          <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-xs">
            <h3 className="text-base font-semibold text-slate-900">
              Ask grounded questions about your PDFs
            </h3>
            <p className="mt-1.5 text-xs leading-5 text-slate-500">
              {hasReadyDocs
                ? 'Answers include verified inline [n] citations. Click any citation badge to inspect the exact source passage.'
                : 'Upload a PDF and wait for processing to finish before starting a conversation.'}
            </p>
            {hasReadyDocs && starterQuestions.length > 0 && (
              <div className="mt-4 flex flex-col gap-2 text-left">
                {starterQuestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={streaming || atMessageQuota}
                    onClick={() => void onSendQuestion(q)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 transition hover:border-indigo-200 hover:bg-indigo-50/50 disabled:opacity-50"
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`mx-auto flex max-w-3xl flex-col ${
                msg.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`max-w-[90%] rounded-2xl px-4 py-3 text-sm ${
                  msg.role === 'user'
                    ? 'bg-[#5046E5] text-white'
                    : 'border border-slate-200 bg-white text-slate-800 shadow-xs'
                }`}
              >
                {msg.role === 'user' ? (
                  <p className="whitespace-pre-wrap leading-6">{msg.content}</p>
                ) : (
                  <div className="space-y-2.5">
                    {(msg.isAutoSummary ||
                      msg.contradictsSource ||
                      msg.unverified ||
                      msg.abstained ||
                      msg.sourceDeleted) && (
                      <div className="flex flex-wrap gap-1.5">
                        {msg.isAutoSummary && (
                          <Badge tone="indigo">
                            Auto-generated document summary
                          </Badge>
                        )}
                        {msg.contradictsSource && (
                          <span title={msg.verificationReason ?? undefined}>
                            <Badge tone="danger">⚠ contradicts source</Badge>
                          </span>
                        )}
                        {msg.unverified && !msg.contradictsSource && (
                          <span title={msg.verificationReason ?? undefined}>
                            <Badge tone="warning">⚠ unverified</Badge>
                          </span>
                        )}
                        {msg.abstained && (
                          <Badge tone="warning">Insufficient evidence</Badge>
                        )}
                        {msg.sourceDeleted && (
                          <Badge tone="neutral">Source deleted</Badge>
                        )}
                      </div>
                    )}

                    {msg.content ? (
                      <SafeMarkdown
                        content={msg.content}
                        onSelectCitation={(index) => {
                          const found = msg.citations.find(
                            (c) => c.index === index
                          );
                          if (found) onInspectCitation(found);
                        }}
                      />
                    ) : (
                      <span className="text-xs text-slate-400">
                        Searching documents…
                      </span>
                    )}

                    {msg.citations.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 border-t border-slate-100 pt-2">
                        {msg.citations.map((cit) => (
                          <button
                            key={cit.index}
                            type="button"
                            onClick={() => onInspectCitation(cit)}
                            className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-indigo-50 hover:text-indigo-700"
                          >
                            <span className="font-semibold">[{cit.index}]</span>
                            <span className="max-w-36 truncate">
                              {cit.sourceDeleted
                                ? 'Deleted document'
                                : cit.documentTitle}
                            </span>
                            {cit.pageNumber !== null && (
                              <span className="text-slate-400">
                                p.{cit.pageNumber}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      <div className="border-t border-slate-200 bg-white px-4 py-3 sm:px-6">
        {streamError && (
          <div
            role="alert"
            className="mx-auto mb-2 max-w-3xl rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
          >
            {streamError}
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="mx-auto flex max-w-3xl items-end gap-2"
        >
          <textarea
            rows={2}
            maxLength={MAX_QUESTION_CHARS}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={!hasReadyDocs || atMessageQuota}
            placeholder={
              !hasReadyDocs
                ? 'Upload a PDF to start chatting…'
                : atMessageQuota
                  ? 'Daily message limit reached.'
                  : 'Ask a question about your documents… (Enter to send)'
            }
            className="flex-1 resize-none rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#5046E5] focus:ring-2 focus:ring-[#5046E5]/15 focus:outline-none disabled:bg-slate-50"
          />
          {streaming ? (
            <Button
              type="button"
              variant="danger"
              size="md"
              onClick={onStopStreaming}
            >
              Stop
            </Button>
          ) : (
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={!question.trim() || !hasReadyDocs || atMessageQuota}
            >
              Send
            </Button>
          )}
        </form>
      </div>
    </section>
  );
}
