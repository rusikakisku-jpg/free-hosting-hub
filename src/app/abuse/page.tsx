import AcceptableUseContent from '@/components/legal/AcceptableUseContent';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import { siteConfig } from '@/config/site';

export const metadata: Metadata = {
  title: 'Acceptable Use & Report Abuse',
  description: 'Acceptable Use Policy and instructions to report phishing, malware, or copyright abuse on Free Hosting Hub.',
};

// Earlier version, kept for reference.
function LegacyAbusePage() {
  return (
    <section className="py-14 sm:py-20">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        <div className="border-b border-slate-200 dark:border-slate-800 pb-6 space-y-3">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-bold">
            <ShieldAlert className="w-3.5 h-3.5" />
            Trust &amp; Safety
          </span>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white">
            Acceptable Use Policy &amp; Abuse Reporting
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Zero tolerance for phishing, malware, spam, or illegal content so legitimate sites stay fast and trusted.
          </p>
        </div>

        <div className="space-y-6 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          <section className="space-y-2">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">Prohibited Activities</h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>Phishing pages, credential harvesting, or brand impersonation.</li>
              <li>Malware hosting, botnet command-and-control, or cryptocurrency miners.</li>
              <li>Bulk unsolicited email / spam scripts, open proxies, or DDoS tools.</li>
              <li>File storage dumps, pirated software distribution, or copyright infringement.</li>
            </ul>
          </section>

          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-6 space-y-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">How to Report Abuse</h2>
            <p>
              If you spot a domain hosted on Free Hosting Hub violating these rules, please email{' '}
              <span className="font-mono font-semibold text-slate-900 dark:text-white">{siteConfig.email.abuse}</span>{' '}
              with the exact URL and evidence, or submit a ticket via our{' '}
              <Link href="/contact/" className="text-indigo-600 dark:text-indigo-400 underline">
                Contact Form
              </Link>
              .
            </p>
          </section>
        </div>
      </div>
    </section>
  );
}

export default function AbusePage() {
  return <AcceptableUseContent />;
}
