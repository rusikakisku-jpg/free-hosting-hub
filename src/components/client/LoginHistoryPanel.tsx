'use client';

import React from 'react';
import { History, ShieldAlert } from 'lucide-react';
import LoginHistoryList from '@/components/account/LoginHistoryList';
import { goToDashboardSection } from '@/lib/dashboardNav';

/** Dashboard → Login History: every sign-in to the user's own account (newest first). */
export default function LoginHistoryPanel() {
  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center shadow-lg shadow-indigo-600/20 shrink-0">
          <History className="w-5 h-5" />
        </span>
        <div>
          <h1 className="text-2xl font-extrabold">Login History</h1>
          <p className="text-sm text-slate-500 mt-1">Every sign-in to your account: when, where, which device and how. Failed password attempts are shown too.</p>
        </div>
      </div>

      <LoginHistoryList endpoint="/api/account/login-history" />

      <div className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/20 p-4 flex flex-col sm:flex-row sm:items-center gap-3">
        <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
        <div className="text-sm flex-1">
          <p className="font-bold text-slate-900 dark:text-white">Don&apos;t recognise a sign-in?</p>
          <p className="text-slate-600 dark:text-slate-300">Change your password right away. This signs out every other device.</p>
        </div>
        <button
          type="button"
          onClick={() => goToDashboardSection('security')}
          className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-sm font-extrabold shrink-0"
        >
          Change password
        </button>
      </div>
    </div>
  );
}
