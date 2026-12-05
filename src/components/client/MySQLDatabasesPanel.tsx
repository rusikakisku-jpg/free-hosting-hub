'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Copy, Database, ExternalLink, KeyRound, Loader2, Plus, RefreshCw, Trash2, XCircle } from 'lucide-react';
import { goToDashboardSection } from '@/lib/dashboardNav';
import { getJsonFast, useSlowFlag } from '@/lib/fastData';
import { WORDPRESS_INSTALL_ENABLED } from '@/config/features';

interface DbItem {
  name: string;
  user: string;
  host: string;
  sizeMb: number;
  createdAt: string;
  wordpress: boolean;
}

interface DbSite {
  siteId: string;
  host: string;
  status: string;
  phpMyAdmin: string;
  prefix: string;
  maxDatabases: number;
  databases: DbItem[];
  error: string;
}

interface DbLogin {
  name: string;
  user: string;
  password: string | null;
  host: string;
  port: number;
  phpMyAdmin: string;
}

async function post<T>(url: string, body: unknown): Promise<T & { ok?: boolean; error?: string; needsConfirm?: boolean }> {
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => null);
  return ((await res?.json().catch(() => null)) || { ok: false, error: 'Network error. Please try again.' }) as T & { ok?: boolean; error?: string };
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-2.5 min-w-0">
      <p className="text-[11px] text-slate-500">{label}</p>
      <div className="flex items-center gap-2">
        <code className="flex-1 min-w-0 text-sm font-bold break-all">{value}</code>
        <button
          type="button"
          aria-label={`Copy ${label}`}
          onClick={() => {
            void navigator.clipboard?.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="shrink-0 p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          {copied ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4 text-slate-400" />}
        </button>
      </div>
    </div>
  );
}

/**
 * MySQL Databases for PHP & WordPress websites: create / delete databases, show login details,
 * reset passwords (WordPress's wp-config.php is updated automatically) and open phpMyAdmin.
 */
export default function MySQLDatabasesPanel() {
  const [loading, setLoading] = useState(true);
  const slowLoading = useSlowFlag(loading);
  const [sites, setSites] = useState<DbSite[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [logins, setLogins] = useState<Record<string, DbLogin>>({});
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const load = useCallback(async (share = false) => {
    // Last answer first (instant), then the fresh one.
    const { cached, fresh } = getJsonFast<{ ok?: boolean; sites?: DbSite[]; error?: string }>('/api/php/databases', { share });
    if (cached?.ok) {
      setSites(cached.sites || []);
      setLoading(false);
    }
    const data = await fresh.catch(() => null);
    if (data?.ok) setSites(data.sites || []);
    else setMessage({ type: 'err', text: data?.error || 'Could not load your databases.' });
    setLoading(false);
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const create = async (site: DbSite, e: React.FormEvent) => {
    e.preventDefault();
    setBusy(`create:${site.siteId}`);
    setMessage(null);
    const data = await post<{ database?: DbLogin }>('/api/php/databases/create', { siteId: site.siteId, name: names[site.siteId] || '' });
    setBusy('');
    if (data.ok && data.database) {
      setLogins((prev) => ({ ...prev, [data.database!.name]: data.database! }));
      setNames((prev) => ({ ...prev, [site.siteId]: '' }));
      setMessage({ type: 'ok', text: `Database ${data.database.name} is ready. Save the password shown below.` });
      void load();
    } else setMessage({ type: 'err', text: data.error || 'Could not create the database.' });
  };

  const showLogin = async (site: DbSite, db: DbItem) => {
    if (logins[db.name]) {
      setLogins((prev) => {
        const next = { ...prev };
        delete next[db.name];
        return next;
      });
      return;
    }
    setBusy(`login:${db.name}`);
    const data = await post<{ database?: DbLogin }>('/api/php/databases/credentials', { siteId: site.siteId, database: db.name });
    setBusy('');
    if (data.ok && data.database) setLogins((prev) => ({ ...prev, [db.name]: data.database! }));
    else setMessage({ type: 'err', text: data.error || 'Could not load the login details.' });
  };

  const resetPassword = async (site: DbSite, db: DbItem) => {
    const warn = db.wordpress
      ? 'Create a new password for this WordPress database? Your wp-config.php is updated automatically, so the website keeps working.'
      : 'Create a new password for this database? Scripts that use the old password will stop working until you update them.';
    if (!window.confirm(warn)) return;
    setBusy(`pass:${db.name}`);
    setMessage(null);
    const data = await post<{ password?: string }>('/api/php/databases/password', { siteId: site.siteId, database: db.name });
    setBusy('');
    if (data.ok && data.password) {
      setLogins((prev) => ({
        ...prev,
        [db.name]: { name: db.name, user: db.user, password: data.password!, host: 'localhost', port: 3306, phpMyAdmin: site.phpMyAdmin },
      }));
      setMessage({ type: 'ok', text: 'New database password created.' });
    } else setMessage({ type: 'err', text: data.error || 'Could not change the password.' });
  };

  const remove = async (site: DbSite, db: DbItem) => {
    if (!window.confirm(`Delete database ${db.name}? All its tables and data are removed permanently.`)) return;
    if (db.wordpress && !window.confirm('This database is used by WordPress. Deleting it will BREAK your WordPress website. Delete anyway?')) return;
    setBusy(`del:${db.name}`);
    setMessage(null);
    const data = await post('/api/php/databases/delete', { siteId: site.siteId, database: db.name, confirmWordPress: db.wordpress });
    setBusy('');
    if (data.ok) {
      setMessage({ type: 'ok', text: `Database ${db.name} was deleted.` });
      void load();
    } else setMessage({ type: 'err', text: data.error || 'Could not delete the database.' });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">MySQL Databases</h1>
          <p className="text-sm text-slate-500">Create MySQL databases for your PHP &amp; WordPress websites and manage them with phpMyAdmin.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            void load();
          }}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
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
          <span>{message.text}</span>
        </div>
      )}

      {loading ? (
        !slowLoading ? null : (
        <p className="text-sm text-slate-500 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading…
        </p>
        )
      ) : sites.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-3">
          <Database className="w-10 h-10 mx-auto text-slate-300" />
          <p className="font-bold">MySQL databases come with PHP websites</p>
          <p className="text-sm text-slate-500">Create a PHP website first, then add its database here.</p>
          <button
            type="button"
            onClick={() => goToDashboardSection('domains')}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold"
          >
            <Plus className="w-4 h-4" /> Create Website
          </button>
        </div>
      ) : (
        sites.map((site) => (
          <section key={site.siteId} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1 min-w-0">
                <p className="font-bold break-all">{site.host}</p>
                <p className="text-xs text-slate-500">
                  {site.databases.length} / {site.maxDatabases} database{site.maxDatabases > 1 ? 's' : ''} used
                </p>
              </div>
              <a
                href={site.phpMyAdmin}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold self-start sm:self-auto"
              >
                phpMyAdmin <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            <div className="p-5 space-y-4">
              {site.status !== 'active' && <p className="text-sm text-amber-600">This website is not active, so its databases cannot be managed right now.</p>}
              {site.error && <p className="text-sm text-rose-600">Could not reach the hosting server: {site.error}</p>}

              {site.databases.map((db) => {
                const login = logins[db.name];
                return (
                  <div key={db.name} className="rounded-xl border border-slate-200 dark:border-slate-700 p-4 space-y-3">
                    <div className="flex flex-col md:flex-row md:items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <p className="font-bold break-all flex items-center gap-2">
                          <Database className="w-4 h-4 text-indigo-500 shrink-0" /> {db.name}
                          {db.wordpress && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-600">WordPress</span>}
                        </p>
                        <p className="text-xs text-slate-500">
                          User {db.user} · {db.sizeMb} MB{db.createdAt ? ` · created ${db.createdAt}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void showLogin(site, db)}
                          disabled={busy === `login:${db.name}`}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
                        >
                          <KeyRound className="w-3.5 h-3.5" /> {login ? 'Hide login' : 'Login details'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void resetPassword(site, db)}
                          disabled={Boolean(busy)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold disabled:opacity-50"
                        >
                          {busy === `pass:${db.name}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} New password
                        </button>
                        <button
                          type="button"
                          onClick={() => void remove(site, db)}
                          disabled={Boolean(busy)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-300 text-rose-600 text-xs font-bold disabled:opacity-50"
                        >
                          {busy === `del:${db.name}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />} Delete
                        </button>
                      </div>
                    </div>
                    {login && (
                      <div className="space-y-2">
                        <div className="grid sm:grid-cols-2 gap-2">
                          <CopyField label="Database name" value={login.name} />
                          <CopyField label="Database user" value={login.user} />
                          {login.password ? (
                            <CopyField label="Password" value={login.password} />
                          ) : (
                            <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-500/10 p-2.5 text-xs text-amber-700 dark:text-amber-300">
                              Password not saved. Click “New password” to create one.
                            </div>
                          )}
                          <CopyField label="Host (use in your PHP code)" value={`${login.host}:${login.port}`} />
                        </div>
                        <p className="text-xs text-slate-500">
                          phpMyAdmin: sign in with the database user and password above. In PHP, connect to <code>localhost</code>.
                        </p>
                      </div>
                    )}
                  </div>
                );
              })}

              {site.status === 'active' && !site.error && site.databases.length < site.maxDatabases && (
                <form onSubmit={(e) => void create(site, e)} className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-4 space-y-2">
                  <p className="text-sm font-bold">Create a MySQL database</p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="flex flex-1 items-center rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
                      <span className="shrink-0 px-3 py-2.5 bg-slate-100 dark:bg-slate-800 text-sm text-slate-500">{site.prefix}</span>
                      <input
                        value={names[site.siteId] || ''}
                        onChange={(e) => setNames((prev) => ({ ...prev, [site.siteId]: e.target.value.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16) }))}
                        placeholder="mydb"
                        aria-label={`Database name for ${site.host}`}
                        className="flex-1 min-w-0 px-3 py-2.5 bg-transparent text-sm outline-none"
                        required
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busy === `create:${site.siteId}` || !(names[site.siteId] || '')}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold disabled:opacity-50"
                    >
                      {busy === `create:${site.siteId}` ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Create Database
                    </button>
                  </div>
                  <p className="text-xs text-slate-500">
                    1–16 lowercase letters or numbers. A secure password is created for you.
                    {WORDPRESS_INSTALL_ENABLED && ' WordPress (1-click install) creates its own database, so install WordPress first if you plan to use it.'}
                  </p>
                </form>
              )}
              {site.status === 'active' && !site.error && site.databases.length >= site.maxDatabases && (
                <p className="text-xs text-slate-500">
                  The free plan includes {site.maxDatabases} MySQL database per website.
                </p>
              )}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
