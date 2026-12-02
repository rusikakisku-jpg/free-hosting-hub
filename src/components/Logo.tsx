import React from 'react';

export function Logo({
  className = '',
  showBadge = false,
  inverted = false,
}: {
  className?: string;
  showBadge?: boolean;
  inverted?: boolean;
}) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <svg
        width="36"
        height="36"
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0 shadow-sm rounded-xl"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="logoGrad" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#4F46E5" />
            <stop offset="55%" stopColor="#2563EB" />
            <stop offset="100%" stopColor="#06B6D4" />
          </linearGradient>
        </defs>
        <rect width="64" height="64" rx="16" fill="url(#logoGrad)" />
        <path
          d="M20 22C20 18.6863 22.6863 16 26 16H44C45.6569 16 47 17.3431 47 19C47 20.6569 45.6569 22 44 22H26V29H40C41.6569 29 43 30.3431 43 32C43 33.6569 41.6569 35 40 35H26V45C26 46.6569 24.6569 48 23 48C21.3431 48 20 46.6569 20 45V22Z"
          fill="white"
        />
        <circle cx="44" cy="43" r="5" fill="#10B981" stroke="white" strokeWidth="2.5" />
      </svg>
      <span className="flex flex-col leading-none">
        <span
          className={`text-lg font-extrabold tracking-tight ${
            inverted ? 'text-white' : 'text-slate-900 dark:text-white'
          }`}
        >
          Free Hosting{' '}
          <span className={inverted ? 'text-indigo-400' : 'text-indigo-600 dark:text-indigo-400'}>Hub</span>
        </span>
        {showBadge && (
          <span
            className={`mt-0.5 text-[10px] font-semibold uppercase tracking-widest ${
              inverted ? 'text-emerald-400' : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            Free Cloud Infrastructure
          </span>
        )}
      </span>
    </span>
  );
}
