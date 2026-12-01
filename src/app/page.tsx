import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Blocks,
  Check,
  CheckCircle2,
  Cloud,
  Code2,
  Database,
  FileCode2,
  FolderOpen,
  Globe,
  HardDrive,
  Lock,
  Rocket,
  Shield,
  ShieldCheck,
  Sparkles,
  Terminal,
  XCircle,
  Zap,
} from 'lucide-react';
import { DomainCheckerWidget } from '@/components/DomainCheckerWidget';
import { FaqAccordion } from '@/components/FaqAccordion';
import { CtaBanner } from '@/components/CtaBanner';
import { faqs, hostingPlans, oneClickApps } from '@/data/hosting';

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

export default function HomePage() {
  return (
    <>
      {/* HERO SECTION */}
      <section className="relative overflow-hidden bg-grid-pattern pt-12 pb-20 sm:pt-16 sm:pb-28">
        <div className="absolute inset-0 bg-hero-glow pointer-events-none" />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            {/* Hero Copy */}
            <div className="lg:col-span-7 space-y-6">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200/80 dark:border-indigo-800/70 text-indigo-700 dark:text-indigo-300 text-xs font-semibold">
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
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 shadow-sm"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    {pill}
                  </span>
                ))}
              </div>

              {/* Hero CTAs */}
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Link
                  href="/register/"
                  className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm shadow-lg shadow-indigo-600/30 transition"
                >
                  Create Free Account
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link
                  href="/client-area/"
                  className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-semibold text-sm transition"
                >
                  Explore Client Area
                </Link>
              </div>
            </div>

            {/* Hero Control Panel Visual Card */}
            <div className="lg:col-span-5">
              <div className="relative rounded-3xl bg-slate-900 text-slate-100 border border-slate-800 shadow-2xl p-5 sm:p-6 overflow-hidden">
                <div className="absolute -top-20 -right-20 w-56 h-56 rounded-full bg-indigo-500/20 blur-3xl pointer-events-none" />

                {/* Top bar */}
                <div className="flex items-center justify-between pb-4 border-b border-slate-800">
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-full bg-rose-500" />
                    <span className="w-3 h-3 rounded-full bg-amber-400" />
                    <span className="w-3 h-3 rounded-full bg-emerald-500" />
                    <span className="ml-2 text-xs font-mono text-slate-400">panel.freehostinghub.com</span>
                  </div>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-semibold text-emerald-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    Active
                  </span>
                </div>

                {/* Account summary */}
                <div className="mt-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Primary Domain</p>
                      <p className="text-base font-bold font-mono text-white">myproject.freehostinghub.org</p>
                    </div>
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-500/15 text-indigo-300 text-xs font-semibold">
                      <Lock className="w-3.5 h-3.5 text-emerald-400" />
                      SSL On
                    </span>
                  </div>

                  {/* Resource bars */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
                      <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
                        <span>SSD Disk</span>
                        <span className="font-mono text-slate-200">5 GB</span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                        <div className="h-full w-1/4 rounded-full bg-gradient-to-r from-indigo-500 to-cyan-400" />
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
                      <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
                        <span>Bandwidth</span>
                        <span className="font-mono text-emerald-400">Unlimited</span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                        <div className="h-full w-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400" />
                      </div>
                    </div>
                  </div>

                  {/* Quick tools grid */}
                  <div className="grid grid-cols-3 gap-2.5 pt-1">
                    {[
                      { icon: FolderOpen, label: 'File Manager' },
                      { icon: Database, label: 'phpMyAdmin' },
                      { icon: Rocket, label: 'Softaculous' },
                      { icon: Code2, label: 'PHP 8.3' },
                      { icon: Shield, label: 'Free SSL' },
                      { icon: Terminal, label: 'FTP Access' },
                    ].map((tool) => (
                      <div
                        key={tool.label}
                        className="rounded-xl bg-slate-800/60 border border-slate-700/60 p-2.5 text-center space-y-1"
                      >
                        <tool.icon className="w-4 h-4 mx-auto text-cyan-400" />
                        <p className="text-[11px] font-medium text-slate-200">{tool.label}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Interactive Subdomain & Domain Checker */}
          <div className="mt-12 max-w-4xl mx-auto">
            <DomainCheckerWidget />
          </div>
        </div>
      </section>

      {/* TRUST STATS BAR */}
      <section className="border-y border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-8 text-center">
            {[
              { value: '450,000+', label: 'Websites Powered' },
              { value: '99.9%', label: 'Cluster Uptime SLA' },
              { value: '400+', label: 'One-Click Script Apps' },
              { value: '$0 / Forever', label: 'No Forced Ads' },
            ].map((stat) => (
              <div key={stat.label} className="space-y-1">
                <p className="text-2xl sm:text-3xl font-extrabold text-gradient">{stat.value}</p>
                <p className="text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-400">{stat.label}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CORE FEATURES BENTO GRID */}
      <section className="py-20 sm:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto space-y-3 mb-14">
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
              Built For Performance
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Everything You Expect From Premium Hosting — For Free
            </h2>
            <p className="text-slate-600 dark:text-slate-300 text-sm sm:text-base">
              We engineered Free Hosting Hub to give developers, students, and creators real server capabilities without paywalls or annoying ad injections.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {bentoFeatures.map((item) => (
              <div
                key={item.title}
                className="group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 hover:border-indigo-500/50 hover:shadow-lg transition-all duration-200"
              >
                <div className={`w-12 h-12 rounded-xl flex items-center justify-center mb-5 ${item.accent}`}>
                  <item.icon className="w-6 h-6" />
                </div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">{item.title}</h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* HOW IT WORKS - 3 STEPS */}
      <section className="py-20 bg-slate-100/80 dark:bg-slate-900/40 border-y border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto space-y-3 mb-14">
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
              3-Minute Setup
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Go From Idea to Live Website in 3 Simple Steps
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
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
            ].map((item) => (
              <div
                key={item.step}
                className="relative rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-7 shadow-sm"
              >
                <span className="text-4xl font-black text-slate-200 dark:text-slate-800 absolute top-5 right-6 select-none">
                  {item.step}
                </span>
                <div className="w-11 h-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center mb-5 shadow-md shadow-indigo-600/20">
                  <item.icon className="w-5 h-5" />
                </div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">{item.title}</h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{item.desc}</p>
              </div>
            ))}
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

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-7 items-stretch">
            {hostingPlans.map((plan) => (
              <div
                key={plan.id}
                className={`relative rounded-3xl p-7 flex flex-col justify-between border transition ${
                  plan.popular
                    ? 'bg-slate-900 text-white border-indigo-500 shadow-2xl shadow-indigo-600/15 lg:-translate-y-2'
                    : 'bg-white dark:bg-slate-900/70 border-slate-200 dark:border-slate-800'
                }`}
              >
                {plan.badge && (
                  <span
                    className={`inline-flex self-start px-3 py-1 rounded-full text-xs font-bold mb-4 ${
                      plan.popular
                        ? 'bg-indigo-500 text-white'
                        : plan.monthlyPrice === 0
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {plan.badge}
                  </span>
                )}

                <div>
                  <h3 className={`text-xl font-extrabold ${plan.popular ? 'text-white' : 'text-slate-900 dark:text-white'}`}>
                    {plan.name}
                  </h3>
                  <p className={`text-xs sm:text-sm mt-2 leading-relaxed ${plan.popular ? 'text-slate-300' : 'text-slate-600 dark:text-slate-400'}`}>
                    {plan.tagline}
                  </p>

                  <div className="my-6 flex items-baseline gap-1.5">
                    <span className={`text-4xl font-black ${plan.popular ? 'text-white' : 'text-slate-900 dark:text-white'}`}>
                      ${plan.yearlyMonthlyPrice.toFixed(plan.yearlyMonthlyPrice === 0 ? 0 : 2)}
                    </span>
                    <span className={`text-sm ${plan.popular ? 'text-slate-400' : 'text-slate-500'}`}>
                      {plan.yearlyMonthlyPrice === 0 ? '/ forever' : '/ month'}
                    </span>
                  </div>

                  <ul className="space-y-3 mb-8">
                    {plan.highlights.map((feat) => (
                      <li key={feat} className="flex items-start gap-2.5 text-sm">
                        <Check
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            plan.popular ? 'text-emerald-400' : 'text-indigo-600 dark:text-indigo-400'
                          }`}
                        />
                        <span className={plan.popular ? 'text-slate-200' : 'text-slate-700 dark:text-slate-300'}>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <Link
                  href={plan.ctaHref}
                  className={`inline-flex items-center justify-center gap-2 w-full py-3 rounded-xl text-sm font-semibold transition ${
                    plan.popular
                      ? 'bg-indigo-500 hover:bg-indigo-400 text-white shadow-lg shadow-indigo-500/30'
                      : 'bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-500 text-white'
                  }`}
                >
                  {plan.ctaLabel}
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            ))}
          </div>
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
              href="/features/"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              View full tech stack
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {oneClickApps.map((app) => (
              <div
                key={app.name}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between gap-3 hover:border-indigo-500/40 transition"
              >
                <div className="flex items-center justify-between">
                  <span className={`px-2.5 py-1 rounded-lg text-xs font-bold ${app.color}`}>{app.name}</span>
                  <FileCode2 className="w-4 h-4 text-slate-400" />
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300">{app.category}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">{app.installs}</p>
                </div>
              </div>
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
            {testimonials.map((t) => (
              <div
                key={t.name}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 flex flex-col justify-between gap-5"
              >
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

      <CtaBanner />
    </>
  );
}
