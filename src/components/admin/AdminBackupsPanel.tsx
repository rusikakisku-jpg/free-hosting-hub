'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Archive, ArrowLeft, CheckCircle2, Loader2, Search } from 'lucide-react';
import BackupsManager from '@/components/backups/BackupsManager';

export { Archive as AdminBackupsIcon };

interface Row {
  id: string;
  host: string;
  email: string;
  plan: string;
  status: string;
  automatic: boolean;
  count: number;
  lastAt: string;
  totalSize: number;
  running: boolean;
  lastFailed: boolean;
}

const fmtSize = (b: number) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(2)} GB` : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b ? `${Math.max(1, Math.round(b / 1024))} KB` : '—');
const fmtDate = (iso: string) => (iso ? new Date(iso).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Never');

/** Admin → Backups: backup status of every website; open one to back up, download, restore or delete. */
export default function AdminBackupsPanel({ onNotify }: { onNotify?: (m: string) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Row | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/backups', { credentials: 'include', cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'Could not load backups.');
      setRows(j.sites || []);
      setErrors(j.errors || []);
    } catch (e) {
      setErrors([e instanceof Error ? e.message : 'Could not load backups.']);
      setRows([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (rows || []).filter((r) => !q || r.host.includes(q) || r.email.toLowerCase().includes(q));
  }, [rows, query]);

  if (open) {
    return (
      <div className="space-y-4">
        <button type="button" onClick={() => { setOpen(null); void load(); }} className="inline-flex items-center gap-2 text-sm font-bold text-indigo-600 dark:text-indigo-400">
          <ArrowLeft className="w-4 h-4" /> All websites
        </button>
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white break-all">{open.host}</h2>
          <p className="text-sm text-slate-500">{open.email} · {open.plan === 'free' ? 'Free' : open.plan}</p>
        </div>
        <BackupsManager base="/api/admin/backups" siteId={open.id} onNotify={onNotify} />
      </div>
    );
  }

  const totals = (rows || []).reduce((t, r) => ({ size: t.size + r.totalSize, count: t.count + r.count, none: t.none + (r.count ? 0 : 1), failed: t.failed + (r.lastFailed ? 1 : 0) }), { size: 0, count: 0, none: 0, failed: 0 });

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center shadow-lg shadow-indigo-600/20 shrink-0">
          <Archive className="w-5 h-5" />
        </span>
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">Backups</h1>
          <p className="text-sm text-slate-500 mt-1">Paid websites are backed up every night at 02:40 (7 kept). Free websites: manual backups (2 kept). Backups of a deleted website are deleted with it.</p>
        </div>
      </div>
      {errors.map((e) => (
        <p key={e} className="text-sm text-rose-600 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" /> {e}
        </p>
      ))}
      {rows === null ? (
        <p className="text-sm text-slate-500 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading…
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              ['Backups stored', String(totals.count)],
              ['Space used', fmtSize(totals.size)],
              ['Websites without a backup', String(totals.none)],
              ['Last backup failed', String(totals.failed)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                <p className="text-xs font-semibold text-slate-500">{k}</p>
                <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">{v}</p>
              </div>
            ))}
          </div>
          <label className="relative block">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search website or owner" className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm" />
          </label>
          {list.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">No websites.</p>
          ) : (
            <ul className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              {list.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => setOpen(r)} className="w-full text-left p-4 grid grid-cols-1 md:grid-cols-[1.6fr_1fr_1fr_auto] gap-2 md:items-center hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-slate-900 dark:text-white truncate">{r.host}</p>
                      <p className="text-[11px] text-slate-500 truncate">{r.email} · {r.plan === 'free' ? 'Free · manual' : `${r.plan} · daily`}</p>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Last: <b>{fmtDate(r.lastAt)}</b>
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {r.count} backup{r.count === 1 ? '' : 's'} · {fmtSize(r.totalSize)}
                    </p>
                    <span className="text-xs font-bold">
                      {r.running ? (
                        <span className="inline-flex items-center gap-1 text-sky-600">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Running
                        </span>
                      ) : r.lastFailed ? (
                        <span className="inline-flex items-center gap-1 text-rose-600">
                          <AlertTriangle className="w-3.5 h-3.5" /> Failed
                        </span>
                      ) : r.count ? (
                        <span className="inline-flex items-center gap-1 text-emerald-600">
                          <CheckCircle2 className="w-3.5 h-3.5" /> OK
                        </span>
                      ) : (
                        <span className="text-slate-400">No backup</span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
