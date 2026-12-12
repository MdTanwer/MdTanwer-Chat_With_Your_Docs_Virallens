import type { ReactNode } from 'react';

export interface BadgeProps {
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'indigo';
  dot?: boolean;
  pulse?: boolean;
  children: ReactNode;
  className?: string;
}

const toneClasses: Record<NonNullable<BadgeProps['tone']>, string> = {
  neutral: 'bg-slate-100 text-slate-700 ring-slate-200',
  success: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  warning: 'bg-amber-50 text-amber-800 ring-amber-200',
  danger: 'bg-rose-50 text-rose-700 ring-rose-200',
  indigo: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
};

const dotClasses: Record<NonNullable<BadgeProps['tone']>, string> = {
  neutral: 'bg-slate-400',
  success: 'bg-emerald-500',
  warning: 'bg-amber-500',
  danger: 'bg-rose-500',
  indigo: 'bg-[#5046E5]',
};

/** Custom reusable Tailwind Badge primitive. */
export function Badge({
  tone = 'neutral',
  dot = false,
  pulse = false,
  children,
  className = '',
}: BadgeProps) {
  return (
    <span
      className={[
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset',
        toneClasses[tone],
        className,
      ].join(' ')}
    >
      {dot && (
        <span
          aria-hidden="true"
          className={[
            'h-1.5 w-1.5 rounded-full',
            dotClasses[tone],
            pulse ? 'animate-pulse' : '',
          ].join(' ')}
        />
      )}
      {children}
    </span>
  );
}
