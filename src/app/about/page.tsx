import type { Metadata } from 'next';
import { Globe, HeartHandshake, Server, ShieldCheck } from 'lucide-react';
import { CtaBanner } from '@/components/CtaBanner';

export const metadata: Metadata = {
  title: 'About Us',
  description:
    'Learn how Free Hosting Hub delivers fast, ad-free web hosting to developers, students, and creators around the world.',
};

export default function AboutPage() {
  return (
    <>
      <section className="bg-grid-pattern pt-14 pb-16 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-4">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-xs font-bold">
            Our Mission
          </span>
          <h1 className="text-4xl sm:text-5xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Making Web Hosting Accessible to Everyone
          </h1>
          <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed">
            Free Hosting Hub was built on a simple belief: learning to code, launching a portfolio, or testing a startup idea should never be blocked by monthly hosting bills or intrusive forced ads.
          </p>
        </div>
      </section>

      <section className="py-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-2 gap-6">
          {[
            {
              icon: Server,
              title: 'Clustered Cloud Reliability',
              desc: 'Our hosting infrastructure distributes web traffic, MySQL databases, and Anycast DNS across resilient server clusters for consistent 99.9% uptime.',
            },
            {
              icon: HeartHandshake,
              title: 'How Free Hosting Stays Sustainable',
              desc: 'We never sell user data or inject ads onto your sites. Free Hosting Hub is funded by optional Super Cloud and Business Turbo upgrades for high-traffic projects.',
            },
            {
              icon: ShieldCheck,
              title: 'Safety & Abuse Prevention',
              desc: 'Automated isolation and proactive monitoring keep phishing, malware, and spam off our network — ensuring clean IP reputation for legitimate websites.',
            },
            {
              icon: Globe,
              title: 'Built for Modern Edge Workflows',
              desc: 'Combine Free Hosting Hub origin hosting with Cloudflare DNS and Free SSL to serve visitors worldwide with low latency and full HTTPS security.',
            },
          ].map((card) => (
            <div
              key={card.title}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 sm:p-7 space-y-3"
            >
              <div className="w-11 h-11 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                <card.icon className="w-5 h-5" />
              </div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">{card.title}</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{card.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <CtaBanner />
    </>
  );
}
