'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Code2,
  Copy,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  HardDrive,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  XCircle,
} from 'lucide-react';
import { goToDashboardSection } from '@/lib/dashboardNav';
import PhpDomainsPanel from '@/components/client/PhpDomainsPanel';
import FtpPasswordChanger from '@/components/client/FtpPasswordChanger';
import { Archive as BackupsIcon } from 'lucide-react';
import { getJsonFast, useSlowFlag } from '@/lib/fastData';

/**
 * Hosting Accounts list: every website (static and PHP) as a premium card with type, status, creation date,
 * storage, and actions (visit, File Manager, FTP login, database, custom domains, delete).
 * Uses the existing APIs only: /api/sites*, /api/php*.
 */

interface StaticDomainVerification {
  cnameTarget?: string;
  ownershipTxtName?: string;
  ownershipTxtValue?: string;
  sslTxtName?: string;
  sslTxtValue?: string;
  errors?: string[];
}

interface StaticSite {
  id: string;
  host: string;
  url: string;
  status: string;
  statusReason?: string;
  bytesUsed: number;
  filesCount: number;
  createdAt: string;
  domains: { hostname: string; status: string; verification?: StaticDomainVerification }[];
}

interface PhpSite {
  id: string;
  host: string;
  url: string;
  status: string;
  statusReason?: string;
  wpInstalled: boolean;
  server: string;
  ftpUser?: string;
  createdAt: string;
  plan?: string;
  subscriptionId?: string;
}

interface StaticList {
  ok?: boolean;
  error?: string;
  customDomainsEnabled?: boolean;
  cnameTarget?: string;
  limits?: { maxBytes: number; maxCustomDomains: number };
  sites?: StaticSite[];
}

interface PhpList {
  ok?: boolean;
  error?: string;
  sites?: PhpSite[];
}

type Card =
  | { kind: 'static'; site: StaticSite }
  | { kind: 'php'; site: PhpSite };

async function postJson<T>(url: string, body: unknown): Promise<T & { ok?: boolean; error?: string }> {
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => null);
  return ((await res?.json().catch(() => null)) || { ok: false, error: 'Network error. Please try again.' }) as T & { ok?: boolean; error?: string };
}

function formatDate(value: string) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value || '—';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function CopyField({ label, value, secret = false }: { label: string; value: string; secret?: boolean }) {
  const [shown, setShown] = useState(!secret);
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-w-0">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label}</p>
      <div className="mt-0.5 flex items-center gap-1.5">
        <code className="flex-1 min-w-0 text-sm font-bold break-all">{shown ? value : '•'.repeat(Math.min(16, value.length || 12))}</code>
        {secret && (
          <button type="button" onClick={() => setShown((s) => !s)} aria-label={shown ? `Hide ${label}` : `Show ${label}`} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            {shown ? <EyeOff className="w-4 h-4 text-slate-400" /> : <Eye className="w-4 h-4 text-slate-400" />}
          </button>
        )}
        <button
          type="button"
          aria-label={`Copy ${label}`}
          onClick={() => {
            void navigator.clipboard?.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          {copied ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4 text-slate-400" />}
        </button>
      </div>
    </div>
  );
}

export default function HostingAccountsList({ onCountChange }: { onCountChange?: (total: number) => void }) {
  const [staticInfo, setStaticInfo] = useState<StaticList | null>(null);
  const [phpInfo, setPhpInfo] = useState<PhpList | null>(null);
  const [loading, setLoading] = useState(true);
  const slowLoading = useSlowFlag(loading);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState<{ id: string; panel: 'ftp' | 'domains' } | null>(null);
  // Custom domains of PHP websites (own panel).
  const [phpDomainsOpen, setPhpDomainsOpen] = useState<string | null>(null);
  const [ftp, setFtp] = useState<Record<string, { host: string; user: string; password: string }>>({});
  const [usage, setUsage] = useState<Record<string, { used: number; quota: number }>>({});
  const [domainInput, setDomainInput] = useState('');
  // Paid plans (name, expiry) for the websites created with them.
  const [subs, setSubs] = useState<Record<string, { planName: string; expiresAt: string; status: string }>>({});

  useEffect(() => {
    void fetch('/api/billing/config', { credentials: 'include', cache: 'no-store' })
      .then((r) => r.json())
      .then((d: { ok?: boolean; subscriptions?: { id: string; planName: string; expiresAt: string; status: string }[] }) => {
        if (!d?.ok) return;
        setSubs(Object.fromEntries((d.subscriptions || []).map((x) => [x.id, { planName: x.planName, expiresAt: x.expiresAt, status: x.status }])));
      })
      .catch(() => undefined);
  }, []);

  const load = useCallback(async (share = false) => {
    const s = getJsonFast<StaticList>('/api/sites', { share });
    const p = getJsonFast<PhpList>('/api/php', { share });
    if (s.cached && p.cached) {
      setStaticInfo(s.cached);
      setPhpInfo(p.cached);
      setLoading(false);
    }
    const [sd, pd] = await Promise.all([s.fresh.catch(() => ({ ok: false }) as StaticList), p.fresh.catch(() => ({ ok: false }) as PhpList)]);
    setStaticInfo(sd || { ok: false });
    setPhpInfo(pd || { ok: false });
    setLoading(false);
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const staticSites = staticInfo?.sites || [];
  const phpSites = (phpInfo?.sites || []).filter((x) => x.status !== 'failed');
  const cards: Card[] = [
    ...staticSites.map((site) => ({ kind: 'static' as const, site })),
    ...phpSites.map((site) => ({ kind: 'php' as const, site })),
  ].sort((a, b) => String(b.site.createdAt).localeCompare(String(a.site.createdAt)));

  useEffect(() => {
    if (!loading && staticInfo?.ok && phpInfo?.ok) onCountChange?.(cards.length);
  }, [loading, staticInfo, phpInfo, cards.length, onCountChange]);

  // PHP disk usage (from the hosting server), loaded once per site.
  useEffect(() => {
    for (const s of phpSites) {
      if (s.status !== 'active' || usage[s.id]) continue;
      void fetch(`/api/php/usage?siteId=${encodeURIComponent(s.id)}`, { credentials: 'include', cache: 'no-store' })
        .then((r) => r.json())
        .then((d: { ok?: boolean; usage?: { diskUsedMb: number; diskQuotaMb: number } }) => {
          if (d.ok && d.usage) setUsage((prev) => ({ ...prev, [s.id]: { used: d.usage!.diskUsedMb, quota: d.usage!.diskQuotaMb } }));
        })
        .catch(() => undefined);
    }
  }, [phpSites, usage]);

  const toggleFtp = async (site: PhpSite) => {
    if (open?.id === site.id && open.panel === 'ftp') return setOpen(null);
    setOpen({ id: site.id, panel: 'ftp' });
    if (ftp[site.id]) return;
    setBusy(`ftp:${site.id}`);
    const data = await postJson<{ ftp?: { host: string; user: string; password: string } }>('/api/php/credentials', { siteId: site.id });
    setBusy('');
    if (data.ok && data.ftp) setFtp((prev) => ({ ...prev, [site.id]: { host: data.ftp!.host, user: data.ftp!.user, password: data.ftp!.password } }));
    else setMessage({ type: 'err', text: data.error || 'Could not load the FTP login.' });
  };

  const remove = async (card: Card) => {
    const host = card.site.host;
    if (!window.confirm(`Delete ${host}? All its files${card.kind === 'php' ? ', databases and FTP login' : ''} are removed permanently.`)) return;
    setBusy(`del:${card.site.id}`);
    setMessage(null);
    const data = await postJson<{ message?: string }>(card.kind === 'php' ? '/api/php/delete' : '/api/sites/delete', { siteId: card.site.id });
    setBusy('');
    if (data.ok) {
      setMessage({ type: 'ok', text: `${host} was deleted.` });
      void load();
    } else setMessage({ type: 'err', text: data.error || 'Could not delete the website.' });
  };

  const addDomain = async (siteId: string) => {
    setBusy(`dom:${siteId}`);
    setMessage(null);
    const data = await postJson('/api/sites/domain/add', { siteId, domain: domainInput.trim() });
    setBusy('');
    if (data.ok) {
      setDomainInput('');
      setMessage({ type: 'ok', text: 'Domain added. Add the DNS records shown below at your domain provider.' });
    } else setMessage({ type: 'err', text: data.error || 'Could not add the domain.' });
    void load();
  };

  const domainAction = async (hostname: string, action: 'check' | 'remove') => {
    if (action === 'remove' && !window.confirm(`Disconnect ${hostname}?`)) return;
    setBusy(`dom:${hostname}`);
    const data = await postJson<{ domain?: { status?: string } }>(`/api/sites/domain/${action}`, { hostname });
    setBusy('');
    if (!data.ok) setMessage({ type: 'err', text: data.error || 'Request failed.' });
    else if (action === 'check') {
      setMessage(
        data.domain?.status === 'active'
          ? { type: 'ok', text: `${hostname} is connected.` }
          : { type: 'err', text: `${hostname} is not connected yet. DNS changes can take a few minutes to a few hours.` },
      );
    }
    void load();
  };

  if (loading) {
    return slowLoading ? (
      <p className="flex items-center justify-center gap-2 text-sm text-slate-500 py-10">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading your websites…
      </p>
    ) : null;
  }

  const listError = !staticInfo?.ok || !phpInfo?.ok ? staticInfo?.error || phpInfo?.error || 'Some websites could not be loaded. Please refresh.' : '';
  const actionBtn =
    'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition disabled:opacity-50';
  const stats = [
    { label: 'Total websites', value: cards.length, icon: Server, tone: 'from-indigo-600 to-blue-600' },
    { label: 'Static websites', value: staticSites.length, icon: Globe, tone: 'from-emerald-500 to-teal-500' },
    { label: 'PHP websites', value: phpSites.length, icon: Code2, tone: 'from-violet-600 to-fuchsia-500' },
  ];

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        {stats.map((s) => (
          <div
            key={s.label}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-4 flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-3 shadow-sm"
          >
            <span className={`w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-br ${s.tone} text-white flex items-center justify-center shrink-0 shadow-md`}>
              <s.icon className="w-4 h-4 sm:w-5 sm:h-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-xl sm:text-2xl font-extrabold leading-none">{s.value}</span>
              <span className="block text-[11px] sm:text-xs font-semibold text-slate-500 mt-1 leading-tight">{s.label}</span>
            </span>
          </div>
        ))}
      </div>

      {message && (
        <div
          role="alert"
          className={`rounded-2xl border p-3.5 text-sm flex items-start gap-2 ${
            message.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {message.type === 'ok' ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" /> : <XCircle className="w-4 h-4 mt-0.5 shrink-0" />}
          <span className="flex-1">{message.text}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setMessage(null)}>
            <XCircle className="w-4 h-4 opacity-60" />
          </button>
        </div>
      )}
      {listError && <p className="text-sm text-amber-600">{listError}</p>}

      <ul className="space-y-4">
        {cards.map((card) => {
          const { site } = card;
          const isPhp = card.kind === 'php';
          const active = site.status === 'active';
          const u = isPhp ? usage[site.id] : undefined;
          const storageText = isPhp
            ? u
              ? `${u.used} MB of ${u.quota >= 1024 ? `${Math.round(u.quota / 1024)} GB` : `${u.quota} MB`}`
              : 'Checking…'
            : `${formatBytes((site as StaticSite).bytesUsed)} · ${(site as StaticSite).filesCount} files`;
          const pct = isPhp ? (u && u.quota ? Math.min(100, (u.used / u.quota) * 100) : 0) : Math.min(100, ((site as StaticSite).bytesUsed / (staticInfo?.limits?.maxBytes || 1)) * 100);
          const ftpOpen = open?.id === site.id && open.panel === 'ftp';
          const domOpen = open?.id === site.id && open.panel === 'domains';
          const login = ftp[site.id];
          const subId = isPhp ? (site as PhpSite).subscriptionId || '' : '';
          const paid = subId ? subs[subId] : undefined;
          const renewDue = Boolean(paid && (paid.status === 'suspended' || Date.parse(paid.expiresAt) - Date.now() < 14 * 86400000));
          return (
            <li key={`${card.kind}-${site.id}`} className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden hover:shadow-md transition">
              <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center gap-4">
                <div className="flex items-start gap-3.5 flex-1 min-w-0">
                  <span
                    className={`w-12 h-12 rounded-2xl bg-gradient-to-br ${isPhp ? 'from-violet-600 to-fuchsia-500' : 'from-emerald-500 to-teal-500'} text-white flex items-center justify-center shrink-0 shadow-md`}
                    aria-hidden="true"
                  >
                    {isPhp ? <Code2 className="w-6 h-6" /> : <Globe className="w-6 h-6" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <a
                      href={site.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-base sm:text-lg font-extrabold hover:text-indigo-600 dark:hover:text-indigo-400 inline-flex items-center gap-1.5 break-all"
                    >
                      {site.host} <ExternalLink className="w-4 h-4 shrink-0 opacity-60" />
                    </a>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
                      <span className={`px-2 py-0.5 rounded-full font-bold ${isPhp ? 'bg-violet-500/10 text-violet-600 dark:text-violet-400' : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'}`}>
                        {isPhp ? 'PHP' : 'Static'}
                      </span>
                      {paid && (
                        <span className="px-2 py-0.5 rounded-full font-bold bg-amber-500/15 text-amber-600">
                          {paid.planName} · {Date.parse(paid.expiresAt) > Date.now() ? 'renews' : 'expired'} {formatDate(paid.expiresAt)}
                        </span>
                      )}
                      <span className={`px-2 py-0.5 rounded-full font-bold ${active ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'bg-rose-500/10 text-rose-600'}`}>
                        {active ? '● Active' : site.status === 'suspended' ? 'Suspended' : site.status}
                      </span>
                      <span className="inline-flex items-center gap-1 text-slate-500">
                        <Calendar className="w-3.5 h-3.5" /> Created {formatDate(site.createdAt)}
                      </span>
                      {isPhp && (site as PhpSite).ftpUser && (
                        <span className="inline-flex items-center gap-1 text-slate-500">
                          <KeyRound className="w-3.5 h-3.5" /> Username <code className="font-bold text-slate-700 dark:text-slate-200">{(site as PhpSite).ftpUser}</code>
                        </span>
                      )}
                      {isPhp && (site as PhpSite).server && (
                        <span className="inline-flex items-center gap-1 text-slate-500">
                          <Server className="w-3.5 h-3.5" /> {(site as PhpSite).server}
                        </span>
                      )}
                    </div>
                    {!active && site.statusReason && <p className="mt-1.5 text-xs text-rose-600">{site.statusReason}</p>}
                    <div className="mt-3 max-w-md">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <HardDrive className="w-3.5 h-3.5" /> Storage
                        </span>
                        <span>{storageText}</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div className={`h-full rounded-full bg-gradient-to-r ${isPhp ? 'from-violet-500 to-fuchsia-500' : 'from-emerald-500 to-teal-500'}`} style={{ width: `${Math.max(pct, pct > 0 ? 2 : 0)}%` }} />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 lg:justify-end lg:max-w-[460px]">
                  <a href={site.url} target="_blank" rel="noopener noreferrer" className={actionBtn}>
                    <ExternalLink className="w-3.5 h-3.5" /> Visit
                  </a>
                  <button type="button" disabled={!active} onClick={() => goToDashboardSection('file-manager', `?site=${encodeURIComponent(site.host)}`)} className={actionBtn}>
                    <FolderOpen className="w-3.5 h-3.5" /> File Manager
                  </button>
                  {isPhp && (
                    <button type="button" disabled={!active} onClick={() => void toggleFtp(site as PhpSite)} className={`${actionBtn} ${ftpOpen ? 'border-indigo-400 text-indigo-600 dark:text-indigo-400' : ''}`}>
                      {busy === `ftp:${site.id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />} FTP Login
                    </button>
                  )}
                  {isPhp && (
                    <button type="button" disabled={!active} onClick={() => goToDashboardSection('databases')} className={actionBtn}>
                      <Database className="w-3.5 h-3.5" /> Database
                    </button>
                  )}
                  {isPhp && (site as PhpSite).wpInstalled && (
                    <a href={`${site.url}wp-admin/`} target="_blank" rel="noopener noreferrer" className={actionBtn}>
                      <ExternalLink className="w-3.5 h-3.5" /> WordPress Admin
                    </a>
                  )}
                  {!isPhp && staticInfo?.customDomainsEnabled && (
                    <button
                      type="button"
                      disabled={!active}
                      onClick={() => setOpen(domOpen ? null : { id: site.id, panel: 'domains' })}
                      className={`${actionBtn} ${domOpen ? 'border-indigo-400 text-indigo-600 dark:text-indigo-400' : ''}`}
                    >
                      <Link2 className="w-3.5 h-3.5" /> Domains
                    </button>
                  )}
                  {isPhp && (
                    <button
                      type="button"
                      disabled={!active}
                      onClick={() => setPhpDomainsOpen(phpDomainsOpen === site.id ? null : site.id)}
                      className={`${actionBtn} ${phpDomainsOpen === site.id ? 'border-indigo-400 text-indigo-600 dark:text-indigo-400' : ''}`}
                    >
                      <Link2 className="w-3.5 h-3.5" /> Domains
                    </button>
                  )}
                  {isPhp && (
                    <button type="button" onClick={() => goToDashboardSection('backups', `?site=${encodeURIComponent(site.host)}`)} className={actionBtn}>
                      <BackupsIcon className="w-3.5 h-3.5" /> Backups
                    </button>
                  )}
                  {paid && renewDue && (
                    <button
                      type="button"
                      onClick={() => goToDashboardSection('domains', `?renew=${encodeURIComponent(subId)}`)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 text-white text-xs font-bold shadow"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Renew
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void remove(card)}
                    disabled={busy === `del:${site.id}`}
                    className={`${actionBtn} border-rose-200 dark:border-rose-900 text-rose-600 hover:border-rose-400 hover:text-rose-700 dark:hover:text-rose-400`}
                  >
                    {busy === `del:${site.id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />} Delete
                  </button>
                </div>
              </div>

              {ftpOpen && (
                <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 sm:p-5">
                  <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500 mb-3 flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5" /> FTP login
                  </p>
                  {login ? (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <CopyField label="Host" value={login.host} />
                      <CopyField label="Username (hosting & FTP)" value={login.user} />
                      <CopyField label="Password" value={login.password} secret />
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500 flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" /> Loading…
                    </p>
                  )}
                  {login && isPhp && (
                    <FtpPasswordChanger
                      siteId={site.id}
                      siteHost={site.host}
                      username={login.user}
                      onChanged={(password) => setFtp((prev) => ({ ...prev, [site.id]: { ...prev[site.id], password } }))}
                    />
                  )}
                </div>
              )}

              {domOpen && !isPhp && (
                <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 sm:p-5 space-y-3">
                  <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5" /> Your own domains
                  </p>
                  {(site as StaticSite).domains.length < (staticInfo?.limits?.maxCustomDomains || 3) && (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        value={domainInput}
                        onChange={(e) => setDomainInput(e.target.value.toLowerCase().trim())}
                        placeholder="www.yourdomain.com"
                        aria-label="Your domain"
                        className="flex-1 min-w-0 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                      />
                      <button
                        type="button"
                        disabled={busy === `dom:${site.id}` || domainInput.length < 4}
                        onClick={() => void addDomain(site.id)}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold disabled:opacity-50"
                      >
                        <Plus className="w-4 h-4" /> Connect
                      </button>
                    </div>
                  )}
                  {(site as StaticSite).domains.map((d) => {
                    const v = d.verification || {};
                    const records = [
                      { type: 'CNAME', name: d.hostname, value: v.cnameTarget || staticInfo?.cnameTarget || '' },
                      ...(v.ownershipTxtName ? [{ type: 'TXT', name: v.ownershipTxtName, value: v.ownershipTxtValue || '' }] : []),
                      ...(v.sslTxtName ? [{ type: 'TXT', name: v.sslTxtName, value: v.sslTxtValue || '' }] : []),
                    ];
                    return (
                      <div key={d.hostname} className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-sm break-all">{d.hostname}</span>
                          <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${d.status === 'active' ? 'bg-emerald-500/15 text-emerald-600' : 'bg-amber-500/15 text-amber-600'}`}>
                            {d.status === 'active' ? 'Connected' : 'Waiting for DNS'}
                          </span>
                        </div>
                        {d.status !== 'active' && (
                          <div className="overflow-x-auto">
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="text-left text-slate-500">
                                  <th className="py-1 pr-3">Type</th>
                                  <th className="py-1 pr-3">Name</th>
                                  <th className="py-1">Value</th>
                                </tr>
                              </thead>
                              <tbody>
                                {records.map((r) => (
                                  <tr key={`${r.type}-${r.name}`} className="border-t border-slate-100 dark:border-slate-800">
                                    <td className="py-1 pr-3 font-bold">{r.type}</td>
                                    <td className="py-1 pr-3 font-mono break-all">{r.name}</td>
                                    <td className="py-1 font-mono break-all">{r.value}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                        <div className="flex gap-2">
                          {d.status !== 'active' && (
                            <button type="button" onClick={() => void domainAction(d.hostname, 'check')} className={actionBtn}>
                              <RefreshCw className="w-3.5 h-3.5" /> Check
                            </button>
                          )}
                          <button type="button" onClick={() => void domainAction(d.hostname, 'remove')} className={`${actionBtn} text-rose-600`}>
                            <Trash2 className="w-3.5 h-3.5" /> Disconnect
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {isPhp && phpDomainsOpen === site.id && <PhpDomainsPanel siteId={site.id} siteHost={site.host} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
