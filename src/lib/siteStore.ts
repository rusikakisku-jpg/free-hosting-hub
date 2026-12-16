'use client';

import { useEffect, useState, useCallback } from 'react';
import { siteConfig } from '@/config/site';
import { hostingPlans, HostingPlan, kbArticles } from '@/data/hosting';

export interface SiteSettingsState {
  brandName: string;
  tagline: string;
  supportEmail: string;
  abuseEmail: string;
  billingEmail: string;
  googleClientId: string;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  allowRegistrations: boolean;
  requireEmailVerification: boolean;
  showAnnouncement: boolean;
  announcementText: string;
  // Hosting service infrastructure & MOFH/cPanel integration
  hostingBackend: 'MyOwnFreeHost (MOFH)' | 'cPanel / WHM' | 'DirectAdmin' | 'Custom API';
  mofhApiUsername: string;
  controlPanelHost: string;
  ftpHost: string;
  sharedServerIp: string;
  mysqlHostPrefix: string;
  nameserver1: string;
  nameserver2: string;
  defaultPhpVersion: '8.3' | '8.2' | '8.1' | '7.4';
  maxFreeAccountsPerUser: number;
  freeSubdomainList: string;
  // Free Tier fair-use quotas
  freeDiskQuota: string;
  freeBandwidthQuota: string;
  freeDailyHitsLimit: string;
  freeInodesLimit: string;
  freeMysqlDatabases: string;
  freeMaxFileSizeMb: number;
  // SSL, Cloudflare & Security
  autoSslProvider: "Let's Encrypt" | 'ZeroSSL' | 'Cloudflare Origin';
  cloudflareSslMode: 'Full (Strict)' | 'Full' | 'Flexible';
  forceHttpsDefault: boolean;
  cageFsIsolation: boolean;
  blockDisposableEmails: boolean;
  autoSuspendAbuse: boolean;
  enableTurnstileCaptcha: boolean;
  /** Public Cloudflare Turnstile site key. The secret key stays in Cloudflare as TURNSTILE_SECRET_KEY. */
  turnstileSiteKey: string;
  // Billing & SMTP
  billingCurrency: 'USD' | 'INR' | 'EUR';
  paymentGatewayMode: 'Stripe + Razorpay' | 'PayPal + Stripe' | 'WHMCS Checkout';
  smtpHost: string;
  smtpPort: number;
  smtpFromEmail: string;
  enableTransactionalEmails: boolean;
}

export interface ManagedPlan extends HostingPlan {
  diskQuota: string;
  bandwidthLabel: string;
  dailyHitsLimit: string;
  mysqlDatabases: string;
  autoSsl: boolean;
  softaculous: boolean;
}

export interface ManagedBlogPost {
  id: string;
  slug: string;
  category: string;
  title: string;
  readTime: string;
  author: string;
  publishedAt: string;
  status: 'published' | 'draft';
  views: number;
  gradient: string;
  summary: string;
  contentHtml: string;
  steps?: string[];
  coverImage?: string;
  coverAlt?: string;
}

export interface LiveSiteStore {
  settings: SiteSettingsState;
  plans: ManagedPlan[];
  blogs: ManagedBlogPost[];
}

const STORAGE_KEY = 'fhh_live_site_store_v1';

/**
 * Demo blog posts (short placeholder articles generated from kbArticles) are switched off: the blog only shows posts
 * written in the admin Blogs CMS. Saved copies of the untouched demo posts (browser cache) are filtered out too;
 * a demo post that the admin has edited counts as a real post and is kept.
 */
const INCLUDE_DEMO_BLOG_POSTS = false;

function demoBlogHtml(summary: string, steps: string[]): string {
  return `<p>${summary}</p><h3>Step-by-Step Guide</h3><ol>${steps.map((st) => `<li>${st}</li>`).join('')}</ol>`;
}

function isUntouchedDemoBlogPost(post: { slug?: unknown; title?: unknown; contentHtml?: unknown }): boolean {
  const demo = kbArticles.find((a) => a.slug === post.slug);
  return Boolean(demo && post.title === demo.title && post.contentHtml === demoBlogHtml(demo.summary, demo.steps));
}
const UPDATE_EVENT = 'fhh-store-updated';

const blogGradients = [
  'from-indigo-600 via-blue-600 to-cyan-500',
  'from-cyan-600 via-sky-600 to-indigo-600',
  'from-emerald-600 via-teal-600 to-cyan-500',
  'from-amber-500 via-orange-600 to-rose-600',
  'from-purple-600 via-indigo-600 to-blue-600',
  'from-blue-600 via-indigo-600 to-violet-600',
  'from-slate-700 via-indigo-800 to-cyan-700',
  'from-rose-600 via-pink-600 to-indigo-600',
];

const blogDates = [
  'Nov 28, 2026',
  'Nov 25, 2026',
  'Nov 22, 2026',
  'Nov 19, 2026',
  'Nov 15, 2026',
  'Nov 11, 2026',
  'Nov 07, 2026',
  'Nov 03, 2026',
];

const blogViews = [18420, 14210, 16890, 21340, 19650, 11280, 9840, 13490];
const blogAuthors = [
  'Aarav Patel',
  'Elena Rostova',
  'Marcus Vance',
  'Aarav Patel',
  'Sophia Chen',
  'Lucas Meyer',
  'Elena Rostova',
  'Marcus Vance',
];

export const defaultSiteStore: LiveSiteStore = {
  settings: {
    brandName: siteConfig.name,
    tagline: siteConfig.tagline,
    supportEmail: siteConfig.email.support,
    abuseEmail: siteConfig.email.abuse,
    billingEmail: siteConfig.email.billing,
    googleClientId: siteConfig.integrations.googleClientId || '',
    maintenanceMode: false,
    maintenanceMessage: 'Scheduled server optimization is in progress. All hosted websites remain online.',
    allowRegistrations: true,
    requireEmailVerification: true,
    showAnnouncement: false,
    announcementText: 'PHP 8.3 and LiteSpeed edge caching are now active across all cloud nodes.',
    hostingBackend: 'MyOwnFreeHost (MOFH)',
    mofhApiUsername: 'fhh_reseller_api',
    controlPanelHost: 'cpanel.freehostinghub.com',
    ftpHost: 'ftpupload.freehostinghub.com',
    sharedServerIp: '185.27.134.92',
    mysqlHostPrefix: 'sql108.freehostinghub.com',
    nameserver1: siteConfig.nameservers[0],
    nameserver2: siteConfig.nameservers[1],
    defaultPhpVersion: '8.3',
    maxFreeAccountsPerUser: 3,
    freeSubdomainList: siteConfig.freeSubdomains.join(', '),
    freeDiskQuota: '5 GB SSD',
    freeBandwidthQuota: 'Unlimited',
    freeDailyHitsLimit: '50,000 / day',
    freeInodesLimit: '30,019',
    freeMysqlDatabases: '400',
    freeMaxFileSizeMb: 10,
    autoSslProvider: "Let's Encrypt",
    cloudflareSslMode: 'Full (Strict)',
    forceHttpsDefault: true,
    cageFsIsolation: true,
    blockDisposableEmails: true,
    autoSuspendAbuse: true,
    enableTurnstileCaptcha: true,
    turnstileSiteKey: '',
    billingCurrency: 'USD',
    paymentGatewayMode: 'Stripe + Razorpay',
    smtpHost: 'smtp.resend.com',
    smtpPort: 587,
    smtpFromEmail: 'noreply@freehostinghub.com',
    enableTransactionalEmails: true,
  },
  plans: hostingPlans.map((plan) => ({
    ...plan,
    diskQuota: plan.id === 'free' ? '5 GB SSD' : 'Unlimited NVMe',
    bandwidthLabel: 'Unlimited',
    dailyHitsLimit: plan.id === 'free' ? '50,000 / day' : 'Unlimited',
    mysqlDatabases: plan.id === 'free' ? '400' : 'Unlimited',
    autoSsl: true,
    softaculous: true,
  })),
  blogs: (INCLUDE_DEMO_BLOG_POSTS ? kbArticles : []).map((article, idx) => ({
    id: `post-${idx + 1}`,
    slug: article.slug,
    category: article.category,
    title: article.title,
    readTime: article.readTime,
    author: blogAuthors[idx % blogAuthors.length],
    publishedAt: blogDates[idx % blogDates.length],
    status: 'published',
    views: blogViews[idx % blogViews.length],
    gradient: blogGradients[idx % blogGradients.length],
    summary: article.summary,
    steps: article.steps,
    contentHtml: `<p>${article.summary}</p><h3>Step-by-Step Guide</h3><ol>${article.steps
      .map((s) => `<li>${s}</li>`)
      .join('')}</ol>`,
  })),
};

export function sanitizeBlogHtml(html: string): string {
  if (!html) return '';
  return html
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '#');
}

function normalizePlans(rawPlans: unknown): ManagedPlan[] {
  if (!Array.isArray(rawPlans) || rawPlans.length === 0) return defaultSiteStore.plans;
  return rawPlans.map((item, idx) => {
    const fallback = defaultSiteStore.plans[idx % defaultSiteStore.plans.length];
    const p = (item && typeof item === 'object' ? item : {}) as Partial<ManagedPlan>;
    const monthly = Number(p.monthlyPrice);
    const yearly = Number(p.yearlyMonthlyPrice);
    return {
      ...fallback,
      ...p,
      id: typeof p.id === 'string' && p.id ? p.id : fallback.id,
      name: typeof p.name === 'string' && p.name ? p.name : fallback.name,
      monthlyPrice: Number.isFinite(monthly) ? monthly : fallback.monthlyPrice,
      yearlyMonthlyPrice: Number.isFinite(yearly) ? yearly : fallback.yearlyMonthlyPrice,
      highlights: Array.isArray(p.highlights) ? p.highlights : fallback.highlights,
    };
  });
}

function normalizeBlogs(rawBlogs: unknown): ManagedBlogPost[] {
  if (!Array.isArray(rawBlogs) || rawBlogs.length === 0) return defaultSiteStore.blogs;
  return rawBlogs
    .filter((item): item is Partial<ManagedBlogPost> => Boolean(item && typeof item === 'object'))
    .filter((item) => INCLUDE_DEMO_BLOG_POSTS || !isUntouchedDemoBlogPost(item))
    .map((b, idx) => ({
      id: typeof b.id === 'string' && b.id ? b.id : `post-${idx + 1}`,
      slug: typeof b.slug === 'string' && b.slug ? b.slug : `post-${idx + 1}`,
      category: typeof b.category === 'string' && b.category ? b.category : 'Guides',
      title: typeof b.title === 'string' && b.title ? b.title : 'Hosting Guide',
      readTime: typeof b.readTime === 'string' && b.readTime ? b.readTime : '4 min read',
      author: typeof b.author === 'string' && b.author ? b.author : 'Free Hosting Hub Team',
      publishedAt: typeof b.publishedAt === 'string' && b.publishedAt ? b.publishedAt : 'Dec 2026',
      status: b.status === 'draft' ? 'draft' : 'published',
      views: Number.isFinite(Number(b.views)) ? Number(b.views) : 0,
      gradient: typeof b.gradient === 'string' && b.gradient ? b.gradient : blogGradients[idx % blogGradients.length],
      summary: typeof b.summary === 'string' ? b.summary : '',
      contentHtml: typeof b.contentHtml === 'string' ? b.contentHtml : '',
      steps: Array.isArray(b.steps) ? b.steps : undefined,
      coverImage: typeof b.coverImage === 'string' ? b.coverImage : undefined,
      coverAlt: typeof b.coverAlt === 'string' ? b.coverAlt : undefined,
    }));
}

export function readSiteStore(): LiveSiteStore {
  if (typeof window === 'undefined') return defaultSiteStore;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultSiteStore;
    const parsed = JSON.parse(raw) as Partial<LiveSiteStore>;
    if (!parsed || typeof parsed !== 'object') return defaultSiteStore;
    return {
      settings: { ...defaultSiteStore.settings, ...(parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {}) },
      plans: normalizePlans(parsed.plans),
      blogs: normalizeBlogs(parsed.blogs),
    };
  } catch {
    return defaultSiteStore;
  }
}

export function writeSiteStore(next: LiveSiteStore): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(UPDATE_EVENT));
  } catch {
    // Ignore storage quota errors
  }
}

export function resetSiteStore(): LiveSiteStore {
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(STORAGE_KEY);
      window.dispatchEvent(new Event(UPDATE_EVENT));
    } catch {
      // Ignore
    }
  }
  return defaultSiteStore;
}

export async function syncAdminStoreToD1(
  kind: 'settings' | 'plans' | 'blogs' | 'users' | 'domains' | 'clusters' | 'tickets' | 'auditLogs' | 'reset',
  payload?: unknown,
): Promise<{ ok: boolean; dbConnected?: boolean }> {
  try {
    const res = await fetch('/api/admin/store', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ kind, payload }),
    });
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as { ok?: boolean; dbConnected?: boolean };
    return { ok: Boolean(data.ok), dbConnected: data.dbConnected };
  } catch {
    return { ok: false };
  }
}

export function useSiteStore() {
  const [store, setStore] = useState<LiveSiteStore>(defaultSiteStore);
  const [mounted, setMounted] = useState(false);
  const [dbConnected, setDbConnected] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    setMounted(true);
    setStore(readSiteStore());

    // Hydrate global live settings, plans, and blogs from Cloudflare D1 when available
    (async () => {
      try {
        const res = await fetch('/api/site/store', { cache: 'no-store', credentials: 'same-origin' });
        if (!res.ok || !active) return;
        const data = (await res.json()) as {
          dbConnected?: boolean;
          settings?: Partial<SiteSettingsState> | null;
          plans?: ManagedPlan[] | null;
          blogs?: ManagedBlogPost[] | null;
        };
        setDbConnected(Boolean(data.dbConnected));
        if (data.dbConnected && (data.settings || data.plans || data.blogs)) {
          setStore((prev) => {
            const merged: LiveSiteStore = {
              settings:
                data.settings && typeof data.settings === 'object'
                  ? { ...defaultSiteStore.settings, ...data.settings }
                  : prev.settings,
              plans: Array.isArray(data.plans) && data.plans.length > 0 ? normalizePlans(data.plans) : prev.plans,
              blogs: Array.isArray(data.blogs) && data.blogs.length > 0 ? normalizeBlogs(data.blogs) : prev.blogs,
            };
            writeSiteStore(merged);
            return merged;
          });
        }
      } catch {
        if (active) setDbConnected(false);
      }
    })();

    const sync = () => setStore(readSiteStore());
    window.addEventListener(UPDATE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      active = false;
      window.removeEventListener(UPDATE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const updateStore = useCallback((updater: (prev: LiveSiteStore) => LiveSiteStore) => {
    setStore((prev) => {
      const next = updater(prev);
      writeSiteStore(next);
      return next;
    });
  }, []);

  return { store, updateStore, mounted, dbConnected };
}
