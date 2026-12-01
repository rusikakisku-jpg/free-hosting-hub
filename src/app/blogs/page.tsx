'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calendar,
  Clock,
  Eye,
  Flame,
  FolderOpen,
  Search,
  Sparkles,
  Tag,
  User,
} from 'lucide-react';
import { kbArticles, KbArticle } from '@/data/hosting';

interface BlogMeta {
  publishedAt: string;
  views: number;
  author: string;
  gradient: string;
}

const blogMetaBySlug: Record<string, BlogMeta> = {
  'getting-started-first-website': {
    publishedAt: 'Nov 28, 2026',
    views: 18420,
    author: 'Aarav Patel',
    gradient: 'from-indigo-600 via-blue-600 to-cyan-500',
  },
  'connect-custom-domain-nameservers': {
    publishedAt: 'Nov 25, 2026',
    views: 14210,
    author: 'Elena Rostova',
    gradient: 'from-cyan-600 via-sky-600 to-indigo-600',
  },
  'install-free-ssl-certificate': {
    publishedAt: 'Nov 22, 2026',
    views: 16890,
    author: 'Marcus Vance',
    gradient: 'from-emerald-600 via-teal-600 to-cyan-500',
  },
  'cloudflare-integration-guide': {
    publishedAt: 'Nov 19, 2026',
    views: 21340,
    author: 'Aarav Patel',
    gradient: 'from-amber-500 via-orange-600 to-rose-600',
  },
  'install-wordpress-softaculous': {
    publishedAt: 'Nov 15, 2026',
    views: 19650,
    author: 'Sophia Chen',
    gradient: 'from-purple-600 via-indigo-600 to-blue-600',
  },
  'mysql-database-phpmyadmin': {
    publishedAt: 'Nov 11, 2026',
    views: 11280,
    author: 'Lucas Meyer',
    gradient: 'from-blue-600 via-indigo-600 to-violet-600',
  },
  'ftp-filezilla-upload-guide': {
    publishedAt: 'Nov 07, 2026',
    views: 9840,
    author: 'Elena Rostova',
    gradient: 'from-slate-700 via-indigo-800 to-cyan-700',
  },
  'custom-htaccess-force-https': {
    publishedAt: 'Nov 03, 2026',
    views: 13490,
    author: 'Marcus Vance',
    gradient: 'from-rose-600 via-pink-600 to-indigo-600',
  },
};

const defaultMeta: BlogMeta = {
  publishedAt: 'Nov 01, 2026',
  views: 5400,
  author: 'Free Hosting Hub Team',
  gradient: 'from-indigo-600 to-cyan-500',
};

export default function BlogsPage() {
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState('All');
  const [readingSlug, setReadingSlug] = useState<string | null>(null);

  const enrichedArticles = useMemo(
    () =>
      kbArticles.map((article) => ({
        ...article,
        meta: blogMetaBySlug[article.slug] || defaultMeta,
      })),
    []
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { All: enrichedArticles.length };
    for (const a of enrichedArticles) {
      counts[a.category] = (counts[a.category] || 0) + 1;
    }
    return Object.entries(counts);
  }, [enrichedArticles]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedArticles.filter((article) => {
      const catMatch = activeCategory === 'All' || article.category === activeCategory;
      const textMatch =
        !q ||
        article.title.toLowerCase().includes(q) ||
        article.summary.toLowerCase().includes(q) ||
        article.category.toLowerCase().includes(q);
      return catMatch && textMatch;
    });
  }, [enrichedArticles, search, activeCategory]);

  const recentBlogs = useMemo(() => enrichedArticles.slice(0, 4), [enrichedArticles]);

  const popularBlogs = useMemo(
    () => [...enrichedArticles].sort((a, b) => b.meta.views - a.meta.views).slice(0, 4),
    [enrichedArticles]
  );

  const activeArticle: (KbArticle & { meta: BlogMeta }) | undefined = useMemo(
    () => enrichedArticles.find((a) => a.slug === readingSlug),
    [enrichedArticles, readingSlug]
  );

  const openArticle = (slug: string) => {
    setReadingSlug(slug);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 180, behavior: 'smooth' });
    }
  };

  const handleCategorySelect = (cat: string) => {
    setActiveCategory(cat);
    setReadingSlug(null);
  };

  const featuredPost = filtered[0];
  const gridPosts = filtered.slice(1);

  return (
    <>
      {/* Editorial Header */}
      <section className="relative overflow-hidden bg-grid-pattern pt-12 pb-14 border-b border-slate-200 dark:border-slate-800">
        <div className="absolute inset-0 bg-hero-glow pointer-events-none" />
        <div className="relative max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-4">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-xs font-bold">
            <BookOpen className="w-3.5 h-3.5" />
            Hosting Engineering &amp; Tutorials
          </span>
          <h1 className="text-3xl sm:text-5xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Free Hosting Hub <span className="text-gradient">Blogs</span>
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 max-w-2xl mx-auto">
            In-depth articles, practical walkthroughs, and cloud tips for WordPress, Cloudflare DNS, PHP 8.3, MySQL, and HTTPS.
          </p>

          <div className="max-w-xl mx-auto relative pt-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 mt-0.5" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setReadingSlug(null);
              }}
              placeholder="Search articles (e.g. WordPress, Cloudflare, SSL, MySQL)..."
              className="w-full rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-11 pr-4 py-3 text-sm text-slate-900 dark:text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>
      </section>

      {/* Main Two-Column Blog Layout: Left Blog Feed / Article + Right Sidebar */}
      <section className="py-12 sm:py-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
            {/* LEFT COLUMN: BLOG FEED OR FULL ARTICLE */}
            <div className="lg:col-span-8 space-y-8">
              {activeArticle ? (
                /* Full Article Reader View */
                <div className="space-y-6">
                  <button
                    type="button"
                    onClick={() => setReadingSlug(null)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:border-indigo-500/50 transition"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Back to All Blog Posts
                  </button>

                  <article className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
                    <div className={`bg-gradient-to-r ${activeArticle.meta.gradient} p-6 sm:p-10 text-white space-y-4`}>
                      <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-white/90">
                        <span className="px-3 py-1 rounded-full bg-white/20 backdrop-blur-sm">
                          {activeArticle.category}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5" />
                          {activeArticle.meta.publishedAt}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          {activeArticle.readTime}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Eye className="w-3.5 h-3.5" />
                          {activeArticle.meta.views.toLocaleString()} reads
                        </span>
                      </div>
                      <h2 className="text-2xl sm:text-3xl font-extrabold leading-tight">{activeArticle.title}</h2>
                      <p className="text-sm sm:text-base text-white/90 leading-relaxed max-w-2xl">
                        {activeArticle.summary}
                      </p>
                    </div>

                    <div className="p-6 sm:p-8 space-y-6">
                      <div className="flex items-center gap-3 pb-5 border-b border-slate-100 dark:border-slate-800">
                        <div className="w-9 h-9 rounded-full bg-indigo-600 text-white font-bold text-xs flex items-center justify-center">
                          {activeArticle.meta.author
                            .split(' ')
                            .map((n) => n[0])
                            .join('')}
                        </div>
                        <div>
                          <p className="text-sm font-bold text-slate-900 dark:text-white">{activeArticle.meta.author}</p>
                          <p className="text-xs text-slate-500">Technical Writer &bull; Free Hosting Hub</p>
                        </div>
                      </div>

                      <div className="space-y-4">
                        <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Step-by-Step Guide
                        </h3>
                        <ol className="space-y-3.5">
                          {activeArticle.steps.map((step, idx) => (
                            <li
                              key={step}
                              className="flex items-start gap-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 p-4"
                            >
                              <span className="w-7 h-7 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                                {idx + 1}
                              </span>
                              <p className="text-sm sm:text-base text-slate-700 dark:text-slate-200 leading-relaxed">
                                {step}
                              </p>
                            </li>
                          ))}
                        </ol>
                      </div>

                      <div className="pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          Need personal help implementing this guide?
                        </span>
                        <Link
                          href="/contact/"
                          className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                        >
                          Contact Support Team
                          <ArrowRight className="w-4 h-4" />
                        </Link>
                      </div>
                    </div>
                  </article>
                </div>
              ) : (
                /* Blog Feed View */
                <div className="space-y-8">
                  {(activeCategory !== 'All' || search.trim() !== '') && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/70 px-4 py-3 text-xs sm:text-sm">
                      <span className="text-slate-700 dark:text-slate-200 font-medium">
                        Showing <strong>{filtered.length}</strong> {filtered.length === 1 ? 'article' : 'articles'}
                        {activeCategory !== 'All' && (
                          <>
                            {' '}
                            in <strong className="text-indigo-600 dark:text-indigo-400">{activeCategory}</strong>
                          </>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveCategory('All');
                          setSearch('');
                        }}
                        className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        Reset Filters
                      </button>
                    </div>
                  )}

                  {filtered.length === 0 ? (
                    <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center space-y-3">
                      <p className="text-base font-bold text-slate-900 dark:text-white">No blog posts matched your search.</p>
                      <p className="text-sm text-slate-500">Try a different keyword or select another category from the sidebar.</p>
                    </div>
                  ) : (
                    <>
                      {/* Featured Lead Blog Card */}
                      {featuredPost && (
                        <article className="group rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm hover:shadow-xl hover:border-indigo-500/40 transition-all">
                          <div className={`bg-gradient-to-r ${featuredPost.meta.gradient} p-6 sm:p-8 text-white`}>
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 backdrop-blur-sm text-xs font-bold">
                                <Sparkles className="w-3.5 h-3.5" />
                                Featured &bull; {featuredPost.category}
                              </span>
                              <span className="text-xs font-medium text-white/90 inline-flex items-center gap-1">
                                <Eye className="w-3.5 h-3.5" />
                                {featuredPost.meta.views.toLocaleString()} reads
                              </span>
                            </div>
                            <h2 className="text-2xl sm:text-3xl font-extrabold leading-snug">
                              <button
                                type="button"
                                onClick={() => openArticle(featuredPost.slug)}
                                className="text-left hover:underline focus:outline-none"
                              >
                                {featuredPost.title}
                              </button>
                            </h2>
                          </div>

                          <div className="p-6 sm:p-7 space-y-5">
                            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                              {featuredPost.summary}
                            </p>

                            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
                              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                                <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                                  <User className="w-3.5 h-3.5 text-indigo-500" />
                                  {featuredPost.meta.author}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Calendar className="w-3.5 h-3.5" />
                                  {featuredPost.meta.publishedAt}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="w-3.5 h-3.5" />
                                  {featuredPost.readTime}
                                </span>
                              </div>

                              <button
                                type="button"
                                onClick={() => openArticle(featuredPost.slug)}
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs sm:text-sm font-semibold transition"
                              >
                                Read Article
                                <ArrowRight className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        </article>
                      )}

                      {/* Remaining Blog Cards Grid */}
                      {gridPosts.length > 0 && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                          {gridPosts.map((post) => (
                            <article
                              key={post.slug}
                              className="group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 overflow-hidden shadow-sm hover:shadow-xl hover:-translate-y-0.5 hover:border-indigo-500/40 transition-all flex flex-col justify-between"
                            >
                              <div>
                                <div className={`h-2.5 bg-gradient-to-r ${post.meta.gradient}`} />
                                <div className="p-5 sm:p-6 space-y-3">
                                  <div className="flex items-center justify-between gap-2 text-[11px]">
                                    <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 font-bold">
                                      {post.category}
                                    </span>
                                    <span className="text-slate-400 inline-flex items-center gap-1">
                                      <Clock className="w-3 h-3" />
                                      {post.readTime}
                                    </span>
                                  </div>

                                  <h3 className="text-lg font-extrabold text-slate-900 dark:text-white leading-snug group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition">
                                    <button
                                      type="button"
                                      onClick={() => openArticle(post.slug)}
                                      className="text-left focus:outline-none"
                                    >
                                      {post.title}
                                    </button>
                                  </h3>

                                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3">
                                    {post.summary}
                                  </p>
                                </div>
                              </div>

                              <div className="px-5 sm:px-6 pb-5 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-xs">
                                <span className="text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                                  <Calendar className="w-3.5 h-3.5" />
                                  {post.meta.publishedAt}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => openArticle(post.slug)}
                                  className="inline-flex items-center gap-1 font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                                >
                                  Read More
                                  <ArrowRight className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </article>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* RIGHT SIDEBAR: CATEGORIES, RECENT BLOGS, POPULAR BLOGS */}
            <aside className="lg:col-span-4 lg:sticky lg:top-24 space-y-6">
              {/* 1. Categories Widget */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-sm space-y-4">
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-900 dark:text-white flex items-center gap-2">
                  <FolderOpen className="w-4 h-4 text-indigo-500" />
                  Categories
                </h2>
                <div className="space-y-1.5">
                  {categoryCounts.map(([cat, count]) => {
                    const active = activeCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => handleCategorySelect(cat)}
                        className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition ${
                          active
                            ? 'bg-indigo-600 text-white shadow-sm'
                            : 'bg-slate-50 dark:bg-slate-950/70 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <Tag className={`w-3.5 h-3.5 ${active ? 'text-indigo-200' : 'text-slate-400'}`} />
                          {cat}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            active
                              ? 'bg-white/20 text-white'
                              : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Recent Blogs Widget */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-sm space-y-4">
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-900 dark:text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-cyan-500" />
                  Recent Blogs
                </h2>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {recentBlogs.map((post) => (
                    <button
                      key={post.slug}
                      type="button"
                      onClick={() => openArticle(post.slug)}
                      className="w-full text-left py-3 first:pt-0 last:pb-0 group space-y-1"
                    >
                      <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition line-clamp-2">
                        {post.title}
                      </p>
                      <div className="flex items-center gap-2.5 text-[11px] text-slate-500">
                        <span>{post.meta.publishedAt}</span>
                        <span>&bull;</span>
                        <span>{post.readTime}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* 3. Popular Blogs Widget */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-sm space-y-4">
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-900 dark:text-white flex items-center gap-2">
                  <Flame className="w-4 h-4 text-amber-500" />
                  Popular Blogs
                </h2>
                <div className="space-y-3">
                  {popularBlogs.map((post, idx) => (
                    <button
                      key={post.slug}
                      type="button"
                      onClick={() => openArticle(post.slug)}
                      className="w-full text-left flex items-start gap-3 p-2.5 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/60 transition group"
                    >
                      <span className="w-7 h-7 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 font-extrabold text-xs flex items-center justify-center shrink-0 mt-0.5">
                        0{idx + 1}
                      </span>
                      <div className="min-w-0 space-y-1">
                        <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition line-clamp-2">
                          {post.title}
                        </p>
                        <p className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                          <Eye className="w-3 h-3 text-emerald-500" />
                          {post.meta.views.toLocaleString()} reads
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </aside>
          </div>
        </div>
      </section>
    </>
  );
}
