import type { Metadata } from 'next';
import { Activity, CheckCircle2, Globe, Server } from 'lucide-react';
import { statusServices } from '@/data/hosting';
import { CtaBanner } from '@/components/CtaBanner';

export const metadata: Metadata = {
  title: 'System & Network Status',
  description: 'Live infrastructure health, cluster uptime, and maintenance updates for Free Hosting Hub servers.',
};

const incidents = [
  {
    date: 'Nov 24, 2026',
    title: 'Planned PHP 8.3 OPcache Optimization — EU-West Cluster',
    status: 'Completed',
    note: 'Zero-downtime rolling reload completed in 8 minutes. All web nodes operating normally.',
  },
  {
    date: 'Nov 09, 2026',
    title: 'Anycast DNS Edge PoP Expansion (Mumbai & Frankfurt)',
    status: 'Completed',
    note: 'Added two new Anycast DNS responders reducing average query latency by 19%.',
  },
];

export default function StatusPage() {
  return (
    <>
      <section className="bg-grid-pattern pt-14 pb-16 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="rounded-3xl bg-emerald-600 text-white p-6 sm:p-8 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-7 h-7 text-white" />
              </div>
              <div>
                <h1 className="text-2xl sm:text-3xl font-extrabold">All Systems Operational</h1>
                <p className="text-emerald-100 text-sm mt-1">
                  Global web clusters, MySQL nodes, Anycast DNS, and SSL issuance are running smoothly.
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/15 text-xs font-bold self-start sm:self-center">
              <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
              99.96% 30-Day Average
            </span>
          </div>
        </div>
      </section>

      <section className="py-14">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
          <div className="space-y-4">
            <h2 className="text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Server className="w-5 h-5 text-indigo-500" />
              Core Infrastructure Services
            </h2>

            <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              {statusServices.map((svc) => (
                <div key={svc.name} className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-sm text-slate-900 dark:text-white">{svc.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2 mt-0.5">
                      <Globe className="w-3.5 h-3.5" />
                      {svc.region} &bull; Latency {svc.latency}
                    </p>
                  </div>

                  <div className="flex items-center gap-4">
                    <span className="text-xs font-mono font-semibold text-slate-600 dark:text-slate-300">
                      {svc.uptime} uptime
                    </span>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-bold">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      Operational
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            <h2 className="text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Activity className="w-5 h-5 text-cyan-500" />
              Recent Maintenance &amp; Updates
            </h2>

            <div className="space-y-3">
              {incidents.map((inc) => (
                <div
                  key={inc.title}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-500">{inc.date}</span>
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[11px] font-bold">
                      {inc.status}
                    </span>
                  </div>
                  <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white">{inc.title}</h3>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">{inc.note}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <CtaBanner />
    </>
  );
}
