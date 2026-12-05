'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, BarChart3, CalendarClock, CheckCircle2, Globe, Loader2, PauseCircle, ShieldCheck } from 'lucide-react';
import { LiveBadge, TrafficDetail, TrafficDetailView, fmtNum } from '@/components/stats/TrafficCharts';
import { goToDashboardSection } from '@/lib/dashboardNav';

interface SiteRow {
  id: string;
  host: string;
  status: string;
  plan: string;
  pageViews30: number;
  visitors30: number;
  pageViewsToday: number;
  visitorsToday: number;
  onlineNow: number;
}
interface Activity {
  lastLoginAt: string;
  lastSeenAt: string;
  lastActiveAt: string;
  idleDays: number;
  state: 'active' | 'warned' | 'paused' | 'exempt' | 'no-free-sites';
  pauseOn: string;
  deleteOn: string;
  freeSites: { host: string; status: string }[];
  paidPlan: boolean;
}
interface Policy {
  enabled: boolean;
  warnDays: number;
  suspendDays: number;
  finalWarnDays: number;
  deleteDays: number;
}

const LIVE_MS = 10000;
const fmtDate = (iso: string) => (iso ? new Date(iso).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const fmtDay = (iso: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

/** Dashboard → Statistics: real-time visitors of the user's websites + account activity. */
export default function StatisticsPanel() {
  const [sites, setSites] = useState<SiteRow[]>([]);
  const [detail, setDetail] = useState<TrafficDetail | null>(null);
  const [host, setHost] = useState('');
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activity, setActivity] = useState<{ policy: Policy; activity: Activity } | null>(null);
  const [updated, setUpdated] = useState('');
  const busy = useRef(false);

  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const q = new URLSearchParams({ days: String(days) });
      if (host) q.set('host', host);
      const res = await fetch(`/api/account/traffic?${q}`, { credentials: 'include', cache: 'no-store' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || 'Could not load statistics.');
      setSites(j.sites || []);
      setDetail(j.detail || null);
      if (!host && j.detail?.host) setHost(j.detail.host);
      setUpdated(new Date().toISOString());
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load statistics.');
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, [host, days]);

  const loadActivity = useCallback(async () => {
    try {
      const res = await fetch('/api/account/activity', { credentials: 'include', cache: 'no-store' });
      const j = await res.json().catch(() => ({}));
      if (res.ok && j.ok) setActivity({ policy: j.policy, activity: j.activity });
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, LIVE_MS);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    void loadActivity();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void loadActivity();
    }, 60000);
    return () => clearInterval(t);
  }, [loadActivity]);

  const totalOnline = sites.reduce((a, s) => a + s.onlineNow, 0);
  const a = activity?.activity;
  const p = activity?.policy;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center shadow-lg shadow-indigo-600/20 shrink-0">
            <BarChart3 className="w-5 h-5" />
          </span>
          <div>
            <h1 className="text-2xl font-extrabold">Statistics</h1>
            <p className="text-sm text-slate-500 mt-1">Real-time visitors of your websites. Updates every 10 seconds{updated ? ` · last update ${new Date(updated).toLocaleTimeString()}` : ''}.</p>
          </div>
        </div>
        {sites.length > 0 && <LiveBadge count={totalOnline} />}
      </div>

      {a && p && (
        <div
          className={`rounded-2xl border p-4 sm:p-5 flex flex-col md:flex-row md:items-center gap-4 ${
            a.state === 'paused'
              ? 'border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/20'
              : a.state === 'warned'
                ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/20'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
          }`}
        >
          <span
            className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
              a.state === 'paused' ? 'bg-rose-500/15 text-rose-600' : a.state === 'warned' ? 'bg-amber-500/15 text-amber-600' : 'bg-emerald-500/15 text-emerald-600'
            }`}
          >
            {a.state === 'paused' ? <PauseCircle className="w-5 h-5" /> : a.state === 'warned' ? <AlertTriangle className="w-5 h-5" /> : a.state === 'exempt' ? <ShieldCheck className="w-5 h-5" /> : <CheckCircle2 className="w-5 h-5" />}
          </span>
          <div className="flex-1 min-w-0 text-sm">
            <p className="font-extrabold text-slate-900 dark:text-white">
              {a.state === 'exempt'
                ? 'Your paid plan keeps every website online — never paused for inactivity.'
                : a.state === 'no-free-sites'
                  ? 'Account active'
                  : a.state === 'paused'
                    ? 'Your free websites were paused for inactivity'
                    : a.state === 'warned'
                      ? `Action needed: your free websites will be paused on ${fmtDay(a.pauseOn)}`
                      : 'Your account is active'}
            </p>
            <p className="text-slate-600 dark:text-slate-300 mt-0.5">
              Last activity {fmtDate(a.lastActiveAt)}
              {a.lastLoginAt ? ` · last sign-in ${fmtDate(a.lastLoginAt)}` : ''}
              {p.enabled && a.state !== 'exempt' && a.state !== 'no-free-sites' && (
                <>
                  {' '}
                  · Free websites stay online while you sign in at least once every {p.warnDays} days (paused after {p.suspendDays} days, deleted after {p.deleteDays} days without activity).
                  {a.state === 'active' && <> Paused only if there is no activity until {fmtDay(a.pauseOn)}.</>}
                </>
              )}
            </p>
          </div>
          {p.enabled && a.state !== 'exempt' && a.state !== 'no-free-sites' && (
            <span className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 shrink-0">
              <CalendarClock className="w-4 h-4" /> {Math.max(0, p.suspendDays - a.idleDays)} days left
            </span>
          )}
        </div>
      )}

      {loading && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-12 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading statistics…
        </div>
      )}
      {error && !loading && <p className="text-sm text-rose-600">{error}</p>}

      {!loading && sites.length === 0 && !error && (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/60 py-12 px-6 text-center">
          <Globe className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="mt-3 text-sm font-bold">No websites yet</p>
          <p className="text-xs text-slate-500 mt-1">Create a website and its visitors appear here in real time.</p>
          <button type="button" onClick={() => goToDashboardSection('domains')} className="mt-4 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-extrabold">
            Create Website
          </button>
        </div>
      )}

      {sites.length > 0 && (
        <div className="flex gap-3 overflow-x-auto pb-1 -mx-1 px-1">
          {sites.map((s) => (
            <button
              key={s.host}
              type="button"
              onClick={() => setHost(s.host)}
              className={`text-left rounded-2xl border p-4 min-w-[220px] shrink-0 transition ${
                (host || detail?.host) === s.host
                  ? 'border-indigo-500 ring-2 ring-indigo-500/20 bg-white dark:bg-slate-900'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-indigo-300'
              }`}
            >
              <p className="text-sm font-extrabold text-slate-900 dark:text-white truncate">{s.host}</p>
              <p className="text-[11px] text-slate-500 mt-0.5 capitalize">
                {s.status === 'inactive' ? 'Paused (inactive)' : s.status} · {s.plan === 'free' ? 'Free' : s.plan}
              </p>
              <div className="mt-3 flex items-center gap-4 text-xs">
                <span>
                  <b className="text-slate-900 dark:text-white">{fmtNum(s.pageViewsToday)}</b> <span className="text-slate-500">views today</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className={`w-2 h-2 rounded-full ${s.onlineNow ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'}`} />
                  <b className="text-slate-900 dark:text-white">{s.onlineNow}</b> <span className="text-slate-500">online</span>
                </span>
              </div>
            </button>
          ))}
        </div>
      )}

      {detail && <TrafficDetailView detail={detail} days={days} onDays={setDays} />}
      {detail && (
        <p className="text-[11px] text-slate-400">
          Page views count real visitors opening pages; bots and files like images or CSS are not counted as views. Unique visitors are counted once per day without storing IP addresses.
        </p>
      )}
    </div>
  );
}
