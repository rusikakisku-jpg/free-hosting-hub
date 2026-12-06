'use client';

import React, { useEffect, useState } from 'react';
import { Archive, Globe, Loader2 } from 'lucide-react';
import BackupsManager from '@/components/backups/BackupsManager';
import { goToDashboardSection } from '@/lib/dashboardNav';

interface Site {
  id: string;
  host: string;
  status: string;
}

/** Dashboard → Backups: real backups of the user's PHP websites (files + MySQL databases). */
export default function BackupsPanel() {
  const [sites, setSites] = useState<Site[] | null>(null);
  const [siteId, setSiteId] = useState('');

  useEffect(() => {
    void fetch('/api/php', { credentials: 'include', cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        const list: Site[] = (j?.sites || []).filter((s: Site) => s.status !== 'failed' && s.status !== 'creating');
        setSites(list);
        const wanted = new URLSearchParams(window.location.search).get('site');
        setSiteId((list.find((s) => s.host === wanted) || list[0])?.id || '');
      })
      .catch(() => setSites([]));
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center shadow-lg shadow-indigo-600/20 shrink-0">
          <Archive className="w-5 h-5" />
        </span>
        <div>
          <h1 className="text-2xl font-extrabold">Backups</h1>
          <p className="text-sm text-slate-500 mt-1">Full backups of your website files and MySQL databases. Download them or restore with one click.</p>
        </div>
      </div>

      {sites === null && (
        <p className="text-sm text-slate-500 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading your websites…
        </p>
      )}
      {sites && sites.length === 0 && (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/60 py-12 px-6 text-center">
          <Globe className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="mt-3 text-sm font-bold">No websites yet</p>
          <p className="text-xs text-slate-500 mt-1">Backups are available for every website you create.</p>
          <button type="button" onClick={() => goToDashboardSection('domains')} className="mt-4 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-extrabold">
            Create Website
          </button>
        </div>
      )}
      {sites && sites.length > 0 && (
        <>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {sites.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSiteId(s.id)}
                className={`px-4 py-2.5 rounded-xl border text-sm font-bold whitespace-nowrap ${
                  siteId === s.id ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                }`}
              >
                {s.host}
              </button>
            ))}
          </div>
          {siteId && <BackupsManager key={siteId} base="/api/php/backups" siteId={siteId} />}
        </>
      )}
    </div>
  );
}
