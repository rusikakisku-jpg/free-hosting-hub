'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Crown, ShieldCheck, Sparkles } from 'lucide-react';
import { comparisonRows, hostingPlans } from '@/data/hosting';
import { CtaBanner } from '@/components/CtaBanner';

export default function PremiumHostingPage() {
  const [billing, setBilling] = useState<'yearly' | 'monthly'>('yearly');

  return (
    <>
      <section className="bg-grid-pattern pt-14 pb-16 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-xs font-bold mb-4">
            <Crown className="w-3.5 h-3.5" />
            Scale Without Limits
          </span>
          <h1 className="text-4xl sm:text-5xl font-extrabold text-slate-900 dark:text-white tracking-tight max-w-3xl mx-auto">
            Upgrade When You Need <span className="text-gradient">Unlimited Power</span>
          </h1>
          <p className="mt-4 text-base sm:text-lg text-slate-600 dark:text-slate-300 max-w-2xl mx-auto">
            Enjoy unlimited NVMe SSD storage, zero daily hit caps, full cPanel, SSH access, automated daily backups, and 24/7 priority engineering support.
          </p>

          {/* Billing Cycle Toggle */}
          <div className="mt-8 inline-flex items-center gap-2 p-1.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
            <button
              type="button"
              onClick={() => setBilling('monthly')}
              className={`px-4 py-2 rounded-xl text-sm font-semibold transition ${
                billing === 'monthly'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Monthly Billing
            </button>
            <button
              type="button"
              onClick={() => setBilling('yearly')}
              className={`px-4 py-2 rounded-xl text-sm font-semibold transition inline-flex items-center gap-2 ${
                billing === 'yearly'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Yearly Billing
              <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-bold">Save 37%</span>
            </button>
          </div>
        </div>
      </section>

      {/* Plan Cards */}
      <section className="py-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-7 items-stretch">
            {hostingPlans.map((plan) => {
              const price = billing === 'yearly' ? plan.yearlyMonthlyPrice : plan.monthlyPrice;
              return (
                <div
                  key={plan.id}
                  className={`rounded-3xl p-7 flex flex-col justify-between border ${
                    plan.popular
                      ? 'bg-slate-900 text-white border-indigo-500 shadow-2xl'
                      : 'bg-white dark:bg-slate-900/70 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-4">
                      <h2 className={`text-xl font-extrabold ${plan.popular ? 'text-white' : 'text-slate-900 dark:text-white'}`}>
                        {plan.name}
                      </h2>
                      {plan.badge && (
                        <span
                          className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                            plan.popular
                              ? 'bg-indigo-500 text-white'
                              : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {plan.badge}
                        </span>
                      )}
                    </div>
                    <p className={`text-sm leading-relaxed ${plan.popular ? 'text-slate-300' : 'text-slate-600 dark:text-slate-400'}`}>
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
                          Billed ${(price * 12).toFixed(2)} annually
                        </p>
                      )}
                    </div>

                    <ul className="space-y-3 mb-8">
                      {plan.highlights.map((feat) => (
                        <li key={feat} className="flex items-start gap-2.5 text-sm">
                          <Check className={`w-4 h-4 shrink-0 mt-0.5 ${plan.popular ? 'text-emerald-400' : 'text-indigo-500'}`} />
                          <span className={plan.popular ? 'text-slate-200' : 'text-slate-700 dark:text-slate-300'}>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <Link
                    href={plan.ctaHref}
                    className={`inline-flex items-center justify-center gap-2 w-full py-3 rounded-xl text-sm font-semibold transition ${
                      plan.popular
                        ? 'bg-indigo-500 hover:bg-indigo-400 text-white'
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
        </div>
      </section>

      {/* Comparison Matrix */}
      <section className="py-16 bg-slate-100/70 dark:bg-slate-900/40 border-t border-slate-200 dark:border-slate-800">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-10 space-y-2">
            <h2 className="text-3xl font-extrabold text-slate-900 dark:text-white">Detailed Plan Comparison</h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              See exactly how Free Forever compares with our Premium Cloud tiers.
            </p>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                  <th className="py-4 px-5 font-bold text-slate-900 dark:text-white">Feature</th>
                  <th className="py-4 px-5 font-bold text-emerald-600 dark:text-emerald-400">Free Forever</th>
                  <th className="py-4 px-5 font-bold text-indigo-600 dark:text-indigo-400">Super Cloud</th>
                  <th className="py-4 px-5 font-bold text-slate-900 dark:text-white">Business Turbo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {comparisonRows.map((row) => (
                  <tr key={row.feature} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 px-5 font-medium text-slate-900 dark:text-white">{row.feature}</td>
                    <td className="py-3.5 px-5 text-slate-600 dark:text-slate-300">{row.free}</td>
                    <td className="py-3.5 px-5 font-medium text-slate-900 dark:text-white">{row.super}</td>
                    <td className="py-3.5 px-5 text-slate-600 dark:text-slate-300">{row.business}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-6 text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              30-Day Money-Back Guarantee on Paid Plans
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-indigo-500" />
              Zero-Downtime Migration From Free Tier
            </span>
          </div>
        </div>
      </section>

      <CtaBanner />
    </>
  );
}
