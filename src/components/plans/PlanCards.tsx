'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Clock, Crown, Rocket } from 'lucide-react';
import { type Currency, formatMoney, freePlanFeatures, paidPlanFeatures, usePublicPlans } from '@/lib/publicPlans';

/**
 * Plan cards for the public website (home page and pricing page). Prices and features come from the admin console
 * (Admin → Payments → "Paid plans & prices") through usePublicPlans, so they match the dashboard exactly.
 */
export default function PlanCards({ signupHref = '/login/?mode=signup' }: { signupHref?: string }) {
  const { paymentsOn, free, plans, display } = usePublicPlans();
  // Visitors can switch the big price between INR and USD when the admin shows both.
  const [cur, setCur] = useState<Currency>(display.primary);
  useEffect(() => setCur(display.primary), [display.primary]);
  const both = display.mode === 'both';
  const main: Currency = display.mode === 'both' ? cur : display.mode;
  const other: Currency = main === 'INR' ? 'USD' : 'INR';
  const cols = plans.length >= 2 ? 'lg:grid-cols-3' : plans.length === 1 ? 'md:grid-cols-2' : 'max-w-md mx-auto';

  return (
    <div className="space-y-6">
      {both && (
        <div className="flex justify-center">
          <div role="group" aria-label="Currency" className="inline-flex p-1 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-sm">
            {(['INR', 'USD'] as Currency[]).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCur(c)}
                aria-pressed={main === c}
                className={`px-4 py-2 rounded-xl text-sm font-bold transition ${main === c ? 'bg-indigo-600 text-white shadow' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
              >
                {c === 'INR' ? '₹ INR' : '$ USD'}
              </button>
            ))}
          </div>
        </div>
      )}
    <div className={`grid grid-cols-1 ${plans.length ? 'md:grid-cols-2' : ''} ${cols} gap-6 items-stretch`}>
      {/* Free */}
      <div className="h-full rounded-[1.75rem] p-px bg-gradient-to-b from-indigo-500 via-sky-400 to-cyan-300 shadow-2xl shadow-indigo-500/20">
        <div className="h-full rounded-[1.7rem] bg-white dark:bg-slate-950 p-7 sm:p-8 flex flex-col">
          <div className="flex items-center justify-between gap-2">
            <p className="inline-flex items-center gap-2 font-bold text-slate-900 dark:text-white">
              <Rocket className="w-4 h-4 text-indigo-500" /> Free
            </p>
            <span className="shrink-0 whitespace-nowrap px-2.5 py-1 rounded-full bg-indigo-600 text-white text-[11px] font-bold">Available now</span>
          </div>
          <p className="mt-6 flex items-end gap-2">
            <span className="text-5xl font-extrabold tracking-tight text-slate-900 dark:text-white">{formatMoney(main, 0)}</span>
            <span className="pb-1.5 text-slate-500 font-medium">/ forever</span>
          </p>
          <p className="mt-2 text-sm text-slate-500">{both ? `${formatMoney(other, 0)} · ` : ''}No credit card needed.</p>
          <ul className="mt-7 space-y-3 text-sm text-slate-700 dark:text-slate-300 flex-1">
            {freePlanFeatures(free).map((t) => (
              <li key={t} className="flex items-start gap-3">
                <span className="w-5 h-5 rounded-full bg-indigo-600/10 flex items-center justify-center shrink-0">
                  <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                </span>
                {t}
              </li>
            ))}
          </ul>
          <Link
            href={signupHref}
            className="mt-8 inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl bg-slate-950 dark:bg-white text-white dark:text-slate-950 font-bold text-sm hover:-translate-y-0.5 transition-all"
          >
            Get started free <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </div>

      {/* Paid plans */}
      {plans.map((p, idx) => {
        const monthly = p.prices[main][1];
        const yearly = p.prices[main][12];
        const saving = monthly > 0 && yearly > 0 ? Math.round((1 - yearly / (monthly * 12)) * 100) : 0;
        const tabletOrphanCenter = plans.length >= 2 && plans.length % 2 === 0 && idx === plans.length - 1 ? 'md:col-span-2 md:max-w-md md:mx-auto md:w-full lg:col-span-1 lg:max-w-none' : '';
        return (
          <div
            key={p.id}
            className={`h-full rounded-[1.75rem] p-7 sm:p-8 flex flex-col border ${tabletOrphanCenter} ${
              paymentsOn ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg' : 'border-dashed border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/40'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="inline-flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                <Crown className="w-4 h-4 text-amber-500" /> {p.name}
              </p>
              {paymentsOn ? (
                <span className="shrink-0 whitespace-nowrap px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 text-[11px] font-bold">Available now</span>
              ) : (
                <span className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-bold">
                  <Clock className="w-3 h-3" /> Coming soon
                </span>
              )}
            </div>
            <p className="mt-6 flex items-end gap-2">
              <span className="text-5xl font-extrabold tracking-tight text-slate-900 dark:text-white">{formatMoney(main, monthly)}</span>
              <span className="pb-1.5 text-slate-500 font-medium">/ month</span>
            </p>
            <p className="mt-2 text-sm text-slate-500">
              or {formatMoney(main, yearly)} for 12 months{saving > 0 ? ` (save ${saving}%)` : ''}
            </p>
            {both && (
              <p className="mt-1 text-xs text-slate-400">
                {formatMoney(other, p.prices[other][1])} / month · {formatMoney(other, p.prices[other][12])} for 12 months
              </p>
            )}
            <ul className="mt-7 space-y-3 text-sm text-slate-700 dark:text-slate-300 flex-1">
              {paidPlanFeatures(p).map((t) => (
                <li key={t} className="flex items-start gap-3">
                  <span className="w-5 h-5 rounded-full bg-amber-500/10 flex items-center justify-center shrink-0">
                    <Check className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  </span>
                  {t}
                </li>
              ))}
            </ul>
            <Link
              href="/dashboard/plans/"
              className="mt-8 inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-semibold text-sm hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            >
              {paymentsOn ? `Choose ${p.name}` : 'See in dashboard'}
            </Link>
          </div>
        );
      })}
    </div>
    </div>
  );
}
