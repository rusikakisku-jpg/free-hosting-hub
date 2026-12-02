'use client';

import React, { useMemo, useState } from 'react';
import { Globe, TrendingUp } from 'lucide-react';
import { analyticsSeries } from './adminData';

type SeriesPoint = { label: string; signups: number; revenue: number };

/** Builds the chart from real signup dates. Revenue stays 0 until payments are connected. */
function buildRealSeries(joinDates: string[]): Record<'7d' | '30d' | '90d', SeriesPoint[]> {
  const dayMs = 24 * 60 * 60 * 1000;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const times = joinDates
    .map((d) => (d ? new Date(d).getTime() : NaN))
    .filter((t) => Number.isFinite(t));
  const countBetween = (from: number, to: number) => times.filter((t) => t >= from && t < to).length;

  const days: SeriesPoint[] = [];
  for (let i = 6; i >= 0; i -= 1) {
    const start = today.getTime() - i * dayMs;
    days.push({
      label: new Date(start).toLocaleDateString('en-US', { weekday: 'short' }),
      signups: countBetween(start, start + dayMs),
      revenue: 0,
    });
  }

  const weeks: SeriesPoint[] = [];
  for (let i = 3; i >= 0; i -= 1) {
    const end = today.getTime() + dayMs - i * 7 * dayMs;
    weeks.push({ label: `Wk ${4 - i}`, signups: countBetween(end - 7 * dayMs, end), revenue: 0 });
  }

  const months: SeriesPoint[] = [];
  for (let i = 2; i >= 0; i -= 1) {
    const start = new Date(today.getFullYear(), today.getMonth() - i, 1);
    const end = new Date(today.getFullYear(), today.getMonth() - i + 1, 1);
    months.push({
      label: start.toLocaleDateString('en-US', { month: 'short' }),
      signups: countBetween(start.getTime(), end.getTime()),
      revenue: 0,
    });
  }

  return { '7d': days, '30d': weeks, '90d': months };
}

export function AdminCharts({ joinDates }: { joinDates?: string[] } = {}) {
  const [range, setRange] = useState<'7d' | '30d' | '90d'>('7d');
  const [metric, setMetric] = useState<'signups' | 'revenue'>('signups');
  const realSeries = useMemo(() => (joinDates ? buildRealSeries(joinDates) : null), [joinDates]);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const data = realSeries ? realSeries[range] : analyticsSeries[range];

  const maxVal = Math.max(...data.map((d) => d[metric]), 1);
  const totalVal = data.reduce((acc, d) => acc + d[metric], 0);

  // Build SVG polyline/area coordinates inside viewBox 0 0 600 200
  const width = 600;
  const height = 190;
  const padX = 28;
  const padY = 22;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const points = data.map((d, i) => {
    const x = data.length === 1 ? width / 2 : padX + (i / (data.length - 1)) * plotW;
    const y = padY + plotH - (d[metric] / maxVal) * plotH;
    return { x, y, label: d.label, value: d[metric] };
  });

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(height - padY).toFixed(1)} L ${points[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`;

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5 shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-indigo-500" />
            Platform Growth &amp; Telemetry
          </p>
          <div className="flex items-baseline gap-2.5 mt-1">
            <h3 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">
              {metric === 'revenue' ? `$${totalVal.toLocaleString()}` : totalVal.toLocaleString()}
            </h3>
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[11px] font-bold">
              +18.4% vs prior
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setMetric('signups')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition ${
                metric === 'signups'
                  ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-sm'
                  : 'text-slate-500'
              }`}
            >
              New Sites
            </button>
            <button
              type="button"
              onClick={() => setMetric('revenue')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition ${
                metric === 'revenue'
                  ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm'
                  : 'text-slate-500'
              }`}
            >
              Revenue
            </button>
          </div>

          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            {(['7d', '30d', '90d'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  setRange(r);
                  setHoverIdx(null);
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold uppercase transition ${
                  range === r
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Graphic SVG Area Chart */}
      <div className="relative pt-2 border-t border-slate-100 dark:border-slate-800/80">
        {/* Fixed-height status strip prevents layout shift and hover flicker */}
        <div className="h-8 mb-1 flex items-center">
          {hoverIdx !== null && points[hoverIdx] ? (
            <div className="pointer-events-none inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-slate-900 dark:bg-indigo-600 text-white text-xs font-semibold shadow-sm">
              <span>{points[hoverIdx].label}:</span>
              <span className="font-mono">
                {metric === 'revenue'
                  ? `$${points[hoverIdx].value.toLocaleString()}`
                  : `${points[hoverIdx].value.toLocaleString()} sites`}
              </span>
            </div>
          ) : (
            <span className="text-[11px] font-medium text-slate-400">
              Hover over chart points to inspect telemetry
            </span>
          )}
        </div>

        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-48 overflow-visible select-none"
          role="img"
          aria-label="Growth area chart"
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id="areaGradBlue" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={metric === 'revenue' ? '#10B981' : '#6366F1'} stopOpacity="0.38" />
              <stop offset="100%" stopColor={metric === 'revenue' ? '#10B981' : '#6366F1'} stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Horizontal Gridlines */}
          {[0.25, 0.5, 0.75, 1].map((step) => {
            const y = padY + plotH * (1 - step);
            return (
              <line
                key={step}
                x1={padX}
                y1={y}
                x2={width - padX}
                y2={y}
                stroke="currentColor"
                className="text-slate-200 dark:text-slate-800 pointer-events-none"
                strokeDasharray="4 4"
              />
            );
          })}

          <path d={areaPath} fill="url(#areaGradBlue)" className="pointer-events-none" />
          <path
            d={linePath}
            fill="none"
            stroke={metric === 'revenue' ? '#10B981' : '#4F46E5'}
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="pointer-events-none"
          />

          {hoverIdx !== null && points[hoverIdx] && (
            <line
              x1={points[hoverIdx].x}
              y1={padY}
              x2={points[hoverIdx].x}
              y2={height - padY}
              stroke={metric === 'revenue' ? '#10B981' : '#6366F1'}
              strokeWidth="1.5"
              strokeDasharray="3 3"
              strokeOpacity="0.5"
              className="pointer-events-none"
            />
          )}

          {points.map((p, idx) => {
            const prevX = idx === 0 ? 0 : (points[idx - 1].x + p.x) / 2;
            const nextX = idx === points.length - 1 ? width : (p.x + points[idx + 1].x) / 2;
            return (
              <g key={p.label}>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={hoverIdx === idx ? '6' : '4'}
                  fill={metric === 'revenue' ? '#10B981' : '#4F46E5'}
                  stroke="#ffffff"
                  strokeWidth="2"
                  className="pointer-events-none"
                />
                <text
                  x={p.x}
                  y={height - 2}
                  textAnchor="middle"
                  className="fill-slate-500 dark:fill-slate-400 text-[11px] font-semibold pointer-events-none"
                >
                  {p.label}
                </text>
                <rect
                  x={prevX}
                  y={0}
                  width={Math.max(nextX - prevX, 1)}
                  height={height}
                  fill="transparent"
                  className="cursor-pointer"
                  onMouseEnter={() => setHoverIdx(idx)}
                />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export function AdminDonutBreakdown({
  freeCount,
  superCount,
  businessCount,
}: {
  freeCount: number;
  superCount: number;
  businessCount: number;
}) {
  const total = Math.max(freeCount + superCount + businessCount, 1);
  const freePct = Math.round((freeCount / total) * 100);
  const superPct = Math.round((superCount / total) * 100);
  const busPct = Math.max(0, 100 - freePct - superPct);

  const radius = 52;
  const circ = 2 * Math.PI * radius;
  const freeLen = (freePct / 100) * circ;
  const superLen = (superPct / 100) * circ;
  const busLen = (busPct / 100) * circ;

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5 shadow-sm">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Plan Distribution</p>
          <h3 className="text-base font-extrabold text-slate-900 dark:text-white mt-0.5">Active Tiers Breakdown</h3>
        </div>
        <Globe className="w-4 h-4 text-cyan-500" />
      </div>

      <div className="flex flex-col sm:flex-row items-center gap-6">
        <div className="relative w-36 h-36 shrink-0">
          <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
            <circle cx="70" cy="70" r={radius} fill="none" strokeWidth="16" className="stroke-slate-100 dark:stroke-slate-800" />
            <circle
              cx="70"
              cy="70"
              r={radius}
              fill="none"
              strokeWidth="16"
              stroke="#4F46E5"
              strokeDasharray={`${freeLen} ${circ}`}
              strokeDashoffset="0"
            />
            <circle
              cx="70"
              cy="70"
              r={radius}
              fill="none"
              strokeWidth="16"
              stroke="#06B6D4"
              strokeDasharray={`${superLen} ${circ}`}
              strokeDashoffset={-freeLen}
            />
            <circle
              cx="70"
              cy="70"
              r={radius}
              fill="none"
              strokeWidth="16"
              stroke="#10B981"
              strokeDasharray={`${busLen} ${circ}`}
              strokeDashoffset={-(freeLen + superLen)}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-xl font-black text-slate-900 dark:text-white">{total}</span>
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Accounts</span>
          </div>
        </div>

        <div className="flex-1 w-full space-y-3">
          {[
            { label: 'Free Forever', count: freeCount, pct: freePct, dot: 'bg-indigo-600' },
            { label: 'Super Cloud', count: superCount, pct: superPct, dot: 'bg-cyan-500' },
            { label: 'Business Turbo', count: businessCount, pct: busPct, dot: 'bg-emerald-500' },
          ].map((item) => (
            <div key={item.label} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-200">
                  <span className={`w-2.5 h-2.5 rounded-full ${item.dot}`} />
                  {item.label}
                </span>
                <span className="font-mono text-slate-500">
                  {item.count} ({item.pct}%)
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div className={`h-full rounded-full ${item.dot}`} style={{ width: `${item.pct}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
