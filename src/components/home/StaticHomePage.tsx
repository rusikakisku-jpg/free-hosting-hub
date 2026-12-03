import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle2,
  Cloud,
  FileArchive,
  FolderUp,
  Globe,
  LayoutDashboard,
  Lock,
  Rocket,
  ShieldCheck,
  Sparkles,
  UserPlus,
  XCircle,
  Zap,
} from 'lucide-react';
import { FaqAccordion } from '@/components/FaqAccordion';
import { RevealOnScroll } from '@/components/RevealOnScroll';

/**
 * Homepage for the current offer: FREE STATIC website hosting (HTML/CSS/JS on Cloudflare R2).
 * Edit the values below if your hosting domain or limits change
 * (limits must match the STATIC_MAX_* variables in Cloudflare).
 */
const FREE_SITE_DOMAIN = 'fhhubs.com';
const FREE_LIMITS = {
  websites: 3,
  storageMb: 100,
  fileMb: 10,
  filesPerSite: 2000,
};
const SIGNUP_HREF = '/login/?mode=signup';

const features = [
  {
    icon: Lock,
    title: 'Free SSL (HTTPS) on Every Site',
    desc: 'Every website gets HTTPS automatically — on your free subdomain and on your own connected domain.',
    accent: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10',
  },
  {
    icon: Cloud,
    title: "Served From Cloudflare's Global Network",
    desc: 'Your files are stored on Cloudflare R2 and delivered from Cloudflare data centers around the world.',
    accent: 'text-indigo-600 dark:text-indigo-400 bg-indigo-500/10',
  },
  {
    icon: ShieldCheck,
    title: 'Zero Forced Ads',
    desc: 'We never inject banners, popups or "Hosted by" watermarks. Your website shows only your content.',
    accent: 'text-amber-600 dark:text-amber-400 bg-amber-500/10',
  },
  {
    icon: FileArchive,
    title: 'Upload Files, a Folder or a ZIP',
    desc: 'No FTP or Git needed. Pick your files, your whole website folder, or a single ZIP — it goes live instantly.',
    accent: 'text-cyan-600 dark:text-cyan-400 bg-cyan-500/10',
  },
  {
    icon: Globe,
    title: 'Free Subdomain + Your Own Domain',
    desc: `Start on yourname.${FREE_SITE_DOMAIN} and connect your own domain (like www.yourbrand.com) whenever you are ready.`,
    accent: 'text-rose-600 dark:text-rose-400 bg-rose-500/10',
  },
  {
    icon: LayoutDashboard,
    title: 'Simple Dashboard',
    desc: 'Create websites, manage files, check storage and connect domains from one clean, beginner-friendly dashboard.',
    accent: 'text-purple-600 dark:text-purple-400 bg-purple-500/10',
  },
];

const canHost = [
  'Portfolio, resume and personal websites',
  'Business, shop and landing pages',
  'Coaching, event and college project sites',
  'HTML / CSS / Bootstrap / Tailwind templates',
  'React, Vue, Angular, Svelte builds (the build / dist folder)',
  'Docs, blogs made with static site generators (Hugo, Jekyll, Astro…)',
];

const notYet = [
  'PHP scripts and WordPress',
  'MySQL / database hosting',
  'Email accounts (you@yourdomain.com)',
  'Server-side code (Node.js / Python backends)',
];

const staticFaqs = [
  {
    q: 'Is it really free?',
    a: `Yes. The free plan costs $0, needs no credit card and shows no ads on your website. You get up to ${FREE_LIMITS.websites} websites and ${FREE_LIMITS.storageMb} MB of storage.`,
  },
  {
    q: 'What is a "static" website?',
    a: 'A static website is made of ready files — HTML, CSS, JavaScript, images, fonts, PDFs. The browser shows these files directly. Most portfolios, landing pages and business pages are static.',
  },
  {
    q: 'Can I run WordPress, PHP or MySQL?',
    a: 'Not right now. We currently offer static hosting only. Your site can still use JavaScript and connect to outside services (for example Firebase, Supabase, Google Forms or Formspree) for forms and data.',
  },
  {
    q: 'How do I upload my website?',
    a: 'Create a website in the dashboard, open Files and upload your files, your website folder, or one ZIP file. Your home page must be named index.html.',
  },
  {
    q: 'Can I host a React / Vue / Angular app?',
    a: 'Yes. Run the build command on your computer (for example npm run build) and upload the build or dist folder, or a ZIP of it.',
  },
  {
    q: 'Can I use my own domain name?',
    a: `Yes. Connect a domain you own (for example www.yourbrand.com) from the dashboard. We show you the DNS records to add at your domain provider, and HTTPS is set up automatically.`,
  },
  {
    q: 'What is not allowed?',
    a: 'Phishing, scams, malware, illegal content and spam are strictly forbidden. Such websites are suspended or deleted without notice. You can report abuse from our Abuse page.',
  },
];

function BrowserPreview() {
  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl shadow-indigo-500/10 overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80">
        <span className="w-2.5 h-2.5 rounded-full bg-rose-400" />
        <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
        <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
        <div className="ml-3 flex-1 flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white dark:bg-slate-800 text-[11px] font-mono text-slate-600 dark:text-slate-300">
          <Lock className="w-3 h-3 text-emerald-500" /> https://yourname.{FREE_SITE_DOMAIN}
        </div>
      </div>
      <div className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <p className="text-sm font-bold text-slate-900 dark:text-white">My Website — Files</p>
          <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" /> Live
          </span>
        </div>
        <ul className="space-y-2 text-xs font-mono">
          {[
            ['index.html', '4.2 KB'],
            ['about.html', '3.1 KB'],
            ['css/style.css', '12.8 KB'],
            ['js/app.js', '8.4 KB'],
            ['images/logo.png', '22.5 KB'],
          ].map(([name, size]) => (
            <li
              key={name}
              className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200"
            >
              <span>{name}</span>
              <span className="text-slate-400">{size}</span>
            </li>
          ))}
        </ul>
        <div className="grid grid-cols-3 gap-2 text-[11px] font-bold">
          {[
            { icon: FileArchive, label: 'Upload ZIP' },
            { icon: FolderUp, label: 'Upload Folder' },
            { icon: Globe, label: 'Own Domain' },
          ].map((b) => (
            <div
              key={b.label}
              className="flex flex-col items-center gap-1 py-2.5 rounded-xl bg-indigo-600 text-white shadow-md shadow-indigo-600/20"
            >
              <b.icon className="w-4 h-4" />
              {b.label}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function StaticHomePage() {
  return (
    <>
      {/* HERO */}
      <section className="relative overflow-hidden bg-grid-pattern pt-12 pb-20 sm:pt-16 sm:pb-28">
        <div className="absolute inset-0 bg-hero-glow pointer-events-none" />
        <div className="absolute -top-24 -left-24 w-80 h-80 rounded-full bg-indigo-500/15 dark:bg-indigo-500/20 blur-3xl pointer-events-none animate-blob" />
        <div className="absolute top-1/3 -right-24 w-80 h-80 rounded-full bg-cyan-400/15 dark:bg-cyan-500/15 blur-3xl pointer-events-none animate-blob" />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-7 space-y-6">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200/80 dark:border-indigo-800/70 text-indigo-700 dark:text-indigo-300 text-xs font-semibold shadow-sm">
                <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                Free Static Website Hosting &bull; No Credit Card Required
              </div>

              <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-[1.08]">
                Put Your Website Online —{' '}
                <span className="text-gradient">Free, in Minutes</span>
              </h1>

              <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
                Upload your <strong className="text-slate-900 dark:text-white">HTML, CSS, JavaScript and images</strong> — or a
                single <strong className="text-slate-900 dark:text-white">ZIP</strong> — and get a free subdomain with{' '}
                <strong className="text-slate-900 dark:text-white">HTTPS</strong>, served from Cloudflare&apos;s global network.{' '}
                <strong className="text-slate-900 dark:text-white">No ads, no credit card.</strong>
              </p>

              <div className="flex flex-wrap gap-2.5 pt-1">
                {['Free SSL', 'Cloudflare Network', 'ZIP & Folder Upload', 'Connect Your Domain'].map((pill) => (
                  <span
                    key={pill}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 shadow-sm"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    {pill}
                  </span>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Link
                  href={SIGNUP_HREF}
                  className="group inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm shadow-lg shadow-indigo-600/30 hover:-translate-y-0.5 transition-all"
                >
                  Create Free Website
                  <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                </Link>
                <a
                  href="#how-it-works"
                  className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-semibold text-sm hover:-translate-y-0.5 transition-all"
                >
                  How It Works
                </a>
              </div>
            </div>

            <div className="lg:col-span-5 relative">
              <div className="animate-float-slow relative">
                <BrowserPreview />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* WHAT YOU CAN HOST */}
      <section className="py-16 sm:py-20 border-y border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <RevealOnScroll className="text-center max-w-2xl mx-auto space-y-3 mb-12">
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
              Clear &amp; Honest
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              What You Can Host
            </h2>
            <p className="text-slate-600 dark:text-slate-300 text-sm sm:text-base">
              We host static websites — sites made of ready files that the browser shows directly.
            </p>
          </RevealOnScroll>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 max-w-5xl mx-auto">
            <div className="rounded-3xl border border-indigo-500/40 bg-gradient-to-br from-indigo-50 via-white to-cyan-50/70 dark:from-indigo-950/50 dark:via-slate-900 dark:to-slate-900 p-6 sm:p-8 space-y-4 shadow-lg">
              <p className="text-xs font-bold uppercase tracking-widest text-emerald-600 dark:text-emerald-400">Works Great</p>
              <ul className="space-y-3 text-sm font-medium text-slate-800 dark:text-slate-200">
                {canHost.map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 p-6 sm:p-8 space-y-4">
              <p className="text-xs font-bold uppercase tracking-widest text-slate-500">Not Available Yet</p>
              <ul className="space-y-3 text-sm text-slate-600 dark:text-slate-400">
                {notYet.map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-200 dark:border-slate-800">
                Tip: static sites can still use forms and data through outside services such as Google Forms, Formspree, Firebase or
                Supabase.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* FEATURES */}
      <section className="py-20 sm:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <RevealOnScroll className="text-center max-w-2xl mx-auto space-y-3 mb-14">
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">Features</span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Everything a Static Website Needs
            </h2>
          </RevealOnScroll>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {features.map((item, idx) => (
              <RevealOnScroll key={item.title} delayMs={idx * 70}>
                <div className="group h-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 hover:border-indigo-500/50 hover:shadow-xl hover:shadow-indigo-500/5 hover:-translate-y-1 transition-all duration-300">
                  <div
                    className={`w-12 h-12 rounded-xl flex items-center justify-center mb-5 transition-transform duration-300 group-hover:scale-110 ${item.accent}`}
                  >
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

      {/* HOW IT WORKS */}
      <section
        id="how-it-works"
        className="py-20 bg-slate-100/80 dark:bg-slate-900/40 border-y border-slate-200 dark:border-slate-800 scroll-mt-20"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <RevealOnScroll className="text-center max-w-2xl mx-auto space-y-3 mb-14">
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">3 Simple Steps</span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              From Files on Your Computer to a Live Website
            </h2>
          </RevealOnScroll>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            {[
              {
                step: '01',
                icon: UserPlus,
                title: 'Create a Free Account',
                desc: 'Sign up with Google or your email. No credit card and no trial period.',
              },
              {
                step: '02',
                icon: Globe,
                title: 'Choose Your Website Name',
                desc: `Open "Static Websites" in your dashboard and pick a name like yourname.${FREE_SITE_DOMAIN}.`,
              },
              {
                step: '03',
                icon: Rocket,
                title: 'Upload & Go Live',
                desc: 'Upload your files, folder or ZIP (with index.html as the home page). Your website is live with HTTPS right away.',
              },
            ].map((item, idx) => (
              <RevealOnScroll key={item.step} delayMs={idx * 90}>
                <div className="group relative h-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 p-7 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300">
                  <span className="text-4xl font-black text-slate-200 dark:text-slate-800 absolute top-5 right-6 select-none">
                    {item.step}
                  </span>
                  <div className="w-11 h-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center mb-5 shadow-md shadow-indigo-600/20">
                    <item.icon className="w-5 h-5" />
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">{item.title}</h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{item.desc}</p>
                </div>
              </RevealOnScroll>
            ))}
          </div>
        </div>
      </section>

      {/* FREE PLAN */}
      <section className="py-20 sm:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <RevealOnScroll className="text-center max-w-2xl mx-auto space-y-3 mb-12">
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">Pricing</span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              One Simple Plan: Free
            </h2>
          </RevealOnScroll>
          <RevealOnScroll className="max-w-lg mx-auto">
            <div className="rounded-3xl border border-indigo-500/40 bg-white dark:bg-slate-900 p-8 shadow-xl shadow-indigo-500/10 space-y-6">
              <div className="flex items-end justify-between gap-4">
                <div>
                  <p className="text-sm font-bold text-indigo-600 dark:text-indigo-400">Free Static</p>
                  <p className="text-4xl font-extrabold text-slate-900 dark:text-white">
                    $0 <span className="text-base font-semibold text-slate-500">/ forever</span>
                  </p>
                </div>
                <Zap className="w-10 h-10 text-indigo-500" />
              </div>
              <ul className="space-y-3 text-sm text-slate-700 dark:text-slate-200">
                {[
                  `Up to ${FREE_LIMITS.websites} websites`,
                  `${FREE_LIMITS.storageMb} MB storage (shared by your websites)`,
                  `Files up to ${FREE_LIMITS.fileMb} MB each, ${FREE_LIMITS.filesPerSite} files per website`,
                  `Free subdomain: yourname.${FREE_SITE_DOMAIN}`,
                  'Connect your own domain',
                  'Free SSL (HTTPS)',
                  'No forced ads',
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              <Link
                href={SIGNUP_HREF}
                className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm shadow-lg shadow-indigo-600/30 transition-all"
              >
                Get Started Free <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </RevealOnScroll>
        </div>
      </section>

      {/* FAQ */}
      <section className="py-16 bg-slate-100/70 dark:bg-slate-900/30 border-t border-slate-200 dark:border-slate-800">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center space-y-3 mb-10">
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">FAQ</span>
            <h2 className="text-3xl font-extrabold text-slate-900 dark:text-white">Frequently Asked Questions</h2>
          </div>
          <FaqAccordion items={staticFaqs} />
        </div>
      </section>

      {/* FINAL CTA */}
      <section className="py-20">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="rounded-3xl bg-gradient-to-br from-indigo-600 to-cyan-600 p-10 text-center text-white shadow-2xl shadow-indigo-600/30 space-y-5">
            <h2 className="text-3xl sm:text-4xl font-extrabold">Your Website Can Be Live Today</h2>
            <p className="text-indigo-100 max-w-xl mx-auto">
              Create a free account, choose a name, upload your files. That&apos;s it.
            </p>
            <Link
              href={SIGNUP_HREF}
              className="inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-xl bg-white text-indigo-700 font-bold text-sm hover:-translate-y-0.5 transition-all"
            >
              Create Free Website <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
