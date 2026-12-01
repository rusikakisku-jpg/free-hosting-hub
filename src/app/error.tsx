'use client';

import React, { useEffect } from 'react';
import { RefreshCw, RotateCcw } from 'lucide-react';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    const msg = error?.message || '';
    if (
      msg.includes('ChunkLoadError') ||
      msg.includes('Loading chunk') ||
      msg.includes('Failed to fetch dynamically imported module')
    ) {
      try {
        const last = Number(sessionStorage.getItem('fhh_chunk_reload_ts') || '0');
        if (Date.now() - last > 20000) {
          sessionStorage.setItem('fhh_chunk_reload_ts', String(Date.now()));
          window.location.reload();
        }
      } catch {
        // Ignore
      }
    }
  }, [error]);

  const handleHardRefresh = () => {
    try {
      localStorage.removeItem('fhh_live_site_store_v1');
    } catch {
      // Ignore
    }
    window.location.reload();
  };

  return (
    <section className="min-h-[65vh] flex items-center justify-center px-4 py-16 bg-grid-pattern">
      <div className="max-w-md w-full rounded-3xl glass-card p-6 sm:p-8 text-center space-y-5 shadow-xl">
        <div className="w-12 h-12 rounded-2xl bg-indigo-600/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
          <RefreshCw className="w-6 h-6" />
        </div>
        <div className="space-y-2">
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
            Refreshing Page Assets
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
            A new update was deployed or cached data needed a refresh. Click below to reload cleanly.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2.5 justify-center">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs sm:text-sm font-semibold transition"
          >
            <RotateCcw className="w-4 h-4" />
            Try Again
          </button>
          <button
            type="button"
            onClick={handleHardRefresh}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs sm:text-sm font-semibold transition"
          >
            <RefreshCw className="w-4 h-4" />
            Reload Fresh Page
          </button>
        </div>
      </div>
    </section>
  );
}
