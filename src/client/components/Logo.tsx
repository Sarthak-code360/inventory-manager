import { useId } from 'react';

/** Wordmark glyph: a stacked-crate cube on a warm tile. Used in the sidebar, mobile bar and login. */
export function Logo({ size = 30 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <span className="brand-mark" style={{ width: size, height: size }}>
      <svg viewBox="0 0 32 32" width={size} height={size} role="img" aria-label="Inventory">
        <defs>
          <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#f6a765" />
            <stop offset="1" stopColor="#e9772f" />
          </linearGradient>
        </defs>
        <rect width="32" height="32" rx="9" fill={`url(#g${id})`} />
        <g fill="none" stroke="#1f1512" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
          <path d="M16 6.5 L25 11 V21 L16 25.5 L7 21 V11 Z" />
          <path d="M7 11 L16 15.5 L25 11" />
          <path d="M16 15.5 V25.5" />
        </g>
      </svg>
    </span>
  );
}
