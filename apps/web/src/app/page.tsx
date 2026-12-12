'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { AuthMeResponse } from '@repo/shared';
import { api } from '@/lib/api';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';

export default function WorkspacePage() {
  const router = useRouter();
  const [session, setSession] = useState<AuthMeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    let active = true;
    api.auth
      .me()
      .then((data) => {
        if (active) setSession(data);
      })
      .catch(() => {
        if (active) setSession(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await api.auth.logout();
      setSession(null);
      router.push('/login');
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center px-6 py-16">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <Badge tone="indigo">Next.js + TypeScript + Tailwind CSS</Badge>
        <h1 className="mt-4 text-3xl font-bold tracking-tight text-slate-900">
          Chat With Your Documents
        </h1>

        {loading ? (
          <p className="mt-4 text-sm text-slate-500">Checking session…</p>
        ) : session ? (
          <div className="mt-4 space-y-5">
            <p className="text-sm text-slate-600">
              Signed in as{' '}
              <span className="font-semibold text-slate-900">
                {session.user.email}
              </span>
            </p>
            <div className="flex flex-wrap gap-4 text-xs text-slate-600">
              <span className="rounded-md bg-slate-100 px-3 py-1.5 font-medium">
                Documents: {session.quotas.docsUsed} / {session.quotas.docsLimit}
              </span>
              <span className="rounded-md bg-slate-100 px-3 py-1.5 font-medium">
                Messages today: {session.quotas.messagesToday} /{' '}
                {session.quotas.messagesDailyLimit}
              </span>
            </div>
            <div>
              <Button
                type="button"
                variant="secondary"
                loading={loggingOut}
                onClick={handleLogout}
              >
                Sign out
              </Button>
            </div>
          </div>
        ) : (
          <>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
              Multi-tenant, verifiable RAG document assistant. Sign in or create an
              account to upload PDFs, ask questions in plain language, and inspect
              page-level citations.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link
                href="/login"
                className="inline-flex h-10 items-center justify-center rounded-lg bg-[#5046E5] px-4 text-sm font-medium text-white shadow-xs transition hover:bg-[#4338CA]"
              >
                Sign in
              </Link>
              <Link
                href="/signup"
                className="inline-flex h-10 items-center justify-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-900 shadow-xs transition hover:bg-slate-50"
              >
                Create an account
              </Link>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
