import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, Database, Globe, HardDrive, Lock, ShieldCheck } from 'lucide-react';
import { freePlanSpecs } from '@/data/hosting';
import { DomainCheckerWidget } from '@/components/DomainCheckerWidget';
import FreeStaticHostingPage from '@/components/pages/FreeStaticHostingPage';
import FreePhpHostingPage from '@/components/pages/FreePhpHostingPage';

export const metadata: Metadata = {
  title: 'Free PHP & MySQL Hosting — 5 GB, Free SSL, Backups & No Ads',
  description:
    'Free PHP 8.3 and MySQL hosting: 5 GB SSD, File Manager, FTP, phpMyAdmin, backups, free SSL, a free subdomain and your own domain. No ads.',
  openGraph: {
    type: 'website',
    siteName: 'Free Hosting Hub',
    title: 'Free PHP & MySQL Hosting — Free Hosting Hub',
    description: 'PHP 8.3, MySQL, 5 GB SSD, backups and free SSL for your website. No ads.',
  },
  twitter: {
    card: 'summary',
    title: 'Free PHP & MySQL Hosting — Free Hosting Hub',
    description: 'PHP 8.3, MySQL, 5 GB SSD, backups and free SSL for your website. No ads.',
  },
};

// The previous PHP/MySQL page is kept as LegacyFreeHostingPage; the current offer is FreeStaticHostingPage.
function LegacyFreeHostingPage() {
  return (
    <>
      <section className="bg-grid-pattern pt-14 pb-16 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl space-y-5">
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400 text-xs font-bold">
              <ShieldCheck className="w-4 h-4" />
              $0 / Forever &bull; Zero Forced Ads
            </span>
            <h1 className="text-4xl sm:text-5xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Completely Free Web Hosting With{' '}
              <span className="text-gradient">Real Cloud Power</span>
            </h1>
            <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed">
              Whether you are launching a WordPress blog, PHP/MySQL web app, portfolio, or student project, Free Hosting Hub gives you generous limits and rock-solid uptime without ever forcing ads onto your pages.
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                href="/contact/"
                className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold shadow-lg shadow-indigo-600/25 transition"
              >
                Get Started Free
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href="/premium-hosting/"
                className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition"
              >
                Compare Plans
              </Link>
            </div>
          </div>

          <div className="mt-10 max-w-4xl">
            <DomainCheckerWidget compact />
          </div>
        </div>
      </section>

      {/* Complete Specification Table */}
      <section className="py-16 sm:py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-12 space-y-2">
            <h2 className="text-3xl font-extrabold text-slate-900 dark:text-white">Full Free Tier Specifications</h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300">
              Honest, transparent resource allocations — no surprise hidden paywalls.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {freePlanSpecs.map((spec) => (
              <div
                key={spec.label}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 flex items-start gap-3.5"
              >
                <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {spec.label}
                  </p>
                  <p className="text-lg font-extrabold text-slate-900 dark:text-white mt-0.5">{spec.value}</p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{spec.note}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Why Free Hosting Hub */}
      <section className="py-16 bg-slate-100/70 dark:bg-slate-900/40 border-y border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {[
              { icon: HardDrive, title: 'SSD Powered', text: 'Rapid static & PHP execution on SSD-backed Linux nodes.' },
              { icon: Database, title: 'MariaDB / MySQL', text: 'Create up to 400 databases and manage them with phpMyAdmin.' },
              { icon: Lock, title: 'HTTPS Ready', text: 'Free Let’s Encrypt & ZeroSSL certificates + Cloudflare SSL support.' },
              { icon: Globe, title: '3 Accounts / User', text: 'Host up to three independent free hosting accounts per profile.' },
            ].map((card) => (
              <div key={card.title} className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3">
                <card.icon className="w-7 h-7 text-indigo-600 dark:text-indigo-400" />
                <h3 className="font-bold text-slate-900 dark:text-white">{card.title}</h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">{card.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

void LegacyFreeHostingPage;

// The static-only page (FreeStaticHostingPage) is kept for easy rollback.
void FreeStaticHostingPage;
export default FreePhpHostingPage;
