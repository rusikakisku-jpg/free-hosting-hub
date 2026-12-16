'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Circle, ExternalLink, Loader2, Save, Search, XCircle } from 'lucide-react';

/**
 * Blogs CMS add-on: SEO fields per post (meta title, description, keywords, cover image, noindex),
 * AdSense settings (publisher ID, code on/off) and an AdSense readiness checklist.
 * Saved through /api/admin/blog-seo and /api/admin/adsense (setup host, admin session).
 */

interface SeoFields {
  metaTitle: string;
  metaDescription: string;
  keywords: string;
  coverImage: string;
  coverAlt: string;
  noindex: boolean;
}

interface SeoPost {
  id: string;
  slug: string;
  title: string;
  status: string;
  category: string;
  summary: string;
  words: number;
  headings: number;
  images: number;
  url: string;
  views?: number;
  seo: SeoFields;
}

interface SeoData {
  posts: SeoPost[];
  adsense: { publisherId: string; enabled: boolean };
  site: string;
}

const MIN_WORDS = 800;
const RECOMMENDED_POSTS = 20;

function Check({ ok, label, hint }: { ok: boolean; label: string; hint?: string }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      {ok ? <CheckCircle2 className="w-4 h-4 text-emerald-500 mt-0.5 shrink-0" /> : <Circle className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />}
      <span>
        <span className={ok ? '' : 'font-semibold'}>{label}</span>
        {hint && <span className="block text-xs text-slate-500">{hint}</span>}
      </span>
    </li>
  );
}

function lengthTone(len: number, min: number, max: number) {
  if (len === 0) return 'text-slate-400';
  return len >= min && len <= max ? 'text-emerald-600' : 'text-amber-600';
}

function SeoEditor({ post, site, onSaved }: { post: SeoPost; site: string; onSaved: () => void }) {
  const [form, setForm] = useState<SeoFields>(post.seo);
  const [imgBroken, setImgBroken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setForm(post.seo);
    setImgBroken(false);
  }, [post]);

  const title = form.metaTitle || `${post.title} | Free Hosting Hub`;
  const description = form.metaDescription || post.summary;

  const save = async () => {
    setBusy(true);
    setMsg(null);
    const res = await fetch('/api/admin/blog-seo', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ postId: post.id, ...form }),
    }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    setBusy(false);
    if (data?.ok) {
      setMsg({ ok: true, text: 'SEO details saved. They show on the live post within a minute.' });
      onSaved();
    } else setMsg({ ok: false, text: data?.error || 'Could not save.' });
  };

  const input = 'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm';
  return (
    <div className="space-y-4">
      <div className="grid md:grid-cols-2 gap-4">
        <label className="block md:col-span-2">
          <span className="flex justify-between text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            Meta title (Google title)
            <span className={lengthTone(form.metaTitle.length, 30, 60)}>{form.metaTitle.length}/60</span>
          </span>
          <input className={input} value={form.metaTitle} maxLength={120} placeholder={`${post.title} | Free Hosting Hub`} onChange={(e) => setForm({ ...form, metaTitle: e.target.value })} />
        </label>
        <label className="block md:col-span-2">
          <span className="flex justify-between text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            Meta description
            <span className={lengthTone(form.metaDescription.length, 120, 160)}>{form.metaDescription.length}/160</span>
          </span>
          <textarea
            className={`${input} min-h-[72px]`}
            value={form.metaDescription}
            maxLength={320}
            placeholder={post.summary || 'One or two sentences that make people want to click.'}
            onChange={(e) => setForm({ ...form, metaDescription: e.target.value })}
          />
        </label>
        <label className="block md:col-span-2">
          <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Keywords (comma separated)</span>
          <input className={input} value={form.keywords} placeholder="free wordpress hosting, host website free" onChange={(e) => setForm({ ...form, keywords: e.target.value })} />
        </label>
        <label className="block">
          <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Cover image link (https:// or /blog-images/…, 1200×630)</span>
          <input
            className={input}
            value={form.coverImage}
            placeholder="/blog-images/…-cover.webp"
            onChange={(e) => {
              setImgBroken(false);
              setForm({ ...form, coverImage: e.target.value });
            }}
          />
        </label>
        <label className="block">
          <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Cover image description (alt text)</span>
          <input className={input} value={form.coverAlt} maxLength={200} onChange={(e) => setForm({ ...form, coverAlt: e.target.value })} />
        </label>
        {form.coverImage.trim() && (
          <div className="md:col-span-2 rounded-xl border border-slate-200 dark:border-slate-700 p-3 bg-slate-50 dark:bg-slate-950/60">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">Cover image preview</p>
            {imgBroken ? (
              <p className="text-xs text-rose-600">Image failed to load from {form.coverImage}</p>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={form.coverImage.trim()}
                alt={form.coverAlt || post.title}
                onError={() => setImgBroken(true)}
                className="w-full max-w-md aspect-[1200/630] object-cover rounded-lg border border-slate-200 dark:border-slate-700"
              />
            )}
          </div>
        )}
        <label className="flex items-center gap-2 text-sm md:col-span-2">
          <input type="checkbox" checked={form.noindex} onChange={(e) => setForm({ ...form, noindex: e.target.checked })} />
          Hide this post from Google (noindex) — use only for thin or temporary posts
        </label>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-4 bg-white dark:bg-slate-950">
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1">
          <Search className="w-3 h-3" /> Google preview
        </p>
        <p className="text-xs text-emerald-700 dark:text-emerald-400 break-all">{`${site}/blogs/${post.slug}/`}</p>
        <p className="text-lg text-blue-700 dark:text-blue-400 leading-snug">{title.length > 62 ? `${title.slice(0, 60)}…` : title}</p>
        <p className="text-sm text-slate-600 dark:text-slate-400">{description.length > 162 ? `${description.slice(0, 160)}…` : description || 'Add a meta description.'}</p>
      </div>

      <ul className="grid sm:grid-cols-2 gap-2">
        <Check ok={post.words >= MIN_WORDS} label={`Article length: ${post.words} words`} hint={`AdSense likes in-depth posts: aim for ${MIN_WORDS}+ words of your own writing.`} />
        <Check ok={post.headings >= 2} label={`${post.headings} section headings (H2)`} hint="Use at least 2 Heading 2 sections; they also build the table of contents." />
        <Check ok={form.metaTitle.length >= 30 && form.metaTitle.length <= 60} label="Meta title 30–60 characters" />
        <Check ok={form.metaDescription.length >= 120 && form.metaDescription.length <= 160} label="Meta description 120–160 characters" />
        <Check ok={form.keywords.trim().length > 0} label="Keywords added" />
        <Check ok={Boolean(form.coverImage)} label="Cover image" hint="Shown on the post, in shares and in Google Discover." />
      </ul>

      {msg && (
        <p className={`text-sm flex items-center gap-1.5 ${msg.ok ? 'text-emerald-600' : 'text-rose-600'}`}>
          {msg.ok ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />} {msg.text}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-60"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save SEO
        </button>
        {post.status === 'published' && (
          <a href={post.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold">
            View live post <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}
      </div>
    </div>
  );
}

export default function AdminBlogSeoPanel({ editingPostId }: { editingPostId: string | null }) {
  const [data, setData] = useState<SeoData | null>(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState('');
  const [pub, setPub] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [adMsg, setAdMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [adBusy, setAdBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/blog-seo', { credentials: 'include', cache: 'no-store' }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as (SeoData & { ok?: boolean; error?: string }) | null;
    if (json?.ok) {
      setData(json);
      setPub(json.adsense.publisherId);
      setEnabled(json.adsense.enabled);
      setError('');
    } else setError(json?.error || 'Could not load blog SEO data.');
  }, []);

  useEffect(() => {
    void load();
  }, [load, editingPostId]);

  const published = useMemo(() => (data?.posts || []).filter((p) => p.status === 'published'), [data]);
  const longPosts = published.filter((p) => p.words >= MIN_WORDS).length;

  const saveAdsense = async () => {
    setAdBusy(true);
    setAdMsg(null);
    const res = await fetch('/api/admin/adsense', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ publisherId: pub, enabled }),
    }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    setAdBusy(false);
    if (json?.ok) {
      setAdMsg({ ok: true, text: 'Saved. ads.txt and the AdSense code update within a minute.' });
      void load();
    } else setAdMsg({ ok: false, text: json?.error || 'Could not save.' });
  };

  const card = 'rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 shadow-sm';

  if (error) return <div className={`${card} text-sm text-rose-600`}>{error}</div>;
  if (!data) return null;

  // While editing a post: SEO card for that post only.
  if (editingPostId) {
    const post = data.posts.find((p) => p.id === editingPostId);
    return (
      <section className={card} aria-label="SEO and Google settings">
        <h2 className="text-sm font-extrabold mb-1">SEO &amp; Google settings</h2>
        {post ? (
          <>
            <p className="text-xs text-slate-500 mb-4">Saved separately from the article. Save the article first after big changes so the checks below are up to date.</p>
            <SeoEditor post={post} site={data.site} onSaved={() => void load()} />
          </>
        ) : (
          <p className="text-sm text-slate-500">Click “Publish &amp; Save” first; then you can add the meta title, description, keywords and cover image here.</p>
        )}
      </section>
    );
  }

  return (
    <div className="space-y-5">
      <section className={card} aria-label="AdSense">
        <h2 className="text-sm font-extrabold">Google AdSense</h2>
        <p className="text-xs text-slate-500 mb-4">
          Publisher ID is in AdSense → Account → Settings → Account information. The code is added to public pages and the blog only (never login,
          dashboard or admin pages), and ads.txt is created automatically.
        </p>
        <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
          <input
            value={pub}
            onChange={(e) => setPub(e.target.value.trim())}
            placeholder="pub-1234567890123456"
            aria-label="AdSense publisher ID"
            className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Add AdSense code to the site
          </label>
          <button
            type="button"
            onClick={() => void saveAdsense()}
            disabled={adBusy}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-60"
          >
            {adBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save
          </button>
        </div>
        {adMsg && <p className={`text-sm mt-2 ${adMsg.ok ? 'text-emerald-600' : 'text-rose-600'}`}>{adMsg.text}</p>}
        <div className="flex flex-wrap gap-3 mt-3 text-xs">
          <a className="text-indigo-600 hover:underline" href={`${data.site}/ads.txt`} target="_blank" rel="noopener noreferrer">ads.txt</a>
          <a className="text-indigo-600 hover:underline" href={`${data.site}/sitemap.xml`} target="_blank" rel="noopener noreferrer">sitemap.xml</a>
          <a className="text-indigo-600 hover:underline" href={`${data.site}/blogs/`} target="_blank" rel="noopener noreferrer">Live blog</a>
          <a className="text-indigo-600 hover:underline" href={`${data.site}/blogs/rss.xml`} target="_blank" rel="noopener noreferrer">RSS</a>
        </div>
      </section>

      <section className={card} aria-label="AdSense readiness">
        <h2 className="text-sm font-extrabold mb-3">AdSense approval checklist</h2>
        <ul className="grid sm:grid-cols-2 gap-2">
          <Check ok={published.length >= RECOMMENDED_POSTS} label={`${published.length} published posts`} hint={`Aim for ${RECOMMENDED_POSTS}+ original posts before applying.`} />
          <Check ok={longPosts >= RECOMMENDED_POSTS} label={`${longPosts} posts with ${MIN_WORDS}+ words`} hint="Short or copied posts are the most common reason for rejection." />
          <Check ok={published.every((p) => p.seo.metaDescription)} label="Every post has a meta description" />
          <Check ok={Boolean(data.adsense.publisherId)} label="Publisher ID saved (ads.txt live)" />
          <Check ok label="About, Contact, Privacy Policy and Terms pages linked on every blog page" />
          <Check ok label="Sitemap with all posts, mobile-friendly pages, HTTPS" hint="Submit sitemap.xml in Google Search Console." />
        </ul>
      </section>

      <section className={card} aria-label="Posts SEO">
        <h2 className="text-sm font-extrabold mb-3">Posts SEO</h2>
        {data.posts.length === 0 ? (
          <p className="text-sm text-slate-500">
            No posts saved to the database yet. Open a post in the editor above and click “Publish &amp; Save” — the live blog then shows your posts.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.posts.map((p) => {
              const seoDone = Boolean(p.seo.metaTitle && p.seo.metaDescription && p.seo.keywords);
              return (
                <li key={p.id} className="py-3">
                  <div className="flex flex-col md:flex-row md:items-center gap-2">
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-sm break-words">{p.title}</p>
                      <p className="text-xs text-slate-500">
                        {p.status === 'published' ? 'Published' : 'Draft'} · {p.category} · {p.words} words · {(p.views || 0).toLocaleString()} views
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 items-center">
                      <span className={`text-[11px] font-bold px-2 py-1 rounded-full ${p.words >= MIN_WORDS ? 'bg-emerald-500/15 text-emerald-600' : 'bg-amber-500/15 text-amber-600'}`}>
                        {p.words >= MIN_WORDS ? 'Good length' : 'Too short'}
                      </span>
                      <span className={`text-[11px] font-bold px-2 py-1 rounded-full ${seoDone ? 'bg-emerald-500/15 text-emerald-600' : 'bg-slate-500/15 text-slate-500'}`}>
                        {seoDone ? 'SEO done' : 'SEO missing'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setOpenId(openId === p.id ? '' : p.id)}
                        className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                      >
                        {openId === p.id ? 'Close' : 'Edit SEO'}
                      </button>
                      {p.status === 'published' && (
                        <a href={p.url} target="_blank" rel="noopener noreferrer" aria-label={`View ${p.title}`} className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700">
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  </div>
                  {openId === p.id && (
                    <div className="mt-4">
                      <SeoEditor post={p} site={data.site} onSaved={() => void load()} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
