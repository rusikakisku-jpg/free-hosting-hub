'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Globe2,
  KeyRound,
  Loader2,
  MapPin,
  Monitor,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tablet,
  XCircle,
} from 'lucide-react';

export interface LoginEvent {
  id: string;
  at: string;
  result: 'success' | 'failed';
  method: string;
  reason: string;
  ip: string;
  country: string;
  region: string;
  city: string;
  browser: string;
  os: string;
  device: 'mobile' | 'tablet' | 'desktop';
  current: boolean;
  email?: string;
  userAgent?: string;
}

interface Summary {
  total: number;
  lastSuccessAt: string;
  failed30d: number;
  devices: number;
  countries: number;
}

interface ApiData {
  ok?: boolean;
  error?: string;
  events?: LoginEvent[];
  summary?: Summary;
  stats?: { success24h: number; failed24h: number; users24h: number };
}

const METHOD_LABEL: Record<string, string> = {
  password: 'Email & password',
  google: 'Google',
  signup: 'New account',
  'email-code': 'Email code',
};

const REASON_LABEL: Record<string, string> = {
  'wrong-password': 'Wrong password',
  'email-not-verified': 'Email not verified',
  'account-suspended': 'Account suspended',
};

let regionNames: Intl.DisplayNames | null = null;
function countryName(code: string): string {
  if (!code || code === 'XX' || code === 'T1') return '';
  try {
    regionNames = regionNames || new Intl.DisplayNames(['en'], { type: 'region' });
    return regionNames.of(code.toUpperCase()) || code;
  } catch {
    return code;
  }
}

function flag(code: string): string {
  if (!/^[A-Za-z]{2}$/.test(code || '')) return '';
  return String.fromCodePoint(...code.toUpperCase().split('').map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

export function loginLocation(e: Pick<LoginEvent, 'city' | 'region' | 'country'>): string {
  const parts = [e.city, e.region, countryName(e.country)].filter(Boolean);
  return Array.from(new Set(parts)).join(', ') || 'Unknown location';
}

function fmtDate(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function timeAgo(iso: string): string {
  const t = new Date(iso).getTime();
  if (!t) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h > 1 ? 's' : ''} ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} day${d > 1 ? 's' : ''} ago`;
  return fmtDate(iso);
}

function DeviceIcon({ device, className }: { device: LoginEvent['device']; className?: string }) {
  if (device === 'mobile') return <Smartphone className={className} />;
  if (device === 'tablet') return <Tablet className={className} />;
  return <Monitor className={className} />;
}

function StatCard({ icon: Icon, label, value, tone }: { icon: React.ComponentType<{ className?: string }>; label: string; value: string; tone: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-start gap-3 min-w-0">
      <span className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${tone}`}>
        <Icon className="w-5 h-5" />
      </span>
      <div className="min-w-0">
        <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">{label}</p>
        <p className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white mt-0.5 break-words">{value}</p>
      </div>
    </div>
  );
}

/**
 * Login history list. User mode: the signed-in user's own sign-ins. Admin mode: one user (email) or all users,
 * with search and IP / browser details.
 */
export default function LoginHistoryList({
  endpoint,
  admin = false,
  showStats = true,
  compact = false,
  onSelectEmail,
}: {
  endpoint: string;
  admin?: boolean;
  showStats?: boolean;
  compact?: boolean;
  onSelectEmail?: (email: string) => void;
}) {
  const [data, setData] = useState<ApiData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | 'success' | 'failed'>('all');
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 350);
    return () => clearTimeout(t);
  }, [query]);

  const url = useMemo(() => {
    if (!admin) return endpoint;
    const u = new URL(endpoint, 'https://x.invalid');
    if (filter !== 'all') u.searchParams.set('result', filter);
    if (debounced) u.searchParams.set('q', debounced);
    return `${u.pathname}${u.search}`;
  }, [admin, endpoint, filter, debounced]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
      const json = (await res.json().catch(() => ({}))) as ApiData;
      if (!res.ok || !json.ok) throw new Error(json.error || 'Could not load the login history.');
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the login history.');
    } finally {
      setLoading(false);
    }
  }, [url]);

  useEffect(() => {
    void load();
  }, [load]);

  const events = useMemo(() => {
    const list = data?.events || [];
    if (admin || filter === 'all') return list;
    return list.filter((e) => e.result === filter);
  }, [data, admin, filter]);

  const summary = data?.summary;
  const stats = data?.stats;
  const failedCount = (data?.events || []).filter((e) => e.result === 'failed').length;

  return (
    <div className="space-y-4">
      {showStats && summary && (
        <div className={`grid gap-3 ${compact ? 'grid-cols-2' : 'grid-cols-2 lg:grid-cols-4'}`}>
          <StatCard icon={Clock} label="Last sign-in" value={summary.lastSuccessAt ? timeAgo(summary.lastSuccessAt) : 'No sign-ins yet'} tone="bg-indigo-500/10 text-indigo-600 dark:text-indigo-400" />
          <StatCard icon={Monitor} label="Devices used" value={String(summary.devices)} tone="bg-sky-500/10 text-sky-600 dark:text-sky-400" />
          <StatCard icon={Globe2} label="Countries" value={String(summary.countries)} tone="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" />
          <StatCard
            icon={summary.failed30d ? ShieldAlert : ShieldCheck}
            label="Failed attempts (30 days)"
            value={String(summary.failed30d)}
            tone={summary.failed30d ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400' : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'}
          />
        </div>
      )}
      {showStats && admin && !summary && stats && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <StatCard icon={CheckCircle2} label="Successful sign-ins (24 h)" value={String(stats.success24h)} tone="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" />
          <StatCard icon={XCircle} label="Failed attempts (24 h)" value={String(stats.failed24h)} tone="bg-rose-500/10 text-rose-600 dark:text-rose-400" />
          <StatCard icon={ShieldCheck} label="Users signed in (24 h)" value={String(stats.users24h)} tone="bg-indigo-500/10 text-indigo-600 dark:text-indigo-400" />
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 w-full sm:w-auto">
          {(
            [
              ['all', 'All'],
              ['success', 'Successful'],
              ['failed', admin ? 'Failed' : `Failed${failedCount ? ` (${failedCount})` : ''}`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`flex-1 sm:flex-none px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                filter === id ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {admin && (
          <label className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={endpoint.includes('email=') ? 'Search IP or city' : 'Search email, IP or city'}
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm outline-none focus:ring-2 focus:ring-indigo-500/40"
            />
          </label>
        )}
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 sm:ml-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 p-4 text-sm text-rose-700 dark:text-rose-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      {loading && !data && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-12 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading login history…
        </div>
      )}

      {data && events.length === 0 && (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/60 py-12 px-6 text-center">
          <ShieldCheck className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
          <p className="mt-3 text-sm font-bold text-slate-700 dark:text-slate-200">No sign-ins to show</p>
          <p className="text-xs text-slate-500 mt-1">Sign-ins are recorded from now on.</p>
        </div>
      )}

      {events.length > 0 && (
        <ul className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {events.map((e) => {
            const ok = e.result === 'success';
            return (
              <li key={e.id} className={`p-4 flex items-start gap-3 sm:gap-4 ${e.current ? 'bg-indigo-50/60 dark:bg-indigo-950/20' : ''}`}>
                <span
                  className={`relative w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                    ok ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300' : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                  }`}
                >
                  <DeviceIcon device={e.device} className="w-5 h-5" />
                  <span
                    className={`absolute -bottom-1 -right-1 w-5 h-5 rounded-full border-2 border-white dark:border-slate-900 flex items-center justify-center ${
                      ok ? 'bg-emerald-500' : 'bg-rose-500'
                    }`}
                  >
                    {ok ? <CheckCircle2 className="w-3 h-3 text-white" /> : <XCircle className="w-3 h-3 text-white" />}
                  </span>
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <p className="text-sm font-extrabold text-slate-900 dark:text-white">
                      {e.browser} on {e.os}
                    </p>
                    {e.current && (
                      <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-extrabold uppercase tracking-wider">This device</span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${
                        ok ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {ok ? 'Successful' : REASON_LABEL[e.reason] || 'Failed'}
                    </span>
                  </div>
                  {admin && e.email && (
                    <button
                      type="button"
                      onClick={() => onSelectEmail?.(e.email || '')}
                      disabled={!onSelectEmail}
                      className="mt-0.5 text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline disabled:no-underline disabled:cursor-default break-all text-left"
                    >
                      {e.email}
                    </button>
                  )}
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1.5 sm:hidden font-semibold text-slate-600 dark:text-slate-300">
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      {timeAgo(e.at)} · {fmtDate(e.at)}
                    </span>
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <MapPin className="w-3.5 h-3.5 shrink-0" />
                      <span className="break-words">
                        {flag(e.country) && <span className="mr-1">{flag(e.country)}</span>}
                        {loginLocation(e)}
                      </span>
                    </span>
                    {e.ip && (
                      <span className="inline-flex items-center gap-1.5 font-mono break-all">
                        <Globe2 className="w-3.5 h-3.5 shrink-0" />
                        {e.ip}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 shrink-0" />
                      {METHOD_LABEL[e.method] || e.method}
                    </span>
                  </div>
                  {admin && e.userAgent && <p className="mt-1 text-[11px] text-slate-400 break-all line-clamp-2" title={e.userAgent}>{e.userAgent}</p>}
                </div>
                <div className="text-right shrink-0 hidden sm:block">
                  <p className="text-xs font-bold text-slate-700 dark:text-slate-200">{timeAgo(e.at)}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">{fmtDate(e.at)}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
