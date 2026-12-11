import type { ReactNode } from 'react';
import {
  AuthWaveBackground,
  BrandDocumentIcon,
  DocumentFileIcon,
  LockIcon,
  VerifiedBadgeIcon,
} from '@/components/icons';

const FEATURES = [
  {
    title: 'Private & Secure',
    description: 'Your documents stay in your account.',
    icon: <LockIcon />,
  },
  {
    title: 'Accurate & Verifiable',
    description: 'Answers with page-level citations.',
    icon: <VerifiedBadgeIcon />,
  },
  {
    title: 'Works with Real Documents',
    description: 'Handles reports, contracts, policies, manuals, and tables.',
    icon: <DocumentFileIcon />,
  },
] as const;

export interface AuthShellProps {
  children: ReactNode;
}

/** Split-screen authentication shell matching the product brand panel + clean form surface. */
export function AuthShell({ children }: AuthShellProps) {
  return (
    <div className="grid min-h-screen grid-cols-1 bg-white lg:grid-cols-2">
      {/* Left Brand & Value Proposition Panel (hidden on mobile & tablet) */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-b from-[#171942] via-[#1B1D4E] to-[#232668] px-8 py-12 text-white sm:px-14 sm:py-16 lg:flex">
        <div className="relative z-10 mx-auto flex w-full max-w-md flex-1 flex-col justify-center">
          {/* App Logo Tile */}
          <div className="flex h-13 w-13 items-center justify-center rounded-xl bg-[#5547F0] shadow-lg shadow-[#5547F0]/30">
            <BrandDocumentIcon />
          </div>

          <h1 className="mt-7 text-3xl font-bold tracking-tight text-white sm:text-4xl sm:leading-[1.15]">
            Chat With Your
            <br />
            Documents
          </h1>

          <p className="mt-4 text-sm leading-6 text-slate-300 sm:text-[15px]">
            Upload PDFs, ask questions in plain language, and get verified
            answers with citations.
          </p>

          <ul className="mt-10 space-y-6">
            {FEATURES.map((feature) => (
              <li key={feature.title} className="flex items-start gap-4">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 ring-1 ring-white/15">
                  {feature.icon}
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    {feature.title}
                  </h2>
                  <p className="mt-0.5 text-xs leading-5 text-slate-300/90 sm:text-sm">
                    {feature.description}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        {/* Subtle Geometric Bottom Facets */}
        <AuthWaveBackground />
      </aside>

      {/* Right Authentication Form Panel */}
      <main className="flex items-center justify-center bg-white px-6 py-12 sm:px-12">
        <div className="w-full max-w-[380px]">{children}</div>
      </main>
    </div>
  );
}
