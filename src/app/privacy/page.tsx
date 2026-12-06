import PrivacyContent from '@/components/legal/PrivacyContent';
import type { Metadata } from 'next';
import { siteConfig } from '@/config/site';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'How Free Hosting Hub collects, protects, and handles account and telemetry data.',
};

// Earlier version, kept for reference.
function LegacyPrivacyPage() {
  return (
    <section className="py-14 sm:py-20">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        <div className="border-b border-slate-200 dark:border-slate-800 pb-6 space-y-2">
          <p className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">Legal</p>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white">Privacy Policy</h1>
          <p className="text-xs text-slate-500">Last updated: December 2026</p>
        </div>

        <div className="space-y-6 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          <section className="space-y-2">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">1. Data We Collect</h2>
            <p>
              We collect only the information needed to provision and secure your hosting accounts: your name, email address, hashed authentication credentials, domain configurations, and standard server access logs for DDoS and abuse prevention.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">2. Zero Data Selling &amp; Zero Forced Ads</h2>
            <p>
              Free Hosting Hub never sells your personal email or website visitor data to third-party brokers, and never injects advertising trackers onto websites hosted on our network.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">3. Security &amp; Retention</h2>
            <p>
              All portal connections are served over HTTPS/TLS. You may request account deletion or data export anytime by contacting{' '}
              <span className="font-mono text-slate-900 dark:text-white">{siteConfig.email.support}</span>.
            </p>
          </section>
        </div>
      </div>
    </section>
  );
}

export default function PrivacyPage() {
  return <PrivacyContent />;
}
