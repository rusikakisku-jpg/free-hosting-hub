'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { getJsonFast, useSlowFlag } from '@/lib/fastData';
import {
  CheckCircle2,
  Copy,
  Database,
  Eye,
  ExternalLink,
  HardDrive,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  XCircle,
} from 'lucide-react';

interface PhpSite {
  id: string;
  host: string;
  url: string;
  status: 'creating' | 'active' | 'suspended' | 'failed' | string;
  statusReason: string;
  wpInstalled: boolean;
  wpAdminUser: string;
  ftpUser: string;
  ftpHost: string;
  server: string;
  createdAt: string;
}

interface PhpListResponse {
  ok?: boolean;
  enabled?: boolean;
  domains?: string[];
  limits?: { maxSites: number };
  sites?: PhpSite[];
  error?: string;
}

interface Credentials {
  ftp: { host: string; port: number; encryption: string; user: string; password: string; path?: string };
  wordpress: { adminUrl: string; user: string; password: string } | null;
  database: { name: string; phpMyAdmin: string } | null;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  return (await res.json().catch(() => ({}))) as T;
}

function CopyValue({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const [show, setShow] = useState(!secret);
  return (
    <div className="flex items-center justify-between gap-3 py-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
      <span className="text-xs text-slate-500 shrink-0">{label}</span>
      <span className="flex items-center gap-2 min-w-0">
        <span className="font-mono text-xs truncate text-slate-800 dark:text-slate-200">{show ? value : '••••••••••••'}</span>
        {secret && (
          <button type="button" onClick={() => setShow((v) => !v)} className="text-slate-400 hover:text-slate-600" aria-label={show ? 'Hide' : 'Show'}>
            <Eye className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            try {
              void navigator.clipboard.writeText(value);
            } catch {
              // ignore
            }
          }}
          className="text-slate-400 hover:text-slate-600"
          aria-label={`Copy ${label}`}
        >
          <Copy className="w-3.5 h-3.5" />
        </button>
      </span>
    </div>
  );
}

/**
 * PHP & WordPress hosting (HestiaCP nodes managed by the controller).
 * compact: hide the page header and create form (creation happens in Websites & Domains).
 */
export default function PhpSitesPanel({ compact = false }: { compact?: boolean } = {}) {
  const [loading, setLoading] = useState(true);
  const slowLoading = useSlowFlag(loading);
  const [info, setInfo] = useState<PhpListResponse>({});
  const [subdomain, setSubdomain] = useState('');
  const [extension, setExtension] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [creds, setCreds] = useState<Record<string, Credentials>>({});
  const [usage, setUsage] = useState<Record<string, { diskUsedMb: number; diskQuotaMb: number }>>({});
  const [wpForm, setWpForm] = useState<{ siteId: string; title: string; adminUser: string; adminEmail: string } | null>(null);
  const [userEmail, setUserEmail] = useState('');

  const load = useCallback(async (share = false) => {
    const apply = (data: PhpListResponse) => {
      setInfo(data);
      if (data.domains && data.domains.length > 0) {
        setExtension((prev) => (prev && data.domains!.includes(prev) ? prev : data.domains![0]));
      }
    };
    try {
      // Last answer first (instant), then the fresh one; the first load shares a request already in progress.
      const { cached, fresh } = getJsonFast<PhpListResponse>('/api/php', { share });
      if (cached) {
        apply(cached);
        setLoading(false);
      }
      apply((await fresh) || {});
    } catch {
      setInfo({ ok: false, error: 'Could not load your PHP websites.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
    getJsonFast<{ user?: { email?: string } }>('/api/auth/session', { share: true })
      .fresh.then((d) => setUserEmail(d?.user?.email || ''))
      .catch(() => undefined);
  }, [load]);

  const loadUsage = useCallback(async (siteId: string) => {
    const res = await fetch(`/api/php/usage?siteId=${encodeURIComponent(siteId)}`, { credentials: 'include', cache: 'no-store' });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; usage?: { diskUsedMb: number; diskQuotaMb: number } };
    if (data.ok && data.usage) setUsage((prev) => ({ ...prev, [siteId]: data.usage! }));
  }, []);

  useEffect(() => {
    for (const s of info.sites || []) if (s.status === 'active' && !usage[s.id]) void loadUsage(s.id);
  }, [info.sites, usage, loadUsage]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setBusy('create');
    const data = await postJson<{ ok?: boolean; message?: string; error?: string; site?: PhpSite; ftpPassword?: string }>('/api/php/create', {
      subdomain: subdomain.trim().toLowerCase(),
      extension,
    });
    setBusy(null);
    if (data.ok && data.site) {
      setMessage({ type: 'ok', text: data.message || 'Website created!' });
      setSubdomain('');
      await load();
      void showCredentials(data.site.id);
    } else {
      setMessage({ type: 'err', text: data.error || 'Could not create the website.' });
    }
  };

  const showCredentials = async (siteId: string) => {
    if (creds[siteId]) {
      setCreds((prev) => {
        const next = { ...prev };
        delete next[siteId];
        return next;
      });
      return;
    }
    const data = await postJson<{ ok?: boolean; error?: string } & Partial<Credentials>>('/api/php/credentials', { siteId });
    if (data.ok && data.ftp) {
      setCreds((prev) => ({ ...prev, [siteId]: { ftp: data.ftp!, wordpress: data.wordpress || null, database: data.database || null } }));
    } else {
      setMessage({ type: 'err', text: data.error || 'Could not load login details.' });
    }
  };

  const installWordPress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wpForm) return;
    setMessage(null);
    setBusy(`wp-${wpForm.siteId}`);
    const data = await postJson<{ ok?: boolean; error?: string; adminUrl?: string; adminUser?: string; adminPassword?: string }>('/api/php/wordpress', {
      siteId: wpForm.siteId,
      title: wpForm.title.trim(),
      adminUser: wpForm.adminUser.trim().toLowerCase(),
      adminEmail: wpForm.adminEmail.trim(),
    });
    setBusy(null);
    if (data.ok) {
      setMessage({ type: 'ok', text: 'WordPress is installed! Your admin login is shown below.' });
      const siteId = wpForm.siteId;
      setWpForm(null);
      setCreds((prev) => {
        const next = { ...prev };
        delete next[siteId];
        return next;
      });
      await load();
      void showCredentials(siteId);
      void loadUsage(siteId);
    } else {
      setMessage({ type: 'err', text: data.error || 'WordPress install failed.' });
    }
  };

  const resetFtp = async (siteId: string) => {
    if (!window.confirm('Create a new FTP password? The old one stops working.')) return;
    setBusy(`ftp-${siteId}`);
    const data = await postJson<{ ok?: boolean; error?: string }>('/api/php/reset-ftp', { siteId });
    setBusy(null);
    if (data.ok) {
      setMessage({ type: 'ok', text: 'New FTP password created.' });
      setCreds((prev) => {
        const next = { ...prev };
        delete next[siteId];
        return next;
      });
      void showCredentials(siteId);
    } else setMessage({ type: 'err', text: data.error || 'Could not reset the FTP password.' });
  };

  const remove = async (site: PhpSite) => {
    if (!window.confirm(`Delete ${site.host} with ALL its files, databases and WordPress? This cannot be undone.`)) return;
    setBusy(`del-${site.id}`);
    const data = await postJson<{ ok?: boolean; error?: string; message?: string }>('/api/php/delete', { siteId: site.id });
    setBusy(null);
    setMessage(data.ok ? { type: 'ok', text: data.message || 'Website deleted.' } : { type: 'err', text: data.error || 'Delete failed.' });
    void load();
  };

  if (loading) {
    // Spinner only when loading is slow (slow network); otherwise the list simply appears.
    if (!slowLoading) return null;
    return (
      <div className="flex items-center gap-2 text-sm text-slate-500 py-10 justify-center">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading PHP websites…
      </div>
    );
  }

  const sites = (info.sites || []).filter((s) => s.status !== 'failed');
  const maxSites = info.limits?.maxSites || 1;

  return (
    <div className="space-y-6">
      {!compact && (
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">PHP & WordPress</h1>
          <p className="text-sm text-slate-500">
            PHP 8.3, MySQL and 1-click WordPress with free SSL. Free plan: {maxSites} website, 5 GB storage.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>
      )}

      {info.enabled === false && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-300">
          PHP & WordPress hosting is being set up and will be available soon.
        </div>
      )}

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
          <span>{message.text}</span>
        </div>
      )}

      {!compact && info.enabled && sites.length < maxSites && (
        <form onSubmit={create} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <p className="font-bold text-sm">Create a PHP website</p>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="flex flex-1 items-center rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
              <input
                value={subdomain}
                onChange={(e) => setSubdomain(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                placeholder="myblog"
                maxLength={32}
                className="flex-1 min-w-0 px-3 py-2.5 bg-transparent text-sm outline-none"
                required
              />
              <select value={extension} onChange={(e) => setExtension(e.target.value)} className="shrink-0 px-2 py-2.5 bg-slate-100 dark:bg-slate-800 text-sm outline-none">
                {(info.domains || []).map((d) => (
                  <option key={d} value={d}>
                    .{d}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={busy === 'create' || subdomain.length < 3}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold disabled:opacity-50"
            >
              {busy === 'create' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              {busy === 'create' ? 'Creating… (about 10 seconds)' : 'Create PHP Website'}
            </button>
          </div>
        </form>
      )}

      {sites.map((site) => {
        const c = creds[site.id];
        const u = usage[site.id];
        const pct = u && u.diskQuotaMb ? Math.min(100, Math.round((u.diskUsedMb / u.diskQuotaMb) * 100)) : 0;
        return (
          <div key={site.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div className="min-w-0">
                <a href={site.url} target="_blank" rel="noopener noreferrer" className="font-bold text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1 break-all">
                  {site.host} <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
                <p className="text-xs text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="inline-flex items-center gap-1">
                    <Server className="w-3 h-3" /> {site.server || 'server'}
                  </span>
                  {site.wpInstalled && <span className="text-emerald-600 font-semibold">WordPress installed</span>}
                  {site.status !== 'active' && (
                    <span className="text-rose-600 font-bold">
                      {site.status === 'suspended' ? `Suspended${site.statusReason ? `: ${site.statusReason}` : ''}` : 'Setting up…'}
                    </span>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {site.status === 'active' && !site.wpInstalled && (
                  <button
                    type="button"
                    onClick={() =>
                      setWpForm(wpForm?.siteId === site.id ? null : { siteId: site.id, title: '', adminUser: '', adminEmail: userEmail })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
                  >
                    Install WordPress
                  </button>
                )}
                {site.wpInstalled && (
                  <a
                    href={`${site.url}wp-admin/`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
                  >
                    WordPress Admin <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {site.status === 'active' && (
                  <button
                    type="button"
                    onClick={() => void showCredentials(site.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
                  >
                    <KeyRound className="w-3.5 h-3.5" /> {c ? 'Hide logins' : 'Login details'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void remove(site)}
                  disabled={busy === `del-${site.id}`}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-500/40 text-rose-600 text-xs font-bold"
                >
                  {busy === `del-${site.id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />} Delete
                </button>
              </div>
            </div>

            {u && (
              <div className="space-y-1">
                <div className="flex justify-between text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <HardDrive className="w-3 h-3" /> Storage
                  </span>
                  <span>
                    {u.diskUsedMb} MB / {u.diskQuotaMb} MB
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div className={`h-full ${pct > 90 ? 'bg-rose-500' : 'bg-indigo-500'}`} style={{ width: `${pct}%` }} />
                </div>
              </div>
            )}

            {wpForm?.siteId === site.id && (
              <form onSubmit={installWordPress} className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  required
                  value={wpForm.title}
                  onChange={(e) => setWpForm({ ...wpForm, title: e.target.value })}
                  placeholder="Site title (e.g. My Blog)"
                  maxLength={80}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
                <input
                  required
                  value={wpForm.adminUser}
                  onChange={(e) => setWpForm({ ...wpForm, adminUser: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })}
                  placeholder="Admin username (not 'admin')"
                  maxLength={31}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
                <input
                  required
                  type="email"
                  value={wpForm.adminEmail}
                  onChange={(e) => setWpForm({ ...wpForm, adminEmail: e.target.value })}
                  placeholder="Admin email"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
                <p className="text-xs text-slate-500 sm:col-span-2">A strong admin password is created for you and shown after the install.</p>
                <button
                  type="submit"
                  disabled={busy === `wp-${site.id}`}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold disabled:opacity-50"
                >
                  {busy === `wp-${site.id}` ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  {busy === `wp-${site.id}` ? 'Installing… (about 15 seconds)' : 'Install now'}
                </button>
              </form>
            )}

            {c && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1 flex items-center gap-1.5">
                    <Server className="w-3.5 h-3.5" /> FTP (upload files)
                  </p>
                  <CopyValue label="Host" value={c.ftp.host} />
                  <CopyValue label="Port" value={String(c.ftp.port)} />
                  <CopyValue label="Username" value={c.ftp.user} />
                  <CopyValue label="Password" value={c.ftp.password} secret />
                  {c.ftp.path && <CopyValue label="Website folder" value={c.ftp.path} />}
                  <p className="text-[11px] text-slate-500 mt-2">Encryption: {c.ftp.encryption}. Put your website files in the &quot;Website folder&quot; above (index.php or index.html is the home page).</p>
                  <button
                    type="button"
                    onClick={() => void resetFtp(site.id)}
                    disabled={busy === `ftp-${site.id}`}
                    className="mt-2 text-xs font-bold text-indigo-600 dark:text-indigo-400"
                  >
                    Create new FTP password
                  </button>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  {c.wordpress ? (
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">WordPress admin</p>
                      <CopyValue label="Login URL" value={c.wordpress.adminUrl} />
                      <CopyValue label="Username" value={c.wordpress.user} />
                      <CopyValue label="Password" value={c.wordpress.password} secret />
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">Install WordPress with one click, or upload your own PHP files by FTP.</p>
                  )}
                  {c.database && (
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1 flex items-center gap-1.5">
                        <Database className="w-3.5 h-3.5" /> Database
                      </p>
                      <CopyValue label="Name" value={c.database.name} />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}

      {info.enabled && sites.length === 0 && (
        <p className="text-sm text-slate-500 text-center py-6">{compact ? 'You have no PHP website yet. Click Create Website, choose PHP & WordPress, then install WordPress here in one click.' : 'You have no PHP website yet. Create one above, then install WordPress in one click.'}</p>
      )}
    </div>
  );
}
