'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Globe, Search, Sparkles, XCircle, ArrowRight } from 'lucide-react';
import { siteConfig } from '@/config/site';

const RESERVED_NAMES = new Set([
  'admin',
  'administrator',
  'root',
  'mail',
  'webmail',
  'cpanel',
  'panel',
  'ftp',
  'ns1',
  'ns2',
  'api',
  'status',
  'support',
  'billing',
  'login',
  'register',
  'www',
  'freehostinghub',
  'demo',
  'test',
]);

interface CheckResult {
  domain: string;
  available: boolean;
  reason: string;
  isSubdomain: boolean;
}

export function DomainCheckerWidget({ compact = false }: { compact?: boolean }) {
  const [mode, setMode] = useState<'subdomain' | 'custom'>('subdomain');
  const [query, setQuery] = useState('');
  const [selectedExt, setSelectedExt] = useState(siteConfig.freeSubdomains[0]);
  const [selectedTld, setSelectedTld] = useState(siteConfig.customTlds[0]);
  const [result, setResult] = useState<CheckResult | null>(null);

  const sanitizeLabel = (val: string) =>
    val
      .toLowerCase()
      .trim()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split('/')[0]
      .replace(/[^a-z0-9-]/g, '');

  const handleCheck = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = query.trim().toLowerCase();

    if (mode === 'subdomain') {
      const clean = sanitizeLabel(raw.replace(/\..*$/, ''));
      if (clean.length < 3) {
        setResult({
          domain: `${clean || 'name'}${selectedExt}`,
          available: false,
          reason: 'Subdomain name must be at least 3 characters (letters, numbers, hyphens).',
          isSubdomain: true,
        });
        return;
      }
      if (RESERVED_NAMES.has(clean)) {
        setResult({
          domain: `${clean}${selectedExt}`,
          available: false,
          reason: 'This subdomain name is reserved by the platform. Try adding a number or keyword.',
          isSubdomain: true,
        });
        return;
      }
      setResult({
        domain: `${clean}${selectedExt}`,
        available: true,
        reason: 'Available for instant free activation with Free SSL & 5 GB SSD.',
        isSubdomain: true,
      });
    } else {
      const hasDot = raw.includes('.');
      const fullDomain = hasDot ? raw.replace(/^https?:\/\//, '').replace(/[^a-z0-9.-]/g, '') : `${sanitizeLabel(raw)}${selectedTld}`;
      const label = fullDomain.split('.')[0] || '';
      if (label.length < 2 || !fullDomain.includes('.')) {
        setResult({
          domain: fullDomain || `yourdomain${selectedTld}`,
          available: false,
          reason: 'Please enter a valid domain name (for example: mybusiness.com).',
          isSubdomain: false,
        });
        return;
      }
      setResult({
        domain: fullDomain,
        available: true,
        reason: `Ready to host! Point your registrar nameservers to ${siteConfig.nameservers.join(' & ')}.`,
        isSubdomain: false,
      });
    }
  };

  return (
    <div
      className={`rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white/95 dark:bg-slate-900/90 backdrop-blur-xl shadow-xl ${
        compact ? 'p-4 sm:p-5' : 'p-6 sm:p-8'
      }`}
    >
      {/* Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/90">
          <button
            type="button"
            onClick={() => {
              setMode('subdomain');
              setResult(null);
            }}
            className={`px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition ${
              mode === 'subdomain'
                ? 'bg-white dark:bg-slate-950 text-indigo-600 dark:text-indigo-400 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Free Subdomain
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('custom');
              setResult(null);
            }}
            className={`px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition ${
              mode === 'custom'
                ? 'bg-white dark:bg-slate-950 text-indigo-600 dark:text-indigo-400 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Bring Custom Domain
          </button>
        </div>

        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
          <Sparkles className="w-3.5 h-3.5" />
          Instant Provisioning
        </span>
      </div>

      <form onSubmit={handleCheck} className="flex flex-col sm:flex-row gap-2.5">
        <div className="flex-1 flex items-center rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus-within:ring-2 focus-within:ring-indigo-500 focus-within:border-indigo-500 overflow-hidden">
          <Globe className="w-4 h-4 text-slate-400 ml-3.5 shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={mode === 'subdomain' ? 'Enter your site name (e.g. myshop)' : 'Enter your domain (e.g. mybrand.com)'}
            className="w-full bg-transparent px-3 py-3 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
            aria-label="Domain or subdomain name"
          />
          {mode === 'subdomain' ? (
            <select
              value={selectedExt}
              onChange={(e) => setSelectedExt(e.target.value)}
              aria-label="Choose free subdomain extension"
              className="bg-slate-100 dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 px-3 py-3 text-xs sm:text-sm font-mono font-medium text-slate-700 dark:text-slate-200 focus:outline-none"
            >
              {siteConfig.freeSubdomains.map((ext) => (
                <option key={ext} value={ext}>
                  {ext}
                </option>
              ))}
            </select>
          ) : (
            <select
              value={selectedTld}
              onChange={(e) => setSelectedTld(e.target.value)}
              aria-label="Default TLD"
              className="bg-slate-100 dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 px-3 py-3 text-xs sm:text-sm font-mono font-medium text-slate-700 dark:text-slate-200 focus:outline-none"
            >
              {siteConfig.customTlds.map((tld) => (
                <option key={tld} value={tld}>
                  {tld}
                </option>
              ))}
            </select>
          )}
        </div>

        <button
          type="submit"
          className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold shadow-sm shadow-indigo-600/25 transition shrink-0"
        >
          <Search className="w-4 h-4" />
          Check Availability
        </button>
      </form>

      {result && (
        <div
          className={`mt-4 p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            result.available
              ? 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60'
              : 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60'
          }`}
        >
          <div className="flex items-start gap-3">
            {result.available ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            )}
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white font-mono">
                {result.domain}{' '}
                <span
                  className={`ml-1.5 inline-block px-2 py-0.5 rounded-full text-[11px] font-sans font-semibold ${
                    result.available
                      ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {result.available ? (result.isSubdomain ? 'FREE — Available' : 'Supported') : 'Unavailable'}
                </span>
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{result.reason}</p>
            </div>
          </div>

          {result.available && (
            <Link
              href={`/register/?domain=${encodeURIComponent(result.domain)}`}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition shrink-0"
            >
              Claim &amp; Host Free
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
