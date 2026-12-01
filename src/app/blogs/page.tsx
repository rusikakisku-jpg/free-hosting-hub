'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { BookOpen, ChevronRight, Clock, Search, ArrowRight, User } from 'lucide-react';
import { kbArticles, KbArticle } from '@/data/hosting';

export default function BlogsPage() {
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState('All');
  const [selectedArticle, setSelectedArticle] = useState<KbArticle>(kbArticles[0]);

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(kbArticles.map((a) => a.category)))],
    []
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return kbArticles.filter((article) => {
      const catMatch = activeCategory === 'All' || article.category === activeCategory;
      const textMatch =
        !q ||
        article.title.toLowerCase().includes(q) ||
        article.summary.toLowerCase().includes(q) ||
        article.category.toLowerCase().includes(q);
      return catMatch && textMatch;
    });
  }, [search, activeCategory]);

  return (
    <>
      <section className="relative overflow-hidden bg-grid-pattern pt-14 pb-16 border-b border-slate-200 dark:border-slate-800">
        <div className="absolute inset-0 bg-hero-glow pointer-events-none" />
        <div className="relative max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-5">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-xs font-bold">
            <BookOpen className="w-3.5 h-3.5" />
            Editorial &amp; Tutorials
          </span>
          <h1 className="text-4xl sm:text-5xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Free Hosting Hub <span className="text-gradient">Blogs</span>
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-300">
            Practical guides, tutorials, and engineering notes on WordPress, DNS, Cloudflare setup, PHP, MySQL, and FTP.
          </p>

          <div className="max-w-xl mx-auto relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search blog posts (e.g. WordPress, Cloudflare, MySQL, FTP)..."
              className="w-full rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-11 pr-4 py-3.5 text-sm text-slate-900 dark:text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>
      </section>

      <section className="py-14">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* Category Pills */}
          <div className="flex flex-wrap gap-2 mb-8">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition ${
                  activeCategory === cat
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Blog Posts List */}
            <div className="lg:col-span-5 space-y-3">
              {filtered.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center text-sm text-slate-500">
                  No matching blog posts found. Try clearing your search filter.
                </div>
              ) : (
                filtered.map((article) => {
                  const isActive = selectedArticle.slug === article.slug;
                  return (
                    <button
                      key={article.slug}
                      type="button"
                      onClick={() => setSelectedArticle(article)}
                      className={`w-full text-left rounded-2xl border p-4 transition flex items-start justify-between gap-3 ${
                        isActive
                          ? 'bg-indigo-50/90 dark:bg-indigo-950/50 border-indigo-500 shadow-sm'
                          : 'bg-white dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 hover:border-indigo-400'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                            {article.category}
                          </span>
                          <span className="text-[11px] text-slate-400">&bull; {article.readTime}</span>
                        </div>
                        <h2 className="text-sm font-bold text-slate-900 dark:text-white">{article.title}</h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">{article.summary}</p>
                      </div>
                      <ChevronRight
                        className={`w-4 h-4 shrink-0 mt-1 ${
                          isActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'
                        }`}
                      />
                    </button>
                  );
                })
              )}
            </div>

            {/* Selected Blog Reader */}
            <article className="lg:col-span-7 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-sm space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div className="flex items-center gap-3">
                  <span className="px-3 py-1 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-xs font-bold">
                    {selectedArticle.category}
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                    <User className="w-3.5 h-3.5" />
                    Free Hosting Hub Editorial
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                  <Clock className="w-3.5 h-3.5" />
                  {selectedArticle.readTime}
                </span>
              </div>

              <div className="space-y-2">
                <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white">{selectedArticle.title}</h2>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{selectedArticle.summary}</p>
              </div>

              <div className="space-y-4 pt-2">
                <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Step-by-Step Guide
                </h3>
                <ol className="space-y-3">
                  {selectedArticle.steps.map((step, i) => (
                    <li
                      key={step}
                      className="flex items-start gap-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 p-4"
                    >
                      <span className="w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                        {i + 1}
                      </span>
                      <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">{step}</p>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500 dark:text-slate-400">Have a topic request or need support?</p>
                <Link
                  href="/contact/"
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  Contact Support Team
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            </article>
          </div>
        </div>
      </section>
    </>
  );
}
