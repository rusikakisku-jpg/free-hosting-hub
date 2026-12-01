import Link from 'next/link';
import { ArrowLeft, Compass, HelpCircle } from 'lucide-react';

export default function NotFound() {
  return (
    <section className="min-h-[70vh] flex items-center justify-center px-4 py-20 bg-grid-pattern">
      <div className="max-w-lg w-full text-center space-y-6 rounded-3xl glass-card p-8 sm:p-12 shadow-xl">
        <div className="w-16 h-16 mx-auto rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
          <Compass className="w-8 h-8" />
        </div>
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">Error 404</p>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white">Page Not Found</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            The page or hosting route you requested could not be located. Let&apos;s get you back on track.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Link
            href="/"
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Home
          </Link>
          <Link
            href="/knowledge-base/"
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-semibold transition"
          >
            <HelpCircle className="w-4 h-4" />
            Knowledge Base
          </Link>
        </div>
      </div>
    </section>
  );
}
