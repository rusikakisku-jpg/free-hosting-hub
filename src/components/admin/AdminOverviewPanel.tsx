'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Bug, CreditCard, Eye, Globe, LifeBuoy, Loader2, Radio, Server, ShieldAlert, UserPlus, Users } from 'lucide-react';
import { BarChart, fmtNum } from '@/components/stats/TrafficCharts';

interface Overview {
  updatedAt: string;
  users: { total: number; new7d: number; new30d: number; suspended: number };
  signups: { day: string; count: number }[];
  websites: { total: number; active: number; paused: number; suspended: number; free: number; paid: number };
  orders: { total: number; paid: number; pending: number; awaitingApproval: number };
  revenue: { currencies: string[]; totals30d: Record<string, number>; series: Record<string, { day: string; amount: number }[]> };
  servers: { id: string; name: string; online: boolean }[];
  traffic: { pageViewsToday: number; visitorsToday: number; onlineNow: number };
  support: { open: number };
  security: { quarantined: number; logins24h: number; failedLogins24h: number };
}

const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const money = (cur: string, n: number) => (cur === 'INR' ? `₹${Math.round(n).toLocaleString('en-IN')}` : `${cur === 'USD' ? '$' : `${cur} `}${n.toFixed(2)}`);

function Tile({ icon: Icon, label, value, sub, tone = 'text-indigo-500' }: { icon: React.ComponentType<{ className?: string }>; label: string; value: string; sub: string; tone?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 min-w-0">
      <p className="flex items-center gap-2 text-xs font-semibold text-slate-500">
        <Icon className={`w-4 h-4 shrink-0 ${tone}`} /> <span className="truncate">{label}</span>
      </p>
      <p className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">{value}</p>
      <p className="text-[11px] text-slate-500 mt-0.5 truncate">{sub}</p>
    </div>
  );
}

/** Admin → Overview with real numbers (users, websites, revenue, traffic, servers, security). Refreshes every 30 s. */
export default function AdminOverviewPanel({ onGo }: { onGo?: (slug: string) => void }) {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [cur, setCur] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/overview', { credentials: 'include', cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'Could not load the overview.');
      setData(j);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the overview.');
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), 30000);
    return () => clearInterval(t);
  }, [load]);

  if (!data) {
    return error ? (
      <p className="text-sm text-rose-600">{error}</p>
    ) : (
      <p className="text-sm text-slate-500 flex items-center gap-2 py-10 justify-center">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading overview…
      </p>
    );
  }
  const currency = cur || data.revenue.currencies[0] || 'INR';
  const online = data.servers.filter((s) => s.online).length;
  const go = (slug: string) => onGo?.(slug);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">Overview</h1>
          <p className="text-sm text-slate-500 mt-1">Live numbers from the database and servers · updated {new Date(data.updatedAt).toLocaleTimeString()}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile icon={Users} label="Users" value={fmtNum(data.users.total)} sub={`+${data.users.new7d} this week · +${data.users.new30d} in 30 days`} />
        <Tile icon={Globe} label="Websites" value={fmtNum(data.websites.total)} sub={`${data.websites.active} active · ${data.websites.paid} paid · ${data.websites.paused} paused`} />
        <Tile icon={CreditCard} label={`Revenue (30 days, ${currency})`} value={money(currency, data.revenue.totals30d[currency] || 0)} sub={`${data.orders.paid} paid orders · ${data.orders.awaitingApproval} UPI to approve`} tone="text-emerald-500" />
        <Tile icon={Eye} label="Page views today" value={fmtNum(data.traffic.pageViewsToday)} sub={`${fmtNum(data.traffic.visitorsToday)} visitors · ${data.traffic.onlineNow} online now`} />
        <Tile icon={Server} label="Servers online" value={`${online} / ${data.servers.length}`} sub={data.servers.map((s) => `${s.name}${s.online ? '' : ' (offline)'}`).join(', ') || 'No servers'} tone={online === data.servers.length ? 'text-emerald-500' : 'text-rose-500'} />
        <Tile icon={LifeBuoy} label="Open tickets" value={String(data.support.open)} sub="Support Desk" tone="text-amber-500" />
        <Tile icon={Bug} label="Files in quarantine" value={String(data.security.quarantined)} sub="Malware Scanner" tone={data.security.quarantined ? 'text-rose-500' : 'text-emerald-500'} />
        <Tile icon={ShieldAlert} label="Sign-ins (24 h)" value={fmtNum(data.security.logins24h)} sub={`${data.security.failedLogins24h} failed attempts`} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-sm font-extrabold text-slate-900 dark:text-white mb-4 flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-indigo-500" /> New users per day <span className="font-medium text-slate-500">· last 30 days</span>
          </p>
          <BarChart data={data.signups.map((s) => ({ key: s.day, value: s.count }))} label="New users" formatX={shortDay} height={200} />
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <p className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-emerald-500" /> Revenue per day <span className="font-medium text-slate-500">· {currency}</span>
            </p>
            {data.revenue.currencies.length > 1 && (
              <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80">
                {data.revenue.currencies.map((c) => (
                  <button key={c} type="button" onClick={() => setCur(c)} className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${currency === c ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>
                    {c}
                  </button>
                ))}
              </div>
            )}
          </div>
          <BarChart data={(data.revenue.series[currency] || []).map((s) => ({ key: s.day, value: s.amount }))} label={`Revenue (${currency})`} formatX={shortDay} formatValue={(n) => money(currency, n)} height={200} />
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            ['Website Traffic', 'website-traffic', Radio],
            ['PHP Websites', 'php-websites', Globe],
            ['Orders', 'orders', CreditCard],
            ['Malware Scanner', 'malware-scanner', Bug],
            ['Backups', 'backups', Server],
          ] as const
        ).map(([label, slug, Icon]) => (
          <button key={slug} type="button" onClick={() => go(slug)} className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-indigo-400">
            <Icon className="w-4 h-4" /> {label}
          </button>
        ))}
      </div>
    </div>
  );
}
