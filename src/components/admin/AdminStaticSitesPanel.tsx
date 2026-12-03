'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, FileCode2, Loader2, RefreshCw, Search } from 'lucide-react';

export { FileCode2 as AdminStaticSitesIcon };

interface AdminStaticSite {
  id: string;
  email: string;
  host: string;
  url: string;
  status: string;
  statusReason: string;
  bytesUsed: number;
  filesCount: number;
  createdAt: string;
  domains: { hostname: string; status: string }[];
}

function formatBytes(n: number): string {
  if (!n) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Admin view of static websites (R2): search, suspend, unsuspend and delete (for abuse reports).
 */
export default function AdminStaticSitesPanel({ onNotify }: { onNotify?: (msg: string) => void }) {
  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [domains, setDomains] = useState<string[]>([]);
  const [sites, setSites] = useState<AdminStaticSite[]>([]);
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/static-sites', { credentials: 'same-origin', cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        enabled?: boolean;
        domains?: string[];
        sites?: AdminStaticSite[];
        error?: string;
      };
      if (data.ok) {
        setEnabled(Boolean(data.enabled));
        setDomains(data.domains || []);
        setSites(data.sites || []);
        setError('');
      } else {
        setError(data.error || 'Could not load static websites.');
      }
    } catch {
      setError('Could not load static websites.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sites;
    return sites.filter(
      (s) =>
        s.host.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        s.domains.some((d) => d.hostname.toLowerCase().includes(q)),
    );
  }, [sites, query]);

  const act = async (site: AdminStaticSite, action: 'suspend' | 'unsuspend' | 'delete') => {
    let reason = '';
    if (action === 'suspend') {
      const input = window.prompt(`Suspend ${site.host}? Reason (shown to the user):`, 'Abuse / Terms of Service violation');
      if (input === null) return;
      reason = input;
    }
    if (action === 'delete' && !window.confirm(`Permanently delete ${site.host} and all its files?`)) return;
    setBusyId(site.id);
    try {
      const res = await fetch('/api/admin/static-sites/action', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ siteId: site.id, action, reason }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (data.ok) {
        onNotify?.(`${site.host}: ${action} done.`);
        await load();
      } else {
        setError(data.error || 'Action failed.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const totalBytes = sites.reduce((sum, s) => sum + (s.bytesUsed || 0), 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold">Static Websites</h2>
          <p className="text-sm text-slate-500">
            {sites.length} websites · {formatBytes(totalBytes)} stored
            {domains.length > 0 ? ` · domains: ${domains.join(', ')}` : ''}
          </p>
        </div>
        <div className="flex gap-2">
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
            <Search className="w-4 h-4 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search site, email or domain"
              className="bg-transparent text-sm outline-none"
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

      {enabled === false && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-300">
          Static hosting is OFF. Attach the R2 bucket binding <b>SITES_BUCKET</b> and set <b>STATIC_SITE_DOMAINS</b> in Cloudflare to
          turn it on.
        </div>
      )}
      {error && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">{error}</div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-slate-500 py-10 justify-center">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading…
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-900 text-left text-xs text-slate-500">
              <tr>
                <th className="p-3">Website</th>
                <th className="p-3">Owner</th>
                <th className="p-3">Usage</th>
                <th className="p-3">Status</th>
                <th className="p-3">Created</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => (
                <tr key={s.id} className="border-t border-slate-100 dark:border-slate-800 align-top">
                  <td className="p-3">
                    <a href={s.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-indigo-600 inline-flex items-center gap-1 break-all">
                      {s.host} <ExternalLink className="w-3 h-3" />
                    </a>
                    {s.domains.map((d) => (
                      <div key={d.hostname} className="text-xs text-slate-500 break-all">
                        ↳ {d.hostname} ({d.status})
                      </div>
                    ))}
                  </td>
                  <td className="p-3 text-xs break-all">{s.email}</td>
                  <td className="p-3 text-xs whitespace-nowrap">
                    {formatBytes(s.bytesUsed)} · {s.filesCount} files
                  </td>
                  <td className="p-3 text-xs">
                    <span className={s.status === 'active' ? 'text-emerald-600 font-bold' : 'text-rose-600 font-bold'}>{s.status}</span>
                    {s.statusReason && <div className="text-slate-500">{s.statusReason}</div>}
                  </td>
                  <td className="p-3 text-xs whitespace-nowrap">{String(s.createdAt || '').slice(0, 10)}</td>
                  <td className="p-3 text-right whitespace-nowrap space-x-2">
                    {busyId === s.id ? (
                      <Loader2 className="w-4 h-4 animate-spin inline" />
                    ) : (
                      <>
                        {s.status === 'active' ? (
                          <button type="button" onClick={() => void act(s, 'suspend')} className="text-xs font-bold text-amber-600">
                            Suspend
                          </button>
                        ) : (
                          <button type="button" onClick={() => void act(s, 'unsuspend')} className="text-xs font-bold text-emerald-600">
                            Unsuspend
                          </button>
                        )}
                        <button type="button" onClick={() => void act(s, 'delete')} className="text-xs font-bold text-rose-600">
                          Delete
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-sm text-slate-500">
                    No static websites found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
