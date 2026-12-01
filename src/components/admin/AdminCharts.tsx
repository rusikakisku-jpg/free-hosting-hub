'use client';

import React, { useState } from 'react';
import { analyticsSeries } from './adminData';

export function AdminCharts() {
  const [range, setRange] = useState<'7d' | '30d' | '90d'>('7d');
  const [metric, setMetric] = useState<'signups' | 'revenue'>('signups');
  const data = analyticsSeries[range];

  const maxVal = Math.max(...data.map((d) => d[metric]), 1);
  const totalVal = data.reduce((acc, d) => acc + d[metric], 0);

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5 shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Platform Telemetry</p>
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
                onClick={() => setRange(r)}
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

      {/* Responsive Animated Bar Chart */}
      <div className="h-56 flex items-end justify-between gap-2 sm:gap-4 pt-4 border-t border-slate-100 dark:border-slate-800/80">
        {data.map((point) => {
          const val = point[metric];
          const heightPct = Math.max(12, Math.round((val / maxVal) * 100));
          return (
            <div key={point.label} className="flex-1 h-full flex flex-col items-center justify-end gap-2 group">
              <span className="text-[10px] sm:text-xs font-mono font-semibold text-slate-500 dark:text-slate-400 opacity-80 group-hover:opacity-100 group-hover:text-indigo-500 transition">
                {metric === 'revenue' ? `$${val}` : val}
              </span>
              <div className="w-full max-w-[44px] h-40 rounded-xl bg-slate-100 dark:bg-slate-800/70 flex items-end overflow-hidden p-1">
                <div
                  className={`w-full rounded-lg transition-all duration-500 ${
                    metric === 'revenue'
                      ? 'bg-gradient-to-t from-emerald-600 via-teal-500 to-cyan-400'
                      : 'bg-gradient-to-t from-indigo-600 via-blue-500 to-cyan-400'
                  }`}
                  style={{ height: `${heightPct}%` }}
                />
              </div>
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">{point.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
