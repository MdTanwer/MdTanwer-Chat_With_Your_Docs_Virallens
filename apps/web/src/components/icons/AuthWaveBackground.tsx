import type { SVGProps } from 'react';

/** Subtle geometric low-poly wave overlay for the auth brand panel. */
export function AuthWaveBackground({
  className = 'pointer-events-none absolute inset-x-0 bottom-0 h-32 w-full opacity-45',
  ...props
}: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 800 180"
      preserveAspectRatio="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <polygon points="0,180 0,115 190,150 320,180" fill="#4338CA" />
      <polygon points="190,150 420,95 560,180 320,180" fill="#5547F0" />
      <polygon points="420,95 660,130 800,85 800,180 560,180" fill="#3B32A8" />
      <polygon points="0,155 190,150 95,180 0,180" fill="#635BFF" fillOpacity="0.4" />
    </svg>
  );
}
