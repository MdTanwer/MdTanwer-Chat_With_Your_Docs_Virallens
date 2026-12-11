import Link from 'next/link';

export default function SignupPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-12">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-2xl font-semibold text-slate-900">Sign up</h1>
        <p className="mt-1 text-sm text-slate-600">
          Create a private workspace for your PDFs.
        </p>
        <div className="mt-6 text-sm text-slate-500">
          Signup form will connect to <code className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-800">/api/auth/signup</code>.
        </div>
        <div className="mt-6">
          <Link href="/" className="text-sm font-medium text-slate-900 underline">
            Back to workspace
          </Link>
        </div>
      </div>
    </main>
  );
}
