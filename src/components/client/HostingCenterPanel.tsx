'use client';

import React, { useEffect, useState } from 'react';
import { Code2, Globe, Plus } from 'lucide-react';
import { goToDashboardSection } from '@/lib/dashboardNav';
import StaticSitesPanel from '@/components/client/StaticSitesPanel';
import PhpSitesPanel from '@/components/client/PhpSitesPanel';

type HostingView = 'static' | 'php';

/**
 * Single "Hosting Accounts" area for the client dashboard.
 * Switches between Static Websites and PHP & WordPress hosting.
 */
export default function HostingCenterPanel() {
  const [view, setView] = useState<HostingView>('static');

  // "Manage" links from Websites & Domains open the PHP view with ?view=php.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('view') === 'php') setView('php');
  }, []);

  const options: { id: HostingView; label: string; sub: string; badge: string; badgeClass: string; icon: React.ComponentType<{ className?: string }> }[] = [
    {
      id: 'static',
      label: 'Static Websites',
      sub: 'HTML, CSS, JS, React builds',
      badge: 'Live',
      badgeClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
      icon: Globe,
    },
    {
      id: 'php',
      label: 'PHP & WordPress',
      sub: 'PHP, MySQL, WordPress',
      badge: 'New',
      badgeClass: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400',
      icon: Code2,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">Hosting Accounts</h1>
          <p className="text-sm text-slate-500">Manage your websites: files, WordPress, FTP and login details.</p>
        </div>
        <button
          type="button"
          onClick={() => goToDashboardSection('domains')}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold shadow-lg shadow-indigo-600/20 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" /> Create Website
        </button>
      </div>

      <div role="tablist" aria-label="Hosting type" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {options.map((o) => {
          const active = view === o.id;
          return (
            <button
              key={o.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setView(o.id)}
              className={`flex items-center gap-3 rounded-2xl border p-4 text-left transition ${
                active
                  ? 'border-indigo-500 bg-indigo-500/10 ring-1 ring-indigo-500/40'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-indigo-300 dark:hover:border-indigo-500/40'
              }`}
            >
              <span
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  active ? 'bg-indigo-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                }`}
              >
                <o.icon className="w-5 h-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-sm text-slate-900 dark:text-white">{o.label}</span>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${o.badgeClass}`}>{o.badge}</span>
                </span>
                <span className="block text-xs text-slate-500">{o.sub}</span>
              </span>
            </button>
          );
        })}
      </div>

      {view === 'static' ? <StaticSitesPanel compact /> : <PhpSitesPanel compact />}
    </div>
  );
}
