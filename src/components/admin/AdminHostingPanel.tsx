'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw, Search } from 'lucide-react';

interface AdminHostingAccount {
  id: string;
  email: string;
  label: string;
  domain: string;
  username: string;
  mofhUsername: string;
  status: string;
  statusReason: string;
  sqlCluster: string;
  createdAt: string;
}

/**
 * Admin view of real MOFH hosting accounts: list, search, suspend and unsuspend.
 */
export default function AdminHostingPanel({ onNotify }: { onNotify?: (msg: string) => void }) {
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [accounts, setAccounts] = useState<AdminHostingAccount[]>([]);
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/hosting', { credentials: 'same-origin', cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        configured?: boolean;
        accounts?: AdminHostingAccount[];
        error?: string;
      };
      if (data.ok) {
        setAccounts(data.accounts || []);
        setConfigured(Boolean(data.configured));
        setError('');
      } else {
        setError(data.error || 'Could not load hosting accounts.');
      }
    } catch {
      setError('Could not load hosting accounts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter(
      (a) =>
        a.domain.toLowerCase().includes(q) ||
        a.email.toLowerCase().includes(q) ||
        a.username.toLowerCase().includes(q) ||
        a.status.toLowerCase().includes(q)
    );
  }, [accounts, query]);

  const runAction = async (acc: AdminHostingAccount, action: 'suspend' | 'unsuspend') => {
    let reason = '';
    if (action === 'suspend') {
      const input = window.prompt(`Suspend ${acc.domain}? Enter a reason:`, 'Terms of Service violation');
      if (input === null) return;
      reason = input;
    } else if (!window.confirm(`Unsuspend ${acc.domain}?`)) {
      return;
    }
    setBusyId(acc.id);
    try {
      const res = await fetch('/api/admin/hosting/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ id: acc.id, action, reason }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (data.ok) {
        onNotify?.(`Hosting account ${acc.domain} ${action === 'suspend' ? 'suspended' : 'reactivation requested'}`);
        void load();
      } else {
        window.alert(data.error || 'Action failed.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const badge = (status: string) =>
    status === 'active'
      ? 'bg-emerald-500/15 text-emerald-600'
      : status === 'suspended' || status === 'failed'
      ? 'bg-rose-500/15 text-rose-600'
      : status === 'deleted'
      ? 'bg-slate-500/15 text-slate-500'
      : 'bg-amber-500/15 text-amber-600';

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold">Hosting Accounts (MOFH)</h2>
          <p className="text-xs text-slate-500">Real hosting accounts created by users through MyOwnFreeHost.</p>
        </div>
        <div className="flex gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search domain, email, status"
              className="pl-8 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      {configured === false && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
          MOFH is not configured. Set MOFH_API_USERNAME, MOFH_API_PASSWORD, MOFH_PLAN (and MOFH_API_URL for the proxy) in
          Cloudflare Variables &amp; Secrets. See mofh-proxy/README.md.
        </div>
      )}
      {error && <p className="text-sm text-rose-600">{error}</p>}

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-slate-500 py-6">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading…
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-900 text-xs text-slate-500 text-left">
              <tr>
                <th className="px-3 py-2">Domain</th>
                <th className="px-3 py-2">User</th>
                <th className="px-3 py-2">vPanel Username</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Created</th>
                <th className="px-3 py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                    No hosting accounts yet.
                  </td>
                </tr>
              ) : (
                filtered.map((a) => (
                  <tr key={a.id} className="border-t border-slate-200 dark:border-slate-800 align-top">
                    <td className="px-3 py-2 font-semibold">{a.domain}</td>
                    <td className="px-3 py-2">{a.email}</td>
                    <td className="px-3 py-2 font-mono text-xs">
                      {a.username || '—'}
                      <span className="block text-slate-400">{a.mofhUsername}</span>
                    </td>
                    <td className="px-3 py-2">
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${badge(a.status)}`}>{a.status}</span>
                      {a.statusReason && <span className="block text-[11px] text-slate-500 mt-1 max-w-[220px]">{a.statusReason}</span>}
                    </td>
                    <td className="px-3 py-2 text-xs">{new Date(a.createdAt).toLocaleDateString()}</td>
                    <td className="px-3 py-2">
                      {busyId === a.id ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : a.status === 'active' || a.status === 'pending' ? (
                        <button type="button" onClick={() => void runAction(a, 'suspend')} className="text-xs font-bold text-rose-600 hover:underline">
                          Suspend
                        </button>
                      ) : a.status === 'suspended' ? (
                        <button type="button" onClick={() => void runAction(a, 'unsuspend')} className="text-xs font-bold text-emerald-600 hover:underline">
                          Unsuspend
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
