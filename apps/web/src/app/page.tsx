import Link from 'next/link';
import { Badge } from '@/components/ui/Badge';

export default function WorkspacePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center px-6 py-16">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <Badge tone="indigo">Next.js + TypeScript + Tailwind CSS</Badge>
        <h1 className="mt-4 text-3xl font-bold tracking-tight text-slate-900">
          Chat With Your Documents
        </h1>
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
      </div>
    </main>
  );
}
