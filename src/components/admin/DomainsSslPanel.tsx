'use client';

import React, { useMemo, useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  Globe,
  Lock,
  Plus,
  Server,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { AccountStatus, AdminDomain } from './adminData';
import { siteConfig } from '@/config/site';

interface DomainsSslPanelProps {
  domains: AdminDomain[];
  setDomains: React.Dispatch<React.SetStateAction<AdminDomain[]>>;
  search: string;
  onNotify: (msg: string) => void;
}

export function DomainsSslPanel({ domains, setDomains, search, onNotify }: DomainsSslPanelProps) {
  const [filter, setFilter] = useState<'all' | 'Subdomain' | 'Custom Domain' | 'ssl_active' | 'attention'>('all');
  const [showAddModal, setShowAddModal] = useState(false);
  const [inspectDomain, setInspectDomain] = useState<AdminDomain | null>(null);
  const [copiedRecord, setCopiedRecord] = useState<string | null>(null);
  const [newDom, setNewDom] = useState({
    domain: '',
    ownerEmail: '',
    type: 'Subdomain' as 'Subdomain' | 'Custom Domain',
    cluster: 'EU-West' as 'US-East' | 'EU-West' | 'SG-01',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return domains.filter((d) => {
      const qOk = !q || d.domain.toLowerCase().includes(q) || d.ownerEmail.toLowerCase().includes(q);
      if (!qOk) return false;
      if (filter === 'Subdomain') return d.type === 'Subdomain';
      if (filter === 'Custom Domain') return d.type === 'Custom Domain';
      if (filter === 'ssl_active') return d.ssl === 'Active';
      if (filter === 'attention') return d.ssl !== 'Active' || d.status !== 'active';
      return true;
    });
  }, [domains, search, filter]);

  const sslActiveCount = domains.filter((d) => d.ssl === 'Active').length;
  const cfProxiedCount = domains.filter((d) => d.cloudflareProxied).length;
  const attentionCount = domains.filter((d) => d.ssl !== 'Active' || d.status !== 'active').length;

  const copyDnsVal = (key: string, val: string) => {
    navigator.clipboard?.writeText(val);
    setCopiedRecord(key);
    setTimeout(() => setCopiedRecord(null), 1600);
  };

  const handleAddDomain = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newDom.domain.trim().toLowerCase().replace(/^https?:\/\//, '');
    if (!clean || !newDom.ownerEmail.includes('@')) return;
    const created: AdminDomain = {
      id: `dom-${Date.now()}`,
      domain: clean,
      ownerEmail: newDom.ownerEmail.trim(),
      type: newDom.type,
      ssl: 'Pending',
      cloudflareProxied: newDom.type === 'Custom Domain',
      cluster: newDom.cluster,
      status: 'active',
    };
    setDomains((prev) => [created, ...prev]);
    setNewDom({ domain: '', ownerEmail: '', type: 'Subdomain', cluster: 'EU-West' });
    setShowAddModal(false);
    onNotify(`Added domain ${created.domain} on ${created.cluster}`);
  };

  const statusPill = (status: AccountStatus) => {
    if (status === 'active') return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400';
    if (status === 'pending') return 'bg-amber-500/15 text-amber-600 dark:text-amber-400';
    return 'bg-rose-500/15 text-rose-600 dark:text-rose-400';
  };

  return (
    <div className="space-y-5">
      {/* Top KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {[
          { label: 'Total Domains', value: domains.length, icon: Globe, color: 'text-indigo-500 bg-indigo-500/10' },
          { label: 'SSL Active', value: sslActiveCount, icon: ShieldCheck, color: 'text-emerald-500 bg-emerald-500/10' },
          { label: 'CF Proxied', value: cfProxiedCount, icon: Cloud, color: 'text-amber-500 bg-amber-500/10' },
          { label: 'Needs Attention', value: attentionCount, icon: ShieldAlert, color: 'text-rose-500 bg-rose-500/10' },
        ].map((stat) => (
          <div
            key={stat.label}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between shadow-sm"
          >
            <div>
              <p className="text-[11px] font-semibold text-slate-500">{stat.label}</p>
              <p className="text-xl font-extrabold text-slate-900 dark:text-white mt-0.5">{stat.value}</p>
            </div>
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${stat.color}`}>
              <stat.icon className="w-4 h-4" />
            </div>
          </div>
        ))}
      </div>

      {/* Main Domains & SSL Registry Card */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: 'all', label: 'All' },
              { id: 'Subdomain', label: 'Subdomains' },
              { id: 'Custom Domain', label: 'Custom Domains' },
              { id: 'ssl_active', label: 'SSL Active' },
              { id: 'attention', label: 'Pending / Issues' },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setFilter(pill.id as typeof filter)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                  filter === pill.id
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Domain
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">No matching domains found.</div>
          ) : (
            filtered.map((dom) => (
              <div
                key={dom.id}
                className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:border-indigo-500/40 transition"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-sm text-slate-900 dark:text-white break-all">{dom.domain}</span>
                    <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-semibold">
                      {dom.type}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${statusPill(dom.status)}`}>
                      {dom.status}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                    <span className="truncate">Owner: {dom.ownerEmail}</span>
                    <span>&bull;</span>
                    <span className="inline-flex items-center gap-1">
                      <Server className="w-3 h-3 text-indigo-500" />
                      {dom.cluster}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setInspectDomain(dom)}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-indigo-500/50 transition"
                  >
                    DNS Records
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setDomains((prev) =>
                        prev.map((d) => (d.id === dom.id ? { ...d, cloudflareProxied: !d.cloudflareProxied } : d))
                      );
                      onNotify(`Updated Cloudflare Proxy for ${dom.domain}`);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                      dom.cloudflareProxied
                        ? 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-500'
                    }`}
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    {dom.cloudflareProxied ? 'CF Proxied' : 'DNS Only'}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setDomains((prev) =>
                        prev.map((d) => (d.id === dom.id ? { ...d, ssl: 'Active', status: 'active' } : d))
                      );
                      onNotify(`Issued AutoSSL certificate for ${dom.domain}`);
                    }}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                      dom.ssl === 'Active'
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5" />
                    {dom.ssl === 'Active' ? 'SSL Active' : 'Issue AutoSSL'}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const nextStatus: AccountStatus = dom.status === 'suspended' ? 'active' : 'suspended';
                      setDomains((prev) => prev.map((d) => (d.id === dom.id ? { ...d, status: nextStatus } : d)));
                      onNotify(`${dom.domain} status set to ${nextStatus}`);
                    }}
                    className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                  >
                    {dom.status === 'suspended' ? 'Approve' : 'Suspend'}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setDomains((prev) => prev.filter((d) => d.id !== dom.id));
                      onNotify(`Removed ${dom.domain}`);
                    }}
                    aria-label={`Remove ${dom.domain}`}
                    className="p-1.5 rounded-xl text-slate-400 hover:text-rose-500"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Add Domain Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">Add Domain or Subdomain</h3>
              <button type="button" onClick={() => setShowAddModal(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleAddDomain} className="space-y-3">
              <input
                type="text"
                required
                placeholder="e.g. myblog.freehostinghub.org or brand.com"
                value={newDom.domain}
                onChange={(e) => setNewDom({ ...newDom, domain: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono"
              />
              <input
                type="email"
                required
                placeholder="Owner Email"
                value={newDom.ownerEmail}
                onChange={(e) => setNewDom({ ...newDom, ownerEmail: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={newDom.type}
                  onChange={(e) => setNewDom({ ...newDom, type: e.target.value as 'Subdomain' | 'Custom Domain' })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-sm"
                >
                  <option value="Subdomain">Subdomain</option>
                  <option value="Custom Domain">Custom Domain</option>
                </select>
                <select
                  value={newDom.cluster}
                  onChange={(e) => setNewDom({ ...newDom, cluster: e.target.value as 'US-East' | 'EU-West' | 'SG-01' })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-sm"
                >
                  <option value="US-East">US-East</option>
                  <option value="EU-West">EU-West</option>
                  <option value="SG-01">SG-01</option>
                </select>
              </div>
              <button type="submit" className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold">
                Save &amp; Provision Zone
              </button>
            </form>
          </div>
        </div>
      )}

      {/* DNS & SSL Inspector Modal */}
      {inspectDomain && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-lg w-full rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-500">DNS Zone &amp; TLS Inspector</p>
                <h3 className="text-base font-extrabold font-mono text-slate-900 dark:text-white break-all">
                  {inspectDomain.domain}
                </h3>
              </div>
              <button type="button" onClick={() => setInspectDomain(null)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs">
              {[
                { key: 'a', label: 'A Record (@)', val: inspectDomain.cluster === 'US-East' ? '185.27.134.92' : inspectDomain.cluster === 'EU-West' ? '185.27.134.108' : '185.27.134.124' },
                { key: 'cname', label: 'CNAME (www)', val: inspectDomain.domain },
                { key: 'acme', label: 'ACME SSL (_acme-challenge)', val: `${inspectDomain.domain.replace(/\./g, '-')}.acme.freehostinghub.com` },
                { key: 'ns', label: 'Nameservers', val: siteConfig.nameservers.join(' , ') },
              ].map((rec) => (
                <div
                  key={rec.key}
                  className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] text-slate-500 font-semibold">{rec.label}</p>
                    <p className="font-mono text-slate-900 dark:text-white break-all mt-0.5">{rec.val}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyDnsVal(rec.key, rec.val)}
                    className="p-2 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 shrink-0"
                    aria-label={`Copy ${rec.label}`}
                  >
                    {copiedRecord === rec.key ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
