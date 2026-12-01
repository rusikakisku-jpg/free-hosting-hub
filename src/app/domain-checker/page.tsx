import type { Metadata } from 'next';
import { Globe } from 'lucide-react';
import { DomainCheckerWidget } from '@/components/DomainCheckerWidget';
import { CtaBanner } from '@/components/CtaBanner';

export const metadata: Metadata = {
  title: 'Free Subdomain & Custom Domain Checker',
  description:
    'Check availability for free subdomains on Free Hosting Hub or verify how to connect your custom .com, .in, .org domain.',
};

export default function DomainCheckerPage() {
  return (
    <>
      <section className="bg-grid-pattern pt-14 pb-20 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center space-y-4 mb-10">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-xs font-bold">
              <Globe className="w-3.5 h-3.5" />
              Instant Domain &amp; Subdomain Lookup
            </span>
            <h1 className="text-4xl sm:text-5xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Find Your Perfect Website Address
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-300 max-w-2xl mx-auto">
              Claim an instant free subdomain with zero registration fees, or bring any custom domain you already own.
            </p>
          </div>

          <DomainCheckerWidget />
        </div>
      </section>

      <CtaBanner />
    </>
  );
}
