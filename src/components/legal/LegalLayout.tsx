import React from 'react';
import Link from 'next/link';
import { ChevronRight, FileText, Mail } from 'lucide-react';
import { legal, legalPages } from '@/config/legal';

/** Shared layout of the legal pages: header, table of contents, sections and links to the other policies. */

/** Side column with "On this page" and "All policies". false = hidden (content uses the full width). */
const SHOW_SIDE_NAV = false;

export interface LegalSection {
  id: string;
  title: string;
  body: React.ReactNode;
}

export function LegalLayout({
  title,
  intro,
  sections,
  current,
}: {
  title: string;
  intro: React.ReactNode;
  sections: LegalSection[];
  current: string;
}) {
  return (
    <>
      <section className="relative overflow-hidden bg-grid-pattern pt-10 pb-12 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <nav className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 mb-5" aria-label="Breadcrumb">
            <Link href="/" className="hover:text-indigo-600 dark:hover:text-indigo-400 transition">
              Home
            </Link>
            <ChevronRight className="w-3.5 h-3.5" />
            <span>Legal</span>
            <ChevronRight className="w-3.5 h-3.5" />
            <span className="text-slate-900 dark:text-slate-200 font-semibold">{title}</span>
          </nav>
          <p className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-xs font-bold">
            <FileText className="w-3.5 h-3.5" /> Legal
          </p>
          <h1 className="mt-4 text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">{title}</h1>
          <p className="mt-2 text-xs font-semibold text-slate-500">Effective date: {legal.effectiveDate}</p>
          <div className="mt-4 max-w-3xl text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed space-y-3">{intro}</div>
        </div>
      </section>

      <section className="py-10 sm:py-14">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12">
          {SHOW_SIDE_NAV && (
          <aside className="lg:col-span-4 xl:col-span-3">
            <div className="lg:sticky lg:top-24 space-y-5">
              <nav aria-label="On this page" className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                <p className="text-[11px] font-bold uppercase tracking-widest text-slate-500 mb-2">On this page</p>
                <ol className="space-y-1 text-sm">
                  {sections.map((s, i) => (
                    <li key={s.id}>
                      <a href={`#${s.id}`} className="flex gap-2 py-1 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400">
                        <span className="text-slate-400 tabular-nums">{i + 1}.</span>
                        <span>{s.title}</span>
                      </a>
                    </li>
                  ))}
                </ol>
              </nav>
              <nav aria-label="Legal pages" className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-4">
                <p className="text-[11px] font-bold uppercase tracking-widest text-slate-500 mb-2">All policies</p>
                <ul className="space-y-1 text-sm">
                  {legalPages.map((p) => (
                    <li key={p.href}>
                      {p.href === current ? (
                        <span className="block py-1 font-bold text-indigo-600 dark:text-indigo-400">{p.label}</span>
                      ) : (
                        <Link href={p.href} className="block py-1 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400">
                          {p.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </nav>
            </div>
          </aside>
          )}

          <article className={`${SHOW_SIDE_NAV ? 'lg:col-span-8 xl:col-span-9' : 'lg:col-span-12 max-w-4xl'} min-w-0 space-y-10 text-sm sm:text-[15px] text-slate-700 dark:text-slate-300 leading-relaxed [overflow-wrap:anywhere]`}>
            {sections.map((s, i) => (
              <section key={s.id} id={s.id} className="scroll-mt-24 space-y-3">
                <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
                  {i + 1}. {s.title}
                </h2>
                <div className="space-y-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-1.5 [&_a]:text-indigo-600 dark:[&_a]:text-indigo-400 [&_a]:underline [&_strong]:text-slate-900 dark:[&_strong]:text-white">
                  {s.body}
                </div>
              </section>
            ))}

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-5 flex flex-col sm:flex-row sm:items-center gap-3">
              <Mail className="w-5 h-5 text-indigo-500 shrink-0" />
              <p className="flex-1 text-sm">
                Questions about this policy? Use the <Link href="/contact/">contact form</Link> or email <a href={`mailto:${legal.emails.support}`}>{legal.emails.support}</a>.
              </p>
            </div>
          </article>
        </div>
      </section>
    </>
  );
}

/** Who runs the service, shown on legal pages (only the details that are filled in config/legal.ts). */
export function OperatorDetails() {
  return (
    <ul>
      <li>
        <strong>Service:</strong> {legal.brand} ({legal.website})
      </li>
      {legal.legalName && (
        <li>
          <strong>Operated by:</strong> {legal.legalName}
        </li>
      )}
      {legal.postalAddress && (
        <li>
          <strong>Postal address:</strong> {legal.postalAddress}
        </li>
      )}
      <li>
        <strong>Support:</strong> <a href={`mailto:${legal.emails.support}`}>{legal.emails.support}</a> or the <Link href="/contact/">contact form</Link>
      </li>
      <li>
        <strong>Abuse reports:</strong> <a href={`mailto:${legal.emails.abuse}`}>{legal.emails.abuse}</a>
      </li>
      <li>
        <strong>Billing:</strong> <a href={`mailto:${legal.emails.billing}`}>{legal.emails.billing}</a>
      </li>
    </ul>
  );
}

export function GrievanceOfficer() {
  return (
    <>
      <p>
        In line with the Information Technology Act, 2000 and the Information Technology (Intermediary Guidelines and Digital Media Ethics Code) Rules, 2021,
        complaints about content hosted on our service or about the handling of your personal data can be sent to our Grievance Officer:
      </p>
      <ul>
        <li>
          <strong>Grievance Officer:</strong> {legal.grievanceOfficerName || `Grievance Officer, ${legal.brand}`}
        </li>
        <li>
          <strong>Email:</strong> <a href={`mailto:${legal.emails.support}`}>{legal.emails.support}</a> (subject: &ldquo;Grievance&rdquo;)
        </li>
        {legal.postalAddress && (
          <li>
            <strong>Address:</strong> {legal.postalAddress}
          </li>
        )}
      </ul>
      <p>
        We aim to acknowledge a complaint within {legal.grievanceAcknowledgeHours} hours and to resolve it within {legal.grievanceResolveDays} days of receiving it.
      </p>
    </>
  );
}
