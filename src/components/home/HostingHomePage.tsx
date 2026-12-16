import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  FileArchive,
  FileCode2,
  FolderUp,
  Globe,
  HelpCircle,
  LayoutDashboard,
  LifeBuoy,
  Lock,
  Plus,
  Rocket,
  ShieldCheck,
  Sparkles,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { FaqAccordion } from '@/components/FaqAccordion';
import { RevealOnScroll } from '@/components/RevealOnScroll';
import { staticHosting } from '@/config/staticHosting';
import { TECH_LOGOS } from '@/components/home/techLogos';
import PlanCards from '@/components/plans/PlanCards';

/**
 * Premium homepage design for the free STATIC hosting offer.
 * Plan values (domain, limits) come from src/config/staticHosting.ts.
 */
const { freeSiteDomain: DOMAIN, limits: LIMITS, signupHref: SIGNUP } = staticHosting;
/** Pricing cards from the admin console (same prices and features as the dashboard). false = the earlier fixed cards. */
const USE_LIVE_PLANS = true;

const techStack = ['HTML5', 'CSS3', 'JavaScript', 'React', 'Vue', 'Angular', 'Svelte', 'Astro', 'Tailwind CSS', 'Bootstrap', 'Hugo', 'Jekyll'];

const faqs = [
  {
    q: 'Is it really free?',
    a: 'Yes. The free plan costs ₹0, needs no credit card and shows no ads on your website. You get 1 website with 5 GB of storage, PHP 8.4 and a MySQL database.',
  },
  {
    q: 'What can I host?',
    a: 'PHP websites and apps (WordPress, Laravel or your own PHP code) with a MySQL database, and websites made of HTML, CSS and JavaScript files.',
  },
  {
    q: 'Can I run WordPress, PHP or MySQL?',
    a: 'Yes. Every new website runs PHP 8.4 with a MySQL database that you manage with phpMyAdmin. Upload WordPress or any PHP app with the File Manager or FTP. A 1-click WordPress installer is coming soon.',
  },
  {
    q: 'How do I upload my website?',
    a: 'Use the File Manager in your dashboard or any FTP app such as FileZilla with your FTP login. Put your files in public_html; the home page is index.php or index.html.',
  },
  {
    q: 'Can I host a React / Vue / Angular app?',
    a: 'Yes. Run the build command on your computer (for example npm run build) and upload the files of the build or dist folder to public_html.',
  },
  {
    q: 'Can I use my own domain name?',
    a: 'Yes. Connect a domain you own (for example www.yourbrand.com) to your website from the dashboard. We show you the DNS record to add at your domain provider, and HTTPS is set up automatically.',
  },
  {
    q: 'Are my files backed up?',
    a: 'You can back up your files and databases at any time and restore them with one click. Paid plans include automatic daily backups.',
  },
  {
    q: 'What happens if I stop using my free website?',
    a: 'Free websites stay online while you sign in to your dashboard at least once a month. After 30 days without activity we send a reminder email; signing in keeps everything online. Paid plans are never paused.',
  },
  {
    q: 'What is not allowed?',
    a: 'Phishing, scams, malware, illegal content and spam are strictly forbidden. Such websites are suspended or deleted without notice. You can report abuse from our Abuse page.',
  },
];

/* ------------------------------------------------------------------ */
/* Small presentational pieces                                         */
/* ------------------------------------------------------------------ */

function SectionHeading({ eyebrow, title, text }: { eyebrow: string; title: React.ReactNode; text?: string }) {
  return (
    <div className="text-center max-w-2xl mx-auto space-y-4 mb-12 sm:mb-16">
      <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/10 text-[11px] font-bold uppercase tracking-[0.16em] text-indigo-600 dark:text-indigo-300">
        {eyebrow}
      </span>
      <h2 className="text-3xl sm:text-4xl lg:text-[2.75rem] font-extrabold tracking-tight text-slate-900 dark:text-white leading-[1.1]">
        {title}
      </h2>
      {text && <p className="text-base sm:text-lg text-slate-600 dark:text-slate-400 leading-relaxed">{text}</p>}
    </div>
  );
}

function DashboardMockup() {
  const sites = [
    { host: `ravi.${DOMAIN}`, meta: 'PHP 8.4 · MySQL', badge: 'Live' },
    { host: `portfolio.${DOMAIN}`, meta: 'PHP 8.4 · 86 MB', badge: 'Live' },
    { host: 'www.ravishop.in', meta: 'Custom domain · SSL active', badge: 'Connected' },
  ];
  return (
    <div className="relative rounded-2xl sm:rounded-3xl border border-white/10 bg-slate-900/80 shadow-[0_40px_120px_-30px_rgba(79,70,229,0.55)] backdrop-blur overflow-hidden">
      {/* window bar */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-white/10 bg-slate-950/60">
        <div className="flex gap-1.5">
          <span className="w-3 h-3 rounded-full bg-rose-400/90" />
          <span className="w-3 h-3 rounded-full bg-amber-400/90" />
          <span className="w-3 h-3 rounded-full bg-emerald-400/90" />
        </div>
        <div className="flex-1 max-w-md mx-auto flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[11px] font-mono text-slate-400 truncate">
          <Lock className="w-3 h-3 text-emerald-400 shrink-0" /> freehostinghub.com/dashboard
        </div>
        <div className="w-12 hidden sm:block" />
      </div>

      <div className="flex">
        {/* sidebar */}
        <aside className="hidden md:flex flex-col gap-1 w-52 shrink-0 border-r border-white/10 p-3 text-[13px]">
          {[
            { icon: LayoutDashboard, label: 'Overview' },
            { icon: Globe, label: 'Hosting Accounts', active: true },
            { icon: LifeBuoy, label: 'Support' },
          ].map((item) => (
            <div
              key={item.label}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg ${
                item.active ? 'bg-indigo-500/15 text-white font-semibold ring-1 ring-indigo-400/30' : 'text-slate-400'
              }`}
            >
              <item.icon className={`w-4 h-4 ${item.active ? 'text-indigo-300' : ''}`} />
              {item.label}
            </div>
          ))}
          <div className="mt-auto pt-6">
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-2">
              <div className="flex justify-between text-[11px] text-slate-400">
                <span>Storage</span>
                <span className="text-slate-300">86 MB / 5 GB</span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div className="h-full w-[8%] rounded-full bg-gradient-to-r from-indigo-400 to-cyan-400" />
              </div>
            </div>
          </div>
        </aside>

        {/* main */}
        <div className="flex-1 min-w-0 p-4 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-white font-bold text-sm sm:text-base">Hosting Accounts</p>
              <p className="text-[11px] sm:text-xs text-slate-400 truncate">PHP 8.4, MySQL and free SSL — live in a minute.</p>
            </div>
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500 text-white text-[11px] sm:text-xs font-bold shadow-lg shadow-indigo-500/30 shrink-0">
              <Plus className="w-3.5 h-3.5" /> New website
            </span>
          </div>

          <div className="space-y-2.5">
            {sites.map((s) => (
              <div
                key={s.host}
                className="flex items-center gap-3 px-3 sm:px-4 py-3 rounded-xl border border-white/10 bg-white/[0.03]"
              >
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500/30 to-cyan-500/30 ring-1 ring-white/10 flex items-center justify-center shrink-0">
                  <Globe className="w-4 h-4 text-cyan-300" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-white truncate">{s.host}</p>
                  <p className="text-[11px] text-slate-400 truncate">{s.meta}</p>
                </div>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-400/10 text-emerald-300 text-[10px] sm:text-[11px] font-bold ring-1 ring-emerald-400/20 shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> {s.badge}
                </span>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-dashed border-indigo-400/40 bg-indigo-500/[0.06] p-4 sm:p-5">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-500/20 flex items-center justify-center shrink-0">
                <FileArchive className="w-5 h-5 text-indigo-300" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex justify-between text-[12px] mb-1.5">
                  <span className="text-white font-semibold truncate">my-website.zip</span>
                  <span className="text-emerald-300 font-bold shrink-0 ml-2">18 / 18 files</span>
                </div>
                <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div className="h-full w-full rounded-full bg-gradient-to-r from-indigo-400 via-sky-400 to-emerald-400" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function HostingHomePage() {
  return (
    <>
      {/* ============================ HERO ============================ */}
      <section className="relative isolate overflow-hidden bg-slate-950 text-white">
        {/* background */}
        <div
          className="absolute inset-0 -z-10 opacity-[0.35] [background-image:linear-gradient(rgba(148,163,184,0.08)_1px,transparent_1px),linear-gradient(90deg,rgba(148,163,184,0.08)_1px,transparent_1px)] [background-size:56px_56px] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_0%,black,transparent)]"
          aria-hidden="true"
        />
        <div className="absolute -z-10 left-1/2 top-[-18rem] h-[36rem] w-[60rem] -translate-x-1/2 rounded-full bg-indigo-600/30 blur-[120px]" aria-hidden="true" />
        <div className="absolute -z-10 right-[-10rem] top-[18rem] h-[26rem] w-[26rem] rounded-full bg-cyan-500/20 blur-[110px]" aria-hidden="true" />

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-16 sm:pt-24 lg:pt-28">
          <div className="max-w-4xl mx-auto text-center">
            <Link
              href="/free-hosting/"
              className="group inline-flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-full border border-white/10 bg-white/5 hover:bg-white/10 text-xs sm:text-sm text-slate-300 transition"
            >
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-500 text-white text-[11px] font-bold">
                <Sparkles className="w-3 h-3" /> New
              </span>
              Free PHP & MySQL hosting is here
              <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </Link>

            <h1 className="mt-7 text-[2.6rem] leading-[1.05] sm:text-6xl lg:text-7xl font-extrabold tracking-tight">
              Launch your website{' '}
              <span className="bg-gradient-to-r from-indigo-300 via-sky-300 to-cyan-200 bg-clip-text text-transparent">
                free, in minutes.
              </span>
            </h1>

            <p className="mt-6 text-base sm:text-xl text-slate-300/90 leading-relaxed max-w-2xl mx-auto">
              Host PHP, WordPress and HTML websites with a MySQL database, File Manager, FTP and free SSL. No ads. No credit card.
            </p>

            <div className="mt-9 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
              <Link
                href={SIGNUP}
                className="group inline-flex items-center justify-center gap-2 px-7 py-4 rounded-2xl bg-white text-slate-950 font-bold text-sm sm:text-base shadow-[0_10px_40px_-10px_rgba(255,255,255,0.5)] hover:-translate-y-0.5 transition-all"
              >
                Create your free website
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </Link>
              <a
                href="#how-it-works"
                className="inline-flex items-center justify-center gap-2 px-7 py-4 rounded-2xl border border-white/15 bg-white/5 hover:bg-white/10 text-white font-semibold text-sm sm:text-base transition"
              >
                See how it works
              </a>
            </div>

            <ul className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs sm:text-sm text-slate-400">
              {['Free SSL (HTTPS)', 'No forced ads', 'Connect your own domain', '5 GB storage free'].map((t) => (
                <li key={t} className="inline-flex items-center gap-1.5">
                  <Check className="w-4 h-4 text-emerald-400" /> {t}
                </li>
              ))}
            </ul>
          </div>

          {/* product mockup */}
          <div className="relative mt-14 sm:mt-20 max-w-5xl mx-auto">
            <div
              className="absolute -inset-x-6 -top-6 bottom-0 rounded-[2rem] bg-gradient-to-b from-indigo-500/25 via-cyan-500/10 to-transparent blur-2xl -z-10"
              aria-hidden="true"
            />
            <DashboardMockup />

            <div className="hidden xl:flex absolute z-10 xl:-left-8 2xl:-left-36 top-40 items-center gap-2.5 px-4 py-3 rounded-2xl bg-white text-slate-900 shadow-2xl animate-float-slow">
              <div className="w-8 h-8 rounded-full bg-emerald-100 flex items-center justify-center">
                <Lock className="w-4 h-4 text-emerald-600" />
              </div>
              <div>
                <p className="text-xs font-bold">SSL certificate</p>
                <p className="text-[11px] text-slate-500">Active · HTTPS secured</p>
              </div>
            </div>
            <div
              className="hidden xl:flex absolute z-10 xl:-right-8 2xl:-right-36 bottom-24 items-center gap-2.5 px-4 py-3 rounded-2xl bg-white text-slate-900 shadow-2xl animate-float-slow"
              style={{ animationDelay: '1.5s' }}
            >
              <div className="w-8 h-8 rounded-full bg-indigo-100 flex items-center justify-center">
                <Rocket className="w-4 h-4 text-indigo-600" />
              </div>
              <div>
                <p className="text-xs font-bold">Website is live</p>
                <p className="text-[11px] text-slate-500">ravi.{DOMAIN}</p>
              </div>
            </div>
          </div>
        </div>

        {/* tech strip */}
        <div className="relative mt-16 sm:mt-24 border-t border-white/10 bg-slate-950/60">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
            <p className="text-center text-[11px] font-bold uppercase tracking-[0.2em] text-slate-500 mb-5">
              Host anything you build with
            </p>
            <div className="relative overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_12%,black_88%,transparent)]">
              <div className="animate-marquee gap-3">
                {[...techStack, ...techStack].map((t, i) => (
                  <span
                    key={`${t}-${i}`}
                    className="mx-1.5 shrink-0 inline-flex items-center gap-2.5 px-4 py-2.5 rounded-xl border border-white/10 bg-white/[0.03] text-sm font-semibold text-slate-300"
                  >
                    {TECH_LOGOS[t] ? (
                      <svg role="img" aria-label={`${t} logo`} viewBox="0 0 24 24" className="w-6 h-6 shrink-0" fill={TECH_LOGOS[t].color}>
                        <path d={TECH_LOGOS[t].path} />
                      </svg>
                    ) : (
                      <FileCode2 className="w-4 h-4 text-indigo-300" />
                    )}{' '}
                    {t}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ============================ BENTO FEATURES ============================ */}
      <section className="relative py-20 sm:py-28 bg-white dark:bg-slate-950">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <SectionHeading
            eyebrow="Everything included"
            title={
              <>
                Premium hosting features. <span className="text-gradient">Free plan.</span>
              </>
            }
            text="Everything your website needs to look professional and load fast — without paying a rupee."
          />

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 lg:auto-rows-fr">
            {/* Upload — large */}
            <RevealOnScroll className="md:col-span-2 lg:row-span-2">
              <div className="group h-full rounded-3xl border border-slate-200 dark:border-slate-800 bg-gradient-to-br from-slate-50 to-white dark:from-slate-900 dark:to-slate-950 p-6 sm:p-8 flex flex-col overflow-hidden">
                <div className="w-11 h-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-lg shadow-indigo-600/30">
                  <Upload className="w-5 h-5" />
                </div>
                <h3 className="mt-5 text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">Upload the way you like</h3>
                <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-lg">
                  Upload with the File Manager in your browser or with any FTP app like FileZilla. Your website lives in public_html, your data in MySQL.
                </p>
                <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    { icon: Upload, title: 'File Manager', text: 'Right in your browser' },
                    { icon: FolderUp, title: 'FTP', text: 'FileZilla & more' },
                    { icon: FileArchive, title: 'phpMyAdmin', text: 'Manage MySQL' },
                  ].map((m) => (
                    <div
                      key={m.title}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 group-hover:border-indigo-300 dark:group-hover:border-indigo-500/40 transition"
                    >
                      <m.icon className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                      <p className="mt-3 font-bold text-slate-900 dark:text-white">{m.title}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{m.text}</p>
                    </div>
                  ))}
                </div>
                <div className="mt-auto pt-8">
                  <div className="rounded-2xl bg-slate-950 p-4 sm:p-5 font-mono text-[12px] sm:text-[13px] leading-7 text-slate-300 overflow-x-auto">
                    <p className="text-slate-500">public_html/</p>
                    <p>
                      ├── <span className="text-cyan-300">index.php</span> <span className="text-emerald-400">✓ uploaded</span>
                    </p>
                    <p>
                      ├── <span className="text-cyan-300">css/style.css</span> <span className="text-emerald-400">✓ uploaded</span>
                    </p>
                    <p>
                      ├── <span className="text-cyan-300">js/app.js</span> <span className="text-emerald-400">✓ uploaded</span>
                    </p>
                    <p>
                      └── <span className="text-cyan-300">images/</span> <span className="text-emerald-400">✓ 12 files</span>
                    </p>
                  </div>
                </div>
              </div>
            </RevealOnScroll>

            {/* SSL */}
            <RevealOnScroll delayMs={80}>
              <div className="h-full rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-7 flex flex-col">
                <div className="w-11 h-11 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <Lock className="w-5 h-5" />
                </div>
                <h3 className="mt-5 text-lg font-bold text-slate-900 dark:text-white">Free SSL, automatically</h3>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                  Every website is served over HTTPS — on your free subdomain and on your own domain.
                </p>
                <div className="mt-auto pt-6">
                  <div className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono">
                    <Lock className="w-3.5 h-3.5 text-emerald-500" />
                    <span className="text-emerald-600 dark:text-emerald-400">https://</span>
                    <span className="text-slate-700 dark:text-slate-300 truncate">yourname.{DOMAIN}</span>
                  </div>
                </div>
              </div>
            </RevealOnScroll>

            {/* Custom domain */}
            <RevealOnScroll delayMs={140}>
              <div className="h-full rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-7 flex flex-col">
                <div className="w-11 h-11 rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                  <Globe className="w-5 h-5" />
                </div>
                <h3 className="mt-5 text-lg font-bold text-slate-900 dark:text-white">Bring your own domain</h3>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                  Connect www.yourbrand.com — we show the exact DNS records to add.
                </p>
                <div className="mt-auto pt-6">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden text-[11px] font-mono">
                    <div className="grid grid-cols-[3.25rem,2.5rem,minmax(0,1fr)] gap-x-2.5 px-3 py-2 bg-slate-50 dark:bg-slate-950 text-slate-400">
                      <span>Type</span>
                      <span>Name</span>
                      <span>Points to</span>
                    </div>
                    <div className="grid grid-cols-[3.25rem,2.5rem,minmax(0,1fr)] gap-x-2.5 px-3 py-2 text-slate-700 dark:text-slate-300">
                      <span className="font-bold text-sky-600 dark:text-sky-400">CNAME</span>
                      <span className="truncate">www</span>
                      <span className="truncate">sites.{DOMAIN}</span>
                    </div>
                  </div>
                </div>
              </div>
            </RevealOnScroll>

            {/* Network */}
            <RevealOnScroll delayMs={80}>
              <div className="relative h-full rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-950 p-6 sm:p-7 flex flex-col overflow-hidden text-white">
                <div
                  className="absolute inset-0 opacity-40 [background-image:radial-gradient(rgba(148,163,184,0.35)_1px,transparent_1px)] [background-size:14px_14px] [mask-image:radial-gradient(ellipse_at_70%_80%,black,transparent_70%)]"
                  aria-hidden="true"
                />
                <span className="absolute right-8 bottom-6 w-2.5 h-2.5 rounded-full bg-cyan-400 shadow-[0_0_0_6px_rgba(34,211,238,0.15)] animate-pulse" />
                <span className="absolute right-20 bottom-12 w-2 h-2 rounded-full bg-indigo-400 shadow-[0_0_0_6px_rgba(129,140,248,0.15)] animate-pulse" />
                <span className="absolute right-10 bottom-20 w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_0_6px_rgba(52,211,153,0.15)] animate-pulse" />
                <div className="relative z-10 w-11 h-11 rounded-xl bg-white/10 flex items-center justify-center">
                  <Cloud className="w-5 h-5 text-cyan-300" />
                </div>
                <h3 className="relative z-10 mt-5 text-lg font-bold">Fast global delivery</h3>
                <p className="relative z-10 mt-2 text-sm text-slate-400">
                  Every website is delivered through data centers around the world, with DDoS protection.
                </p>
              </div>
            </RevealOnScroll>

            {/* No ads */}
            <RevealOnScroll delayMs={140}>
              <div className="h-full rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-7 flex flex-col">
                <div className="w-11 h-11 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <h3 className="mt-5 text-lg font-bold text-slate-900 dark:text-white">Zero forced ads</h3>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                  No banners, popups or &ldquo;Hosted by&rdquo; watermarks. Visitors see only your brand.
                </p>
              </div>
            </RevealOnScroll>

            {/* Dashboard */}
            <RevealOnScroll delayMs={200} className="md:col-span-2 lg:col-span-1">
              <div className="h-full rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-7 flex flex-col">
                <div className="w-11 h-11 rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center">
                  <LayoutDashboard className="w-5 h-5" />
                </div>
                <h3 className="mt-5 text-lg font-bold text-slate-900 dark:text-white">Clean, simple dashboard</h3>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                  Websites, files, databases, backups, visitor statistics and domains in one place.
                </p>
                <div className="mt-auto pt-6 space-y-1.5">
                  <div className="flex justify-between text-[11px] text-slate-500">
                    <span>Storage</span>
                    <span>{LIMITS.storageMb} MB free</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className="h-full w-1/4 rounded-full bg-gradient-to-r from-indigo-500 to-cyan-400" />
                  </div>
                </div>
              </div>
            </RevealOnScroll>
          </div>
        </div>
      </section>

      {/* ============================ HOW IT WORKS ============================ */}
      <section id="how-it-works" className="scroll-mt-20 py-20 sm:py-28 bg-slate-50 dark:bg-slate-900/40 border-y border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <SectionHeading
            eyebrow="How it works"
            title="From your computer to the internet in 3 steps"
            text="No servers to set up and nothing to install."
          />
          <div className="relative grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
            {[
              { icon: UserPlus, title: 'Create a free account', text: 'Sign up with Google or email. No credit card, no trial period.' },
              { icon: Globe, title: 'Pick your website name', text: `Click "Create Website" and choose a name like yourname.${DOMAIN}.` },
              { icon: Rocket, title: 'Upload and go live', text: 'Upload your files with the File Manager or FTP (index.php or index.html is the home page). Live with HTTPS.' },
            ].map((s, i) => (
              <RevealOnScroll key={s.title} delayMs={i * 90}>
                <div className="relative h-full text-center md:text-left rounded-3xl md:rounded-none md:bg-transparent bg-white dark:bg-slate-900 md:dark:bg-transparent border md:border-0 border-slate-200 dark:border-slate-800 p-6 md:p-0">
                  {i < 2 && (
                    <div
                      className="hidden md:block absolute top-9 left-[72px] -right-6 lg:-right-8 h-px bg-gradient-to-r from-indigo-400/50 via-indigo-400/35 to-indigo-400/50"
                      aria-hidden="true"
                    />
                  )}
                  <div className="relative z-10 mx-auto md:mx-0 w-[72px] h-[72px] rounded-2xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 shadow-xl shadow-indigo-500/10 flex items-center justify-center">
                    <s.icon className="w-7 h-7 text-indigo-600 dark:text-indigo-400" />
                    <span className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-indigo-600 text-white text-[11px] font-bold flex items-center justify-center ring-4 ring-slate-50 dark:ring-slate-900">
                      {i + 1}
                    </span>
                  </div>
                  <h3 className="mt-6 text-lg sm:text-xl font-bold text-slate-900 dark:text-white">{s.title}</h3>
                  <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">{s.text}</p>
                </div>
              </RevealOnScroll>
            ))}
          </div>
        </div>
      </section>

      {/* ============================ WHAT YOU CAN HOST ============================ */}
      <section className="py-20 sm:py-28 bg-white dark:bg-slate-950">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <SectionHeading
            eyebrow="Clear & honest"
            title="What you can host"
            text="PHP websites with MySQL, WordPress and HTML websites — on a fast server with free SSL."
          />
          <div className="grid grid-cols-1 md:grid-cols-5 gap-5">
            <RevealOnScroll className="md:col-span-3">
              <div className="h-full rounded-3xl border border-emerald-200 dark:border-emerald-500/20 bg-emerald-50/50 dark:bg-emerald-500/[0.04] p-6 sm:p-8">
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700 dark:text-emerald-400">Perfect for</p>
                <ul className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3.5 text-sm text-slate-800 dark:text-slate-200">
                  {[
                    'Portfolios & resumes',
                    'Business & shop pages',
                    'Landing pages',
                    'Coaching & event sites',
                    'PHP & MySQL projects',
                    'HTML / Bootstrap templates',
                    'React, Vue, Angular builds',
                    'WordPress blogs & shops',
                  ].map((t) => (
                    <li key={t} className="flex items-start gap-2.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      {t}
                    </li>
                  ))}
                </ul>
              </div>
            </RevealOnScroll>
            <RevealOnScroll delayMs={90} className="md:col-span-2">
              <div className="h-full rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-6 sm:p-8 flex flex-col">
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-slate-500">Not available yet</p>
                <ul className="mt-5 space-y-3.5 text-sm text-slate-600 dark:text-slate-400">
                  {['Email accounts', 'SSH access', 'Node.js & Python apps', 'Cron jobs'].map((t) => (
                    <li key={t} className="flex items-start gap-2.5">
                      <X className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                      {t}
                    </li>
                  ))}
                </ul>
                <p className="mt-auto pt-6 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Tip: for email on your own domain, use a mail service such as Zoho Mail or Google Workspace.
                </p>
              </div>
            </RevealOnScroll>
          </div>
        </div>
      </section>

      {/* ============================ PRICING ============================ */}
      <section className="relative py-20 sm:py-28 bg-slate-50 dark:bg-slate-900/40 border-y border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 h-[30rem] w-[50rem] rounded-full bg-indigo-500/10 blur-[100px] pointer-events-none" aria-hidden="true" />
        <div className={`relative ${USE_LIVE_PLANS ? 'max-w-6xl' : 'max-w-5xl'} mx-auto px-4 sm:px-6 lg:px-8`}>
          <SectionHeading eyebrow="Pricing" title={USE_LIVE_PLANS ? 'Simple pricing. Start free.' : 'Simple pricing. Start at $0.'} text="Start free. Upgrade a website when you need more." />
          {USE_LIVE_PLANS ? (
            <PlanCards signupHref={SIGNUP} />
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
            <RevealOnScroll>
              <div className="h-full rounded-[1.75rem] p-px bg-gradient-to-b from-indigo-500 via-sky-400 to-cyan-300 shadow-2xl shadow-indigo-500/20">
                <div className="h-full rounded-[1.7rem] bg-white dark:bg-slate-950 p-7 sm:p-9 flex flex-col">
                  <div className="flex items-center justify-between">
                    <p className="font-bold text-slate-900 dark:text-white">Free</p>
                    <span className="px-2.5 py-1 rounded-full bg-indigo-600 text-white text-[11px] font-bold">Available now</span>
                  </div>
                  <p className="mt-6 flex items-end gap-2">
                    <span className="text-5xl sm:text-6xl font-extrabold tracking-tight text-slate-900 dark:text-white">$0</span>
                    <span className="pb-2 text-slate-500 font-medium">/ forever</span>
                  </p>
                  <ul className="mt-8 space-y-3.5 text-sm text-slate-700 dark:text-slate-300 flex-1">
                    {[
                      '1 website',
                      '5 GB SSD storage',
                      'PHP 8.4 + 1 MySQL database',
                      `Free subdomain on ${DOMAIN}`,
                      'Connect your own domain',
                      'Free SSL (HTTPS)',
                      'No forced ads',
                    ].map((t) => (
                      <li key={t} className="flex items-start gap-3">
                        <span className="w-5 h-5 rounded-full bg-indigo-600/10 flex items-center justify-center shrink-0">
                          <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                        </span>
                        {t}
                      </li>
                    ))}
                  </ul>
                  <Link
                    href={SIGNUP}
                    className="mt-9 inline-flex items-center justify-center gap-2 px-6 py-4 rounded-2xl bg-slate-950 dark:bg-white text-white dark:text-slate-950 font-bold text-sm hover:-translate-y-0.5 transition-all"
                  >
                    Get started free <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              </div>
            </RevealOnScroll>

            <RevealOnScroll delayMs={90}>
              <div className="h-full rounded-[1.75rem] border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 p-7 sm:p-9 flex flex-col">
                <div className="flex items-center justify-between">
                  <p className="font-bold text-slate-900 dark:text-white">Premium</p>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-bold">
                    <Clock className="w-3 h-3" /> Coming soon
                  </span>
                </div>
                <p className="mt-6 text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-400 dark:text-slate-500">Soon</p>
                <ul className="mt-8 space-y-3.5 text-sm text-slate-500 dark:text-slate-400 flex-1">
                  {['3 to 10 websites', 'Up to 30 GB storage', 'Automatic daily backups', 'Never paused for inactivity', 'More MySQL databases'].map((t) => (
                    <li key={t} className="flex items-start gap-3">
                      <Clock className="w-4 h-4 shrink-0 mt-0.5" />
                      {t}
                    </li>
                  ))}
                </ul>
                <p className="mt-6 text-xs text-slate-500">No payments are taken today. Plans may change.</p>
                <Link
                  href="/premium-hosting/"
                  className="mt-4 inline-flex items-center justify-center gap-2 px-6 py-4 rounded-2xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 font-semibold text-sm hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  View pricing
                </Link>
              </div>
            </RevealOnScroll>
          </div>
          )}
        </div>
      </section>

      {/* ============================ FAQ ============================ */}
      <section className="py-20 sm:py-28 bg-white dark:bg-slate-950">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14">
          <div className="lg:col-span-4 space-y-4 lg:sticky lg:top-28 self-start">
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/10 text-[11px] font-bold uppercase tracking-[0.16em] text-indigo-600 dark:text-indigo-300">
              <HelpCircle className="w-3.5 h-3.5" /> FAQ
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">Questions? Answers.</h2>
            <p className="text-slate-600 dark:text-slate-400">Can&apos;t find what you are looking for? Our team is happy to help.</p>
            <Link
              href="/contact/"
              className="inline-flex items-center gap-2 text-sm font-bold text-indigo-600 dark:text-indigo-400 hover:gap-3 transition-all"
            >
              Contact support <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
          <div className="lg:col-span-8">
            <FaqAccordion items={faqs} />
          </div>
        </div>
      </section>

      {/* ============================ FINAL CTA ============================ */}
      <section className="px-4 sm:px-6 lg:px-8 pb-20 sm:pb-28 bg-white dark:bg-slate-950">
        <div className="relative isolate max-w-6xl mx-auto overflow-hidden rounded-[2rem] bg-slate-950 px-6 py-14 sm:px-16 sm:py-20 text-center text-white">
          <div className="absolute -z-10 left-1/2 top-0 h-80 w-[48rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-indigo-600/40 blur-[100px]" aria-hidden="true" />
          <div className="absolute -z-10 right-0 bottom-0 h-64 w-64 translate-x-1/3 translate-y-1/3 rounded-full bg-cyan-500/30 blur-[90px]" aria-hidden="true" />
          <h2 className="text-3xl sm:text-5xl font-extrabold tracking-tight">Your website can be live today.</h2>
          <p className="mt-4 text-base sm:text-lg text-slate-300 max-w-xl mx-auto">
            Create a free account, choose a name, upload your files. That&apos;s all it takes.
          </p>
          <div className="mt-9 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
            <Link
              href={SIGNUP}
              className="group inline-flex items-center justify-center gap-2 px-7 py-4 rounded-2xl bg-white text-slate-950 font-bold text-sm sm:text-base hover:-translate-y-0.5 transition-all"
            >
              Create your free website
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
            </Link>
            <Link
              href="/free-hosting/"
              className="inline-flex items-center justify-center gap-2 px-7 py-4 rounded-2xl border border-white/15 bg-white/5 hover:bg-white/10 font-semibold text-sm sm:text-base transition"
            >
              See plan details
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
