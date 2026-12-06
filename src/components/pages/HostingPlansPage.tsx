import React from 'react';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, Clock, Crown, Zap } from 'lucide-react';
import { staticHosting } from '@/config/staticHosting';
import PlanCards from '@/components/plans/PlanCards';

const { freeSiteDomain, signupHref } = staticHosting;

const freeFeatures = [
  '1 website · 5 GB SSD storage',
  'PHP 8.3 + 1 MySQL database (phpMyAdmin)',
  `Free subdomain: yourname.${freeSiteDomain}`,
  'Connect your own domain',
  'File Manager, FTP & manual backups',
  'Free SSL (HTTPS)',
  'No forced ads',
];

const plannedFeatures = [
  'Starter: 3 websites · 10 GB per website · 5 MySQL databases',
  'Pro: 10 websites · 30 GB per website · 20 MySQL databases',
  'Automatic daily backups (7 kept)',
  'Never paused for inactivity',
  'Pay monthly or yearly (UPI, cards, PayPal)',
];

/** Pricing cards from the admin console (same prices and features as the dashboard). false = the earlier fixed cards. */
const USE_LIVE_PLANS = true;

export default function HostingPlansPage() {
  return (
    <>
      <section className="bg-grid-pattern pt-14 pb-16 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-xs font-bold mb-4">
            <Crown className="w-3.5 h-3.5" />
            Pricing
          </span>
          <h1 className="text-4xl sm:text-5xl font-extrabold text-slate-900 dark:text-white tracking-tight max-w-3xl mx-auto">
            Start Free. <span className="text-gradient">Upgrade When You Grow.</span>
          </h1>
          <p className="mt-4 text-base sm:text-lg text-slate-600 dark:text-slate-300 max-w-2xl mx-auto">
            Free PHP &amp; MySQL hosting for one website, and paid plans with more websites, storage and daily backups.
          </p>
        </div>
      </section>

      {USE_LIVE_PLANS && (
        <section className="py-16">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
            <PlanCards signupHref={signupHref} />
            <p className="text-center text-xs text-slate-500">You pay in the currency of the payment method you choose (INR for UPI, cards and net banking in India; USD for PayPal). Each website has its own plan — there is no account subscription.</p>
          </div>
        </section>
      )}
      {!USE_LIVE_PLANS && (
      <section className="py-16">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="rounded-3xl border border-indigo-500/40 bg-white dark:bg-slate-900 p-8 shadow-xl shadow-indigo-500/10 flex flex-col gap-6">
            <div className="flex items-end justify-between gap-4">
              <div>
                <p className="text-sm font-bold text-indigo-600 dark:text-indigo-400">Free</p>
                <p className="text-4xl font-extrabold text-slate-900 dark:text-white">
                  ₹0 <span className="text-base font-semibold text-slate-500">/ forever</span>
                </p>
              </div>
              <Zap className="w-10 h-10 text-indigo-500" />
            </div>
            <ul className="space-y-3 text-sm text-slate-700 dark:text-slate-200 flex-1">
              {freeFeatures.map((f) => (
                <li key={f} className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  <span>{f}</span>
                </li>
              ))}
            </ul>
            <Link
              href={signupHref}
              className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm shadow-lg shadow-indigo-600/30 transition"
            >
              Get Started Free <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <div className="rounded-3xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 p-8 flex flex-col gap-6">
            <div className="flex items-end justify-between gap-4">
              <div>
                <p className="text-sm font-bold text-slate-500">Starter &amp; Pro</p>
                <p className="text-3xl font-extrabold text-slate-900 dark:text-white">
                  from ₹49 <span className="text-base font-semibold text-slate-500">/ month</span>
                </p>
              </div>
              <Clock className="w-10 h-10 text-slate-400" />
            </div>
            <p className="text-xs font-bold uppercase tracking-widest text-slate-500">Paid plans include</p>
            <ul className="space-y-3 text-sm text-slate-600 dark:text-slate-300 flex-1">
              {plannedFeatures.map((f) => (
                <li key={f} className="flex items-start gap-2.5">
                  <Clock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <span>{f}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-slate-500">Upgrade from your dashboard when you create a website. The dashboard always shows the current price.</p>
            <Link
              href="/dashboard/plans/"
              className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-semibold text-sm hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            >
              See Plans in Dashboard
            </Link>
          </div>
        </div>
      </section>
      )}
    </>
  );
}
