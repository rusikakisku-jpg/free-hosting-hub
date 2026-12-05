'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, PauseCircle, Play, Save, Search, ShieldCheck, UserCheck, Users } from 'lucide-react';

export { UserCheck as AdminActivityIcon };

interface Policy {
  enabled: boolean;
  warnDays: number;
  suspendDays: number;
  finalWarnDays: number;
  deleteDays: number;
}
interface Row {
  email: string;
  name: string;
  registeredAt: string;
  lastLoginAt: string;
  lastSeenAt: string;
  lastActiveAt: string;
  idleDays: number | null;
  state: 'active' | 'warned' | 'paused' | 'exempt' | 'no-free-sites';
  sites: number;
  freeSites: number;
  pausedSites: number;
  pauseOn: string;
  deleteOn: string;
}

const STATE: Record<string, [string, string]> = {
  active: ['Active', 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'],
  warned: ['Warned', 'bg-amber-500/15 text-amber-700 dark:text-amber-400'],
  paused: ['Paused', 'bg-rose-500/15 text-rose-700 dark:text-rose-400'],
  exempt: ['Paid · exempt', 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'],
  'no-free-sites': ['No free website', 'bg-slate-500/15 text-slate-600 dark:text-slate-300'],
};
const fmt = (iso: string) => (iso ? new Date(iso).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const fmtDay = (iso: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

/** Admin → User Activity: last sign-in / dashboard visit of every user and the inactivity policy for free websites. */
export default function AdminActivityPanel({ onNotify, onOpenUser }: { onNotify?: (m: string) => void; onOpenUser?: (email: string) => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [draft, setDraft] = useState<Policy | null>(null);
  const [lastJob, setLastJob] = useState('');
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams();
      if (filter) q.set('state', filter);
      if (query.trim()) q.set('q', query.trim());
      const res = await fetch(`/api/admin/activity?${q}`, { credentials: 'include', cache: 'no-store' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || 'Could not load user activity.');
      setRows(j.users || []);
      setCounts(j.counts || {});
      setPolicy(j.policy);
      setDraft((d) => d || j.policy);
      setLastJob(j.lastJobAt || '');
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load user activity.');
    } finally {
      setLoading(false);
    }
  }, [filter, query]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 250);
    const i = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 30000);
    return () => {
      clearTimeout(t);
      clearInterval(i);
    };
  }, [load]);

  const post = async (path: string, body: object, key: string) => {
    setBusy(key);
    try {
      const res = await fetch(path, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || 'Request failed.');
      onNotify?.(j.message || 'Saved.');
      if (j.policy) setDraft(j.policy);
      await load();
    } catch (e) {
      onNotify?.(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      setBusy('');
    }
  };

  const num = (k: keyof Omit<Policy, 'enabled'>, label: string) => (
    <label className="block">
      <span className="text-[11px] font-semibold text-slate-500">{label}</span>
      <div className="mt-1 flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 overflow-hidden">
        <input
          type="number"
          min={7}
          max={730}
          value={draft?.[k] ?? ''}
          onChange={(e) => setDraft((d) => (d ? { ...d, [k]: Number(e.target.value) } : d))}
          className="w-full px-3 py-2 text-sm bg-transparent outline-none"
        />
        <span className="px-3 text-xs text-slate-400">days</span>
      </div>
    </label>
  );

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-500 text-white flex items-center justify-center shadow-lg shadow-emerald-600/20 shrink-0">
          <UserCheck className="w-5 h-5" />
        </span>
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">User Activity</h1>
          <p className="text-sm text-slate-500 mt-1">Last sign-in and dashboard visit of every user, and the inactivity policy for free websites. Users with a paid plan are never paused.</p>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {(
          [
            ['Active in 24 h', counts.active24h || 0, Users, 'text-indigo-600'],
            ['Active', counts.active || 0, CheckCircle2, 'text-emerald-600'],
            ['Warned', counts.warned || 0, AlertTriangle, 'text-amber-600'],
            ['Paused', counts.paused || 0, PauseCircle, 'text-rose-600'],
            ['Paid · exempt', counts.exempt || 0, ShieldCheck, 'text-indigo-600'],
          ] as const
        ).map(([label, value, Icon, tone]) => (
          <div key={label} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="flex items-center gap-2 text-xs font-semibold text-slate-500">
              <Icon className={`w-4 h-4 ${tone}`} /> {label}
            </p>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">{value}</p>
          </div>
        ))}
      </div>

      {draft && policy && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-extrabold text-slate-900 dark:text-white">Inactivity policy (free websites)</p>
              <p className="text-xs text-slate-500 mt-0.5">Activity = signing in or opening the dashboard. Signing in reactivates paused websites instantly. Last check: {fmt(lastJob)} (runs every hour).</p>
            </div>
            <label className="inline-flex items-center gap-2 text-sm font-bold cursor-pointer">
              <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} className="w-4 h-4 accent-indigo-600" />
              Enabled
            </label>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {num('warnDays', 'Warning email after')}
            {num('suspendDays', 'Pause website after')}
            {num('finalWarnDays', 'Final notice after')}
            {num('deleteDays', 'Delete website after')}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy !== ''} onClick={() => void post('/api/admin/activity/settings', draft, 'save')} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-extrabold disabled:opacity-60">
              {busy === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save policy
            </button>
            <button
              type="button"
              disabled={busy !== ''}
              onClick={() => {
                if (window.confirm('Run the inactivity check now? Emails, pauses and deletions that are due will happen now.')) void post('/api/admin/activity/run', {}, 'run');
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-700 dark:text-slate-200 disabled:opacity-60"
            >
              {busy === 'run' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />} Run check now
            </button>
          </div>
        </div>
      )}

      <div className="space-y-3">
        <div className="flex flex-col md:flex-row md:items-center gap-3">
          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 overflow-x-auto">
            {[['', 'All'], ['active', 'Active'], ['warned', 'Warned'], ['paused', 'Paused'], ['exempt', 'Paid'], ['no-free-sites', 'No free site']].map(([id, label]) => (
              <button key={id} type="button" onClick={() => setFilter(id)} className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap ${filter === id ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>
                {label}
              </button>
            ))}
          </div>
          <label className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search email or name" className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm" />
          </label>
        </div>
        {error && <p className="text-sm text-rose-600">{error}</p>}
        {loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-sm text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading…
          </div>
        ) : rows.length === 0 ? (
          <p className="text-sm text-slate-500 py-6 text-center">No users.</p>
        ) : (
          <ul className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
            {rows.map((u) => (
              <li key={u.email} className="p-4 flex flex-col lg:flex-row lg:items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => onOpenUser?.(u.email)} className="text-sm font-extrabold text-slate-900 dark:text-white hover:text-indigo-600 break-all text-left">
                      {u.name ? `${u.name} · ` : ''}
                      {u.email}
                    </button>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${STATE[u.state]?.[1]}`}>{STATE[u.state]?.[0]}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Last sign-in {fmt(u.lastLoginAt)} · last seen {fmt(u.lastSeenAt)}
                    {u.idleDays !== null && <> · <b className="text-slate-700 dark:text-slate-200">{u.idleDays} days</b> inactive</>}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {u.sites} website{u.sites === 1 ? '' : 's'} ({u.freeSites} free{u.pausedSites ? `, ${u.pausedSites} paused` : ''})
                    {u.pauseOn && policy?.enabled && <> · pause on {fmtDay(u.pauseOn)}</>}
                    {u.deleteOn && policy?.enabled && <> · delete on {fmtDay(u.deleteOn)}</>}
                  </p>
                </div>
                {(u.state === 'warned' || u.state === 'paused' || (u.idleDays ?? 0) > 0) && u.state !== 'exempt' && (
                  <button
                    type="button"
                    disabled={busy !== ''}
                    onClick={() => void post('/api/admin/activity/user', { email: u.email, action: 'mark-active' }, `m:${u.email}`)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 shrink-0 disabled:opacity-50"
                  >
                    {busy === `m:${u.email}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserCheck className="w-3.5 h-3.5" />} Mark active
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** One user's activity (admin user details popup). */
export function AdminUserActivitySummary({ email }: { email: string }) {
  const [a, setA] = useState<{ state: string; lastLoginAt: string; lastSeenAt: string; idleDays: number; pauseOn: string; deleteOn: string; paidPlan: boolean } | null>(null);
  const [p, setP] = useState<Policy | null>(null);
  useEffect(() => {
    void fetch(`/api/admin/activity?email=${encodeURIComponent(email)}`, { credentials: 'include', cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        if (j?.ok) {
          setA(j.activity);
          setP(j.policy);
        }
      })
      .catch(() => undefined);
  }, [email]);
  if (!a) return <p className="text-xs text-slate-500">Loading activity…</p>;
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
      {[
        ['Status', STATE[a.state]?.[0] || a.state],
        ['Last sign-in', fmt(a.lastLoginAt)],
        ['Last seen', fmt(a.lastSeenAt)],
        [a.state === 'paused' ? 'Delete on' : 'Pause on', p?.enabled && a.state !== 'exempt' && a.state !== 'no-free-sites' ? fmtDay(a.state === 'paused' ? a.deleteOn : a.pauseOn) : '—'],
      ].map(([k, v]) => (
        <div key={k} className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
          <p className="text-slate-500">{k}</p>
          <p className="font-bold text-slate-900 dark:text-white mt-0.5 break-words">{v}</p>
        </div>
      ))}
    </div>
  );
}
