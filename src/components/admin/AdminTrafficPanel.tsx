'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BarChart3, Eye, HardDrive, Loader2, Radio, Search, Users } from 'lucide-react';
import { BarChart, LiveBadge, StatTile, TrafficDetail, TrafficDetailView, fmtBytes, fmtNum } from '@/components/stats/TrafficCharts';

export { BarChart3 as AdminTrafficIcon };

interface SiteRow {
  id: string;
  host: string;
  email: string;
  status: string;
  plan: string;
  pageViews: number;
  visitors: number;
  requests: number;
  bytes: number;
  botRequests: number;
  pageViewsToday: number;
  visitorsToday: number;
  onlineNow: number;
}
interface Overview {
  days: number;
  totals: { pageViews: number; visitors: number; requests: number; bytes: number; pageViewsToday: number; visitorsToday: number; onlineNow: number };
  series?: { day: string; pageViews: number; visitors: number; requests: number }[];
  lastHour?: { minute: string; pageViews: number }[];
  sites: SiteRow[];
  updatedAt: string;
}

const LIVE_MS = 10000;
const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const shortMinute = (m: string) => new Date(`${m}:00Z`).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/** Admin → Website Traffic: live visitors and page views of every website (refreshes every 10 s). */
export default function AdminTrafficPanel({ email, compact = false }: { email?: string; compact?: boolean }) {
  const [data, setData] = useState<Overview | null>(null);
  const [detail, setDetail] = useState<TrafficDetail | null>(null);
  const [host, setHost] = useState('');
  const [days, setDays] = useState(30);
  const [metric, setMetric] = useState<'pageViews' | 'visitors' | 'requests'>('pageViews');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const busy = useRef(false);

  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const q = new URLSearchParams({ days: String(days) });
      if (host) q.set('host', host);
      else if (email) q.set('email', email);
      const res = await fetch(`/api/admin/traffic?${q}`, { credentials: 'include', cache: 'no-store' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || 'Could not load traffic.');
      if (host) setDetail(j.detail);
      else setData(j);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load traffic.');
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, [days, host, email]);

  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, LIVE_MS);
    return () => clearInterval(t);
  }, [load]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.sites || []).filter((s) => !q || s.host.includes(q) || s.email.toLowerCase().includes(q));
  }, [data, query]);

  if (host) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button type="button" onClick={() => { setHost(''); setDetail(null); }} className="inline-flex items-center gap-2 text-sm font-bold text-indigo-600 dark:text-indigo-400">
            <ArrowLeft className="w-4 h-4" /> All websites
          </button>
          <p className="font-extrabold text-slate-900 dark:text-white break-all">{host}</p>
        </div>
        {detail ? <TrafficDetailView detail={detail} days={days} onDays={setDays} /> : <Loader2 className="w-5 h-5 animate-spin text-slate-400" />}
      </div>
    );
  }

  const t = data?.totals;
  return (
    <div className="space-y-5">
      {!compact && (
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center shadow-lg shadow-indigo-600/20 shrink-0">
              <BarChart3 className="w-5 h-5" />
            </span>
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">Website Traffic</h1>
              <p className="text-sm text-slate-500 mt-1">Real-time visitors of every hosted website. Updates every 10 seconds{data ? ` · ${new Date(data.updatedAt).toLocaleTimeString()}` : ''}.</p>
            </div>
          </div>
          {t && <LiveBadge count={t.onlineNow} />}
        </div>
      )}
      {error && <p className="text-sm text-rose-600">{error}</p>}
      {loading && !data && (
        <div className="py-10 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading traffic…
        </div>
      )}
      {t && (
        <div className={`grid gap-3 ${compact ? 'grid-cols-2' : 'grid-cols-2 lg:grid-cols-4'}`}>
          <StatTile icon={Radio} label="Online now" value={fmtNum(t.onlineNow)} sub="Last 5 minutes" />
          <StatTile icon={Eye} label="Page views today" value={fmtNum(t.pageViewsToday)} sub={`${fmtNum(t.pageViews)} in ${days} days`} />
          <StatTile icon={Users} label="Visitors today" value={fmtNum(t.visitorsToday)} sub={`${fmtNum(t.visitors)} in ${days} days`} />
          <StatTile icon={HardDrive} label={`Data sent (${days} days)`} value={fmtBytes(t.bytes)} sub={`${fmtNum(t.requests)} requests`} />
        </div>
      )}
      {!compact && data?.series && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <div className="xl:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <p className="text-sm font-extrabold text-slate-900 dark:text-white">All websites · per day</p>
              <div className="flex flex-wrap gap-2">
                <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80">
                  {(['pageViews', 'visitors', 'requests'] as const).map((m) => (
                    <button key={m} type="button" onClick={() => setMetric(m)} className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${metric === m ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>
                      {{ pageViews: 'Views', visitors: 'Visitors', requests: 'Requests' }[m]}
                    </button>
                  ))}
                </div>
                <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80">
                  {[7, 30, 90].map((d) => (
                    <button key={d} type="button" onClick={() => setDays(d)} className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${days === d ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>
                      {d}d
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <BarChart data={data.series.map((s) => ({ key: s.day, value: s[metric] }))} label={{ pageViews: 'Page views', visitors: 'Unique visitors', requests: 'Requests' }[metric]} formatX={shortDay} height={200} />
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <p className="text-sm font-extrabold text-slate-900 dark:text-white mb-4">Page views · last 60 minutes</p>
            <BarChart data={(data.lastHour || []).map((m) => ({ key: m.minute, value: m.pageViews }))} label="Page views" formatX={shortMinute} height={200} tickEvery={20} />
          </div>
        </div>
      )}

      {data && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800">
            <p className="text-sm font-extrabold text-slate-900 dark:text-white">Websites ({rows.length})</p>
            {!compact && (
              <label className="relative sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search website or owner" className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
              </label>
            )}
          </div>
          {rows.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No websites.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((s) => (
                <li key={s.host}>
                  <button type="button" onClick={() => setHost(s.host)} className="w-full text-left p-4 grid grid-cols-2 md:grid-cols-6 gap-3 items-center hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <div className="col-span-2 min-w-0">
                      <p className="text-sm font-extrabold text-slate-900 dark:text-white truncate">{s.host}</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {s.email} · {s.plan === 'free' ? 'Free' : s.plan} · {s.status === 'inactive' ? 'paused (inactive)' : s.status}
                      </p>
                    </div>
                    <p className="text-xs">
                      <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                        <span className={`w-2 h-2 rounded-full ${s.onlineNow ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'}`} />
                        {s.onlineNow}
                      </span>{' '}
                      <span className="text-slate-500">online</span>
                    </p>
                    <p className="text-xs">
                      <b className="text-slate-900 dark:text-white">{fmtNum(s.pageViewsToday)}</b> <span className="text-slate-500">views today</span>
                    </p>
                    <p className="text-xs">
                      <b className="text-slate-900 dark:text-white">{fmtNum(s.visitorsToday)}</b> <span className="text-slate-500">visitors today</span>
                    </p>
                    <p className="text-xs">
                      <b className="text-slate-900 dark:text-white">{fmtNum(s.pageViews)}</b> <span className="text-slate-500">views · {fmtBytes(s.bytes)}</span>
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
