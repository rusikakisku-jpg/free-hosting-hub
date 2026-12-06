'use client';

import React from 'react';
import Link from 'next/link';
import { Globe, Mail, ShieldCheck } from 'lucide-react';
import { Logo } from './Logo';
import { useSiteStore } from '@/lib/siteStore';

/** Badges under the brand text (Free SSL, Zero Forced Ads, support email). false = hidden. */
const SHOW_FOOTER_BADGES = false;

export function Footer() {
  const { store } = useSiteStore();

  return (
    <footer className="bg-slate-950 text-slate-300 border-t border-slate-800/90">
      {/* Main Footer Container */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-x-6 gap-y-8 lg:gap-10">
          {/* Brand Column (Full width on mobile & tablet, 2 cols on desktop) */}
          <div className="col-span-2 sm:col-span-3 lg:col-span-2 space-y-4">
            <Link href="/" className="inline-block">
              <Logo showBadge inverted />
            </Link>
            <p className="text-xs sm:text-sm text-slate-400 max-w-md leading-relaxed">
              Free Hosting Hub offers free, ad-free PHP &amp; MySQL website hosting with free SSL, backups, custom domains and Cloudflare&apos;s global network.
            </p>
            {SHOW_FOOTER_BADGES && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-semibold text-emerald-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Free SSL Included
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900 border border-slate-800 text-[11px] font-medium text-slate-300">
                <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
                Zero Forced Ads
              </span>
              {store.settings.supportEmail && (
                <Link
                  href="/contact/"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900 border border-slate-800 hover:border-slate-700 text-[11px] font-medium text-slate-300 transition"
                >
                  <Mail className="w-3 h-3 text-indigo-400" />
                  {store.settings.supportEmail}
                </Link>
              )}
            </div>
            )}
          </div>

          {/* Hosting */}
          <div className="col-span-1">
            <h3 className="text-[11px] font-bold uppercase tracking-widest text-white mb-3 sm:mb-4">
              Hosting
            </h3>
            <ul className="space-y-2 text-xs sm:text-sm text-slate-400">
              <li>
                <Link href="/free-hosting/" className="inline-block py-0.5 hover:text-white transition">
                  Free Web Hosting
                </Link>
              </li>
              <li>
                <Link href="/premium-hosting/" className="inline-block py-0.5 hover:text-white transition">
                  Premium Cloud
                </Link>
              </li>
              <li>
                <Link href="/domain-checker/" className="inline-block py-0.5 hover:text-white transition">
                  Domain Checker
                </Link>
              </li>
            </ul>
          </div>

          {/* Resources */}
          <div className="col-span-1">
            <h3 className="text-[11px] font-bold uppercase tracking-widest text-white mb-3 sm:mb-4">
              Resources
            </h3>
            <ul className="space-y-2 text-xs sm:text-sm text-slate-400">
              <li>
                <Link href="/blogs/" className="inline-block py-0.5 hover:text-white transition">
                  Blogs
                </Link>
              </li>
              <li>
                <Link href="/about/" className="inline-block py-0.5 hover:text-white transition">
                  About Us
                </Link>
              </li>
              <li>
                <Link href="/contact/" className="inline-block py-0.5 hover:text-white transition">
                  Contact Support
                </Link>
              </li>
              <li>
                <Link href="/login/" className="inline-block py-0.5 hover:text-white transition">
                  Member Login
                </Link>
              </li>
            </ul>
          </div>

          {/* Legal & Trust (2-column grid on very narrow mobile for clean balance) */}
          <div className="col-span-2 sm:col-span-1 pt-2 sm:pt-0 border-t border-slate-900 sm:border-t-0">
            <h3 className="text-[11px] font-bold uppercase tracking-widest text-white mb-3 sm:mb-4">
              Legal &amp; Trust
            </h3>
            <ul className="grid grid-cols-2 sm:grid-cols-1 gap-x-4 gap-y-2 text-xs sm:text-sm text-slate-400">
              <li>
                <Link href="/terms/" className="inline-block py-0.5 hover:text-white transition">
                  Terms of Service
                </Link>
              </li>
              <li>
                <Link href="/privacy/" className="inline-block py-0.5 hover:text-white transition">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link href="/abuse/" className="inline-block py-0.5 hover:text-white transition">
                  Acceptable Use
                </Link>
              </li>
              <li>
                <Link href="/refund-policy/" className="inline-block py-0.5 hover:text-white transition">
                  Refund Policy
                </Link>
              </li>
              <li>
                <Link href="/cookie-policy/" className="inline-block py-0.5 hover:text-white transition">
                  Cookie Policy
                </Link>
              </li>
              <li>
                <Link href="/copyright/" className="inline-block py-0.5 hover:text-white transition">
                  Copyright
                </Link>
              </li>
              <li>
                <Link href="/abuse/" className="inline-block py-0.5 hover:text-white transition">
                  Report Abuse
                </Link>
              </li>
            </ul>
          </div>
        </div>

        {/* Bottom Legal Bar */}
        <div className="mt-8 sm:mt-10 pt-5 sm:pt-6 border-t border-slate-900 flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left text-xs text-slate-500">
          <p className="text-slate-400">
            &copy; {new Date().getFullYear()} {store.settings.brandName}. All rights reserved.
          </p>
          <p className="inline-flex items-center gap-1.5 text-slate-400">
            <Globe className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>{store.settings.tagline}</span>
          </p>
        </div>
      </div>
    </footer>
  );
}
