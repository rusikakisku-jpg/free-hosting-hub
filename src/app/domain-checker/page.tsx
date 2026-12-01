import type { Metadata } from 'next';
import { Globe, Server, ShieldCheck, Sparkles } from 'lucide-react';
import { DomainCheckerWidget } from '@/components/DomainCheckerWidget';
import { CtaBanner } from '@/components/CtaBanner';
import { siteConfig } from '@/config/site';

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

      <section className="py-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 space-y-3">
            <Sparkles className="w-6 h-6 text-indigo-500" />
            <h2 className="font-bold text-lg text-slate-900 dark:text-white">Free Subdomain Extensions</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Start immediately without buying a domain. Choose from:
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              {siteConfig.freeSubdomains.map((ext) => (
                <span
                  key={ext}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-mono font-semibold text-slate-800 dark:text-slate-200"
                >
                  {ext}
                </span>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 space-y-3">
            <Server className="w-6 h-6 text-cyan-500" />
            <h2 className="font-bold text-lg text-slate-900 dark:text-white">Custom Domain Nameservers</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Already own a .com, .in, or .org domain? Point its nameservers to:
            </p>
            <div className="space-y-1.5 pt-1 font-mono text-xs">
              {siteConfig.nameservers.map((ns) => (
                <div key={ns} className="px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
                  {ns}
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 space-y-3">
            <ShieldCheck className="w-6 h-6 text-emerald-500" />
            <h2 className="font-bold text-lg text-slate-900 dark:text-white">Cloudflare Compatible</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Once your domain is verified in Free Hosting Hub, you can switch nameservers to Cloudflare for global CDN caching, WAF security, and instant edge HTTPS.
            </p>
          </div>
        </div>
      </section>

      <CtaBanner />
    </>
  );
}
