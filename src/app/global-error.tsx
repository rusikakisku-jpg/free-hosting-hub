'use client';

import React, { useEffect } from 'react';

export default function GlobalError({
  error,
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

  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-4 font-sans">
        <div className="max-w-md w-full rounded-3xl border border-slate-800 bg-slate-900 p-7 text-center space-y-4 shadow-2xl">
          <h2 className="text-xl font-extrabold">Page Update Available</h2>
          <p className="text-sm text-slate-300">
            The site was recently updated. Reloading gives you the latest build cleanly.
          </p>
          <button
            type="button"
            onClick={() => {
              try {
                localStorage.removeItem('fhh_live_site_store_v1');
              } catch {
                // Ignore
              }
              window.location.reload();
            }}
            className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition"
          >
            Reload Website
          </button>
        </div>
      </body>
    </html>
  );
}
