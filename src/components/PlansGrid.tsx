'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowRight, Check } from 'lucide-react';
import { useSiteStore } from '@/lib/siteStore';

export function PlansGrid({ billing = 'yearly' }: { billing?: 'yearly' | 'monthly' }) {
  const { store } = useSiteStore();

  const plans = Array.isArray(store?.plans) ? store.plans : [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-7 items-stretch">
      {plans.map((plan) => {
        const rawPrice = billing === 'yearly' ? plan?.yearlyMonthlyPrice : plan?.monthlyPrice;
        const price = Number.isFinite(Number(rawPrice)) ? Number(rawPrice) : 0;
        const highlights = Array.isArray(plan?.highlights) ? plan.highlights : [];
        return (
          <div
            key={plan.id}
            className={`relative rounded-3xl p-7 flex flex-col justify-between border transition ${
              plan.popular
                ? 'bg-slate-900 text-white border-indigo-500 shadow-2xl shadow-indigo-600/15 lg:-translate-y-2'
                : 'bg-white dark:bg-slate-900/70 border-slate-200 dark:border-slate-800'
            }`}
          >
            {plan.badge && (
              <span
                className={`inline-flex self-start px-3 py-1 rounded-full text-xs font-bold mb-4 ${
                  plan.popular
                    ? 'bg-indigo-500 text-white'
                    : plan.monthlyPrice === 0
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {plan.badge}
              </span>
            )}

            <div>
              <h3 className={`text-xl font-extrabold ${plan.popular ? 'text-white' : 'text-slate-900 dark:text-white'}`}>
                {plan.name}
              </h3>
              <p className={`text-xs sm:text-sm mt-2 leading-relaxed ${plan.popular ? 'text-slate-300' : 'text-slate-600 dark:text-slate-400'}`}>
                {plan.tagline}
              </p>

              <div className="my-6">
                <div className="flex items-baseline gap-1.5">
                  <span className={`text-4xl font-black ${plan.popular ? 'text-white' : 'text-slate-900 dark:text-white'}`}>
                    ${price === 0 ? '0' : price.toFixed(2)}
                  </span>
                  <span className={`text-sm ${plan.popular ? 'text-slate-400' : 'text-slate-500'}`}>
                    {price === 0 ? '/ forever' : '/ month'}
                  </span>
                </div>
                {price > 0 && billing === 'yearly' && (
                  <p className="text-xs text-emerald-400 mt-1 font-medium">
                    Billed ${(price * 12).toFixed(2)} annually &bull; {plan.diskQuota}
                  </p>
                )}
              </div>

              <ul className="space-y-3 mb-8">
                {highlights.map((feat) => (
                  <li key={feat} className="flex items-start gap-2.5 text-sm">
                    <Check
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        plan.popular ? 'text-emerald-400' : 'text-indigo-600 dark:text-indigo-400'
                      }`}
                    />
                    <span className={plan.popular ? 'text-slate-200' : 'text-slate-700 dark:text-slate-300'}>{feat}</span>
                  </li>
                ))}
              </ul>
            </div>

            <Link
              href={plan.ctaHref}
              className={`inline-flex items-center justify-center gap-2 w-full py-3 rounded-xl text-sm font-semibold transition ${
                plan.popular
                  ? 'bg-indigo-500 hover:bg-indigo-400 text-white shadow-lg shadow-indigo-500/30'
                  : 'bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-500 text-white'
              }`}
            >
              {plan.ctaLabel}
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        );
      })}
    </div>
  );
}
