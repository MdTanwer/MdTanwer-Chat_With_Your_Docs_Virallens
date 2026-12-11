import Link from 'next/link';

export default function WorkspacePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center px-6 py-16">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <span className="inline-flex items-center rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
          Next.js + TypeScript + Tailwind CSS Ready
        </span>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight text-slate-900">
          Chat With Your Documents
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
          Multi-tenant, verifiable RAG document assistant. The frontend workspace shell is running locally on Next.js App Router with TypeScript and Tailwind CSS.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/login"
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
          >
            Log in
          </Link>
          <Link
            href="/signup"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            Sign up
          </Link>
        </div>
      </div>
    </main>
  );
}
