'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type {
  AuthMeResponse,
  CitationItem,
  ConversationSummary,
  DocumentSummaryItem,
} from '@repo/shared';
import { ApiClientError, api } from '@/lib/api';
import { useChatStream } from '@/lib/useChatStream';
import { ChatPane } from '@/components/ChatPane';
import { DocumentList } from '@/components/DocumentList';
import { BrandDocumentIcon, SignOutIcon } from '@/components/icons';
import { SourceInspector } from '@/components/SourceInspector';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { UploadModal } from '@/components/UploadModal';

export default function WorkspacePage() {
  const router = useRouter();
  const [session, setSession] = useState<AuthMeResponse | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const [documents, setDocuments] = useState<DocumentSummaryItem[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    null
  );

  const [uploadOpen, setUploadOpen] = useState(false);
  const [versionTargetDoc, setVersionTargetDoc] =
    useState<DocumentSummaryItem | null>(null);
  const [inspectedCitation, setInspectedCitation] =
    useState<CitationItem | null>(null);

  const {
    messages,
    setMessages,
    streaming,
    error: streamError,
    sendMessage,
    stopStreaming,
  } = useChatStream();

  const refreshDocuments = useCallback(async () => {
    try {
      const data = await api.documents.list();
      setDocuments(data.documents);
    } catch {
      // handled gracefully; empty list remains
    } finally {
      setDocsLoading(false);
    }
  }, []);

  const refreshQuotas = useCallback(async () => {
    try {
      const me = await api.auth.me();
      setSession(me);
    } catch {
      // ignore
    }
  }, []);

  const loadConversationMessages = useCallback(
    async (convId: string) => {
      try {
        const res = await api.conversations.messages(convId);
        setMessages(res.messages);
      } catch {
        setMessages([]);
      }
    },
    [setMessages]
  );

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const me = await api.auth.me();
        if (!active) return;
        setSession(me);

        const [docsRes, convsRes] = await Promise.all([
          api.documents.list().catch(() => ({ documents: [] })),
          api.conversations.list().catch(() => ({ conversations: [] })),
        ]);
        if (!active) return;

        setDocuments(docsRes.documents);
        setDocsLoading(false);
        setConversations(convsRes.conversations);

        const firstConv = convsRes.conversations[0];
        if (firstConv) {
          setActiveConversationId(firstConv.id);
          await loadConversationMessages(firstConv.id);
        }
      } catch {
        if (active) {
          router.replace('/login');
        }
      } finally {
        if (active) setAuthLoading(false);
      }
    }

    void init();
    return () => {
      active = false;
    };
  }, [loadConversationMessages, router]);

  const hasPendingDocs = useMemo(
    () =>
      documents.some(
        (d) => d.status === 'uploading' || d.status === 'processing'
      ),
    [documents]
  );

  useEffect(() => {
    if (!hasPendingDocs) return;
    const timer = setInterval(() => {
      void refreshDocuments();
    }, 1500);
    return () => clearInterval(timer);
  }, [hasPendingDocs, refreshDocuments]);

  const readyDocuments = useMemo(
    () => documents.filter((d) => d.status === 'ready'),
    [documents]
  );

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await api.auth.logout();
      router.replace('/login');
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  function handleToggleSelect(docId: string) {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  }

  function reportError(err: unknown, fallback: string): void {
    if (err instanceof ApiClientError) {
      setWorkspaceError(err.message);
    } else if (err instanceof Error) {
      setWorkspaceError(err.message);
    } else {
      setWorkspaceError(fallback);
    }
  }

  async function handleRetry(docId: string) {
    setWorkspaceError(null);
    try {
      await api.documents.retry(docId);
      await refreshDocuments();
    } catch (err) {
      reportError(err, 'Failed to retry document processing.');
      throw err;
    }
  }

  async function handleDeleteDoc(docId: string) {
    setWorkspaceError(null);
    try {
      await api.documents.remove(docId);
      setSelectedDocIds((prev) => prev.filter((id) => id !== docId));
      await Promise.all([refreshDocuments(), refreshQuotas()]);
      if (activeConversationId) {
        await loadConversationMessages(activeConversationId);
      }
    } catch (err) {
      reportError(err, 'Failed to delete document.');
      throw err;
    }
  }

  async function handleSelectConversation(convId: string) {
    setWorkspaceError(null);
    setActiveConversationId(convId);
    await loadConversationMessages(convId);
  }

  async function handleNewConversation() {
    setWorkspaceError(null);
    try {
      const { conversation } = await api.conversations.create();
      setConversations((prev) => [conversation, ...prev]);
      setActiveConversationId(conversation.id);
      setMessages([]);
    } catch (err) {
      reportError(err, 'Failed to create conversation.');
    }
  }

  async function handleDeleteConversation(convId: string) {
    setWorkspaceError(null);
    try {
      await api.conversations.remove(convId);
      setConversations((prev) => {
        const remaining = prev.filter((c) => c.id !== convId);
        const next = remaining[0] ?? null;
        setActiveConversationId(next?.id ?? null);
        if (next) {
          void loadConversationMessages(next.id);
        } else {
          setMessages([]);
        }
        return remaining;
      });
    } catch (err) {
      reportError(err, 'Failed to delete conversation.');
    }
  }

  async function handleSendQuestion(question: string, overrideDocIds?: string[]) {
    setWorkspaceError(null);
    let convId = activeConversationId;
    if (!convId) {
      try {
        const { conversation } = await api.conversations.create(
          question.slice(0, 60)
        );
        setConversations((prev) => [conversation, ...prev]);
        setActiveConversationId(conversation.id);
        convId = conversation.id;
      } catch (err) {
        reportError(err, 'Failed to start conversation.');
        return;
      }
    }

    await sendMessage({
      conversationId: convId,
      question,
      documentIds: overrideDocIds ?? selectedDocIds,
      onDone: () => {
        void refreshQuotas();
      },
    });
  }

  if (authLoading || !session) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F8FAFC] px-4">
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-200/80 bg-white px-8 py-6 shadow-sm">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-[#5046E5] to-[#4338CA] text-white shadow-sm shadow-indigo-500/25">
            <BrandDocumentIcon />
          </div>
          <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
            <span
              aria-hidden="true"
              className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#5046E5] border-t-transparent"
            />
            <span>Preparing your workspace…</span>
          </div>
        </div>
      </main>
    );
  }

  const userInitial = (session.user.email[0] ?? 'U').toUpperCase();

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#F8FAFC]">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-200/80 bg-white px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-[#5046E5] to-[#4338CA] text-white shadow-sm shadow-indigo-500/20">
            <BrandDocumentIcon />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold tracking-tight text-slate-900">
              Chat With Your Documents
            </span>
            <Badge tone="indigo" className="hidden sm:inline-flex">
              Private RAG
            </Badge>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="hidden items-center gap-2 rounded-full border border-slate-200/80 bg-slate-50/80 py-1 pr-3 pl-1 sm:flex">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-100 text-[11px] font-semibold text-[#5046E5]">
              {userInitial}
            </span>
            <span className="max-w-48 truncate text-xs font-medium text-slate-600">
              {session.user.email}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            loading={loggingOut}
            onClick={() => void handleLogout()}
            className="text-slate-600"
          >
            {!loggingOut && <SignOutIcon className="h-3.5 w-3.5" />}
            <span>Sign out</span>
          </Button>
        </div>
      </header>

      {workspaceError && (
        <div
          role="alert"
          className="flex items-center justify-between border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-700 sm:px-6"
        >
          <span>{workspaceError}</span>
          <button
            type="button"
            onClick={() => setWorkspaceError(null)}
            className="ml-4 font-semibold text-rose-800 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <DocumentList
          documents={documents}
          selectedDocIds={selectedDocIds}
          docsUsed={session.quotas.docsUsed}
          docsLimit={session.quotas.docsLimit}
          loading={docsLoading}
          onToggleSelect={handleToggleSelect}
          onSetSelectedDocIds={setSelectedDocIds}
          onOpenUpload={() => {
            setVersionTargetDoc(null);
            setUploadOpen(true);
          }}
          onUploadVersion={(doc) => {
            setVersionTargetDoc(doc);
            setUploadOpen(true);
          }}
          onRetry={handleRetry}
          onDelete={handleDeleteDoc}
          onSelectStarterQuestion={(q, docId) => {
            setSelectedDocIds([docId]);
            void handleSendQuestion(q, [docId]);
          }}
        />

        <ChatPane
          conversations={conversations}
          activeConversationId={activeConversationId}
          messages={messages}
          readyDocuments={readyDocuments}
          selectedDocIds={selectedDocIds}
          streaming={streaming}
          streamError={streamError}
          messagesToday={session.quotas.messagesToday}
          messagesDailyLimit={session.quotas.messagesDailyLimit}
          onSelectConversation={(id) => void handleSelectConversation(id)}
          onNewConversation={handleNewConversation}
          onDeleteConversation={handleDeleteConversation}
          onSendQuestion={(q) => handleSendQuestion(q)}
          onStopStreaming={stopStreaming}
          onInspectCitation={setInspectedCitation}
        />
      </main>

      <UploadModal
        open={uploadOpen}
        existingDocuments={documents}
        targetDocument={versionTargetDoc}
        onClose={() => setUploadOpen(false)}
        onUploaded={() => {
          void Promise.all([refreshDocuments(), refreshQuotas()]);
        }}
      />

      <SourceInspector
        citation={inspectedCitation}
        onClose={() => setInspectedCitation(null)}
      />
    </div>
  );
}
