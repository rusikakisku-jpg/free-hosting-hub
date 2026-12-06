'use client';

import React, { useEffect, useState } from 'react';
import { Archive, BarChart3, CheckCircle2, Database, ExternalLink, Eye, FolderOpen, Globe, HardDrive, History, Loader2, PauseCircle, Plus, Radio, Server, Users } from 'lucide-react';
import { goToDashboardSection } from '@/lib/dashboardNav';
import { fmtNum } from '@/components/stats/TrafficCharts';

interface Site {
  id: string;
  host: string;
  url: string;
  status: string;
  plan?: string;
  createdAt?: string;
}
interface Usage {
  diskUsedMb: number;
  diskQuotaMb: number;
  databases: number;
}
interface TrafficSite {
  host: string;
  pageViewsToday: number;
  visitorsToday: number;
  onlineNow: number;
}

const fmtMb = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);
const fmtDate = (iso?: string) => (iso ? new Date(iso).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

/** Dashboard → Overview with real data: websites, storage, databases, visitors, activity and recent sign-ins. */
export default function OverviewPanel({ name }: { name?: string }) {
  const [sites, setSites] = useState<Site[] | null>(null);
  const [usage, setUsage] = useState<Record<string, Usage>>({});
  const [traffic, setTraffic] = useState<Record<string, TrafficSite>>({});
  const [activity, setActivity] = useState<{ state: string; idleDays: number; pauseOn: string } | null>(null);
  const [policy, setPolicy] = useState<{ enabled: boolean; warnDays: number; suspendDays: number } | null>(null);
  const [logins, setLogins] = useState<{ at: string; browser: string; os: string; city: string; country: string; result: string }[]>([]);

  useEffect(() => {
    let alive = true;
    void fetch('/api/php', { credentials: 'include', cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        if (!alive) return;
        const list: Site[] = (j?.sites || []).filter((s: Site) => s.status !== 'failed');
        setSites(list);
        for (const s of list) {
          void fetch(`/api/php/usage?siteId=${encodeURIComponent(s.id)}`, { credentials: 'include', cache: 'no-store' })
            .then((r) => r.json())
            .then((u) => {
              const d = u?.usage || u || {};
              if (alive && u?.ok !== false)
                setUsage((m) => ({ ...m, [s.id]: { diskUsedMb: Number(d.diskUsedMb || 0), diskQuotaMb: Number(d.diskQuotaMb || 0), databases: Array.isArray(d.databases) ? d.databases.length : Number(d.databases || 0) } }));
            })
            .catch(() => undefined);
        }
      })
      .catch(() => alive && setSites([]));
    const loadTraffic = () =>
      fetch('/api/account/traffic', { credentials: 'include', cache: 'no-store' })
        .then((r) => r.json())
        .then((j) => alive && j?.ok && setTraffic(Object.fromEntries((j.sites || []).map((s: TrafficSite) => [s.host, s]))))
        .catch(() => undefined);
    void loadTraffic();
    const t = setInterval(() => document.visibilityState === 'visible' && void loadTraffic(), 15000);
    void fetch('/api/account/activity', { credentials: 'include', cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        if (alive && j?.ok) {
          setActivity(j.activity);
          setPolicy(j.policy);
        }
      })
      .catch(() => undefined);
    void fetch('/api/account/login-history', { credentials: 'include', cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => alive && j?.ok && setLogins((j.events || []).slice(0, 4)))
      .catch(() => undefined);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const list = sites || [];
  const diskUsed = Object.values(usage).reduce((a, u) => a + u.diskUsedMb, 0);
  const diskQuota = Object.values(usage).reduce((a, u) => a + u.diskQuotaMb, 0);
  const dbCount = Object.values(usage).reduce((a, u) => a + u.databases, 0);
  const tv = Object.values(traffic);
  const viewsToday = tv.reduce((a, s) => a + s.pageViewsToday, 0);
  const visitorsToday = tv.reduce((a, s) => a + s.visitorsToday, 0);
  const online = tv.reduce((a, s) => a + s.onlineNow, 0);
  const active = list.filter((s) => s.status === 'active').length;
  const paused = list.filter((s) => s.status === 'inactive').length;

  const tiles: [React.ComponentType<{ className?: string }>, string, string, string][] = [
    [Server, 'Websites', String(list.length), `${active} active${paused ? ` · ${paused} paused` : ''}`],
    [HardDrive, 'Storage used', diskQuota ? fmtMb(diskUsed) : '—', diskQuota ? `of ${fmtMb(diskQuota)}` : 'Across your websites'],
    [Database, 'MySQL databases', String(dbCount), 'Manage in MySQL Databases'],
    [Eye, 'Page views today', fmtNum(viewsToday), `${fmtNum(visitorsToday)} visitors · ${online} online now`],
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold">Welcome back{name ? `, ${name.split(' ')[0]}` : ''} 👋</h1>
          <p className="text-sm text-slate-500 mt-1">Everything about your hosting at a glance.</p>
        </div>
        <button type="button" onClick={() => goToDashboardSection('domains')} className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-extrabold shadow-lg shadow-indigo-600/20">
          <Plus className="w-4 h-4" /> Create Website
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {tiles.map(([Icon, label, value, sub]) => (
          <div key={label} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 min-w-0">
            <p className="flex items-center gap-2 text-xs font-semibold text-slate-500">
              <Icon className="w-4 h-4 text-indigo-500 shrink-0" /> <span className="truncate">{label}</span>
            </p>
            <p className="mt-2 text-2xl font-extrabold tracking-tight">{sites === null ? <Loader2 className="w-5 h-5 animate-spin text-slate-300" /> : value}</p>
            <p className="text-[11px] text-slate-500 mt-0.5 truncate">{sub}</p>
          </div>
        ))}
      </div>

      {activity && policy?.enabled && (activity.state === 'warned' || activity.state === 'paused') && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/20 p-4 text-sm flex items-center gap-3">
          <PauseCircle className="w-5 h-5 text-amber-600 shrink-0" />
          <p className="flex-1">{activity.state === 'paused' ? 'Some free websites were paused for inactivity and are being reactivated now that you are signed in.' : 'Your free websites will be paused soon for inactivity. You are signed in now, so they stay online.'}</p>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="p-4 flex items-center justify-between border-b border-slate-100 dark:border-slate-800">
            <p className="text-sm font-extrabold">Your websites</p>
            <button type="button" onClick={() => goToDashboardSection('hosting')} className="text-xs font-bold text-indigo-600 dark:text-indigo-400">
              Manage all
            </button>
          </div>
          {sites === null ? (
            <p className="p-6 text-sm text-slate-500 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading…
            </p>
          ) : list.length === 0 ? (
            <div className="p-8 text-center">
              <Globe className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="mt-2 text-sm font-bold">No websites yet</p>
              <p className="text-xs text-slate-500">Create your first website in a minute.</p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {list.map((s) => {
                const u = usage[s.id];
                const t = traffic[s.host];
                const pct = u && u.diskQuotaMb ? Math.min(100, (u.diskUsedMb / u.diskQuotaMb) * 100) : 0;
                return (
                  <li key={s.id} className="p-4 grid grid-cols-1 sm:grid-cols-[1.4fr_1fr_auto] gap-3 sm:items-center">
                    <div className="min-w-0">
                      <a href={s.url || `https://${s.host}/`} target="_blank" rel="noopener noreferrer" className="text-sm font-extrabold hover:text-indigo-600 inline-flex items-center gap-1.5 break-all">
                        {s.host} <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      </a>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {s.status === 'active' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-600 font-bold">
                            <CheckCircle2 className="w-3 h-3" /> Active
                          </span>
                        ) : (
                          <span className="font-bold capitalize text-amber-600">{s.status === 'inactive' ? 'Paused' : s.status}</span>
                        )}{' '}
                        · {s.plan && s.plan !== 'free' ? s.plan : 'Free'}
                      </p>
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-500">
                        <span>Storage</span>
                        <span>{u ? `${fmtMb(u.diskUsedMb)} / ${fmtMb(u.diskQuotaMb)}` : '…'}</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div className={`h-full rounded-full ${pct > 90 ? 'bg-rose-500' : 'bg-indigo-500'}`} style={{ width: `${Math.max(2, pct)}%` }} />
                      </div>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 inline-flex items-center gap-3">
                      <span className="inline-flex items-center gap-1">
                        <Users className="w-3.5 h-3.5" /> {fmtNum(t?.visitorsToday || 0)} today
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Radio className={`w-3.5 h-3.5 ${t?.onlineNow ? 'text-emerald-500' : ''}`} /> {t?.onlineNow || 0}
                      </span>
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-sm font-extrabold mb-3">Quick actions</p>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ['File Manager', FolderOpen, 'file-manager'],
                  ['Databases', Database, 'databases'],
                  ['Statistics', BarChart3, 'statistics'],
                  ['Backups', Archive, 'backups'],
                ] as const
              ).map(([label, Icon, section]) => (
                <button key={label} type="button" onClick={() => goToDashboardSection(section)} className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold hover:border-indigo-400 hover:text-indigo-600">
                  <Icon className="w-4 h-4" /> {label}
                </button>
              ))}
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div className="flex items-center justify-between mb-3">
              <p className="text-sm font-extrabold">Recent sign-ins</p>
              <button type="button" onClick={() => goToDashboardSection('login-history')} className="text-xs font-bold text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1">
                <History className="w-3.5 h-3.5" /> All
              </button>
            </div>
            {logins.length === 0 ? (
              <p className="text-xs text-slate-500">No sign-ins recorded yet.</p>
            ) : (
              <ul className="space-y-2.5">
                {logins.map((l) => (
                  <li key={l.at} className="text-xs flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate">
                      <b className={l.result === 'success' ? '' : 'text-rose-600'}>{l.result === 'success' ? `${l.browser} on ${l.os}` : 'Failed attempt'}</b>
                      <span className="text-slate-500"> · {[l.city, l.country].filter(Boolean).join(', ') || 'Unknown'}</span>
                    </span>
                    <span className="text-slate-400 shrink-0">{fmtDate(l.at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {activity && policy && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs text-slate-600 dark:text-slate-300">
              <p className="text-sm font-extrabold text-slate-900 dark:text-white mb-1">Account status</p>
              {activity.state === 'exempt' ? 'Paid plan: your websites are never paused for inactivity.' : policy.enabled ? `Active. Free websites stay online while you sign in at least once every ${policy.warnDays} days.` : 'Active.'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
