import TermsContent from '@/components/legal/TermsContent';
import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Terms of Service',
  description: 'Terms of Service governing the use of Free Hosting Hub web hosting and services.',
};

// Earlier version, kept for reference.
function LegacyTermsPage() {
  return (
    <section className="py-14 sm:py-20">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        <div className="border-b border-slate-200 dark:border-slate-800 pb-6 space-y-2">
          <p className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">Legal</p>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white">Terms of Service</h1>
          <p className="text-xs text-slate-500">Last updated: December 2026</p>
        </div>

        <div className="space-y-6 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          <section className="space-y-2">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">1. Acceptance of Terms</h2>
            <p>
              By registering an account or hosting a website with Free Hosting Hub, you agree to comply with these Terms of Service and our{' '}
              <Link href="/abuse/" className="text-indigo-600 dark:text-indigo-400 underline">
                Acceptable Use Policy
              </Link>
              .
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">2. Free Hosting Fair Usage</h2>
            <p>
              Free Forever accounts include 5 GB SSD storage, unmetered bandwidth subject to fair-use server stability, 50,000 daily hits, and one free website per person (more websites are available on paid plans). Free Hosting Hub is intended for legitimate websites—not raw file archiving, proxy tunneling, or automated scraping.
            </p>
            <p>
              <strong className="text-slate-900 dark:text-white">Inactive free accounts.</strong> Free websites stay online as long as the owner signs in to the dashboard regularly. By default, after 30 days without activity we send a warning email; after 37 days the free websites are paused (signing in reactivates them instantly, files and databases are kept); after 60 days we send a final notice; and after 67 days the paused free websites, with their files and databases, are deleted. Websites on a paid plan are never paused for inactivity.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">3. User Content &amp; Backups</h2>
            <p>
              You retain 100% ownership of all code, databases, and media uploaded to your account. While our infrastructure uses redundant storage, users on the Free tier are strongly advised to maintain personal offline backups of their files and SQL databases.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">4. Suspension &amp; Termination</h2>
            <p>
              Accounts engaging in phishing, malware distribution, copyright infringement, spam, or resource abuse may be suspended immediately without prior notice to protect network integrity.
            </p>
          </section>
        </div>
      </div>
    </section>
  );
}

export default function TermsPage() {
  return <TermsContent />;
}
