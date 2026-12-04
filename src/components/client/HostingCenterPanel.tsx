'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { LayoutGrid, Loader2, Plus } from 'lucide-react';
import { goToDashboardSection } from '@/lib/dashboardNav';
import StaticSitesPanel from '@/components/client/StaticSitesPanel';
import PhpSitesPanel from '@/components/client/PhpSitesPanel';

/**
 * "Hosting Accounts" in the client dashboard: every website the user has (static and PHP & WordPress)
 * in one list. New websites are created in Websites & Domains (Create Website button).
 * "Open Control Panel" signs the user in to panel.<domain> with a one-time link (/api/panel/handoff);
 * /dashboard/hosting/?open=panel does this automatically (used by the panel's "Continue with Google").
 */
export default function HostingCenterPanel() {
  const [opening, setOpening] = useState(false);
  const [panelError, setPanelError] = useState('');

  const openControlPanel = useCallback(async () => {
    setOpening(true);
    setPanelError('');
    const res = await fetch('/api/panel/handoff', { method: 'POST', credentials: 'include' }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { ok?: boolean; url?: string; error?: string } | undefined;
    if (data?.ok && data.url) {
      window.location.href = data.url;
      return;
    }
    setOpening(false);
    setPanelError(data?.error || 'Could not open the control panel. Please try again.');
  }, []);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('open') === 'panel') {
      window.history.replaceState(window.history.state, '', window.location.pathname);
      void openControlPanel();
    }
  }, [openControlPanel]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold">Hosting Accounts</h1>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void openControlPanel()}
            disabled={opening}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-bold disabled:opacity-60"
          >
            {opening ? <Loader2 className="w-4 h-4 animate-spin" /> : <LayoutGrid className="w-4 h-4" />} Open Control Panel
          </button>
          <button
            type="button"
            onClick={() => goToDashboardSection('domains')}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold shadow-lg shadow-indigo-600/20 shrink-0"
          >
            <Plus className="w-4 h-4" /> Create Website
          </button>
        </div>
      </div>

      {panelError && (
        <p role="alert" className="text-sm rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 p-3">
          {panelError}
        </p>
      )}

      <StaticSitesPanel compact />
      <PhpSitesPanel compact />
    </div>
  );
}
