import React from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';

export function PageHeader({
  badge,
  title,
  highlight,
  description,
  breadcrumb,
}: {
  badge?: string;
  title: string;
  highlight?: string;
  description: string;
  breadcrumb: string;
}) {
  return (
    <section className="relative overflow-hidden bg-grid-pattern pt-12 pb-16 border-b border-slate-200 dark:border-slate-800">
      <div className="absolute inset-0 bg-hero-glow pointer-events-none" />
      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <nav className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 mb-5" aria-label="Breadcrumb">
          <Link href="/" className="hover:text-indigo-600 dark:hover:text-indigo-400 transition">
            Home
          </Link>
          <ChevronRight className="w-3.5 h-3.5" />
          <span className="text-slate-900 dark:text-slate-200 font-semibold">{breadcrumb}</span>
        </nav>

        <div className="max-w-3xl space-y-4">
          {badge && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-xs font-bold">
              {badge}
            </span>
          )}
          <h1 className="text-3xl sm:text-5xl font-extrabold text-slate-900 dark:text-white tracking-tight leading-tight">
            {title} {highlight && <span className="text-gradient">{highlight}</span>}
          </h1>
          <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed">{description}</p>
        </div>
      </div>
    </section>
  );
}
