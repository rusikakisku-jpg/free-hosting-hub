'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Check,
  Copy,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  HardDrive,
  Lock,
  Plus,
  Rocket,
  Server,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { siteConfig } from '@/config/site';

interface HostingAccount {
  id: string;
  label: string;
  domain: string;
  username: string;
  password: string;
  mysqlHost: string;
  ftpHost: string;
  ip: string;
  diskUsedMb: number;
  inodesUsed: number;
  dailyHits: number;
  sslActive: boolean;
  phpVersion: string;
  createdAt: string;
}

const DEFAULT_ACCOUNTS: HostingAccount[] = [
  {
    id: 'acc-1',
    label: 'Portfolio & Blog',
    domain: 'myportfolio.freehostinghub.org',
    username: 'fhh_38491204',
    password: 'DemoPass#2026',
    mysqlHost: 'sql108.freehostinghub.com',
    ftpHost: 'ftpupload.freehostinghub.com',
    ip: '185.27.134.92',
    diskUsedMb: 420,
    inodesUsed: 2450,
    dailyHits: 1240,
    sslActive: true,
    phpVersion: '8.3',
    createdAt: '2026-11-18',
  },
];

export default function ClientAreaPage() {
  const [tab, setTab] = useState<'accounts' | 'ssl' | 'tickets'>('accounts');
  const [accounts, setAccounts] = useState<HostingAccount[]>(DEFAULT_ACCOUNTS);
  const [selectedId, setSelectedId] = useState<string>(DEFAULT_ACCOUNTS[0].id);
  const [userName, setUserName] = useState('Guest Developer');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newSubdomain, setNewSubdomain] = useState('');
  const [newExt, setNewExt] = useState(siteConfig.freeSubdomains[0]);
  const [showPass, setShowPass] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);

  useEffect(() => {
    try {
      const savedUser = localStorage.getItem('fhh_user');
      if (savedUser) {
        const parsed = JSON.parse(savedUser);
        if (parsed?.name) setUserName(parsed.name);
      }

      const savedAccounts = localStorage.getItem('fhh_accounts');
      if (savedAccounts) {
        const parsedAcc = JSON.parse(savedAccounts) as HostingAccount[];
        if (Array.isArray(parsedAcc) && parsedAcc.length > 0) {
          setAccounts(parsedAcc);
          setSelectedId(parsedAcc[0].id);
        }
      }

      const pendingDomain = localStorage.getItem('fhh_pending_domain');
      if (pendingDomain) {
        const clean = pendingDomain.split('.')[0] || 'mysite';
        setNewSubdomain(clean);
        setShowCreateModal(true);
        localStorage.removeItem('fhh_pending_domain');
      }
    } catch {
      // Ignore storage access failures
    }
  }, []);

  const persistAccounts = (next: HostingAccount[]) => {
    setAccounts(next);
    try {
      localStorage.setItem('fhh_accounts', JSON.stringify(next));
    } catch {
      // Ignore
    }
  };

  const activeAccount = accounts.find((a) => a.id === selectedId) || accounts[0];

  const copyField = (key: string, value: string) => {
    navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const triggerActionToast = (message: string) => {
    setActionToast(message);
    setTimeout(() => setActionToast(null), 3200);
  };

  const handleCreateAccount = (e: React.FormEvent) => {
    e.preventDefault();
    if (accounts.length >= 3) {
      triggerActionToast('Free plan supports up to 3 active hosting accounts per profile.');
      return;
    }
    const cleanName = newSubdomain
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9-]/g, '');
    if (cleanName.length < 3) return;

    const randomNum = Math.floor(10000000 + Math.random() * 89999999);
    const created: HostingAccount = {
      id: `acc-${Date.now()}`,
      label: newLabel.trim() || 'New Web Project',
      domain: `${cleanName}${newExt}`,
      username: `fhh_${randomNum}`,
      password: `Fhh#${Math.floor(1000 + Math.random() * 9000)}x`,
      mysqlHost: 'sql112.freehostinghub.com',
      ftpHost: 'ftpupload.freehostinghub.com',
      ip: '185.27.134.94',
      diskUsedMb: 12,
      inodesUsed: 42,
      dailyHits: 0,
      sslActive: false,
      phpVersion: '8.3',
      createdAt: new Date().toISOString().slice(0, 10),
    };

    const next = [...accounts, created];
    persistAccounts(next);
    setSelectedId(created.id);
    setNewLabel('');
    setNewSubdomain('');
    setShowCreateModal(false);
    triggerActionToast(`Account ${created.domain} provisioned! Ready for files & SSL.`);
  };

  const handleToggleSsl = (id: string) => {
    const next = accounts.map((a) => (a.id === id ? { ...a, sslActive: true } : a));
    persistAccounts(next);
    triggerActionToast('Free Let’s Encrypt SSL certificate activated for this domain!');
  };

  const handleDeleteAccount = (id: string) => {
    if (accounts.length <= 1) {
      triggerActionToast('Keep at least one active demo account to explore the dashboard.');
      return;
    }
    const next = accounts.filter((a) => a.id !== id);
    persistAccounts(next);
    setSelectedId(next[0].id);
    triggerActionToast('Hosting account deactivated.');
  };

  return (
    <section className="min-h-[84vh] bg-slate-50 dark:bg-slate-950 py-8 sm:py-12">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Top Portal Header */}
        <div className="rounded-3xl bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-6 sm:p-8 border border-indigo-500/30 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-[11px] font-semibold text-indigo-200 mb-2">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              Client Area Interactive Preview &bull; Ready for MOFH / WHMCS Hook
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold">Welcome back, {userName}</h1>
            <p className="text-xs sm:text-sm text-slate-300 mt-1">
              Active Free Accounts: <strong>{accounts.length} / 3</strong> &bull; Nameservers:{' '}
              <span className="font-mono text-cyan-300">{siteConfig.nameservers.join(' , ')}</span>
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              disabled={accounts.length >= 3}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white text-sm font-semibold shadow-lg transition"
            >
              <Plus className="w-4 h-4" />
              Create Account
            </button>
            <Link
              href="/premium-hosting/"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-sm font-semibold transition"
            >
              Upgrade Plan
            </Link>
          </div>
        </div>

        {/* Toast notification */}
        {actionToast && (
          <div className="rounded-xl bg-emerald-600 text-white px-4 py-3 text-xs sm:text-sm font-semibold shadow-lg flex items-center justify-between">
            <span>{actionToast}</span>
            <button type="button" onClick={() => setActionToast(null)}>
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Portal Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
          {[
            { id: 'accounts', label: 'Hosting Accounts' },
            { id: 'ssl', label: 'Free SSL Certificates' },
            { id: 'tickets', label: 'Support & Guides' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as 'accounts' | 'ssl' | 'tickets')}
              className={`px-4 py-2 rounded-xl text-sm font-semibold transition ${
                tab === item.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === 'accounts' && activeAccount && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Account Selector Sidebar */}
            <div className="lg:col-span-4 space-y-3">
              {accounts.map((acc) => {
                const isSel = acc.id === activeAccount.id;
                return (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => setSelectedId(acc.id)}
                    className={`w-full text-left rounded-2xl border p-4 transition ${
                      isSel
                        ? 'bg-white dark:bg-slate-900 border-indigo-500 shadow-md ring-1 ring-indigo-500/30'
                        : 'bg-white/70 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sm text-slate-900 dark:text-white">{acc.label}</span>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[11px] font-bold">
                        Active
                      </span>
                    </div>
                    <p className="text-xs font-mono text-indigo-600 dark:text-indigo-400 mt-1 truncate">{acc.domain}</p>
                    <p className="text-[11px] text-slate-500 mt-2">
                      User: {acc.username} &bull; PHP {acc.phpVersion}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Active Account Panel */}
            <div className="lg:col-span-8 space-y-6">
              {/* Quick Launch Bar */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Selected Website</p>
                    <h2 className="text-xl font-extrabold font-mono text-slate-900 dark:text-white flex items-center gap-2">
                      {activeAccount.domain}
                      <ExternalLink className="w-4 h-4 text-slate-400" />
                    </h2>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        triggerActionToast(
                          `Opening Control Panel for ${activeAccount.username} (connect live VistaPanel URL in src/config/site.ts).`
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs sm:text-sm font-semibold transition"
                    >
                      <Server className="w-4 h-4" />
                      Control Panel
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteAccount(activeAccount.id)}
                      aria-label="Deactivate account"
                      className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-rose-500 hover:border-rose-300 transition"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Quick Tool Shortcuts */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                  {[
                    { icon: FolderOpen, label: 'File Manager', desc: 'Upload to /htdocs' },
                    { icon: Database, label: 'phpMyAdmin', desc: '400 MySQL DBs' },
                    { icon: Rocket, label: 'Softaculous', desc: 'Install WordPress' },
                    { icon: Lock, label: 'Free SSL', desc: activeAccount.sslActive ? 'SSL Active' : 'Enable HTTPS' },
                  ].map((tool) => (
                    <button
                      key={tool.label}
                      type="button"
                      onClick={() =>
                        tool.label === 'Free SSL' && !activeAccount.sslActive
                          ? handleToggleSsl(activeAccount.id)
                          : triggerActionToast(`${tool.label} shortcut clicked for ${activeAccount.domain}.`)
                      }
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 hover:border-indigo-500/50 p-3.5 text-left transition"
                    >
                      <tool.icon className="w-5 h-5 text-indigo-600 dark:text-indigo-400 mb-2" />
                      <p className="text-xs font-bold text-slate-900 dark:text-white">{tool.label}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">{tool.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Resource Quotas */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <HardDrive className="w-3.5 h-3.5 text-indigo-500" /> Disk Space
                    </span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      {activeAccount.diskUsedMb} MB / 5 GB
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-indigo-500 rounded-full"
                      style={{ width: `${Math.max(4, Math.round((activeAccount.diskUsedMb / 5120) * 100))}%` }}
                    />
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Inodes Used</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      {activeAccount.inodesUsed.toLocaleString()} / 30,019
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-cyan-500 rounded-full"
                      style={{ width: `${Math.max(4, Math.round((activeAccount.inodesUsed / 30019) * 100))}%` }}
                    />
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Daily Hits</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      {activeAccount.dailyHits.toLocaleString()} / 50,000
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 rounded-full"
                      style={{ width: `${Math.max(4, Math.round((activeAccount.dailyHits / 50000) * 100))}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* FTP & Connection Credentials */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Account &amp; FTP Connection Details
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {[
                    { key: 'user', label: 'Username', value: activeAccount.username },
                    { key: 'ftp', label: 'FTP Hostname', value: activeAccount.ftpHost },
                    { key: 'mysql', label: 'MySQL Hostname', value: activeAccount.mysqlHost },
                    { key: 'ip', label: 'Shared Server IP', value: activeAccount.ip },
                  ].map((field) => (
                    <div
                      key={field.key}
                      className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-slate-500 text-[11px]">{field.label}</p>
                        <p className="font-mono font-semibold text-slate-900 dark:text-white truncate">{field.value}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyField(field.key, field.value)}
                        className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500"
                        aria-label={`Copy ${field.label}`}
                      >
                        {copiedKey === field.key ? (
                          <Check className="w-4 h-4 text-emerald-500" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  ))}

                  <div className="sm:col-span-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-slate-500 text-[11px]">FTP / Control Panel Password</p>
                      <p className="font-mono font-semibold text-slate-900 dark:text-white">
                        {showPass ? activeAccount.password : '••••••••••••'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setShowPass((s) => !s)}
                        className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500"
                        aria-label="Reveal password"
                      >
                        {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => copyField('pass', activeAccount.password)}
                        className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500"
                        aria-label="Copy password"
                      >
                        {copiedKey === 'pass' ? (
                          <Check className="w-4 h-4 text-emerald-500" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'ssl' && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">Free SSL Certificates</h2>
                <p className="text-xs sm:text-sm text-slate-500">
                  Manage Let&apos;s Encrypt &amp; ZeroSSL certificates for your active hosting domains.
                </p>
              </div>
              <Link
                href="/ssl-certificates/"
                className="text-xs sm:text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                Open SSL CNAME Guide &rarr;
              </Link>
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {accounts.map((acc) => (
                <div key={acc.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="font-mono font-bold text-sm text-slate-900 dark:text-white">{acc.domain}</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Issuer: {acc.sslActive ? 'Let’s Encrypt R3 (Valid 90 Days)' : 'Not issued yet'}
                    </p>
                  </div>
                  {acc.sslActive ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-bold self-start sm:self-center">
                      <Lock className="w-3.5 h-3.5" />
                      HTTPS Active
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleToggleSsl(acc.id)}
                      className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition self-start sm:self-center"
                    >
                      Issue Free SSL Now
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'tickets' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">Knowledge Base &amp; Tutorials</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                95% of questions about DNS nameservers, WordPress installation, .htaccess, and MySQL are solved instantly in our step-by-step Knowledge Base.
              </p>
              <Link
                href="/knowledge-base/"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition"
              >
                Browse Knowledge Base
              </Link>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">Direct Support Desk</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Need help with account migration, abuse reports, or upgrading to Super Cloud? Reach our team anytime.
              </p>
              <Link
                href="/contact/"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                Contact Support
              </Link>
            </div>
          </div>
        )}
      </div>

      {/* Create Hosting Account Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-7 shadow-2xl space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">New Free Hosting Account</h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateAccount} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Account Label
                </label>
                <input
                  type="text"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="e.g. My WordPress Blog"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Choose Subdomain
                </label>
                <div className="flex rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 overflow-hidden">
                  <Globe className="w-4 h-4 text-slate-400 ml-3 self-center shrink-0" />
                  <input
                    type="text"
                    required
                    value={newSubdomain}
                    onChange={(e) => setNewSubdomain(e.target.value)}
                    placeholder="mysite"
                    className="w-full bg-transparent px-2.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none"
                  />
                  <select
                    value={newExt}
                    onChange={(e) => setNewExt(e.target.value)}
                    className="bg-slate-100 dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 px-2.5 text-xs font-mono text-slate-700 dark:text-slate-200 focus:outline-none"
                  >
                    {siteConfig.freeSubdomains.map((ext) => (
                      <option key={ext} value={ext}>
                        {ext}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition"
              >
                Create Hosting Account
              </button>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
