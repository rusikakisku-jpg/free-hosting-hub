'use client';

import React, { useEffect, useState } from 'react';
import { History as LoginHistoryIcon } from 'lucide-react';
import LoginHistoryList from '@/components/account/LoginHistoryList';
import { BarChart3 as TrafficIcon, UserCheck as ActivityIcon } from 'lucide-react';
import AdminTrafficPanel from './AdminTrafficPanel';
import { AdminUserActivitySummary } from './AdminActivityPanel';
import {
  AppWindow,
  Archive,
  Clock,
  Database,
  FolderOpen,
  Globe,
  LifeBuoy,
  Link2,
  Loader2,
  Mail,
  Server,
  X,
} from 'lucide-react';

interface DetailResponse {
  ok?: boolean;
  error?: string;
  user: {
    id: string;
    name: string;
    email: string;
    plan: string;
    provider: string;
    status: string;
    emailVerified: boolean;
    avatarUrl: string;
    registeredAt: string;
  } | null;
  hostingAccounts: {
    id: string;
    label: string;
    domain: string;
    username: string;
    mofhUsername: string;
    status: string;
    statusReason: string;
    sqlCluster: string;
    createdAt: string;
  }[];
  workspace: {
    updatedAt: string;
    domains: { id: string; domain: string; type: string; ssl: boolean; status: string; rootPath: string; createdAt: string }[];
    apps: { id: string; name: string; version: string; domain: string; path: string; status: string; installedAt: string }[];
    databases: { id: string; dbName: string; dbUser: string; host: string; sizeMb: number; createdAt: string }[];
    emails: { id: string; address: string; forwardTo: string; quotaMb: number; active: boolean; createdAt: string }[];
    cronJobs: { id: string; label: string; schedule: string; command: string; enabled: boolean; lastRun: string }[];
    backups: { id: string; label: string; createdAt: string; sizeLabel: string }[];
    phpVersion: string;
    ftpUsername: string;
    filesCount: number;
    foldersCount: number;
    filesBytes: number;
  } | null;
  tickets: { id: string; subject: string; category: string; priority: string; status: string; source: string; messagesCount: number }[];
}

function fmtDateTime(raw?: string | null): string {
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return `${d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  })} IST`;
}

function fmtBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function statusClass(status: string): string {
  const s = String(status || '').toLowerCase();
  if (['active', 'running', 'open'].includes(s)) return 'bg-emerald-500/15 text-emerald-600';
  if (['suspended', 'failed', 'deleted'].includes(s)) return 'bg-rose-500/15 text-rose-600';
  return 'bg-amber-500/15 text-amber-600';
}

function Section({
  icon: Icon,
  title,
  count,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-white">
        <Icon className="w-4 h-4 text-indigo-500" />
        {title}
        {typeof count === 'number' && (
          <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-300">
            {count}
          </span>
        )}
      </h3>
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="text-xs text-slate-500">{text}</p>;
}

/**
 * Admin popup with everything a user has created: real hosting accounts, subdomains,
 * custom domains, apps, databases, emails, cron jobs, backups, files and tickets.
 */
export default function AdminUserDetailPanel({
  email,
  fallbackName,
  onClose,
}: {
  email: string;
  fallbackName?: string;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<DetailResponse | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch(`/api/admin/user-detail?email=${encodeURIComponent(email)}`, {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        const json = (await res.json().catch(() => ({}))) as DetailResponse;
        if (!active) return;
        if (json.ok) setData(json);
        else setError(json.error || 'Could not load user details.');
      } catch {
        if (active) setError('Could not load user details.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [email]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const ws = data?.workspace;
  const subdomains = (ws?.domains || []).filter((d) => d.type !== 'custom');
  const customDomains = (ws?.domains || []).filter((d) => d.type === 'custom');

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-stretch sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-3xl max-h-full sm:max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 sm:rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-5 py-4 bg-white/95 dark:bg-slate-900/95 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            {data?.user?.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={data.user.avatarUrl}
                alt=""
                referrerPolicy="no-referrer"
                className="w-11 h-11 rounded-full object-cover border border-slate-200 dark:border-slate-700"
              />
            ) : (
              <span className="w-11 h-11 rounded-full inline-flex items-center justify-center bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-bold">
                {String(data?.user?.name || fallbackName || email)
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((w) => w[0]?.toUpperCase())
                  .join('')}
              </span>
            )}
            <div className="min-w-0">
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white truncate">
                {data?.user?.name || fallbackName || email}
              </h2>
              <p className="text-xs text-slate-500 truncate">{email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {loading && (
            <div className="flex items-center gap-2 text-sm text-slate-500 py-10 justify-center">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading user details…
            </div>
          )}
          {error && <p className="text-sm text-rose-600">{error}</p>}

          {data && (
            <>
              {/* Account summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                {[
                  ['Registered', fmtDateTime(data.user?.registeredAt)],
                  ['Sign-in', data.user ? (data.user.provider === 'google' ? 'Google' : 'Email & Password') : '—'],
                  ['Plan', data.user?.plan || '—'],
                  ['Email verified', data.user ? (data.user.emailVerified ? 'Yes' : 'No') : '—'],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-slate-500">{label}</p>
                    <p className="font-bold text-slate-900 dark:text-white mt-0.5 break-words">{value}</p>
                  </div>
                ))}
              </div>
              {data.user && (
                <p className="text-xs text-slate-500">
                  Account status:{' '}
                  <span className={`px-2 py-0.5 rounded-full font-bold capitalize ${statusClass(data.user.status)}`}>
                    {data.user.status}
                  </span>
                  <span className="ml-2 font-mono">ID: {data.user.id}</span>
                </p>
              )}
              {!data.user && (
                <p className="text-xs text-amber-600">This user has no login account (added manually in the admin panel).</p>
              )}

              {/* Activity (inactivity policy) and real-time traffic of this user's websites */}
              <Section icon={ActivityIcon} title="Activity">
                <AdminUserActivitySummary email={email} />
              </Section>
              <Section icon={TrafficIcon} title="Website Traffic">
                <AdminTrafficPanel email={email} compact />
              </Section>

              {/* Login history of this user */}
              <Section icon={LoginHistoryIcon} title="Login History">
                <LoginHistoryList endpoint={`/api/admin/login-history?email=${encodeURIComponent(email)}`} admin compact />
              </Section>

              {/* Real hosting accounts */}
              <Section icon={Server} title="Hosting Accounts (MOFH)" count={data.hostingAccounts.length}>
                {data.hostingAccounts.length === 0 ? (
                  <Empty text="No hosting accounts created yet." />
                ) : (
                  <div className="space-y-2">
                    {data.hostingAccounts.map((h) => (
                      <div
                        key={h.id}
                        className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-sm text-slate-900 dark:text-white">{h.domain}</span>
                          <span className={`px-2 py-0.5 rounded-full font-bold ${statusClass(h.status)}`}>{h.status}</span>
                        </div>
                        <p className="text-slate-500">
                          vPanel username: <span className="font-mono text-slate-700 dark:text-slate-300">{h.username || '—'}</span>
                          {' • '}MOFH user: <span className="font-mono">{h.mofhUsername}</span>
                          {h.sqlCluster && <> • SQL: <span className="font-mono">{h.sqlCluster}</span></>}
                        </p>
                        <p className="text-slate-500">Created: {fmtDateTime(h.createdAt)}</p>
                        {h.statusReason && <p className="text-slate-500">Note: {h.statusReason}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </Section>

              {/* Subdomains */}
              <Section icon={Link2} title="Subdomains" count={subdomains.length}>
                {subdomains.length === 0 ? (
                  <Empty text="No subdomains created." />
                ) : (
                  <DomainTable rows={subdomains} />
                )}
              </Section>

              {/* Custom domains */}
              <Section icon={Globe} title="Custom Domains" count={customDomains.length}>
                {customDomains.length === 0 ? <Empty text="No custom domains connected." /> : <DomainTable rows={customDomains} />}
              </Section>

              {/* Apps */}
              <Section icon={AppWindow} title="Installed Apps" count={ws?.apps.length || 0}>
                {!ws || ws.apps.length === 0 ? (
                  <Empty text="No apps installed." />
                ) : (
                  <ul className="text-xs space-y-1">
                    {ws.apps.map((a) => (
                      <li key={a.id} className="flex flex-wrap justify-between gap-2">
                        <span className="font-semibold">
                          {a.name} {a.version}
                        </span>
                        <span className="font-mono text-slate-500">
                          {a.domain}
                          {a.path}
                        </span>
                        <span className="text-slate-500">{fmtDateTime(a.installedAt)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              {/* Databases */}
              <Section icon={Database} title="Databases" count={ws?.databases.length || 0}>
                {!ws || ws.databases.length === 0 ? (
                  <Empty text="No databases." />
                ) : (
                  <ul className="text-xs space-y-1">
                    {ws.databases.map((d) => (
                      <li key={d.id} className="flex flex-wrap justify-between gap-2 font-mono">
                        <span>{d.dbName}</span>
                        <span className="text-slate-500">user: {d.dbUser}</span>
                        <span className="text-slate-500">{d.host}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              {/* Emails */}
              <Section icon={Mail} title="Email Accounts & Forwarders" count={ws?.emails.length || 0}>
                {!ws || ws.emails.length === 0 ? (
                  <Empty text="No email accounts." />
                ) : (
                  <ul className="text-xs space-y-1">
                    {ws.emails.map((e) => (
                      <li key={e.id} className="flex flex-wrap justify-between gap-2">
                        <span className="font-mono">{e.address}</span>
                        {e.forwardTo && <span className="text-slate-500">→ {e.forwardTo}</span>}
                        <span className="text-slate-500">{e.active ? 'Active' : 'Disabled'}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              {/* Cron + backups + files */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Section icon={Clock} title="Cron Jobs" count={ws?.cronJobs.length || 0}>
                  {!ws || ws.cronJobs.length === 0 ? (
                    <Empty text="None." />
                  ) : (
                    <ul className="text-xs space-y-1">
                      {ws.cronJobs.map((c) => (
                        <li key={c.id}>
                          <span className="font-mono">{c.schedule}</span> {c.label}
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
                <Section icon={Archive} title="Backups" count={ws?.backups.length || 0}>
                  {!ws || ws.backups.length === 0 ? (
                    <Empty text="None." />
                  ) : (
                    <ul className="text-xs space-y-1">
                      {ws.backups.map((b) => (
                        <li key={b.id}>
                          {b.label} <span className="text-slate-500">({fmtDateTime(b.createdAt)})</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
                <Section icon={FolderOpen} title="Files">
                  {ws ? (
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {ws.filesCount} files, {ws.foldersCount} folders
                      <br />
                      Total size: {fmtBytes(ws.filesBytes)}
                      <br />
                      PHP {ws.phpVersion || '—'} • FTP user: <span className="font-mono">{ws.ftpUsername || '—'}</span>
                    </p>
                  ) : (
                    <Empty text="Dashboard not opened yet." />
                  )}
                </Section>
              </div>

              {/* Tickets */}
              <Section icon={LifeBuoy} title="Support Tickets" count={data.tickets.length}>
                {data.tickets.length === 0 ? (
                  <Empty text="No tickets." />
                ) : (
                  <ul className="text-xs space-y-1">
                    {data.tickets.map((t) => (
                      <li key={t.id} className="flex flex-wrap justify-between gap-2">
                        <span className="font-semibold">{t.subject}</span>
                        <span className="text-slate-500">
                          {t.category} • {t.messagesCount} msgs {t.source === 'contact_form' ? '• contact form' : ''}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full font-bold capitalize ${statusClass(t.status)}`}>{t.status}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              {ws?.updatedAt && <p className="text-[11px] text-slate-400">Dashboard last updated: {fmtDateTime(ws.updatedAt)}</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function DomainTable({
  rows,
}: {
  rows: { id: string; domain: string; ssl: boolean; status: string; rootPath: string; createdAt: string }[];
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="text-left text-slate-500">
          <tr>
            <th className="py-1 pr-3">Domain</th>
            <th className="py-1 pr-3">Status</th>
            <th className="py-1 pr-3">SSL</th>
            <th className="py-1 pr-3">Folder</th>
            <th className="py-1">Added</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.id} className="border-t border-slate-100 dark:border-slate-800">
              <td className="py-1.5 pr-3 font-mono font-semibold">{d.domain}</td>
              <td className="py-1.5 pr-3">
                <span className={`px-2 py-0.5 rounded-full font-bold ${statusClass(d.status)}`}>{d.status || '—'}</span>
              </td>
              <td className="py-1.5 pr-3">{d.ssl ? 'Yes' : 'No'}</td>
              <td className="py-1.5 pr-3 font-mono text-slate-500">{d.rootPath || '—'}</td>
              <td className="py-1.5 text-slate-500 whitespace-nowrap">{fmtDateTime(d.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
