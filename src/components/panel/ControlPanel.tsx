'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  Code2,
  Database,
  FileText,
  FolderOpen,
  Globe,
  HardDrive,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Mail,
  Plus,
  Search,
  Server,
  ShieldCheck,
  User,
  Archive,
  LayoutDashboard,
  Forward,
} from 'lucide-react';
import DomainsManagerPanel from '@/components/client/DomainsManagerPanel';
import StaticSitesPanel from '@/components/client/StaticSitesPanel';
import PhpSitesPanel from '@/components/client/PhpSitesPanel';

/**
 * FHH Panel: the customer control panel served at panel.<domain> (e.g. panel.freehostinghub.com).
 * Classic hosting-panel layout (tool groups + "General Information"), own branding.
 * Every working tool uses the existing hosting APIs; tools that are not available yet are shown as
 * "Soon" or "Premium" and are not clickable.
 */

type Section = '' | 'websites' | 'files' | 'php' | 'account';
const SECTIONS: Section[] = ['websites', 'files', 'php', 'account'];
const SECTION_TITLES: Record<Exclude<Section, ''>, string> = {
  websites: 'Websites & Domains',
  files: 'File Manager',
  php: 'PHP & WordPress',
  account: 'Account',
};

interface PanelUser {
  name: string;
  email: string;
  plan: string;
  provider: string;
}

interface Tool {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  section?: Exclude<Section, ''>;
  href?: string;
  badge?: 'Soon' | 'Premium';
}

interface ToolGroup {
  title: string;
  tools: Tool[];
}

function sectionFromPath(pathname: string): Section {
  const slug = pathname.replace(/^\/+|\/+$/g, '').split('/').pop() || '';
  return (SECTIONS as string[]).includes(slug) ? (slug as Section) : '';
}

/** Main website address (freehostinghub.com) for links that leave the panel. */
function mainSiteOrigin(): string {
  if (typeof window === 'undefined') return '';
  const { protocol, hostname, origin } = window.location;
  return hostname.startsWith('panel.') ? `${protocol}//${hostname.slice('panel.'.length)}` : origin;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function PanelLogo() {
  return (
    <span className="flex items-center gap-2">
      <svg viewBox="0 0 32 32" className="w-8 h-8" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="#6366f1" />
        <rect x="7" y="7" width="8" height="8" rx="2" fill="#fff" />
        <rect x="17" y="7" width="8" height="8" rx="2" fill="#fff" opacity="0.7" />
        <rect x="7" y="17" width="8" height="8" rx="2" fill="#fff" opacity="0.7" />
        <rect x="17" y="17" width="8" height="8" rx="2" fill="#fff" />
      </svg>
      <span className="text-lg font-extrabold tracking-tight text-white">
        FHH <span className="text-indigo-300">Panel</span>
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------

function PanelLogin({ onSignedIn }: { onSignedIn: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);
  const main = mainSiteOrigin();

  useEffect(() => {
    setExpired(new URLSearchParams(window.location.search).get('login') === 'expired');
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: email.trim().toLowerCase(), password, remember }),
    }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { ok?: boolean; error?: string; requiresVerification?: boolean } | undefined;
    setBusy(false);
    if (data?.ok) {
      window.history.replaceState(window.history.state, '', window.location.pathname);
      onSignedIn();
      return;
    }
    setError(
      data?.requiresVerification
        ? `Please verify your email on ${main.replace(/^https?:\/\//, '')} first, then sign in here.`
        : data?.error || 'Could not sign in. Please try again.',
    );
  };

  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto bg-slate-100">
      <div className="min-h-full flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md">
          <div className="rounded-t-2xl bg-slate-900 px-6 py-5 flex justify-center">
            <PanelLogo />
          </div>
          <div className="rounded-b-2xl bg-white shadow-xl border border-slate-200 border-t-0 px-6 py-6 space-y-5">
            <div className="text-center">
              <h1 className="text-xl font-extrabold text-slate-900">Sign in to your control panel</h1>
              <p className="text-sm text-slate-500">Use your Free Hosting Hub account.</p>
            </div>
            {expired && (
              <p role="status" className="text-sm rounded-xl border border-amber-300 bg-amber-50 text-amber-800 p-3">
                That sign-in link has expired or was already used. Please sign in again.
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm rounded-xl border border-rose-300 bg-rose-50 text-rose-700 p-3">
                {error}
              </p>
            )}
            <form onSubmit={submit} className="space-y-3">
              <label className="block">
                <span className="text-xs font-bold text-slate-600">Email</span>
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                />
              </label>
              <label className="block">
                <span className="text-xs font-bold text-slate-600">Password</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                />
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Keep me signed in
              </label>
              <button
                type="submit"
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-2.5 text-sm disabled:opacity-60"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />} {busy ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
            <div className="flex items-center gap-3 text-xs text-slate-400">
              <span className="h-px flex-1 bg-slate-200" /> or <span className="h-px flex-1 bg-slate-200" />
            </div>
            <a
              href={`${main}/dashboard/hosting/?open=panel`}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-800 font-bold py-2.5 text-sm"
            >
              <Globe className="w-4 h-4" /> Continue with Google
            </a>
            <p className="text-xs text-slate-500 text-center">
              Signed up with Google? Sign in on the main website and you will be brought back here automatically.
            </p>
            <div className="flex justify-between text-xs font-bold">
              <a href={`${main}/login/`} className="text-indigo-600 hover:underline">
                Create an account
              </a>
              <a href={`${main}/login/`} className="text-indigo-600 hover:underline">
                Forgot password?
              </a>
            </div>
          </div>
          <p className="text-center text-xs text-slate-400 mt-4">© Free Hosting Hub</p>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

interface Stats {
  staticCount: number;
  staticMax: number;
  phpCount: number;
  phpMax: number;
  staticBytes: number;
  staticMaxBytes: number;
  primaryHost: string;
  server: string;
  homeDir: string;
}

export default function ControlPanel() {
  const [checking, setChecking] = useState(true);
  const [user, setUser] = useState<PanelUser | null>(null);
  const [section, setSection] = useState<Section>('');
  const [query, setQuery] = useState('');
  const [stats, setStats] = useState<Stats | null>(null);
  const main = mainSiteOrigin();

  const checkSession = useCallback(async () => {
    const res = await fetch('/api/auth/session', { credentials: 'include', cache: 'no-store' }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { authenticated?: boolean; dbConnected?: boolean; user?: PanelUser } | undefined;
    setUser(data?.authenticated && data.dbConnected !== false && data.user ? data.user : null);
    setChecking(false);
  }, []);

  useEffect(() => {
    void checkSession();
    setSection(sectionFromPath(window.location.pathname));
    const onPop = () => setSection(sectionFromPath(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [checkSession]);

  const loadStats = useCallback(async () => {
    const get = (u: string) => fetch(u, { credentials: 'include', cache: 'no-store' }).then((r) => r.json()).catch(() => ({}));
    const [s, p] = await Promise.all([get('/api/sites'), get('/api/php')]);
    const staticSites: { host: string }[] = s.sites || [];
    const phpSites: { host: string; status: string; server?: string; ftpUser?: string }[] = (p.sites || []).filter(
      (x: { status: string }) => x.status !== 'failed',
    );
    const firstPhp = phpSites[0];
    setStats({
      staticCount: staticSites.length,
      staticMax: s.limits?.maxSites ?? 0,
      phpCount: phpSites.length,
      phpMax: p.limits?.maxSites ?? 0,
      staticBytes: Number(s.usedBytes || 0),
      staticMaxBytes: Number(s.limits?.maxBytes || 0),
      primaryHost: (staticSites[0] || firstPhp)?.host || '',
      server: firstPhp?.server || '',
      homeDir: firstPhp?.ftpUser ? `/home/${firstPhp.ftpUser.split('_')[0]}` : '',
    });
  }, []);

  useEffect(() => {
    if (user) void loadStats();
  }, [user, section, loadStats]);

  const go = useCallback((next: Section) => {
    window.history.pushState(window.history.state, '', next ? `/${next}/` : '/');
    setSection(next);
    setQuery('');
    window.scrollTo({ top: 0 });
    document.getElementById('fhh-panel-scroll')?.scrollTo({ top: 0 });
  }, []);

  const signOut = async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => null);
    window.history.replaceState(window.history.state, '', '/');
    setSection('');
    setUser(null);
  };

  const groups: ToolGroup[] = useMemo(
    () => [
      {
        title: 'Domains',
        tools: [
          { label: 'Create Website', icon: Plus, section: 'websites' },
          { label: 'Websites & Domains', icon: Globe, section: 'websites' },
          { label: 'Custom Domains', icon: Link2, section: 'files' },
          { label: 'SSL / HTTPS', icon: ShieldCheck, section: 'websites' },
        ],
      },
      {
        title: 'Files',
        tools: [
          { label: 'File Manager', icon: FolderOpen, section: 'files' },
          { label: 'FTP Accounts', icon: Server, section: 'php' },
          { label: 'Disk Usage', icon: HardDrive, section: 'php' },
          { label: 'Backups', icon: Archive, badge: 'Soon' },
        ],
      },
      {
        title: 'Databases',
        tools: [
          { label: 'MySQL Databases', icon: Database, section: 'php' },
          { label: 'phpMyAdmin', icon: Database, section: 'php' },
        ],
      },
      {
        title: 'Software',
        tools: [
          { label: 'WordPress Installer', icon: Code2, section: 'php' },
          { label: 'PHP Hosting', icon: Code2, section: 'php' },
          { label: 'Select PHP Version', icon: Code2, badge: 'Soon' },
        ],
      },
      {
        title: 'Email',
        tools: [
          { label: 'Email Accounts', icon: Mail, badge: 'Premium' },
          { label: 'Forwarders', icon: Forward, badge: 'Premium' },
        ],
      },
      {
        title: 'Advanced',
        tools: [
          { label: 'Cron Jobs', icon: Clock, badge: 'Premium' },
          { label: 'Error Logs', icon: FileText, badge: 'Soon' },
        ],
      },
      {
        title: 'Preferences',
        tools: [
          { label: 'Account', icon: User, section: 'account' },
          { label: 'Change Password', icon: KeyRound, href: `${main}/dashboard/security/` },
          { label: 'Main Dashboard', icon: LayoutDashboard, href: `${main}/dashboard/` },
        ],
      },
    ],
    [main],
  );

  const visibleGroups = groups
    .map((g) => ({ ...g, tools: g.tools.filter((t) => t.label.toLowerCase().includes(query.trim().toLowerCase())) }))
    .filter((g) => g.tools.length > 0);

  if (checking) {
    return (
      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-100">
        <Loader2 className="w-6 h-6 animate-spin text-indigo-600" aria-label="Loading" />
      </div>
    );
  }

  if (!user) return <PanelLogin onSignedIn={() => void checkSession()} />;

  const sitesUsed = stats ? stats.staticCount + stats.phpCount : 0;
  const sitesMax = stats ? stats.staticMax + stats.phpMax : 0;
  const storagePct = stats && stats.staticMaxBytes ? Math.min(100, (stats.staticBytes / stats.staticMaxBytes) * 100) : 0;

  const infoRows: [string, string][] = [
    ['Current user', user.email],
    ['Plan', user.plan || 'Free Forever'],
    ['Primary domain', stats?.primaryHost || '—'],
    ['Home directory', stats?.homeDir || '—'],
    ['Server', stats?.server || '—'],
    ['SSL', 'Free HTTPS on every website'],
  ];

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-slate-100 text-slate-900">
      <header className="bg-slate-900 shrink-0">
        <div className="max-w-7xl mx-auto px-4 h-14 flex items-center gap-3">
          <button type="button" onClick={() => go('')} aria-label="Panel home">
            <PanelLogo />
          </button>
          <div className="flex-1" />
          <span className="hidden sm:flex items-center gap-1.5 text-xs text-slate-300">
            <User className="w-3.5 h-3.5" /> {user.email}
          </span>
          <button
            type="button"
            onClick={() => void signOut()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-800"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign out
          </button>
        </div>
      </header>

      <div id="fhh-panel-scroll" className="flex-1 overflow-y-auto">
        <div className="max-w-7xl mx-auto px-4 py-6">
          {section === '' ? (
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6">
              <div className="space-y-4 min-w-0">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search tools (e.g. FTP, WordPress, database)"
                    aria-label="Search tools"
                    className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
                {visibleGroups.length === 0 && <p className="text-sm text-slate-500 p-4">No tools match “{query}”.</p>}
                {visibleGroups.map((g) => (
                  <section key={g.title} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <h2 className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-sm font-extrabold text-slate-700">{g.title}</h2>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-1 p-2">
                      {g.tools.map((t) => {
                        const inner = (
                          <>
                            <span
                              className={`w-11 h-11 rounded-xl flex items-center justify-center ${
                                t.badge ? 'bg-slate-100 text-slate-400' : 'bg-indigo-50 text-indigo-600 group-hover:bg-indigo-600 group-hover:text-white'
                              }`}
                            >
                              <t.icon className="w-5 h-5" />
                            </span>
                            <span className={`text-xs font-bold text-center leading-tight ${t.badge ? 'text-slate-400' : 'text-slate-700'}`}>{t.label}</span>
                            {t.badge && (
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                                  t.badge === 'Premium' ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-500'
                                }`}
                              >
                                {t.badge}
                              </span>
                            )}
                          </>
                        );
                        const cls = 'group flex flex-col items-center gap-1.5 rounded-lg p-3';
                        if (t.badge) {
                          return (
                            <div key={t.label} className={`${cls} cursor-default`} aria-disabled="true" title={`${t.label}: ${t.badge === 'Premium' ? 'available on Premium plans' : 'coming soon'}`}>
                              {inner}
                            </div>
                          );
                        }
                        if (t.href) {
                          return (
                            <a key={t.label} href={t.href} className={`${cls} hover:bg-slate-50`}>
                              {inner}
                            </a>
                          );
                        }
                        return (
                          <button key={t.label} type="button" onClick={() => t.section && go(t.section)} className={`${cls} hover:bg-slate-50`}>
                            {inner}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>

              <aside className="space-y-4">
                <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <h2 className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-sm font-extrabold text-slate-700">General Information</h2>
                  <dl className="divide-y divide-slate-100 text-sm">
                    {infoRows.map(([k, v]) => (
                      <div key={k} className="px-4 py-2.5">
                        <dt className="text-xs text-slate-500">{k}</dt>
                        <dd className="font-bold text-slate-800 break-all">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
                <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <h2 className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-sm font-extrabold text-slate-700">Statistics</h2>
                  <div className="p-4 space-y-4 text-sm">
                    <div>
                      <div className="flex justify-between text-xs font-bold text-slate-600">
                        <span>Websites</span>
                        <span>
                          {sitesUsed} / {sitesMax || '—'}
                        </span>
                      </div>
                      <div className="mt-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div className="h-full bg-indigo-500" style={{ width: `${sitesMax ? Math.min(100, (sitesUsed / sitesMax) * 100) : 0}%` }} />
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between text-xs font-bold text-slate-600">
                        <span>Static storage</span>
                        <span>
                          {formatBytes(stats?.staticBytes || 0)} / {formatBytes(stats?.staticMaxBytes || 0)}
                        </span>
                      </div>
                      <div className="mt-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div className="h-full bg-emerald-500" style={{ width: `${storagePct}%` }} />
                      </div>
                    </div>
                    <p className="text-xs text-slate-500">PHP website disk usage is shown in PHP &amp; WordPress.</p>
                  </div>
                </section>
              </aside>
            </div>
          ) : (
            <div className="space-y-4">
              <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm">
                <button type="button" onClick={() => go('')} className="inline-flex items-center gap-1 font-bold text-indigo-600 hover:underline">
                  <ArrowLeft className="w-4 h-4" /> Home
                </button>
                <span className="text-slate-400">/</span>
                <span className="font-bold text-slate-700">{SECTION_TITLES[section]}</span>
              </nav>
              <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
                {section === 'websites' && (
                  <DomainsManagerPanel
                    onManage={(type) => go(type === 'php' ? 'php' : 'files')}
                    areaNames={{ static: 'File Manager', php: 'PHP & WordPress' }}
                  />
                )}
                {section === 'files' && (
                  <div className="space-y-4">
                    <div>
                      <h1 className="text-2xl font-extrabold">File Manager</h1>
                      <p className="text-sm text-slate-500">
                        Upload and manage files of your static websites. For PHP &amp; WordPress websites use FTP (see PHP &amp; WordPress).
                      </p>
                    </div>
                    <StaticSitesPanel compact />
                  </div>
                )}
                {section === 'php' && (
                  <div className="space-y-4">
                    <div>
                      <h1 className="text-2xl font-extrabold">PHP &amp; WordPress</h1>
                      <p className="text-sm text-slate-500">WordPress installer, FTP and MySQL login details, phpMyAdmin and disk usage.</p>
                    </div>
                    <PhpSitesPanel compact />
                  </div>
                )}
                {section === 'account' && (
                  <div className="space-y-4">
                    <h1 className="text-2xl font-extrabold">Account</h1>
                    <dl className="grid sm:grid-cols-2 gap-3 text-sm">
                      {[
                        ['Name', user.name || '—'],
                        ['Email', user.email],
                        ['Plan', user.plan || 'Free Forever'],
                        ['Sign-in method', user.provider === 'google' ? 'Google' : 'Email & password'],
                      ].map(([k, v]) => (
                        <div key={k} className="rounded-xl border border-slate-200 p-3">
                          <dt className="text-xs text-slate-500">{k}</dt>
                          <dd className="font-bold break-all">{v}</dd>
                        </div>
                      ))}
                    </dl>
                    <div className="flex flex-wrap gap-2">
                      <a href={`${main}/dashboard/security/`} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold hover:bg-slate-50">
                        <KeyRound className="w-4 h-4" /> Change password
                      </a>
                      <a href={`${main}/dashboard/plans/`} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold hover:bg-slate-50">
                        <LayoutDashboard className="w-4 h-4" /> Plans &amp; upgrade
                      </a>
                      <button
                        type="button"
                        onClick={() => void signOut()}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 text-rose-600 px-3 py-2 text-sm font-bold hover:bg-rose-50"
                      >
                        <LogOut className="w-4 h-4" /> Sign out
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
