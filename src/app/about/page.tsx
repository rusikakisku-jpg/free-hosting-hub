import type { Metadata } from 'next';
import { Globe, HeartHandshake, Server, ShieldCheck } from 'lucide-react';
import { PageHeader } from '@/components/PageHeader';
import AboutContent from '@/components/legal/AboutContent';

export const metadata: Metadata = {
  title: 'About Us',
  description:
    'Learn how Free Hosting Hub delivers fast, ad-free web hosting to developers, students, and creators around the world.',
};

// Earlier version, kept for reference (some of its claims were not accurate).
function LegacyAboutPage() {
  return (
    <>
      <PageHeader
        badge="Our Mission"
        title="Making Web Hosting Accessible"
        highlight="to Everyone"
        description="Free Hosting Hub was built on a simple belief: learning to code, launching a portfolio, or testing a startup idea should never be blocked by monthly hosting bills or intrusive forced ads."
        breadcrumb="About Us"
      />

      <section className="py-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-2 gap-6">
          {[
            {
              icon: Server,
              title: 'Clustered Cloud Reliability',
              desc: 'Websites run on our own Linux hosting server with PHP 8.3 and MySQL, monitored around the clock, and are delivered through Cloudflare\'s global network with DDoS protection.',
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
    </>
  );
}

export default function AboutPage() {
  return <AboutContent />;
}
