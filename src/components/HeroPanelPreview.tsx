'use client';

import React, { useState } from 'react';
import {
  CheckCircle2,
  Code2,
  Database,
  FolderOpen,
  Globe,
  Lock,
  Rocket,
  ShieldCheck,
  Terminal,
} from 'lucide-react';

export function HeroPanelPreview() {
  const [activeTab, setActiveTab] = useState<'overview' | 'ssl' | 'apps'>('overview');

  return (
    <div className="relative">
      {/* Soft Ambient Aura */}
      <div className="absolute -inset-2 rounded-[32px] bg-gradient-to-tr from-indigo-500/15 via-sky-400/10 to-emerald-400/15 dark:from-indigo-500/25 dark:via-cyan-500/15 dark:to-emerald-500/20 blur-2xl pointer-events-none" />

      <div className="relative rounded-3xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200/90 dark:border-slate-800 shadow-[0_24px_60px_-15px_rgba(15,23,42,0.12)] dark:shadow-[0_24px_60px_-15px_rgba(0,0,0,0.65)] p-5 sm:p-6 overflow-hidden">
        {/* Clean Top Header */}
        <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800/80">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-100/90 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 min-w-0">
            <Lock className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span className="text-xs font-mono font-medium text-slate-600 dark:text-slate-300 truncate">
              panel.freehostinghub.com
            </span>
          </div>

          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/25 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            Active
          </span>
        </div>

        {/* Minimal Segmented Tabs */}
        <div className="mt-4 grid grid-cols-3 gap-1 p-1 rounded-2xl bg-slate-100/80 dark:bg-slate-950/90 border border-slate-200/70 dark:border-slate-800/90">
          {[
            { id: 'overview', label: 'Overview' },
            { id: 'ssl', label: 'DNS & SSL' },
            { id: 'apps', label: '1-Click Apps' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as 'overview' | 'ssl' | 'apps')}
              className={`py-1.5 px-2.5 rounded-xl text-xs font-semibold transition-all ${
                activeTab === t.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm border border-slate-200/60 dark:border-slate-700/60'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {activeTab === 'overview' && (
          <div className="mt-5 space-y-4">
            {/* Primary Domain Highlight */}
            <div className="rounded-2xl bg-slate-50/80 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800/80 px-4 py-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] uppercase tracking-wider text-slate-400 dark:text-slate-500 font-semibold">
                  Primary Domain
                </p>
                <p className="text-sm sm:text-[15px] font-bold font-mono text-slate-900 dark:text-white truncate mt-0.5">
                  myproject.freehostinghub.org
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold shadow-sm shrink-0">
                <Lock className="w-3.5 h-3.5 text-emerald-500" />
                SSL On
              </span>
            </div>

            {/* Clean Quota Cards */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800/80 p-3.5">
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="font-medium text-slate-500 dark:text-slate-400">SSD Disk</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">5 GB</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full w-1/4 rounded-full bg-indigo-600 dark:bg-indigo-400" />
                </div>
              </div>

              <div className="rounded-2xl bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800/80 p-3.5">
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="font-medium text-slate-500 dark:text-slate-400">Bandwidth</span>
                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">Unlimited</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full w-full rounded-full bg-emerald-500" />
                </div>
              </div>
            </div>

            {/* Simple Premium Quick Tools Grid */}
            <div className="grid grid-cols-3 gap-2.5">
              {[
                { icon: FolderOpen, label: 'File Manager' },
                { icon: Database, label: 'phpMyAdmin' },
                { icon: Rocket, label: 'Softaculous' },
                { icon: Code2, label: 'PHP 8.3' },
                { icon: ShieldCheck, label: 'Free SSL' },
                { icon: Terminal, label: 'FTP Access' },
              ].map((tool) => (
                <div
                  key={tool.label}
                  className="group rounded-2xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800/80 hover:border-indigo-300 dark:hover:border-indigo-500/40 hover:bg-indigo-50/40 dark:hover:bg-indigo-950/30 py-3 px-2 text-center space-y-1.5 transition-colors"
                >
                  <tool.icon className="w-4 h-4 mx-auto text-slate-500 dark:text-slate-400 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors" />
                  <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">{tool.label}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'ssl' && (
          <div className="mt-5 space-y-3">
            <div className="rounded-2xl bg-slate-50/80 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800/80 p-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400 font-semibold">TLS Certificate</span>
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-bold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Let&apos;s Encrypt Active
                </span>
              </div>
              <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                TLS 1.3 &bull; Auto-Renewable &bull; Cloudflare Full (Strict)
              </p>
            </div>

            <div className="rounded-2xl bg-slate-50/80 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800/80 p-4 space-y-1.5">
              <p className="text-[11px] uppercase tracking-wider text-slate-400 dark:text-slate-500 font-semibold flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-indigo-500 dark:text-cyan-400" />
                Anycast Nameservers
              </p>
              <p className="text-xs font-mono text-indigo-600 dark:text-indigo-300">ns1.freehostinghub.com</p>
              <p className="text-xs font-mono text-indigo-600 dark:text-indigo-300">ns2.freehostinghub.com</p>
            </div>
          </div>
        )}

        {activeTab === 'apps' && (
          <div className="mt-5 space-y-2.5">
            {[
              { name: 'WordPress 6.x', tag: 'CMS', status: '1-Click Ready' },
              { name: 'Laravel 11 + PHP 8.3', tag: 'Framework', status: 'Supported' },
              { name: 'WooCommerce Store', tag: 'E-Commerce', status: '1-Click Ready' },
              { name: 'phpBB Community Forum', tag: 'Forum', status: '1-Click Ready' },
            ].map((app) => (
              <div
                key={app.name}
                className="rounded-2xl bg-slate-50/80 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800/80 px-4 py-2.5 flex items-center justify-between"
              >
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">{app.name}</p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">{app.tag}</p>
                </div>
                <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200/60 dark:border-indigo-500/25 text-indigo-600 dark:text-indigo-300 text-[10px] font-semibold">
                  {app.status}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Clean Bottom Status Bar */}
        <div className="mt-5 pt-3.5 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span className="font-medium">Cluster: EU-West (SSD)</span>
          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">0 Forced Ads &bull; 99.98% Uptime</span>
        </div>
      </div>
    </div>
  );
}
