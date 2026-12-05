'use client';

import React from 'react';
import { History } from 'lucide-react';
import LoginHistoryList from '@/components/account/LoginHistoryList';

export { History as AdminLoginHistoryIcon };

/** Admin → Login History: sign-ins of all users (newest first). Click an email to open that user's full details. */
export default function AdminLoginHistoryPanel({ onOpenUser }: { onOpenUser?: (email: string) => void }) {
  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center shadow-lg shadow-indigo-600/20 shrink-0">
          <History className="w-5 h-5" />
        </span>
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">Login History</h1>
          <p className="text-sm text-slate-500 mt-1">
            Sign-ins of all users with IP, location, device and browser. Failed password attempts of real accounts are shown too. Kept for 180 days.
          </p>
        </div>
      </div>
      <LoginHistoryList endpoint="/api/admin/login-history" admin onSelectEmail={onOpenUser} />
    </div>
  );
}
