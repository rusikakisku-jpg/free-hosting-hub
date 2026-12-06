'use client';

import React, { useEffect, useState } from 'react';
import { Check, Crown, Info, Rocket, Sparkles } from 'lucide-react';
import { goToDashboardSection } from '@/lib/dashboardNav';
import { getJsonFast } from '@/lib/fastData';
import { WEBSITE_PLANS } from '@/config/websitePlans';
import { PAYMENTS_ENABLED } from '@/config/features';
import { formatMoney, freePlanFeatures, paidPlanFeatures, usePublicPlans, type Currency } from '@/lib/publicPlans';

/** Plans and prices from the admin console, the same as the public website. false = the earlier plan list. */
const USE_LIVE_PLANS = true;

/**
 * Plans page: plans are chosen for each website (no account-wide subscription). Shows how many free websites are
 * used; each plan button opens the Create Website wizard with that plan.
 */
export default function PlansPanel() {
  const publicPlans = usePublicPlans();
  const [usage, setUsage] = useState<{ used: number; max: number } | null>(null);
  // Live prices and the payments switch from the admin console.
  const [billing, setBilling] = useState<{
    enabled?: boolean;
    gateways?: { currency: 'INR' | 'USD' }[];
    plans?: { id: string; name: string; sites: number; diskMb: number; databases: number; prices: { INR: Record<string, number>; USD: Record<string, number> } }[];
  } | null>(null);

  useEffect(() => {
    void fetch('/api/billing/config', { credentials: 'include', cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setBilling(d && d.ok ? d : null))
      .catch(() => setBilling(null));
  }, []);

  useEffect(() => {
    let active = true;
    const { cached, fresh } = getJsonFast<{ ok?: boolean; limits?: { maxSites: number }; sites?: { status: string; plan?: string }[] }>('/api/php', { share: true });
    const apply = (d?: { ok?: boolean; limits?: { maxSites: number }; sites?: { status: string; plan?: string }[] }) => {
      if (!active || !d?.ok) return;
      setUsage({ used: (d.sites || []).filter((s) => s.status !== 'failed' && (s.plan || 'free') === 'free').length, max: d.limits?.maxSites ?? 1 });
    };
    apply(cached);
    void fresh.then(apply).catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const freeUsed = usage ? usage.used >= usage.max : false;
  const paymentsOn = Boolean(billing?.enabled) || PAYMENTS_ENABLED;
  const currency = billing?.gateways?.[0]?.currency || 'INR';
  const fmt = (v: number) => (currency === 'INR' ? `₹${Math.round(v)}` : `$${Number(v).toFixed(2)}`);
  const plans = WEBSITE_PLANS.map((p) => {
    const live = billing?.enabled ? billing.plans?.find((x) => x.id === p.id) : undefined;
    if (!live) return { ...p, live: false };
    return {
      ...p,
      live: true,
      name: live.name,
      price: fmt(Number(live.prices[currency]?.['1'] || 0)),
      period: 'per month',
      tagline: `${fmt(Number(live.prices[currency]?.['12'] || 0))} for 12 months`,
      features: [
        `${live.sites} website${live.sites > 1 ? 's' : ''} per purchase`,
        `${Math.round(live.diskMb / 1024)} GB storage per website`,
        `${live.databases} MySQL databases`,
        'Free SSL (HTTPS)',
        'File Manager & FTP',
      ],
    };
  });

  // Same plans, prices and features as the home and pricing pages (Admin → Payments → "Paid plans & prices").
  const freeDef = WEBSITE_PLANS.find((x) => x.id === 'free')!;
  // Currency: the checkout currency when payments are on, otherwise the admin's price display setting.
  const disp = publicPlans.display;
  const showCur: Currency = billing?.enabled ? (currency as Currency) : disp.mode === 'both' ? disp.primary : disp.mode;
  const otherCur: Currency | null = disp.mode === 'both' ? (showCur === 'INR' ? 'USD' : 'INR') : null;
  const livePlans = [
    { ...freeDef, price: formatMoney(showCur, 0), period: '/ forever', tagline: `${otherCur ? `${formatMoney(otherCur, 0)} · ` : ''}No credit card needed.`, features: freePlanFeatures(publicPlans.free), live: true },
    ...publicPlans.plans.map((lp) => {
      const fromBilling = billing?.enabled ? billing.plans?.find((x) => x.id === lp.id) : undefined;
      return {
        id: lp.id as 'free' | 'starter' | 'pro',
        name: lp.name,
        price: formatMoney(showCur, Number(lp.prices[showCur]?.[1] || 0)),
        period: '/ month',
        tagline: (() => {
          const m = Number(lp.prices[showCur]?.[1] || 0);
          const y = Number(lp.prices[showCur]?.[12] || 0);
          const save = m > 0 && y > 0 ? Math.round((1 - y / (m * 12)) * 100) : 0;
          const alt = otherCur ? ` · ${formatMoney(otherCur, Number(lp.prices[otherCur]?.[1] || 0))} / month or ${formatMoney(otherCur, Number(lp.prices[otherCur]?.[12] || 0))} for 12 months` : '';
          return `or ${formatMoney(showCur, y)} for 12 months${save > 0 ? ` (save ${save}%)` : ''}${alt}`;
        })(),
        features: paidPlanFeatures(lp),
        available: Boolean(fromBilling),
        live: Boolean(fromBilling),
      };
    }),
  ];
  const shownPlans = USE_LIVE_PLANS ? livePlans : plans;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold">Plans</h1>
        <p className="text-sm text-slate-500 mt-1">Pick a plan when you create a website. Each website has its own plan — no account subscription.</p>
      </div>

      <div className="rounded-2xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/70 dark:bg-indigo-950/30 p-4 flex items-start gap-3">
        <Info className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
        <div className="text-sm">
          <p className="font-bold">How plans work</p>
          <p className="text-slate-600 dark:text-slate-300">
            1. Choose your website address → 2. choose a plan → 3. your website is created.
            {usage && (
              <>
                {' '}
                You have used <strong>{Math.min(usage.used, usage.max)}</strong> of <strong>{usage.max}</strong> free website{usage.max > 1 ? 's' : ''}.
              </>
            )}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {shownPlans.map((p) => {
          const isFree = p.id === 'free';
          const canCreate = isFree ? !freeUsed : paymentsOn && p.live;
          const label = isFree ? (freeUsed ? 'Free limit used' : 'Create free website') : canCreate ? `Create with ${p.name}` : 'Coming soon';
          return (
            <div
              key={p.id}
              className={`relative rounded-3xl border p-6 flex flex-col gap-5 shadow-sm transition ${
                isFree
                  ? 'border-indigo-300 dark:border-indigo-800 bg-gradient-to-b from-indigo-50 to-white dark:from-indigo-950/40 dark:to-slate-900'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
              }`}
            >
              {p.id === 'starter' && (
                <span className="absolute -top-3 left-6 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 text-white text-[10px] font-extrabold uppercase tracking-wider shadow">
                  <Sparkles className="w-3 h-3" /> Most popular
                </span>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-base font-extrabold">
                  {isFree ? <Rocket className="w-4 h-4 text-indigo-500" /> : <Crown className="w-4 h-4 text-amber-500" />} {p.name}
                </span>
                {!isFree && !canCreate && (
                  <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-1 rounded-full bg-amber-500/15 text-amber-600">Coming soon</span>
                )}
                {isFree && usage && (
                  <span className={`text-[10px] font-extrabold uppercase tracking-wider px-2 py-1 rounded-full ${freeUsed ? 'bg-slate-500/15 text-slate-500' : 'bg-emerald-500/15 text-emerald-600'}`}>
                    {Math.min(usage.used, usage.max)}/{usage.max} used
                  </span>
                )}
              </div>
              <div>
                <span className="text-4xl font-extrabold tracking-tight">{p.price}</span>
                <span className="text-sm text-slate-500 ml-1.5">{p.period}</span>
                <p className="text-sm text-slate-500 mt-1.5">{p.tagline}</p>
              </div>
              <ul className="space-y-2.5 flex-1">
                {p.features.map((f) => (
                  <li key={f} className="flex items-center gap-2.5 text-sm">
                    <span className="w-5 h-5 rounded-full bg-emerald-500/15 text-emerald-600 flex items-center justify-center shrink-0">
                      <Check className="w-3 h-3" />
                    </span>
                    {f}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                disabled={!canCreate}
                onClick={() => goToDashboardSection('domains', `?plan=${p.id}`)}
                className={`w-full py-3 rounded-xl text-sm font-extrabold transition ${
                  canCreate
                    ? isFree
                      ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-600/20'
                      : 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-lg shadow-amber-500/20'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                }`}
              >
                {label}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
