import React from 'react';
import Link from 'next/link';
import { Cloud, HeartHandshake, Server, ShieldCheck } from 'lucide-react';
import { PageHeader } from '@/components/PageHeader';
import { legal, legalPages } from '@/config/legal';

/** About page: only facts about how the service works today. */
export default function AboutContent() {
  const cards = [
    {
      icon: Server,
      title: 'Our own hosting server',
      desc: 'Websites run on our own Linux server (in the European Union, managed with the HestiaCP control panel) with PHP 8.3 and MySQL. Each website has its own hosting account, files, database and FTP login.',
    },
    {
      icon: Cloud,
      title: 'Delivered through Cloudflare',
      desc: 'Our website, dashboard, DNS and free SSL certificates run on Cloudflare, which also protects hosted websites against attacks and serves them through its global network.',
    },
    {
      icon: ShieldCheck,
      title: 'Safety first',
      desc: 'Files are scanned for malware automatically, sending email from PHP is blocked to stop spam, and phishing or malware websites are removed. See our Acceptable Use Policy.',
    },
    {
      icon: HeartHandshake,
      title: 'How the free plan is paid for',
      desc: 'We do not sell personal data and we never add ads to websites you host with us. The service is funded by optional paid plans and, where switched on, ads on some public pages of our own website.',
    },
  ];

  return (
    <>
      <PageHeader
        badge="About us"
        title="Simple, honest"
        highlight="website hosting"
        description={`${legal.brand} gives students, creators and small businesses a free place to host a PHP, MySQL or HTML website, with a clear dashboard, File Manager, FTP and free SSL — without forced ads.`}
        breadcrumb="About Us"
      />

      <section className="py-14">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {cards.map((card) => (
              <div key={card.title} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 sm:p-7 space-y-3">
                <div className="w-11 h-11 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <card.icon className="w-5 h-5" />
                </div>
                <h2 className="text-xl font-bold text-slate-900 dark:text-white">{card.title}</h2>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{card.desc}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-6 space-y-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">What we do not promise</h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>We do not guarantee a particular uptime. We monitor our server and fix problems as fast as we can.</li>
                <li>Backups are stored on our hosting server. Always keep your own copy of important files and databases.</li>
                <li>Free websites have limits and are paused after a long time without signing in (details in the <Link href="/terms/#inactivity" className="text-indigo-600 dark:text-indigo-400 underline">Terms</Link>).</li>
              </ul>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 space-y-3 text-sm text-slate-600 dark:text-slate-300">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">Contact &amp; policies</h2>
              <p>
                Support: <Link href="/contact/" className="text-indigo-600 dark:text-indigo-400 underline">contact form</Link> or{' '}
                <a href={`mailto:${legal.emails.support}`} className="text-indigo-600 dark:text-indigo-400 underline">{legal.emails.support}</a>
                {legal.legalName ? ` · Operated by ${legal.legalName}` : ''}
                {legal.postalAddress ? ` · ${legal.postalAddress}` : ''}
              </p>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {legalPages.map((p) => (
                  <li key={p.href}>
                    <Link href={p.href} className="text-indigo-600 dark:text-indigo-400 hover:underline">
                      {p.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
