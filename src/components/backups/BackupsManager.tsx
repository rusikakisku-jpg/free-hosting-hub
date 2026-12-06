'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Archive, CalendarClock, CheckCircle2, Database, Download, FolderOpen, Loader2, Plus, RotateCcw, Trash2, XCircle } from 'lucide-react';

interface Backup {
  id: string;
  kind: 'manual' | 'auto';
  status: 'running' | 'ok' | 'failed';
  createdAt: string;
  finishedAt?: string;
  size: number;
  error?: string;
  domains?: string[];
  databases?: string[];
}
interface ListData {
  backups: Backup[];
  running: boolean;
  restore: { id?: string; what?: string; status?: string; error?: string; startedAt?: string; finishedAt?: string };
  policy: { paid: boolean; automatic: boolean; keepAuto: number; keepManual: number };
}

const fmtSize = (b: number) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(2)} GB` : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const fmtDate = (iso?: string) => (iso ? new Date(iso).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const btn = 'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 disabled:opacity-50';

/**
 * Backups of one website: create, download, restore (files / databases / everything) and delete.
 * base = '/api/php/backups' (user) or '/api/admin/backups' (admin).
 */
export default function BackupsManager({ base, siteId, onNotify }: { base: string; siteId: string; onNotify?: (m: string) => void }) {
  const [data, setData] = useState<ListData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [restoreOf, setRestoreOf] = useState<Backup | null>(null);
  const [what, setWhat] = useState<'all' | 'files' | 'databases'>('all');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`${base}/list?siteId=${encodeURIComponent(siteId)}`, { credentials: 'include', cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'Could not load backups.');
      setData(j);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load backups.');
    }
  }, [base, siteId]);

  const working = Boolean(data && (data.running || data.backups.some((b) => b.status === 'running') || data.restore?.status === 'running'));
  useEffect(() => {
    setData(null);
    void load();
  }, [load]);
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [working, load]);

  const post = async (action: string, body: object, key: string) => {
    setBusy(key);
    setMsg(null);
    try {
      const r = await fetch(`${base}/${action}`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ siteId, ...body }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'Something went wrong.');
      if (j.url) {
        window.location.href = j.url;
      } else {
        setMsg({ ok: true, text: j.message || 'Done.' });
        onNotify?.(j.message || 'Done.');
      }
      setTimeout(() => void load(), 1200);
      return true;
    } catch (e) {
      const text = e instanceof Error ? e.message : 'Something went wrong.';
      setMsg({ ok: false, text });
      onNotify?.(text);
      return false;
    } finally {
      setBusy('');
    }
  };

  const okBackups = (data?.backups || []).filter((b) => b.status === 'ok');
  const p = data?.policy;
  const r = data?.restore;

  return (
    <div className="space-y-4">
      {p && (
        <div className="rounded-2xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/70 dark:bg-indigo-950/20 p-4 flex flex-col sm:flex-row sm:items-center gap-3">
          <CalendarClock className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <div className="text-sm flex-1">
            <p className="font-bold text-slate-900 dark:text-white">
              {p.automatic ? 'Automatic daily backups are on' : 'Manual backups (free plan)'}
            </p>
            <p className="text-slate-600 dark:text-slate-300">
              {p.automatic
                ? `Every night your files and databases are backed up. The newest ${p.keepAuto} daily backups and ${p.keepManual} manual backups are kept.`
                : `Create a backup before big changes. The newest ${p.keepManual} backups are kept. Paid plans get automatic daily backups.`}
            </p>
          </div>
          <button
            type="button"
            disabled={busy !== '' || working}
            onClick={() => void post('create', {}, 'create')}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-extrabold shadow-lg shadow-indigo-600/20 disabled:opacity-60 shrink-0"
          >
            {busy === 'create' || data?.running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            {data?.running ? 'Backing up…' : 'Create backup now'}
          </button>
        </div>
      )}

      {r?.status === 'running' && (
        <div className="rounded-2xl border border-sky-200 dark:border-sky-900/60 bg-sky-50 dark:bg-sky-950/20 p-4 text-sm flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-sky-600" /> Restoring backup {r.id}… Please wait.
        </div>
      )}
      {r?.status === 'ok' && r.finishedAt && Date.now() - new Date(r.finishedAt).getTime() < 3600000 && (
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/20 p-4 text-sm flex items-center gap-2 text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4" /> Restore finished ({fmtDate(r.finishedAt)}).
        </div>
      )}
      {r?.status === 'failed' && r.finishedAt && Date.now() - new Date(r.finishedAt).getTime() < 3600000 && (
        <div className="rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/20 p-4 text-sm flex items-center gap-2 text-rose-700">
          <AlertTriangle className="w-4 h-4" /> Restore failed: {r.error}
        </div>
      )}
      {msg && <p className={`text-sm ${msg.ok ? 'text-emerald-600' : 'text-rose-600'}`}>{msg.text}</p>}
      {error && <p className="text-sm text-rose-600">{error}</p>}
      {!data && !error && (
        <p className="text-sm text-slate-500 flex items-center gap-2 py-6 justify-center">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading backups…
        </p>
      )}

      {data && data.backups.length === 0 && (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 py-10 px-6 text-center">
          <Archive className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="mt-3 text-sm font-bold">No backups yet</p>
          <p className="text-xs text-slate-500 mt-1">Create your first backup: website files and all MySQL databases in one file.</p>
        </div>
      )}

      {data && data.backups.length > 0 && (
        <ul className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {data.backups.map((b) => (
            <li key={b.id} className="p-4 flex flex-col lg:flex-row lg:items-center gap-3">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <span
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    b.status === 'ok' ? 'bg-emerald-500/10 text-emerald-600' : b.status === 'running' ? 'bg-sky-500/10 text-sky-600' : 'bg-rose-500/10 text-rose-600'
                  }`}
                >
                  {b.status === 'running' ? <Loader2 className="w-5 h-5 animate-spin" /> : b.status === 'ok' ? <Archive className="w-5 h-5" /> : <XCircle className="w-5 h-5" />}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
                    {fmtDate(b.createdAt)}
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${b.kind === 'auto' ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300' : 'bg-slate-500/15 text-slate-600 dark:text-slate-300'}`}>
                      {b.kind === 'auto' ? 'Daily' : 'Manual'}
                    </span>
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap gap-x-3 gap-y-1">
                    {b.status === 'running' && <span>Creating…</span>}
                    {b.status === 'failed' && <span className="text-rose-600">Failed: {b.error}</span>}
                    {b.status === 'ok' && (
                      <>
                        <span>{fmtSize(b.size)}</span>
                        <span className="inline-flex items-center gap-1">
                          <FolderOpen className="w-3.5 h-3.5" /> Files
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Database className="w-3.5 h-3.5" /> {(b.databases || []).length} database{(b.databases || []).length === 1 ? '' : 's'}
                        </span>
                      </>
                    )}
                  </p>
                </div>
              </div>
              {b.status !== 'running' && (
                <div className="flex flex-wrap gap-2 shrink-0">
                  {b.status === 'ok' && (
                    <>
                      <button type="button" disabled={busy !== ''} onClick={() => void post('download', { id: b.id }, `dl:${b.id}`)} className={btn}>
                        {busy === `dl:${b.id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} Download
                      </button>
                      <button
                        type="button"
                        disabled={busy !== '' || working}
                        onClick={() => {
                          setWhat('all');
                          setRestoreOf(b);
                        }}
                        className={btn}
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Restore
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={busy !== ''}
                    onClick={() => {
                      if (window.confirm(`Delete the backup from ${fmtDate(b.createdAt)}? This cannot be undone.`)) void post('delete', { id: b.id }, `del:${b.id}`);
                    }}
                    className={`${btn} text-rose-600`}
                  >
                    {busy === `del:${b.id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />} Delete
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {okBackups.length > 0 && <p className="text-[11px] text-slate-400">Download gives a .tar file with your website files (files-*.tar.gz) and databases (db-*.sql.gz). Backups are stored on our server, separate from your website.</p>}

      {restoreOf && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="max-w-md w-full rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <div>
              <p className="text-lg font-extrabold text-slate-900 dark:text-white">Restore backup</p>
              <p className="text-sm text-slate-500 mt-1">From {fmtDate(restoreOf.createdAt)}. What should be put back?</p>
            </div>
            <div className="space-y-2">
              {(
                [
                  ['all', 'Everything', 'Website files and all databases'],
                  ['files', 'Website files only', 'public_html is replaced with the backup'],
                  ['databases', 'Databases only', 'Every database in the backup is replaced'],
                ] as const
              ).map(([id, title, sub]) => (
                <label key={id} className={`flex items-start gap-3 p-3 rounded-2xl border cursor-pointer ${what === id ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/30' : 'border-slate-200 dark:border-slate-700'}`}>
                  <input type="radio" name="restore-what" checked={what === id} onChange={() => setWhat(id)} className="mt-1 accent-indigo-600" />
                  <span>
                    <span className="block text-sm font-bold text-slate-900 dark:text-white">{title}</span>
                    <span className="block text-xs text-slate-500">{sub}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="text-xs text-amber-700 dark:text-amber-400 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" /> Changes made after this backup will be lost. Tip: create a new backup first.
            </p>
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setRestoreOf(null)} className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold">
                Cancel
              </button>
              <button
                type="button"
                disabled={busy !== ''}
                onClick={() => void post('restore', { id: restoreOf.id, what }, 'restore').then((ok) => ok && setRestoreOf(null))}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-extrabold disabled:opacity-60"
              >
                {busy === 'restore' ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />} Restore now
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
