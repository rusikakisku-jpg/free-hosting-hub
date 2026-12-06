import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Blocks,
  CheckCircle2,
  Cloud,
  Database,
  FileCode2,
  Globe,
  HardDrive,
  Lock,
  Rocket,
  ShieldCheck,
  Sparkles,
  XCircle,
  Zap,
} from 'lucide-react';
import { DomainCheckerWidget } from '@/components/DomainCheckerWidget';
import { FaqAccordion } from '@/components/FaqAccordion';
import { HeroPanelPreview } from '@/components/HeroPanelPreview';
import { GlobalEdgeSection } from '@/components/GlobalEdgeSection';
import { HostingerGraphicShowcase } from '@/components/HostingerGraphicShowcase';
import { AnimatedStatValue } from '@/components/AnimatedStatValue';
import { PlansGrid } from '@/components/PlansGrid';
import { RevealOnScroll } from '@/components/RevealOnScroll';
import { faqs, oneClickApps } from '@/data/hosting';
import type { Metadata } from 'next';
import StaticHomePage from '@/components/home/StaticHomePage';
import PremiumHomePage from '@/components/home/PremiumHomePage';
import HostingHomePage from '@/components/home/HostingHomePage';

// Current offer: free STATIC website hosting. The previous PHP/MySQL homepage is kept below as
// LegacyHomePage — to show it again, put `export default` back in front of it and remove the export at the end.
export const metadata: Metadata = {
  title: { absolute: 'Free Hosting Hub — Free Static Website Hosting with Free SSL' },
  description:
    'Host your HTML, CSS and JavaScript website for free. Upload files, a folder or a ZIP, get a free subdomain with HTTPS, connect your own domain. No ads, no credit card.',
  openGraph: {
    type: 'website',
    siteName: 'Free Hosting Hub',
    title: 'Free Hosting Hub — Free Static Website Hosting',
    description:
      'Upload your HTML, CSS and JavaScript website (or a ZIP) and go live for free with HTTPS. No ads, no credit card.',
  },
  twitter: {
    card: 'summary',
    title: 'Free Hosting Hub — Free Static Website Hosting',
    description:
      'Upload your HTML, CSS and JavaScript website (or a ZIP) and go live for free with HTTPS. No ads, no credit card.',
  },
};

const bentoFeatures = [
  {
    icon: HardDrive,
    title: '5 GB Fast SSD & Unlimited Bandwidth',
    desc: 'Host portfolios, blogs, landing pages, and web apps with unmetered monthly traffic and SSD read speeds.',
    accent: 'text-indigo-600 dark:text-indigo-400 bg-indigo-500/10',
  },
  {
    icon: Database,
    title: 'PHP 8.3 & 400 MySQL Databases',
    desc: 'Run modern PHP scripts, Laravel, or WordPress with dedicated MySQL 8 / MariaDB clusters and phpMyAdmin.',
    accent: 'text-cyan-600 dark:text-cyan-400 bg-cyan-500/10',
  },
  {
    icon: Lock,
    title: 'Free SSL Certificates (HTTPS)',
    desc: 'Keep visitors safe and boost Google rankings with free Let’s Encrypt & ZeroSSL certificates on every domain.',
    accent: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10',
  },
  {
    icon: ShieldCheck,
    title: 'Zero Forced Ads — Ever',
    desc: 'Unlike other free hosts, we never inject banners, popups, or watermarks onto your website. Your brand stays 100% yours.',
    accent: 'text-amber-600 dark:text-amber-400 bg-amber-500/10',
  },
  {
    icon: Blocks,
    title: '400+ One-Click Apps (Softaculous)',
    desc: 'Deploy WordPress, WooCommerce, Joomla, phpBB, and MediaWiki in seconds without manual SQL setup.',
    accent: 'text-purple-600 dark:text-purple-400 bg-purple-500/10',
  },
  {
    icon: Cloud,
    title: 'Cloudflare Edge & Custom Domains',
    desc: 'Bring your own .com/.in/.org domain or claim a free subdomain, with full Cloudflare CDN compatibility.',
    accent: 'text-rose-600 dark:text-rose-400 bg-rose-500/10',
  },
];

const testimonials = [
  {
    name: 'Aarav Sharma',
    role: 'Full-Stack Student Developer',
    quote:
      'I built my college capstone and three client prototypes on Free Hosting Hub. Zero ads, instant PHP 8.3 switching, and Free SSL worked on the first try.',
  },
  {
    name: 'Elena Rostova',
    role: 'WordPress Freelancer',
    quote:
      'Softaculous installed WordPress in 20 seconds and my client previewed the site live over HTTPS before we even bought a premium plan.',
  },
  {
    name: 'Marcus Vance',
    role: 'Indie Maker',
    quote:
      'Pairing my custom domain through Cloudflare with Free Hosting Hub origin servers gives me blazing global speeds for $0/month.',
  },
];

function LegacyHomePage() {
  return (
    <>
      {/* HERO SECTION */}
      <section className="relative overflow-hidden bg-grid-pattern pt-12 pb-20 sm:pt-16 sm:pb-28">
        <div className="absolute inset-0 bg-hero-glow pointer-events-none" />
        <div className="absolute -top-24 -left-24 w-80 h-80 rounded-full bg-indigo-500/15 dark:bg-indigo-500/20 blur-3xl pointer-events-none animate-blob" />
        <div className="absolute top-1/3 -right-24 w-80 h-80 rounded-full bg-cyan-400/15 dark:bg-cyan-500/15 blur-3xl pointer-events-none animate-blob" />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            {/* Hero Copy */}
            <div className="lg:col-span-7 space-y-6">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200/80 dark:border-indigo-800/70 text-indigo-700 dark:text-indigo-300 text-xs font-semibold shadow-sm">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                </span>
                <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                Free Forever Web Hosting &bull; No Credit Card Required
              </div>

              <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-[1.08]">
                Free Website Hosting That{' '}
                <span className="text-gradient">Scales With Your Ideas</span>
              </h1>

              <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
                Deploy fast PHP, MySQL, WordPress, and static websites with{' '}
                <strong className="text-slate-900 dark:text-white">5 GB SSD storage</strong>,{' '}
                <strong className="text-slate-900 dark:text-white">unlimited bandwidth</strong>,{' '}
                <strong className="text-slate-900 dark:text-white">Free SSL</strong>, and{' '}
                <strong className="text-slate-900 dark:text-white">zero forced ads</strong>.
              </p>

              {/* Quick Feature Pills */}
              <div className="flex flex-wrap gap-2.5 pt-1">
                {['99.9% Uptime', 'PHP 8.3 + MySQL', '400+ One-Click Apps', 'Cloudflare Ready'].map((pill) => (
                  <span
                    key={pill}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 shadow-sm hover:border-indigo-400/60 hover:-translate-y-0.5 transition-all"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    {pill}
                  </span>
                ))}
              </div>

              {/* Hero CTAs */}
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Link
                  href="/free-hosting/"
                  className="group inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm shadow-lg shadow-indigo-600/30 hover:shadow-indigo-500/40 hover:-translate-y-0.5 transition-all"
                >
                  Explore Free Hosting
                  <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                </Link>
                <Link
                  href="/premium-hosting/"
                  className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-semibold text-sm hover:-translate-y-0.5 transition-all"
                >
                  Compare Plans
                </Link>
              </div>
            </div>

            {/* Hero Control Panel Visual Card with Smooth Floating & Orbital Ring */}
            <div className="lg:col-span-5 relative">
              <div
                className="hidden sm:block absolute -inset-6 rounded-full border border-dashed border-indigo-400/25 dark:border-indigo-500/20 animate-orbit-slow pointer-events-none"
                aria-hidden="true"
              />
              <div className="animate-float-slow relative">
                <HeroPanelPreview />
              </div>
              <div
                className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 shadow-lg text-[11px] font-bold text-slate-800 dark:text-slate-100 absolute -bottom-3 -left-3 pointer-events-none animate-float-slow"
                style={{ animationDelay: '1.2s' }}
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                24ms Edge TTFB
              </div>
              <div
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-indigo-600 text-white shadow-lg shadow-indigo-600/30 text-[11px] font-bold absolute -top-3 right-4 pointer-events-none animate-float-slow"
                style={{ animationDelay: '2.4s' }}
              >
                <Zap className="w-3 h-3 text-cyan-300" />
                1-Click Deploy
              </div>
            </div>
          </div>

          {/* Interactive Subdomain & Domain Checker */}
          <RevealOnScroll delayMs={100} className="mt-12 max-w-4xl mx-auto">
            <DomainCheckerWidget />
          </RevealOnScroll>
        </div>
      </section>

      {/* TRUST STATS & COMPATIBLE STACK MARQUEE */}
      <section className="border-y border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-8 text-center">
            {[
              { target: 450000, decimals: 0, prefix: '', suffix: '+', fallbackText: '450,000+', label: 'Websites Powered' },
              { target: 99.9, decimals: 1, prefix: '', suffix: '%', fallbackText: '99.9%', label: 'Cluster Uptime SLA' },
              { target: 400, decimals: 0, prefix: '', suffix: '+', fallbackText: '400+', label: 'One-Click Script Apps' },
              { target: 0, decimals: 0, prefix: '$', suffix: ' / Forever', fallbackText: '$0 / Forever', label: 'No Forced Ads' },
            ].map((stat, idx) => (
              <RevealOnScroll key={stat.label} delayMs={idx * 70}>
                <div className="space-y-1 p-3 rounded-2xl hover:bg-slate-50 dark:hover:bg-slate-900/80 transition-colors">
                  <AnimatedStatValue
                    target={stat.target}
                    decimals={stat.decimals}
                    prefix={stat.prefix}
                    suffix={stat.suffix}
                    fallbackText={stat.fallbackText}
                  />
                  <p className="text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-400">{stat.label}</p>
                </div>
              </RevealOnScroll>
            ))}
          </div>

          <div className="pt-6 border-t border-slate-100 dark:border-slate-800/80 space-y-3">
            <p className="text-center text-[11px] font-bold uppercase tracking-widest text-slate-400">
              Verified Stack Compatibility
            </p>
            <div className="relative overflow-hidden py-1 [mask-image:linear-gradient(to_right,transparent,black_10%,black_90%,transparent)]">
              <div className="animate-marquee gap-3">
                {[
                  'WordPress',
                  'Cloudflare DNS',
                  'PHP 8.3',
                  'MySQL 8 / MariaDB',
                  "Let's Encrypt SSL",
                  'Laravel',
                  'Softaculous',
                  'LiteSpeed Edge',
                  'CageFS Isolation',
                  'WordPress',
                  'Cloudflare DNS',
                  'PHP 8.3',
                  'MySQL 8 / MariaDB',
                  "Let's Encrypt SSL",
                  'Laravel',
                  'Softaculous',
                  'LiteSpeed Edge',
                  'CageFS Isolation',
                ].map((tech, i) => (
                  <span
                    key={`${tech}-${i}`}
                    className="mx-1.5 inline-flex items-center px-3.5 py-1.5 rounded-full bg-slate-100 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/70 text-xs font-semibold text-slate-700 dark:text-slate-300 shrink-0 hover:border-indigo-400 transition-colors"
                  >
                    {tech}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* INTERACTIVE HOSTINGER-STYLE GRAPHIC SHOWCASE */}
      <HostingerGraphicShowcase />

      {/* CORE FEATURES BENTO GRID */}
      <section className="py-20 sm:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <RevealOnScroll className="text-center max-w-2xl mx-auto space-y-3 mb-14">
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
              Built For Performance
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Everything You Expect From Premium Hosting — For Free
            </h2>
            <p className="text-slate-600 dark:text-slate-300 text-sm sm:text-base">
              We engineered Free Hosting Hub to give developers, students, and creators real server capabilities without paywalls or annoying ad injections.
            </p>
          </RevealOnScroll>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {bentoFeatures.map((item, idx) => (
              <RevealOnScroll key={item.title} delayMs={idx * 70}>
                <div className="group h-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 hover:border-indigo-500/50 hover:shadow-xl hover:shadow-indigo-500/5 hover:-translate-y-1 transition-all duration-300">
                  <div className={`w-12 h-12 rounded-xl flex items-center justify-center mb-5 transition-transform duration-300 group-hover:scale-110 group-hover:rotate-3 ${item.accent}`}>
                    <item.icon className="w-6 h-6" />
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">{item.title}</h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{item.desc}</p>
                </div>
              </RevealOnScroll>
            ))}
          </div>
        </div>
      </section>

      {/* HOW IT WORKS - 3 STEPS WITH ANIMATED CONNECTOR */}
      <section className="py-20 bg-slate-100/80 dark:bg-slate-900/40 border-y border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <RevealOnScroll className="text-center max-w-2xl mx-auto space-y-3 mb-14">
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
              3-Minute Setup
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Go From Idea to Live Website in 3 Simple Steps
            </h2>
          </RevealOnScroll>

          <div className="relative">
            {/* Animated Connector Line (Desktop) */}
            <div
              className="hidden md:block absolute top-14 left-[16%] right-[16%] h-0.5 bg-gradient-to-r from-indigo-500/20 via-cyan-500/70 to-indigo-500/20 animate-dash-slide pointer-events-none"
              aria-hidden="true"
            />

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 relative">
              {[
                {
                  step: '01',
                  icon: Zap,
                  title: 'Create Your Free Account',
                  desc: 'Sign up in seconds with just your email address. No credit card, phone verification, or hidden trial expiration.',
                },
                {
                  step: '02',
                  icon: Globe,
                  title: 'Pick a Free Subdomain or Custom Domain',
                  desc: 'Choose from our instant free subdomains or connect your own .com / .in / .org domain via Cloudflare or our nameservers.',
                },
                {
                  step: '03',
                  icon: Rocket,
                  title: 'Install WordPress or Upload Code',
                  desc: 'Use Softaculous 1-click installer for 400+ CMS apps, or upload your HTML, CSS, JS, and PHP files via File Manager or FTP.',
                },
              ].map((item, idx) => (
                <RevealOnScroll key={item.step} delayMs={idx * 90}>
                  <div className="group relative h-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 p-7 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300">
                    <span className="text-4xl font-black text-slate-200 dark:text-slate-800 group-hover:text-indigo-500/25 transition-colors absolute top-5 right-6 select-none">
                      {item.step}
                    </span>
                    <div className="w-11 h-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center mb-5 shadow-md shadow-indigo-600/20 group-hover:scale-110 transition-transform duration-300">
                      <item.icon className="w-5 h-5" />
                    </div>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">{item.title}</h3>
                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{item.desc}</p>
                  </div>
                </RevealOnScroll>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* PLANS OVERVIEW */}
      <section className="py-20 sm:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto space-y-3 mb-14">
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
              Transparent Tiers
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Start Free Today, Upgrade Only When You Grow
            </h2>
            <p className="text-slate-600 dark:text-slate-300 text-sm sm:text-base">
              Our Free Forever tier handles most personal &amp; starter projects effortlessly. Need unlimited daily hits or SSH? Upgrade in one click.
            </p>
          </div>

          <PlansGrid billing="yearly" />
        </div>
      </section>

      {/* ONE-CLICK APPS */}
      <section className="py-16 bg-slate-100/80 dark:bg-slate-900/40 border-y border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
            <div className="space-y-2">
              <span className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
                Softaculous Auto Installer
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
                400+ Popular Apps Installed in One Click
              </h2>
            </div>
            <Link
              href="/blogs/"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              Read hosting guides
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {oneClickApps.map((app, idx) => (
              <RevealOnScroll key={app.name} delayMs={idx * 45}>
                <div className="group h-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between gap-3 hover:border-indigo-500/50 hover:shadow-lg hover:-translate-y-0.5 transition-all duration-200">
                  <div className="flex items-center justify-between">
                    <span className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-transform group-hover:scale-105 ${app.color}`}>{app.name}</span>
                    <FileCode2 className="w-4 h-4 text-slate-400 group-hover:text-indigo-500 transition-colors" />
                  </div>
                  <div>
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-300">{app.category}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">{app.installs}</p>
                  </div>
                </div>
              </RevealOnScroll>
            ))}
          </div>
        </div>
      </section>

      {/* WHY FREE HOSTING HUB VS LEGACY FREE HOSTS */}
      <section className="py-16 sm:py-20 bg-white dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto space-y-3 mb-12">
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
              Built Better
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Why Creators Switch to Free Hosting Hub
            </h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300">
              Most free hosts inject banners, throttle PHP, or lock SSL behind paid plans. We do the exact opposite.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 max-w-5xl mx-auto">
            <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 p-6 sm:p-8 space-y-4">
              <p className="text-xs font-bold uppercase tracking-widest text-slate-500">Typical Legacy Free Hosts</p>
              <ul className="space-y-3 text-sm text-slate-600 dark:text-slate-400">
                {[
                  'Forced banner ads or "Hosted By" watermarks on your pages',
                  'Outdated PHP 5/7 versions and crippled database limits',
                  'No custom domain SSL or complex manual certificate uploads',
                  'Cluttered 2000s control panels with slow file uploads',
                  'Accounts deleted abruptly without clear notice',
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-3xl border border-indigo-500/40 bg-gradient-to-br from-indigo-50 via-white to-cyan-50/70 dark:from-indigo-950/50 dark:via-slate-900 dark:to-slate-900 p-6 sm:p-8 space-y-4 shadow-lg">
              <p className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
                Free Hosting Hub Advantage
              </p>
              <ul className="space-y-3 text-sm font-medium text-slate-800 dark:text-slate-200">
                {[
                  '100% Zero Forced Ads — your website looks completely clean',
                  'Modern PHP 7.4 to 8.3 selector + 400 MySQL / MariaDB databases',
                  'Free Let’s Encrypt & ZeroSSL HTTPS + Cloudflare Full (Strict) ready',
                  'Fast SSD storage, Softaculous 400+ apps & sleek Client Portal',
                  'Seamless one-click upgrade path when your traffic explodes',
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* GLOBAL EDGE ARCHITECTURE */}
      <GlobalEdgeSection />

      {/* TESTIMONIALS */}
      <section className="py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto space-y-3 mb-12">
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
              Trusted Worldwide
            </span>
            <h2 className="text-3xl font-extrabold text-slate-900 dark:text-white">
              Loved by Students, Makers &amp; Freelancers
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {testimonials.map((t, idx) => (
              <RevealOnScroll key={t.name} delayMs={idx * 75}>
                <div className="h-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 flex flex-col justify-between gap-5 hover:border-indigo-500/40 hover:shadow-lg hover:-translate-y-0.5 transition-all duration-200">
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">&ldquo;{t.quote}&rdquo;</p>
                  <div className="flex items-center gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                    <div className="w-9 h-9 rounded-full bg-gradient-to-br from-indigo-500 to-cyan-500 text-white font-bold text-xs flex items-center justify-center">
                      {t.name
                        .split(' ')
                        .map((n) => n[0])
                        .join('')}
                    </div>
                    <div>
                      <p className="text-sm font-bold text-slate-900 dark:text-white">{t.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{t.role}</p>
                    </div>
                  </div>
                </div>
              </RevealOnScroll>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="py-16 bg-slate-100/70 dark:bg-slate-900/30 border-t border-slate-200 dark:border-slate-800">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center space-y-3 mb-10">
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
              FAQ
            </span>
            <h2 className="text-3xl font-extrabold text-slate-900 dark:text-white">Frequently Asked Questions</h2>
          </div>
          <FaqAccordion items={faqs} />
        </div>
      </section>
    </>
  );
}

void LegacyHomePage;

// Previous simple static homepage, kept for easy rollback.
void StaticHomePage;

// Homepage for PHP & MySQL hosting (the static-only PremiumHomePage is kept above for easy rollback).
void PremiumHomePage;
export default HostingHomePage;
