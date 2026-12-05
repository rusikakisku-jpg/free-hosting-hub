'use client';

import React, { useEffect, useState } from 'react';
import { Code2, Globe, Loader2, Lock, Plus, Rocket, Server } from 'lucide-react';
import { goToDashboardSection } from '@/lib/dashboardNav';
import { getJsonFast, useSlowFlag } from '@/lib/fastData';
import { staticHosting } from '@/config/staticHosting';
import StaticSitesPanel from '@/components/client/StaticSitesPanel';
import PhpSitesPanel from '@/components/client/PhpSitesPanel';

interface SitesList {
  ok?: boolean;
  sites?: { status?: string }[];
}

/**
 * "Hosting Accounts" in the client dashboard: every website the user has (static and PHP & WordPress)
 * in one list. New websites are created in Websites & Domains (Create Website button).
 * Users without any website see a centred welcome card with the Create Website button instead;
 * once they have websites, the button sits at the top right above the list.
 */
export default function HostingCenterPanel() {
  // null = not known yet (or could not be checked: then the normal list is shown)
  const [hasSites, setHasSites] = useState<boolean | null>(null);
  const [checked, setChecked] = useState(false);
  const slowCheck = useSlowFlag(!checked);

  useEffect(() => {
    let active = true;
    const s = getJsonFast<SitesList>('/api/sites', { share: true });
    const p = getJsonFast<SitesList>('/api/php', { share: true });
    const decide = (sd?: SitesList, pd?: SitesList) => {
      if (!sd?.ok || !pd?.ok) return null;
      const total = (sd.sites || []).length + (pd.sites || []).filter((x) => x.status !== 'failed').length;
      return total > 0;
    };
    if (s.cached && p.cached) {
      setHasSites(decide(s.cached, p.cached));
      setChecked(true);
    }
    void Promise.all([s.fresh.catch(() => undefined), p.fresh.catch(() => undefined)]).then(([sd, pd]) => {
      if (!active) return;
      setHasSites(decide(sd, pd));
      setChecked(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const createButton = (big = false) => (
    <button
      type="button"
      onClick={() => goToDashboardSection('domains')}
      className={`inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold shadow-lg shadow-indigo-600/20 shrink-0 transition ${
        big ? 'px-6 py-3 text-base' : 'px-4 py-2.5 text-sm'
      }`}
    >
      <Plus className={big ? 'w-5 h-5' : 'w-4 h-4'} /> Create Website
    </button>
  );

  if (!checked) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-extrabold">Hosting Accounts</h1>
        {slowCheck && (
          <p className="flex items-center justify-center gap-2 text-sm text-slate-500 py-10">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading your websites…
          </p>
        )}
      </div>
    );
  }

  if (hasSites === false) {
    const features = [
      { icon: Globe, title: 'Free subdomain', text: `yourname.${staticHosting.freeSiteDomain}` },
      { icon: Lock, title: 'Free SSL', text: 'HTTPS on every website' },
      { icon: Code2, title: 'Static, PHP or WordPress', text: '1-click WordPress install' },
    ];
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-extrabold">Hosting Accounts</h1>
        <section
          aria-label="Create your first website"
          className="relative overflow-hidden rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-12 sm:py-16 text-center"
        >
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(600px_260px_at_50%_-10%,rgba(79,70,229,0.14),transparent)]" aria-hidden="true" />
          <div className="relative mx-auto max-w-xl space-y-5">
            <div className="relative mx-auto w-20 h-20" aria-hidden="true">
              <span className="absolute inset-0 rounded-3xl bg-gradient-to-br from-indigo-600 via-blue-600 to-cyan-500 shadow-xl shadow-indigo-600/30 flex items-center justify-center">
                <Server className="w-9 h-9 text-white" />
              </span>
              <span className="absolute -right-3 -bottom-3 w-9 h-9 rounded-2xl bg-emerald-500 border-4 border-white dark:border-slate-900 flex items-center justify-center">
                <Rocket className="w-4 h-4 text-white" />
              </span>
            </div>
            <div className="space-y-2">
              <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">Create your first website</h2>
              <p className="text-sm sm:text-base text-slate-500 dark:text-slate-400">
                You don&apos;t have a website yet. Launch one for free in a minute — a static site, PHP or WordPress, with free SSL and a free
                subdomain.
              </p>
            </div>
            <div className="pt-1">{createButton(true)}</div>
            <ul className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 text-left">
              {features.map((f) => (
                <li key={f.title} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
                  <f.icon className="w-5 h-5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                  <p className="mt-2 text-sm font-bold">{f.title}</p>
                  <p className="text-xs text-slate-500 break-words">{f.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold">Hosting Accounts</h1>
        {createButton()}
      </div>

      <StaticSitesPanel compact />
      <PhpSitesPanel compact />
    </div>
  );
}
