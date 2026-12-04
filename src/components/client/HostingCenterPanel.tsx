'use client';

import React from 'react';
import { Plus } from 'lucide-react';
import { goToDashboardSection } from '@/lib/dashboardNav';
import StaticSitesPanel from '@/components/client/StaticSitesPanel';
import PhpSitesPanel from '@/components/client/PhpSitesPanel';

/**
 * "Hosting Accounts" in the client dashboard: every website the user has (static and PHP & WordPress)
 * in one list. New websites are created in Websites & Domains (Create Website button).
 */
export default function HostingCenterPanel() {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold">Hosting Accounts</h1>
        <button
          type="button"
          onClick={() => goToDashboardSection('domains')}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold shadow-lg shadow-indigo-600/20 shrink-0"
        >
          <Plus className="w-4 h-4" /> Create Website
        </button>
      </div>

      <StaticSitesPanel compact />
      <PhpSitesPanel compact />
    </div>
  );
}
