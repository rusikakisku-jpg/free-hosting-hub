'use client';

import React, { useState } from 'react';
import { CheckCircle2, Code2, Database, FolderOpen, Globe, Lock, Rocket, Shield, Terminal } from 'lucide-react';

export function HeroPanelPreview() {
  const [activeTab, setActiveTab] = useState<'overview' | 'ssl' | 'apps'>('overview');

  return (
    <div className="relative">
      {/* Subtle outer glow */}
      <div className="absolute -inset-1 rounded-[28px] bg-gradient-to-tr from-indigo-500/30 via-cyan-500/20 to-emerald-500/25 blur-xl opacity-75 pointer-events-none" />

      <div className="relative rounded-3xl bg-slate-900 text-slate-100 border border-slate-700/80 shadow-2xl p-5 sm:p-6 overflow-hidden">
        <div className="absolute -top-24 -right-24 w-60 h-60 rounded-full bg-indigo-500/20 blur-3xl pointer-events-none" />

        {/* Browser / Panel Top Bar */}
        <div className="flex items-center justify-between pb-4 border-b border-slate-800/90">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0" />
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0" />
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
            <span className="ml-2 text-xs font-mono text-slate-400 truncate">panel.freehostinghub.com</span>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-semibold text-emerald-400 shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            Active
          </span>
        </div>

        {/* Interactive Tab Switcher */}
        <div className="mt-4 flex items-center gap-1.5 p-1 rounded-xl bg-slate-950/90 border border-slate-800">
          {[
            { id: 'overview', label: 'Overview' },
            { id: 'ssl', label: 'DNS & SSL' },
            { id: 'apps', label: '1-Click Apps' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as 'overview' | 'ssl' | 'apps')}
              className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-semibold transition ${
                activeTab === t.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {activeTab === 'overview' && (
          <div className="mt-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Primary Domain</p>
                <p className="text-sm sm:text-base font-bold font-mono text-white truncate">myproject.freehostinghub.org</p>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-xs font-semibold shrink-0">
                <Lock className="w-3.5 h-3.5 text-emerald-400" />
                SSL On
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
                <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
                  <span>SSD Disk</span>
                  <span className="font-mono text-slate-200">5 GB</span>
                </div>
                <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div className="h-full w-1/4 rounded-full bg-gradient-to-r from-indigo-500 to-cyan-400" />
                </div>
              </div>
              <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
                <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
                  <span>Bandwidth</span>
                  <span className="font-mono text-emerald-400">Unlimited</span>
                </div>
                <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div className="h-full w-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400" />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5 pt-1">
              {[
                { icon: FolderOpen, label: 'File Manager' },
                { icon: Database, label: 'phpMyAdmin' },
                { icon: Rocket, label: 'Softaculous' },
                { icon: Code2, label: 'PHP 8.3' },
                { icon: Shield, label: 'Free SSL' },
                { icon: Terminal, label: 'FTP Access' },
              ].map((tool) => (
                <div
                  key={tool.label}
                  className="rounded-xl bg-slate-800/60 border border-slate-700/60 hover:border-indigo-500/50 p-2.5 text-center space-y-1 transition"
                >
                  <tool.icon className="w-4 h-4 mx-auto text-cyan-400" />
                  <p className="text-[11px] font-medium text-slate-200">{tool.label}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'ssl' && (
          <div className="mt-5 space-y-3">
            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400 font-semibold">TLS Certificate</span>
                <span className="inline-flex items-center gap-1 text-emerald-400 font-bold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Let&apos;s Encrypt Active
                </span>
              </div>
              <p className="text-[11px] font-mono text-slate-300">TLS 1.3 &bull; Auto-Renewable &bull; Cloudflare Full (Strict)</p>
            </div>

            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3.5 space-y-1.5">
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-cyan-400" />
                Anycast Nameservers
              </p>
              <p className="text-xs font-mono text-indigo-300">ns1.freehostinghub.com</p>
              <p className="text-xs font-mono text-indigo-300">ns2.freehostinghub.com</p>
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
                className="rounded-xl bg-slate-950/80 border border-slate-800 px-3.5 py-2.5 flex items-center justify-between"
              >
                <div>
                  <p className="text-xs font-bold text-white">{app.name}</p>
                  <p className="text-[10px] text-slate-400">{app.tag}</p>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 text-[10px] font-semibold">
                  {app.status}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Bottom Status Bar */}
        <div className="mt-5 pt-3.5 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400">
          <span>Cluster: EU-West (SSD)</span>
          <span className="text-emerald-400 font-semibold">0 Forced Ads &bull; 99.98% Uptime</span>
        </div>
      </div>
    </div>
  );
}
