'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Code2, ExternalLink, Globe, Loader2, Plus, RefreshCw, Settings2, XCircle } from 'lucide-react';
import { goToDashboardSection } from '@/lib/dashboardNav';
import { getJsonFast, useSlowFlag } from '@/lib/fastData';
import { WORDPRESS_INSTALL_ENABLED } from '@/config/features';
import CreateWebsiteWizard from '@/components/client/CreateWebsiteWizard';

// New websites are created with the step-by-step wizard (address → plan → create, on the hosting server).
// The earlier one-form creator below is kept switched off for reference.
const USE_CREATE_WIZARD = true;
// This page is only for creating websites; the website list lives in Hosting Accounts. List kept switched off.
const SHOW_SITE_LIST = false;

type SiteType = 'static' | 'php';

interface StaticSiteItem {
  id: string;
  host: string;
  url: string;
  status: string;
  createdAt: string;
  domains: { hostname: string; status: string }[];
}

interface PhpSiteItem {
  id: string;
  host: string;
  url: string;
  status: string;
  wpInstalled: boolean;
  createdAt: string;
}

interface StaticInfo {
  enabled?: boolean;
  domains?: string[];
  limits?: { maxSites: number };
  sites?: StaticSiteItem[];
}

interface PhpInfo {
  enabled?: boolean;
  domains?: string[];
  limits?: { maxSites: number };
  sites?: PhpSiteItem[];
}

interface Row {
  key: string;
  host: string;
  url: string;
  type: SiteType;
  label: string;
  status: string;
  createdAt: string;
  extraDomains: string[];
}

/**
 * "Websites & Domains": create a free subdomain website (static or PHP & WordPress)
 * and see every website / domain the user has, using the real hosting APIs.
 */
export default function DomainsManagerPanel() {
  const [loading, setLoading] = useState(true);
  const slowLoading = useSlowFlag(loading);
  const [staticInfo, setStaticInfo] = useState<StaticInfo>({});
  const [phpInfo, setPhpInfo] = useState<PhpInfo>({});
  const [type, setType] = useState<SiteType>('static');
  const [name, setName] = useState('');
  const [extension, setExtension] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string; link?: string } | null>(null);

  const load = useCallback(async (share = false) => {
    // Last answers first (instant), then the fresh ones; the first load shares requests already in progress.
    const s = getJsonFast<StaticInfo>('/api/sites', { share });
    const p = getJsonFast<PhpInfo>('/api/php', { share });
    if (s.cached && p.cached) {
      setStaticInfo(s.cached);
      setPhpInfo(p.cached);
      setLoading(false);
    }
    const [sf, pf] = await Promise.all([s.fresh.catch(() => ({} as StaticInfo)), p.fresh.catch(() => ({} as PhpInfo))]);
    setStaticInfo(sf || {});
    setPhpInfo(pf || {});
    setLoading(false);
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const staticSites = staticInfo.sites || [];
  const phpSites = (phpInfo.sites || []).filter((s) => s.status !== 'failed');
  const staticMax = staticInfo.limits?.maxSites ?? 0;
  const phpMax = phpInfo.limits?.maxSites ?? 0;
  const typeEnabled = type === 'static' ? Boolean(staticInfo.enabled) : Boolean(phpInfo.enabled);
  const typeFull = type === 'static' ? staticSites.length >= staticMax : phpSites.length >= phpMax;
  const extensions = useMemo(() => (type === 'static' ? staticInfo.domains : phpInfo.domains) || [], [type, staticInfo.domains, phpInfo.domains]);

  useEffect(() => {
    if (extensions.length > 0 && !extensions.includes(extension)) setExtension(extensions[0]);
  }, [extensions, extension]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setBusy(true);
    const endpoint = type === 'static' ? '/api/sites/create' : '/api/php/create';
    const res = await fetch(endpoint, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ subdomain: name.trim().toLowerCase(), extension }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; message?: string; site?: { url: string; host: string } };
    setBusy(false);
    if (data.ok && data.site) {
      setMessage({
        type: 'ok',
        text:
          type === 'static'
            ? `${data.site.host} is live! Upload your files from Hosting Accounts.`
            : `${data.site.host} is ready! ${WORDPRESS_INSTALL_ENABLED ? 'Install WordPress or get' : 'Get'} your FTP login in Hosting Accounts.`,
        link: data.site.url,
      });
      setName('');
      void load();
    } else {
      setMessage({ type: 'err', text: data.error || 'Could not create the website.' });
    }
  };

  const rows: Row[] = [
    ...staticSites.map((s) => ({
      key: `s-${s.id}`,
      host: s.host,
      url: s.url,
      type: 'static' as SiteType,
      label: 'Static website',
      status: s.status,
      createdAt: s.createdAt,
      extraDomains: (s.domains || []).map((d) => `${d.hostname}${d.status === 'active' ? '' : ' (pending DNS)'}`),
    })),
    ...phpSites.map((s) => ({
      key: `p-${s.id}`,
      host: s.host,
      url: s.url,
      type: 'php' as SiteType,
      label: s.wpInstalled ? 'WordPress' : 'PHP website',
      status: s.status,
      createdAt: s.createdAt,
      extraDomains: [],
    })),
  ].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

  const statusStyle = (status: string) =>
    status === 'active'
      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
      : status === 'suspended'
        ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
        : 'bg-amber-500/15 text-amber-600 dark:text-amber-400';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">Websites &amp; Domains</h1>
          <p className="text-sm text-slate-500">
            {SHOW_SITE_LIST
              ? 'Create a free website on your own subdomain and see all your websites in one place.'
              : 'Choose your website address and plan, and your website is ready in seconds.'}
          </p>
        </div>
        {SHOW_SITE_LIST && (
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
        )}
      </div>

      {message && (
        <div
          role="alert"
          className={`rounded-2xl border p-4 text-sm flex items-start gap-2 ${
            message.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {message.type === 'ok' ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" /> : <XCircle className="w-4 h-4 mt-0.5 shrink-0" />}
          <span className="flex-1">
            {message.text}{' '}
            {message.link && (
              <a href={message.link} target="_blank" rel="noopener noreferrer" className="font-bold underline">
                Open website
              </a>
            )}
          </span>
        </div>
      )}

      {USE_CREATE_WIZARD ? (
        <CreateWebsiteWizard onCreated={() => void load()} />
      ) : (
      <form onSubmit={create} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <p className="font-bold">Create a website</p>
        <div role="radiogroup" aria-label="Website type" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {([
            { id: 'static', title: 'Static website', sub: `HTML, CSS, JS · ${staticSites.length}/${staticMax || '-'} used`, icon: Globe },
            { id: 'php', title: WORDPRESS_INSTALL_ENABLED ? 'PHP & WordPress' : 'PHP website', sub: `${WORDPRESS_INSTALL_ENABLED ? 'PHP, MySQL, WordPress' : 'PHP 8.4 & MySQL'} · ${phpSites.length}/${phpMax || '-'} used`, icon: Code2 },
          ] as const).map((o) => {
            const active = type === o.id;
            return (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setType(o.id);
                  setMessage(null);
                }}
                className={`flex items-center gap-3 rounded-xl border p-3 text-left transition ${
                  active ? 'border-indigo-500 bg-indigo-500/10 ring-1 ring-indigo-500/40' : 'border-slate-200 dark:border-slate-700 hover:border-indigo-300'
                }`}
              >
                <span className={`w-9 h-9 rounded-lg flex items-center justify-center ${active ? 'bg-indigo-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}`}>
                  <o.icon className="w-4 h-4" />
                </span>
                <span>
                  <span className="block text-sm font-bold">{o.title}</span>
                  <span className="block text-xs text-slate-500">{o.sub}</span>
                </span>
              </button>
            );
          })}
        </div>

        {loading ? (
          !slowLoading ? null : (
          <p className="text-sm text-slate-500 flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading…
          </p>
          )
        ) : !typeEnabled ? (
          <p className="text-sm rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 p-3">
            {type === 'static' ? 'Static' : WORDPRESS_INSTALL_ENABLED ? 'PHP & WordPress' : 'PHP'} hosting is being set up and will be available soon.
          </p>
        ) : typeFull ? (
          <p className="text-sm rounded-xl border border-slate-200 dark:border-slate-700 p-3 text-slate-600 dark:text-slate-300">
            You have used all {type === 'static' ? staticMax : phpMax} free {type === 'static' ? 'static' : 'PHP'} website
            {(type === 'static' ? staticMax : phpMax) > 1 ? 's' : ''}. Delete one in Hosting Accounts to create a new one.
          </p>
        ) : (
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="flex flex-1 items-center rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
              <input
                value={name}
                onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                placeholder="mywebsite"
                maxLength={32}
                aria-label="Subdomain name"
                className="flex-1 min-w-0 px-3 py-2.5 bg-transparent text-sm outline-none"
                required
              />
              <select
                value={extension}
                onChange={(e) => setExtension(e.target.value)}
                aria-label="Domain"
                className="shrink-0 px-2 py-2.5 bg-slate-100 dark:bg-slate-800 text-sm outline-none"
              >
                {extensions.map((d) => (
                  <option key={d} value={d}>
                    .{d}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={busy || name.length < 3}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              {busy ? 'Creating…' : 'Create Website'}
            </button>
          </div>
        )}
        <p className="text-xs text-slate-500">3–32 characters: letters, numbers and hyphens. Free SSL (HTTPS) is included.</p>
      </form>
      )}

      {SHOW_SITE_LIST && (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <p className="font-bold">Your websites &amp; domains</p>
          <span className="text-xs text-slate-500">{rows.length} total</span>
        </div>
        {loading ? (
          !slowLoading ? null : (
          <p className="p-6 text-sm text-slate-500 flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading…
          </p>
          )
        ) : rows.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">No websites yet. Create your first one above.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.map((r) => (
              <li key={r.key} className="px-5 py-4 flex flex-col md:flex-row md:items-center gap-3">
                <div className="flex-1 min-w-0">
                  <a href={r.url} target="_blank" rel="noopener noreferrer" className="font-bold text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1 break-all">
                    {r.host} <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  </a>
                  {r.extraDomains.map((d) => (
                    <p key={d} className="text-xs text-slate-500 break-all">
                      ↳ {d}
                    </p>
                  ))}
                  <p className="text-xs text-slate-500 mt-0.5">
                    {r.label} · created {String(r.createdAt || '').slice(0, 10)}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={`text-[11px] font-bold px-2 py-1 rounded-full capitalize ${statusStyle(r.status)}`}>{r.status}</span>
                  <button
                    type="button"
                    onClick={() => goToDashboardSection('hosting')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
                  >
                    <Settings2 className="w-3.5 h-3.5" /> Manage
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      )}
    </div>
  );
}
