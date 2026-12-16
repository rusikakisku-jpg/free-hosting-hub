'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calendar,
  Check,
  Clock,
  Eye,
  Flame,
  FolderOpen,
  Link2,
  Search,
  Sparkles,
  Tag,
  User,
} from 'lucide-react';
import { ManagedBlogPost, sanitizeBlogHtml, useSiteStore } from '@/lib/siteStore';

// Display options. Reading time, read counts and category post counts are not shown on the blog
// (read counts are still stored: real views are counted by /api/blog/view and shown to the admin).
// The "Back to All Blog Posts" button is switched off; the header and breadcrumbs lead back to the list.
const SHOW_READ_TIME = false;
const SHOW_READ_COUNTS = false;
const SHOW_CATEGORY_COUNTS = false;
const SHOW_BACK_BUTTON = false;
const SHOW_COPY_LINK = false;

// Post colours are Tailwind names (e.g. "from-cyan-600 via-sky-600 to-indigo-600") that may not exist in the built CSS
// (they are stored as data), so thumbnails and headers paint them with an inline gradient instead.
const BLOG_COLORS: Record<string, string> = {
  'indigo-500': '#6366f1', 'indigo-600': '#4f46e5', 'indigo-700': '#4338ca', 'indigo-800': '#3730a3', 'indigo-900': '#312e81',
  'blue-500': '#3b82f6', 'blue-600': '#2563eb', 'blue-700': '#1d4ed8', 'blue-800': '#1e40af', 'cyan-400': '#22d3ee', 'cyan-500': '#06b6d4',
  'cyan-600': '#0891b2', 'cyan-700': '#0e7490', 'sky-500': '#0ea5e9', 'sky-600': '#0284c7', 'teal-500': '#14b8a6', 'teal-600': '#0d9488',
  'emerald-500': '#10b981', 'emerald-600': '#059669', 'green-500': '#22c55e', 'green-600': '#16a34a', 'lime-500': '#84cc16',
  'yellow-500': '#eab308', 'amber-500': '#f59e0b', 'amber-600': '#d97706', 'orange-500': '#f97316', 'orange-600': '#ea580c',
  'red-500': '#ef4444', 'red-600': '#dc2626', 'rose-500': '#f43f5e', 'rose-600': '#e11d48', 'pink-500': '#ec4899', 'pink-600': '#db2777',
  'fuchsia-500': '#d946ef', 'fuchsia-600': '#c026d3', 'purple-500': '#a855f7', 'purple-600': '#9333ea', 'violet-500': '#8b5cf6',
  'violet-600': '#7c3aed', 'slate-700': '#334155', 'slate-800': '#1e293b', 'slate-900': '#0f172a',
};

function blogGradientStyle(gradient: string, direction = '135deg'): React.CSSProperties {
  const tokens = String(gradient || '').split(/\s+/);
  const pick = (prefix: string) => {
    const t = tokens.find((x) => x.startsWith(prefix));
    return t ? BLOG_COLORS[t.slice(prefix.length)] : undefined;
  };
  const from = pick('from-') || '#4f46e5';
  const via = pick('via-') || '#2563eb';
  const to = pick('to-') || '#06b6d4';
  return { backgroundImage: `linear-gradient(${direction}, ${from}, ${via}, ${to})` };
}

export default function BlogsPage() {
  const { store } = useSiteStore();
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState('All');
  const [readingSlug, setReadingSlug] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const slug = params.get('post');
      if (slug) setReadingSlug(slug);
    } catch {
      // Ignore
    }
  }, []);

  const publishedPosts = useMemo(
    () => store.blogs.filter((post) => post.status === 'published'),
    [store.blogs]
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { All: publishedPosts.length };
    for (const a of publishedPosts) {
      counts[a.category] = (counts[a.category] || 0) + 1;
    }
    return Object.entries(counts);
  }, [publishedPosts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return publishedPosts.filter((article) => {
      const catMatch = activeCategory === 'All' || article.category === activeCategory;
      const textMatch =
        !q ||
        article.title.toLowerCase().includes(q) ||
        article.summary.toLowerCase().includes(q) ||
        article.category.toLowerCase().includes(q);
      return catMatch && textMatch;
    });
  }, [publishedPosts, search, activeCategory]);

  const recentBlogs = useMemo(() => publishedPosts.slice(0, 4), [publishedPosts]);

  const popularBlogs = useMemo(
    () => [...publishedPosts].sort((a, b) => b.views - a.views).slice(0, 4),
    [publishedPosts]
  );

  const activeArticle: ManagedBlogPost | undefined = useMemo(
    () => publishedPosts.find((a) => a.slug === readingSlug),
    [publishedPosts, readingSlug]
  );

  // Count a real read for the opened post (stored in the backend, shown to the admin only).
  const activeSlug = activeArticle?.slug;
  useEffect(() => {
    if (!activeSlug) return;
    try {
      navigator.sendBeacon('/api/blog/view', JSON.stringify({ slug: activeSlug }));
    } catch {
      // Counting is optional
    }
  }, [activeSlug]);

  const openArticle = (slug: string) => {
    setReadingSlug(slug);
    if (typeof window !== 'undefined') {
      const nextUrl = `/blogs/?post=${encodeURIComponent(slug)}`;
      window.history.replaceState(null, '', nextUrl);
      window.scrollTo({ top: 180, behavior: 'smooth' });
    }
  };

  const closeArticle = () => {
    setReadingSlug(null);
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', '/blogs/');
    }
  };

  const copyArticleUrl = (slug: string) => {
    const url =
      typeof window !== 'undefined' ? `${window.location.origin}/blogs/?post=${encodeURIComponent(slug)}` : `/blogs/?post=${slug}`;
    navigator.clipboard?.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  const handleCategorySelect = (cat: string) => {
    setActiveCategory(cat);
    closeArticle();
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
            {store.settings.brandName} <span className="text-gradient">Blogs</span>
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 max-w-2xl mx-auto">
            In-depth articles, practical walkthroughs, and cloud tips for WordPress, DNS, PHP 8.4, MySQL, and HTTPS.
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
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    {SHOW_BACK_BUTTON && (
                    <button
                      type="button"
                      onClick={closeArticle}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:border-indigo-500/50 transition"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      Back to All Blog Posts
                    </button>
                    )}

                    {SHOW_COPY_LINK && (
                    <button
                      type="button"
                      onClick={() => copyArticleUrl(activeArticle.slug)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-indigo-500/50 transition"
                    >
                      {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Link2 className="w-3.5 h-3.5 text-indigo-500" />}
                      {copiedLink ? 'Link Copied' : 'Copy Post Link'}
                    </button>
                    )}
                  </div>

                  <article className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
                    <div className={`bg-gradient-to-r ${activeArticle.gradient} p-6 sm:p-10 text-white space-y-4`} style={blogGradientStyle(activeArticle.gradient, 'to right')}>
                      <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-white/90">
                        <span className="px-3 py-1 rounded-full bg-white/20 backdrop-blur-sm">
                          {activeArticle.category}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5" />
                          {activeArticle.publishedAt}
                        </span>
                        {SHOW_READ_TIME && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          {activeArticle.readTime}
                        </span>
                        )}
                        {SHOW_READ_COUNTS && (
                        <span className="inline-flex items-center gap-1">
                          <Eye className="w-3.5 h-3.5" />
                          {activeArticle.views.toLocaleString()} reads
                        </span>
                        )}
                      </div>
                      <h2 className="text-2xl sm:text-3xl font-extrabold leading-tight">{activeArticle.title}</h2>
                      <p className="text-sm sm:text-base text-white/90 leading-relaxed max-w-2xl">
                        {activeArticle.summary}
                      </p>
                    </div>
                    {activeArticle.coverImage && (
                      <div className="px-6 sm:px-8 pt-6">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={activeArticle.coverImage}
                          alt={activeArticle.coverAlt || activeArticle.title}
                          className="w-full aspect-[1200/630] object-cover rounded-2xl border border-slate-200 dark:border-slate-800"
                        />
                      </div>
                    )}

                    <div className="p-6 sm:p-8 space-y-6">
                      <div className="flex items-center gap-3 pb-5 border-b border-slate-100 dark:border-slate-800">
                        <div className="w-9 h-9 rounded-full bg-indigo-600 text-white font-bold text-xs flex items-center justify-center">
                          {activeArticle.author
                            .split(' ')
                            .map((n) => n[0])
                            .join('')}
                        </div>
                        <div>
                          <p className="text-sm font-bold text-slate-900 dark:text-white">{activeArticle.author}</p>
                          <p className="text-xs text-slate-500">Technical Writer &bull; {store.settings.brandName}</p>
                        </div>
                      </div>

                      {activeArticle.contentHtml ? (
                        <div
                          className="space-y-4 text-sm sm:text-base text-slate-700 dark:text-slate-200 leading-relaxed [&_h2]:text-xl [&_h2]:font-extrabold [&_h2]:text-slate-900 dark:[&_h2]:text-white [&_h2]:pt-2 [&_h3]:text-base [&_h3]:font-bold [&_h3]:text-slate-900 dark:[&_h3]:text-white [&_h3]:pt-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-2 [&_a]:text-indigo-600 dark:[&_a]:text-indigo-400 [&_a]:underline [&_pre]:rounded-xl [&_pre]:bg-slate-950 [&_pre]:text-slate-100 [&_pre]:p-4 [&_pre]:overflow-x-auto [&_code]:font-mono [&_code]:text-xs [&_blockquote]:border-l-4 [&_blockquote]:border-indigo-500 [&_blockquote]:pl-4 [&_blockquote]:italic"
                          dangerouslySetInnerHTML={{ __html: sanitizeBlogHtml(activeArticle.contentHtml) }}
                        />
                      ) : activeArticle.steps ? (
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
                      ) : null}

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

                  {publishedPosts.length === 0 ? (
                    <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center space-y-3">
                      <BookOpen className="w-10 h-10 mx-auto text-indigo-500" />
                      <p className="text-lg font-extrabold text-slate-900 dark:text-white">New guides are on the way</p>
                      <p className="text-sm text-slate-500 max-w-md mx-auto">
                        We are writing step-by-step guides on free hosting, WordPress, domains and SSL. Check back soon.
                      </p>
                      <Link href="/free-hosting/" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold">
                        Start your free website <ArrowRight className="w-4 h-4" />
                      </Link>
                    </div>
                  ) : filtered.length === 0 ? (
                    <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center space-y-3">
                      <p className="text-base font-bold text-slate-900 dark:text-white">No blog posts matched your search.</p>
                      <p className="text-sm text-slate-500">Try a different keyword or select another category from the sidebar.</p>
                    </div>
                  ) : (
                    <>
                      {featuredPost && (
                        <article className="group rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm hover:shadow-xl hover:border-indigo-500/40 transition-all">
                          {featuredPost.coverImage ? (
                            <button
                              type="button"
                              onClick={() => openArticle(featuredPost.slug)}
                              aria-label={featuredPost.title}
                              className="relative block w-full aspect-[1200/630] overflow-hidden bg-slate-900 text-left"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={featuredPost.coverImage}
                                alt={featuredPost.coverAlt || featuredPost.title}
                                className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                              />
                              <span className="absolute left-5 top-5 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-950/75 backdrop-blur-sm text-white text-xs font-bold">
                                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                                Featured &bull; {featuredPost.category}
                              </span>
                            </button>
                          ) : (
                            <div className={`bg-gradient-to-r ${featuredPost.gradient} p-6 sm:p-8 text-white`} style={blogGradientStyle(featuredPost.gradient, 'to right')}>
                              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 backdrop-blur-sm text-xs font-bold">
                                  <Sparkles className="w-3.5 h-3.5" />
                                  Featured &bull; {featuredPost.category}
                                </span>
                                {SHOW_READ_COUNTS && (
                                <span className="text-xs font-medium text-white/90 inline-flex items-center gap-1">
                                  <Eye className="w-3.5 h-3.5" />
                                  {featuredPost.views.toLocaleString()} reads
                                </span>
                                )}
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
                          )}

                          <div className="p-6 sm:p-7 space-y-5">
                            {featuredPost.coverImage && (
                              <h2 className="text-2xl sm:text-3xl font-extrabold leading-snug text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition">
                                <button
                                  type="button"
                                  onClick={() => openArticle(featuredPost.slug)}
                                  className="text-left focus:outline-none"
                                >
                                  {featuredPost.title}
                                </button>
                              </h2>
                            )}
                            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                              {featuredPost.summary}
                            </p>

                            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
                              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                                <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                                  <User className="w-3.5 h-3.5 text-indigo-500" />
                                  {featuredPost.author}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Calendar className="w-3.5 h-3.5" />
                                  {featuredPost.publishedAt}
                                </span>
                                {SHOW_READ_TIME && (
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="w-3.5 h-3.5" />
                                  {featuredPost.readTime}
                                </span>
                                )}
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

                      {gridPosts.length > 0 && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                          {gridPosts.map((post) => (
                            <article
                              key={post.slug}
                              className="group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 overflow-hidden shadow-sm hover:shadow-xl hover:-translate-y-0.5 hover:border-indigo-500/40 transition-all flex flex-col justify-between"
                            >
                              <div>
                                {/* Thumbnail */}
                                <button
                                  type="button"
                                  onClick={() => openArticle(post.slug)}
                                  aria-label={post.title}
                                  tabIndex={-1}
                                  className="relative block w-full aspect-[1200/630] overflow-hidden text-left text-white bg-slate-900"
                                  style={post.coverImage ? undefined : blogGradientStyle(post.gradient)}
                                >
                                  {post.coverImage ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                      src={post.coverImage}
                                      alt={post.coverAlt || post.title}
                                      loading="lazy"
                                      className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                                    />
                                  ) : (
                                    <>
                                      <span className="absolute -right-10 -top-10 w-40 h-40 rounded-full bg-white/10" aria-hidden="true" />
                                      <span className="absolute left-5 bottom-4 right-5">
                                        <span className="block text-xl sm:text-2xl font-extrabold leading-tight drop-shadow-sm">{post.category}</span>
                                        <span className="block mt-1 text-[10px] font-bold uppercase tracking-widest text-white/80">
                                          {store.settings.brandName} Guide
                                        </span>
                                      </span>
                                    </>
                                  )}
                                </button>
                                <div className="p-5 sm:p-6 space-y-3">
                                  <div className="flex items-center justify-between gap-2 text-[11px]">
                                    <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 font-bold">
                                      {post.category}
                                    </span>
                                    {SHOW_READ_TIME && (
                                    <span className="text-slate-400 inline-flex items-center gap-1">
                                      <Clock className="w-3 h-3" />
                                      {post.readTime}
                                    </span>
                                    )}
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
                                  {post.publishedAt}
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
                        {SHOW_CATEGORY_COUNTS && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            active
                              ? 'bg-white/20 text-white'
                              : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          {count}
                        </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {recentBlogs.length > 0 && (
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
                      className="w-full text-left py-3 first:pt-0 last:pb-0 group flex items-start gap-3"
                    >
                      <span
                        aria-hidden="true"
                        className="w-14 h-14 shrink-0 rounded-xl text-white text-[10px] font-extrabold leading-tight flex items-end p-1.5 overflow-hidden relative"
                        style={post.coverImage ? undefined : blogGradientStyle(post.gradient)}
                      >
                        {post.coverImage ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={post.coverImage} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />
                        ) : (
                          post.category
                        )}
                      </span>
                      <span className="min-w-0 space-y-1">
                      <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition line-clamp-2">
                        {post.title}
                      </p>
                      <div className="flex items-center gap-2.5 text-[11px] text-slate-500">
                        <span>{post.publishedAt}</span>
                        {SHOW_READ_TIME && (
                          <>
                        <span>&bull;</span>
                        <span>{post.readTime}</span>
                          </>
                        )}
                      </div>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              )}

              {popularBlogs.length > 0 && (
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
                      <span
                        aria-hidden="true"
                        className="relative w-14 h-14 rounded-xl text-white font-extrabold text-base flex items-center justify-center shrink-0"
                        style={blogGradientStyle(post.gradient)}
                      >
                        0{idx + 1}
                      </span>
                      <div className="min-w-0 space-y-1">
                        <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition line-clamp-2">
                          {post.title}
                        </p>
                        {SHOW_READ_COUNTS && (
                        <p className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                          <Eye className="w-3 h-3 text-emerald-500" />
                          {post.views.toLocaleString()} reads
                        </p>
                        )}
                        <p className="text-[11px] text-slate-500">{post.category}</p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
              )}
            </aside>
          </div>
        </div>
      </section>
    </>
  );
}
