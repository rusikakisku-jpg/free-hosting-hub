'use client';

import React, { useMemo, useState } from 'react';
import { Eye, FileText, Globe2, HardDrive, Radio, Users } from 'lucide-react';

export interface TrafficPoint {
  day: string;
  pageViews: number;
  visitors: number;
  requests: number;
  bytes?: number;
  botRequests?: number;
}

export interface TrafficDetail {
  host: string;
  days: number;
  onlineNow: number;
  today: { pageViews: number; visitors: number; requests: number; bytes: number };
  totals: { pageViews: number; visitors: number; requests: number; bytes: number; botRequests: number };
  series: TrafficPoint[];
  lastHour: { minute: string; pageViews: number }[];
  topCountries: { country: string; pageViews: number }[];
  topPages: { path: string; pageViews: number }[];
  updatedAt: string;
}

export const fmtNum = (n: number) => new Intl.NumberFormat('en', { notation: n >= 10000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(n || 0);

export function fmtBytes(b: number): string {
  if (!b) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(b) / Math.log(1024)));
  return `${(b / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}

let regionNames: Intl.DisplayNames | null = null;
export function countryLabel(code: string): string {
  if (!code || code === 'XX' || code === 'T1') return 'Unknown';
  try {
    regionNames = regionNames || new Intl.DisplayNames(['en'], { type: 'region' });
    return regionNames.of(code) || code;
  } catch {
    return code;
  }
}
export function countryFlag(code: string): string {
  if (!/^[A-Z]{2}$/.test(code || '') || code === 'XX' || code === 'T1') return '🌐';
  return String.fromCodePoint(...code.split('').map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/** Pulsing "live" dot + count. */
export function LiveBadge({ count }: { count: number }) {
  return (
    <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 text-xs font-extrabold">
      <span className="relative flex w-2.5 h-2.5">
        <span className="absolute inline-flex w-full h-full rounded-full bg-emerald-500 opacity-60 animate-ping" />
        <span className="relative inline-flex w-2.5 h-2.5 rounded-full bg-emerald-500" />
      </span>
      {fmtNum(count)} online now
    </span>
  );
}

export function StatTile({ icon: Icon, label, value, sub }: { icon: React.ComponentType<{ className?: string }>; label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 min-w-0">
      <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
        <Icon className="w-4 h-4 text-indigo-500 dark:text-indigo-400 shrink-0" />
        <span className="truncate">{label}</span>
      </div>
      <p className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">{value}</p>
      {sub && <p className="text-[11px] text-slate-500 mt-0.5">{sub}</p>}
    </div>
  );
}

/**
 * Single-series bar chart (SVG): thin bars with rounded data ends anchored to the baseline, 2px gaps, recessive grid,
 * per-bar hover tooltip with a large hit target, and a screen-reader table.
 */
export function BarChart({
  data,
  label,
  height = 180,
  formatX,
  formatValue = fmtNum,
  tickEvery,
}: {
  data: { key: string; value: number }[];
  label: string;
  height?: number;
  formatX: (key: string) => string;
  formatValue?: (n: number) => string;
  tickEvery?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.value));
  const nice = useMemo(() => {
    const p = 10 ** Math.floor(Math.log10(max));
    const m = [1, 2, 2.5, 5, 10].find((s) => s * p >= max) || 10;
    return m * p;
  }, [max]);
  const W = 1000;
  const H = height;
  const padB = 22;
  const plotH = H - padB - 8;
  const n = Math.max(1, data.length);
  const slot = W / n;
  const barW = Math.max(2, Math.min(28, slot - 2));
  const every = tickEvery || Math.max(1, Math.ceil(n / 8));
  const h = hover !== null ? data[hover] : null;
  return (
    <div className="relative" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-full block" style={{ height: H }} role="img" aria-label={label}>
        {[0.5, 1].map((f) => (
          <line key={f} x1={0} x2={W} y1={8 + plotH * (1 - f)} y2={8 + plotH * (1 - f)} className="stroke-slate-200 dark:stroke-slate-800" strokeWidth={1} vectorEffect="non-scaling-stroke" strokeDasharray="3 4" />
        ))}
        <line x1={0} x2={W} y1={8 + plotH} y2={8 + plotH} className="stroke-slate-300 dark:stroke-slate-700" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        {data.map((d, i) => {
          const bh = d.value > 0 ? Math.max(3, (d.value / nice) * plotH) : 0;
          const x = i * slot + (slot - barW) / 2;
          const y = 8 + plotH - bh;
          const r = Math.min(4, barW / 2, bh);
          return (
            <g key={d.key}>
              {bh > 0 && (
                <path
                  d={`M${x},${8 + plotH} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + barW - r},${y} Q${x + barW},${y} ${x + barW},${y + r} L${x + barW},${8 + plotH} Z`}
                  className={hover === i ? 'fill-indigo-700 dark:fill-indigo-300' : 'fill-indigo-600 dark:fill-indigo-400'}
                />
              )}
              <rect x={i * slot} y={0} width={slot} height={H} fill="transparent" onMouseEnter={() => setHover(i)} onTouchStart={() => setHover(i)} />
            </g>
          );
        })}
      </svg>
      <div className="absolute left-0 right-0 bottom-0 h-5 pointer-events-none">
        {data.map((d, i) =>
          i % every === 0 ? (
            <span key={d.key} className="absolute -translate-x-1/2 text-[10px] text-slate-400 whitespace-nowrap" style={{ left: `${((i + 0.5) / n) * 100}%` }}>
              {formatX(d.key)}
            </span>
          ) : null,
        )}
      </div>
      <span className="absolute top-0 right-0 text-[10px] text-slate-400">{formatValue(nice)}</span>
      {h && hover !== null && (
        <div
          className="absolute -top-2 -translate-x-1/2 -translate-y-full pointer-events-none z-10 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-3 py-2 shadow-xl text-xs whitespace-nowrap"
          style={{ left: `${Math.min(92, Math.max(8, ((hover + 0.5) / n) * 100))}%` }}
        >
          <p className="font-bold">{formatX(h.key)}</p>
          <p>
            {label}: <b>{formatValue(h.value)}</b>
          </p>
        </div>
      )}
      <table className="sr-only">
        <caption>{label}</caption>
        <tbody>
          {data.map((d) => (
            <tr key={d.key}>
              <th>{formatX(d.key)}</th>
              <td>{d.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Ranked list with thin magnitude bars (top pages / countries). */
export function TopList({ title, icon: Icon, rows, empty }: { title: string; icon: React.ComponentType<{ className?: string }>; rows: { label: React.ReactNode; key: string; value: number }[]; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
      <p className="flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-white mb-3">
        <Icon className="w-4 h-4 text-indigo-500" /> {title}
      </p>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-500">{empty}</p>
      ) : (
        <ul className="space-y-2.5">
          {rows.map((r) => (
            <li key={r.key}>
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="min-w-0 truncate text-slate-700 dark:text-slate-200 font-semibold">{r.label}</span>
                <span className="font-bold text-slate-900 dark:text-white shrink-0">{fmtNum(r.value)}</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div className="h-full rounded-full bg-indigo-500 dark:bg-indigo-400" style={{ width: `${Math.max(3, (r.value / max) * 100)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const shortMinute = (m: string) => new Date(`${m}:00Z`).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/** Full statistics of one website: tiles, daily chart (metric switch), last 60 minutes, top pages and countries. */
export function TrafficDetailView({ detail, days, onDays }: { detail: TrafficDetail; days: number; onDays: (d: number) => void }) {
  const [metric, setMetric] = useState<'pageViews' | 'visitors' | 'requests'>('pageViews');
  const metricLabel = { pageViews: 'Page views', visitors: 'Unique visitors', requests: 'Requests' }[metric];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile icon={Radio} label="Online now" value={fmtNum(detail.onlineNow)} sub="Visitors in the last 5 minutes" />
        <StatTile icon={Eye} label="Page views today" value={fmtNum(detail.today.pageViews)} sub={`${fmtNum(detail.totals.pageViews)} in ${days} days`} />
        <StatTile icon={Users} label="Visitors today" value={fmtNum(detail.today.visitors)} sub={`${fmtNum(detail.totals.visitors)} in ${days} days`} />
        <StatTile icon={HardDrive} label="Data sent today" value={fmtBytes(detail.today.bytes)} sub={`${fmtBytes(detail.totals.bytes)} in ${days} days (approx.)`} />
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <p className="text-sm font-extrabold text-slate-900 dark:text-white">
            {metricLabel} per day <span className="font-medium text-slate-500">· last {days} days</span>
          </p>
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
                <button key={d} type="button" onClick={() => onDays(d)} className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${days === d ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>
                  {d}d
                </button>
              ))}
            </div>
          </div>
        </div>
        <BarChart data={detail.series.map((s) => ({ key: s.day, value: s[metric] }))} label={metricLabel} formatX={shortDay} height={200} />
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <p className="text-sm font-extrabold text-slate-900 dark:text-white">
            Page views per minute <span className="font-medium text-slate-500">· last 60 minutes</span>
          </p>
          <LiveBadge count={detail.onlineNow} />
        </div>
        <BarChart data={detail.lastHour.map((m) => ({ key: m.minute, value: m.pageViews }))} label="Page views" formatX={shortMinute} height={120} tickEvery={10} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <TopList title="Top pages" icon={FileText} empty="No page views yet." rows={detail.topPages.map((p) => ({ key: p.path, label: <span className="font-mono">{p.path}</span>, value: p.pageViews }))} />
        <TopList
          title="Top countries"
          icon={Globe2}
          empty="No page views yet."
          rows={detail.topCountries.map((c) => ({ key: c.country, label: `${countryFlag(c.country)} ${countryLabel(c.country)}`, value: c.pageViews }))}
        />
      </div>
    </div>
  );
}
