'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  Rocket,
  Server,
  XCircle,
} from 'lucide-react';
import { goToDashboardSection } from '@/lib/dashboardNav';
import { getJsonFast } from '@/lib/fastData';
import { WEBSITE_PLANS, WebsitePlan } from '@/config/websitePlans';
import { PAYMENTS_ENABLED } from '@/config/features';

// Earlier the wizard showed a "limit reached" screen before the address step. Now the user always chooses the
// address first; on the plan step the Free plan is disabled once its limit is used. Kept switched off.
const SHOW_LIMIT_SCREEN_FIRST = false;

/**
 * Create Website wizard: 1. choose the address (live availability check) → 2. choose a plan → 3. review & create.
 * Every new website is created on the hosting server (HTML and PHP both work there) via /api/php/create.
 */

interface PhpInfo {
  ok?: boolean;
  enabled?: boolean;
  domains?: string[];
  limits?: { maxSites: number };
  sites?: { status: string }[];
}

interface Created {
  host: string;
  url: string;
  ftpHost: string;
  ftpUser: string;
  ftpPassword: string;
}

const STEPS = ['Address', 'Plan', 'Create'];

function CopyRow({ label, value, secret = false }: { label: string; value: string; secret?: boolean }) {
  const [shown, setShown] = useState(!secret);
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-left min-w-0">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label}</p>
      <div className="flex items-center gap-1.5">
        <code className="flex-1 min-w-0 text-sm font-bold break-all">{shown ? value : '•'.repeat(12)}</code>
        {secret && (
          <button type="button" onClick={() => setShown((v) => !v)} aria-label={shown ? `Hide ${label}` : `Show ${label}`} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            {shown ? <EyeOff className="w-4 h-4 text-slate-400" /> : <Eye className="w-4 h-4 text-slate-400" />}
          </button>
        )}
        <button
          type="button"
          aria-label={`Copy ${label}`}
          onClick={() => {
            void navigator.clipboard?.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          {copied ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4 text-slate-400" />}
        </button>
      </div>
    </div>
  );
}

export default function CreateWebsiteWizard({ onCreated }: { onCreated?: () => void }) {
  const [info, setInfo] = useState<PhpInfo | null>(null);
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [extension, setExtension] = useState('');
  const [check, setCheck] = useState<{ state: 'idle' | 'checking' | 'ok' | 'bad'; text: string }>({ state: 'idle', text: '' });
  // No plan is selected by default: the user chooses one for each new website.
  const [plan, setPlan] = useState<WebsitePlan['id'] | null>(null);

  // "Create website with this plan" on the Plans page opens the wizard with ?plan=<id>.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('plan');
    if (wanted && WEBSITE_PLANS.some((p) => p.id === wanted)) setPlan(wanted as WebsitePlan['id']);
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<Created | null>(null);
  const checkSeq = useRef(0);

  const loadInfo = async (share = true) => {
    const { cached, fresh } = getJsonFast<PhpInfo>('/api/php', { share });
    if (cached) setInfo(cached);
    const data = await fresh.catch(() => ({ ok: false }) as PhpInfo);
    setInfo(data || { ok: false });
    if (data?.domains?.length) setExtension((prev) => prev || data.domains![0]);
  };

  useEffect(() => {
    void loadInfo(true);
  }, []);

  // Live availability check (debounced).
  useEffect(() => {
    if (!name) {
      setCheck({ state: 'idle', text: '' });
      return undefined;
    }
    if (name.length < 3) {
      setCheck({ state: 'bad', text: 'Use at least 3 characters.' });
      return undefined;
    }
    const seq = ++checkSeq.current;
    setCheck({ state: 'checking', text: 'Checking…' });
    const timer = setTimeout(async () => {
      const res = await fetch(`/api/php/check?subdomain=${encodeURIComponent(name)}&extension=${encodeURIComponent(extension)}`, {
        credentials: 'include',
        cache: 'no-store',
      }).catch(() => null);
      const data = (await res?.json().catch(() => null)) as { ok?: boolean; available?: boolean; reason?: string; error?: string } | null;
      if (seq !== checkSeq.current) return;
      if (data?.ok) setCheck({ state: data.available ? 'ok' : 'bad', text: data.reason || '' });
      else setCheck({ state: 'bad', text: data?.error || 'Could not check this name. Please try again.' });
    }, 450);
    return () => clearTimeout(timer);
  }, [name, extension]);

  const create = async () => {
    setBusy(true);
    setError('');
    const res = await fetch('/api/php/create', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ subdomain: name, extension, plan: plan || 'free' }),
    }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      ftpPassword?: string;
      site?: { host: string; url: string; ftpHost: string; ftpUser: string };
    } | null;
    setBusy(false);
    if (data?.ok && data.site) {
      setCreated({ host: data.site.host, url: data.site.url, ftpHost: data.site.ftpHost, ftpUser: data.site.ftpUser, ftpPassword: data.ftpPassword || '' });
      onCreated?.();
      void loadInfo(false);
    } else {
      setError(data?.error || 'Could not create the website. Please try again.');
    }
  };

  const card = 'rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm';

  if (!info) return null;

  const used = (info.sites || []).filter((s) => s.status !== 'failed').length;
  const max = info.limits?.maxSites ?? 1;

  if (created) {
    return (
      <section className={`${card} relative overflow-hidden p-6 sm:p-10 text-center`} aria-label="Website created">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(600px_240px_at_50%_-10%,rgba(16,185,129,0.16),transparent)]" aria-hidden="true" />
        <div className="relative max-w-2xl mx-auto space-y-5">
          <span className="mx-auto w-16 h-16 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-500 text-white flex items-center justify-center shadow-lg shadow-emerald-500/30">
            <Rocket className="w-8 h-8" />
          </span>
          <div>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">Your website is live!</h2>
            <a href={created.url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400 font-bold break-all">
              {created.host} <ExternalLink className="w-4 h-4 shrink-0" />
            </a>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 space-y-3">
            <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center justify-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5" /> FTP login (also in Hosting Accounts)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <CopyRow label="Host" value={created.ftpHost} />
              <CopyRow label="Username" value={created.ftpUser} />
              <CopyRow label="Password" value={created.ftpPassword} secret />
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 justify-center">
            <button
              type="button"
              onClick={() => goToDashboardSection('file-manager', `?site=${encodeURIComponent(created.host)}`)}
              className="inline-flex items-center justify-center gap-1.5 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold shadow-lg shadow-indigo-600/20"
            >
              <FolderOpen className="w-4 h-4" /> Upload files
            </button>
            <a href={created.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center justify-center gap-1.5 px-5 py-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold">
              <ExternalLink className="w-4 h-4" /> Open website
            </a>
            <button type="button" onClick={() => goToDashboardSection('hosting')} className="inline-flex items-center justify-center gap-1.5 px-5 py-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold">
              <Server className="w-4 h-4" /> Hosting Accounts
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (!info.ok || info.enabled === false) {
    return (
      <section className={`${card} p-6 text-sm text-amber-700 dark:text-amber-300`}>
        {info.ok ? 'Website hosting is being set up and will be available soon.' : 'Could not load your account. Please refresh the page.'}
      </section>
    );
  }

  if (SHOW_LIMIT_SCREEN_FIRST && used >= max) {
    return (
      <section className={`${card} p-6 sm:p-8 text-center space-y-3`} aria-label="Website limit reached">
        <span className="mx-auto w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-600 flex items-center justify-center">
          <Crown className="w-6 h-6" />
        </span>
        <h2 className="text-xl font-extrabold">You are using your free website{max > 1 ? 's' : ''}</h2>
        <p className="text-sm text-slate-500 max-w-md mx-auto">
          The free plan includes {max} website{max > 1 ? 's' : ''}. Paid plans with more websites are coming soon. You can delete a website in Hosting
          Accounts to create a new one.
        </p>
        <button type="button" onClick={() => goToDashboardSection('hosting')} className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold">
          <Server className="w-4 h-4" /> Go to Hosting Accounts
        </button>
      </section>
    );
  }

  const host = `${name || 'yourname'}.${extension}`;
  const freeUsed = used >= max;
  const selectable = (p: WebsitePlan) => (p.id === 'free' ? p.available && !freeUsed : PAYMENTS_ENABLED && p.available !== undefined);
  const chosenPlan = WEBSITE_PLANS.find((p) => p.id === plan && selectable(p)) || null;
  const chosen = chosenPlan || WEBSITE_PLANS[0];

  return (
    <section className={`${card} overflow-hidden`} aria-label="Create a website">
      {/* Stepper */}
      <div className="px-5 sm:px-8 pt-6 sm:pt-7 pb-5 border-b border-slate-100 dark:border-slate-800 bg-gradient-to-r from-indigo-50/80 via-white to-cyan-50/60 dark:from-indigo-950/30 dark:via-slate-900 dark:to-cyan-950/20">
        <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-indigo-600 dark:text-indigo-400">Create Website</p>
        <ol className="mt-4 flex items-center gap-2 sm:gap-3">
          {STEPS.map((label, i) => {
            const done = i < step;
            const current = i === step;
            return (
              <li key={label} className="flex items-center gap-2 sm:gap-3 flex-1 last:flex-none">
                <span
                  className={`w-9 h-9 rounded-full flex items-center justify-center text-sm font-extrabold shrink-0 transition ${
                    done ? 'bg-emerald-500 text-white' : current ? 'bg-indigo-600 text-white ring-4 ring-indigo-500/20' : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                  }`}
                  aria-current={current ? 'step' : undefined}
                >
                  {done ? <Check className="w-4 h-4" /> : i + 1}
                </span>
                <span className={`text-sm font-bold hidden sm:block ${current ? '' : 'text-slate-500'}`}>{label}</span>
                {i < STEPS.length - 1 && <span className={`h-0.5 flex-1 rounded-full ${done ? 'bg-emerald-500' : 'bg-slate-200 dark:bg-slate-800'}`} />}
              </li>
            );
          })}
        </ol>
      </div>

      <div className="p-5 sm:p-8">
        {step === 0 && (
          <div className="space-y-5 max-w-2xl">
            <div>
              <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">Choose your website address</h2>
              <p className="text-sm text-slate-500 mt-1">Pick a name for your free subdomain. You can upload HTML or PHP files once it is ready.</p>
            </div>
            <div
              className={`flex items-center rounded-2xl border-2 bg-white dark:bg-slate-950 overflow-hidden transition ${
                check.state === 'ok' ? 'border-emerald-500' : check.state === 'bad' ? 'border-rose-400' : 'border-slate-200 dark:border-slate-700 focus-within:border-indigo-500'
              }`}
            >
              <span className="pl-4 text-slate-400 hidden sm:inline">
                <Globe className="w-5 h-5" />
              </span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32))}
                placeholder="yourname"
                aria-label="Website name"
                autoFocus
                className="flex-1 min-w-0 px-3 sm:px-3 py-3.5 bg-transparent text-base font-semibold outline-none"
              />
              {(info.domains || []).length > 1 ? (
                <select
                  value={extension}
                  onChange={(e) => setExtension(e.target.value)}
                  aria-label="Domain"
                  className="shrink-0 px-3 py-3.5 bg-slate-100 dark:bg-slate-800 text-sm font-bold outline-none"
                >
                  {(info.domains || []).map((d) => (
                    <option key={d} value={d}>
                      .{d}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="shrink-0 px-3 sm:px-4 py-3.5 bg-slate-100 dark:bg-slate-800 text-sm font-bold text-slate-600 dark:text-slate-300">.{extension}</span>
              )}
            </div>
            <p
              role="status"
              className={`min-h-[20px] text-sm font-semibold flex items-center gap-1.5 ${
                check.state === 'ok' ? 'text-emerald-600' : check.state === 'bad' ? 'text-rose-600' : 'text-slate-500'
              }`}
            >
              {check.state === 'checking' && <Loader2 className="w-4 h-4 animate-spin" />}
              {check.state === 'ok' && <CheckCircle2 className="w-4 h-4" />}
              {check.state === 'bad' && <XCircle className="w-4 h-4" />}
              {check.text || '3–32 characters: letters, numbers and hyphens.'}
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={check.state !== 'ok'}
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1.5 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold shadow-lg shadow-indigo-600/20 disabled:opacity-50 disabled:shadow-none"
              >
                Continue <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-5">
            <div>
              <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">Choose your plan</h2>
              <p className="text-sm text-slate-500 mt-1">
                {freeUsed
                  ? `You have used your free website${max > 1 ? 's' : ''}. ${PAYMENTS_ENABLED ? 'Choose a paid plan to create another website.' : 'Paid plans are coming soon; delete a website in Hosting Accounts to create a new free one.'}`
                  : 'Choose a plan for this website. Paid plans add more storage and features.'}
              </p>
            </div>
            <div role="radiogroup" aria-label="Plan" className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {WEBSITE_PLANS.map((p) => {
                const canPick = selectable(p);
                const selected = chosenPlan?.id === p.id;
                const badge = canPick ? '' : p.id === 'free' ? 'Free limit used' : 'Coming soon';
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-disabled={!canPick}
                    disabled={!canPick}
                    onClick={() => canPick && setPlan(p.id)}
                    className={`relative text-left rounded-2xl border-2 p-5 transition flex flex-col gap-3 ${
                      selected
                        ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/30 shadow-lg shadow-indigo-500/10'
                        : canPick
                          ? 'border-slate-200 dark:border-slate-700 hover:border-indigo-300'
                          : 'border-slate-200 dark:border-slate-800 opacity-70 cursor-not-allowed'
                    }`}
                  >
                    {badge && (
                      <span className="absolute top-4 right-4 text-[10px] font-extrabold uppercase tracking-wider px-2 py-1 rounded-full bg-amber-500/15 text-amber-600">
                        {badge}
                      </span>
                    )}
                    {selected && (
                      <span className="absolute top-4 right-4 w-6 h-6 rounded-full bg-indigo-600 text-white flex items-center justify-center">
                        <Check className="w-3.5 h-3.5" />
                      </span>
                    )}
                    <span className="text-sm font-extrabold">{p.name}</span>
                    <span>
                      <span className="text-3xl font-extrabold tracking-tight">{p.price}</span>
                      <span className="text-xs text-slate-500 ml-1">{p.period}</span>
                    </span>
                    <span className="text-xs text-slate-500">{p.tagline}</span>
                    <ul className="space-y-1.5 pt-1">
                      {p.features.map((f) => (
                        <li key={f} className="flex items-center gap-2 text-sm">
                          <Check className={`w-4 h-4 shrink-0 ${canPick ? 'text-emerald-500' : 'text-slate-400'}`} /> {f}
                        </li>
                      ))}
                    </ul>
                  </button>
                );
              })}
            </div>
            <div className="flex justify-between gap-2">
              <button type="button" onClick={() => setStep(0)} className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold">
                <ArrowLeft className="w-4 h-4" /> Back
              </button>
              <button
                type="button"
                disabled={!chosenPlan}
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-1.5 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold shadow-lg shadow-indigo-600/20 disabled:opacity-50 disabled:shadow-none"
              >
                Continue <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5 max-w-2xl">
            <div>
              <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">Review and create</h2>
              <p className="text-sm text-slate-500 mt-1">Your website will be ready in a few seconds.</p>
            </div>
            <dl className="rounded-2xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              {[
                { icon: Globe, label: 'Website address', value: `https://${host}` },
                { icon: Crown, label: 'Plan', value: `${chosen.name} · ${chosen.price} ${chosen.period}` },
                { icon: HardDrive, label: 'Storage', value: '5 GB for all your files (HTML, PHP, images, PDF, video…)' },
                { icon: Server, label: 'Includes', value: 'PHP 8.3, MySQL, File Manager and FTP' },
                { icon: Lock, label: 'Security', value: 'Free SSL (HTTPS) included' },
              ].map((row) => (
                <div key={row.label} className="flex items-start gap-3 px-4 py-3.5 bg-white dark:bg-slate-900">
                  <row.icon className="w-4 h-4 mt-0.5 text-indigo-500 shrink-0" />
                  <dt className="text-sm text-slate-500 w-32 sm:w-40 shrink-0">{row.label}</dt>
                  <dd className="text-sm font-bold break-all min-w-0">{row.value}</dd>
                </div>
              ))}
            </dl>
            {error && (
              <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 p-3 text-sm flex items-start gap-2">
                <XCircle className="w-4 h-4 mt-0.5 shrink-0" /> {error}
              </p>
            )}
            <div className="flex justify-between gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold disabled:opacity-50"
              >
                <ArrowLeft className="w-4 h-4" /> Back
              </button>
              <button
                type="button"
                disabled={busy || !chosenPlan || chosen.id !== 'free'}
                title={chosen.id !== 'free' ? 'Online payment is not available yet' : undefined}
                onClick={() => void create()}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white text-sm font-extrabold shadow-lg shadow-indigo-600/25 disabled:opacity-60"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Rocket className="w-4 h-4" />}
                {busy ? 'Creating your website…' : 'Create Website'}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
