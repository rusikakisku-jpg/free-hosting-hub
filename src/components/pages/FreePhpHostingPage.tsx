import React from 'react';
import Link from 'next/link';
import { ArrowRight, Ban, CheckCircle2, Cloud, FileArchive, Globe, Lock, ShieldCheck, XCircle } from 'lucide-react';
import { staticHosting } from '@/config/staticHosting';

const { freeSiteDomain, signupHref } = staticHosting;

const specs = [
  { label: 'Websites', value: '1 website', note: 'With its own hosting account, FTP login and files.' },
  { label: 'Storage', value: '5 GB SSD', note: 'For your website files, uploads and database.' },
  { label: 'PHP & MySQL', value: 'PHP 8.4 + 1 database', note: 'Manage your database with phpMyAdmin.' },
  { label: 'Free Subdomain', value: `yourname.${freeSiteDomain}`, note: 'Pick any free name when you create a website.' },
  { label: 'Your Own Domain', value: '1 per website', note: 'Connect a domain you already own, like www.yourbrand.com.' },
  { label: 'SSL (HTTPS)', value: 'Free & automatic', note: 'On your free subdomain and on connected domains.' },
  { label: 'Ads', value: 'None', note: 'We never add banners, popups or watermarks to your site.' },
  { label: 'Price', value: '₹0 / forever', note: 'No credit card. Stays online while you sign in at least once a month.' },
];

const allowedTypes = [
  'PHP websites and apps (PHP 8.4), WordPress, Laravel, CodeIgniter…',
  'MySQL database with phpMyAdmin',
  'HTML, CSS, JavaScript, images, fonts and media',
  'Build output of React, Vue, Angular, Svelte, Astro…',
  'Upload with the File Manager or FTP (FileZilla), with backups and free SSL',
];

const blockedTypes = [
  'Phishing, scams, malware and spam (files are scanned automatically)',
  'Sending email from PHP (mail) and SSH access',
  'Node.js, Python or other long-running server programs',
  'File storage or download sites, crypto mining, proxies'
];

export default function FreePhpHostingPage() {
  return (
    <>
      <section className="bg-grid-pattern pt-14 pb-16 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl space-y-5">
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400 text-xs font-bold">
              <ShieldCheck className="w-4 h-4" />
              $0 / Forever &bull; Zero Forced Ads
            </span>
            <h1 className="text-4xl sm:text-5xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Free PHP &amp; MySQL Hosting <span className="text-gradient">Made Simple</span>
            </h1>
            <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed">
              Host your business website, blog, shop or PHP project for free: PHP 8.4, a MySQL database, File Manager, FTP, backups and free SSL — delivered through Cloudflare&apos;s global network.
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                href={signupHref}
                className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold shadow-lg shadow-indigo-600/25 transition"
              >
                Create Free Website
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href="/premium-hosting/"
                className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition"
              >
                Pricing
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="py-16 sm:py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-12 space-y-2">
            <h2 className="text-3xl font-extrabold text-slate-900 dark:text-white">Free Plan Details</h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300">Clear limits — no hidden paywalls.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {specs.map((spec) => (
              <div
                key={spec.label}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 flex items-start gap-3.5"
              >
                <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">{spec.label}</p>
                  <p className="text-lg font-extrabold text-slate-900 dark:text-white mt-0.5 break-words">{spec.value}</p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{spec.note}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="py-16 bg-slate-100/70 dark:bg-slate-900/40 border-y border-slate-200 dark:border-slate-800">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-4">
            <p className="text-xs font-bold uppercase tracking-widest text-emerald-600 dark:text-emerald-400">You Can Host</p>
            <ul className="space-y-3 text-sm text-slate-700 dark:text-slate-200">
              {allowedTypes.map((t) => (
                <li key={t} className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-4">
            <p className="text-xs font-bold uppercase tracking-widest text-rose-600 dark:text-rose-400">Not Allowed</p>
            <ul className="space-y-3 text-sm text-slate-700 dark:text-slate-200">
              {blockedTypes.map((t) => (
                <li key={t} className="flex items-start gap-2.5">
                  <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  <span>{t}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-200 dark:border-slate-800">
              Need email on your domain? Use a mail service such as Zoho Mail or Google Workspace. Need more websites or storage? Paid plans add daily backups too.
            </p>
          </div>
        </div>
      </section>

      <section className="py-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {[
            { icon: FileArchive, title: 'Backups', text: 'Back up your files and databases any time and restore them with one click.' },
            { icon: Cloud, title: 'Cloudflare Network', text: "Every website is delivered through Cloudflare's global network with DDoS protection." },
            { icon: Lock, title: 'HTTPS Included', text: 'Free SSL certificates are created automatically for every website.' },
            { icon: Globe, title: 'Your Own Domain', text: 'Connect www.yourbrand.com by adding the DNS record shown in your dashboard.' },
          ].map((card) => (
            <div key={card.title} className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3">
              <card.icon className="w-7 h-7 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-bold text-slate-900 dark:text-white">{card.title}</h3>
              <p className="text-sm text-slate-600 dark:text-slate-300">{card.text}</p>
            </div>
          ))}
        </div>
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 mt-12">
          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 text-sm text-amber-800 dark:text-amber-300 flex items-start gap-3">
            <Ban className="w-5 h-5 shrink-0 mt-0.5" />
            <p>
              Phishing, scams, malware, illegal content and spam are strictly forbidden. Such websites are suspended or deleted without
              notice. See something bad?{' '}
              <Link href="/abuse/" className="font-bold underline">
                Report abuse
              </Link>
              .
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
