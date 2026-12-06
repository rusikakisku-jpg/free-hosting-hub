'use client';

import React, { useState } from 'react';
import { Crown, ShieldCheck, Sparkles } from 'lucide-react';
import { comparisonRows } from '@/data/hosting';
import { PlansGrid } from '@/components/PlansGrid';
import PremiumComingSoonPage from '@/components/pages/PremiumComingSoonPage';
import HostingPlansPage from '@/components/pages/HostingPlansPage';

// The previous paid-plans page is kept as LegacyPremiumHostingPage; paid plans are not offered yet.
function LegacyPremiumHostingPage() {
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
          <PlansGrid billing={billing} />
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
    </>
  );
}

void LegacyPremiumHostingPage;

// The earlier "coming soon" pricing page is kept for easy rollback.
void PremiumComingSoonPage;
export default HostingPlansPage;
