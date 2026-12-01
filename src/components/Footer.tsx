'use client';

import React from 'react';
import Link from 'next/link';
import { Logo } from './Logo';
import { useSiteStore } from '@/lib/siteStore';

export function Footer() {
  const { store } = useSiteStore();

  return (
    <footer className="bg-slate-950 text-slate-300 border-t border-slate-800/90">
      {/* Main Footer Grid */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-10">
          {/* Brand Column */}
          <div className="sm:col-span-2 space-y-5">
            <Link href="/" className="inline-block">
              <Logo showBadge />
            </Link>
            <p className="text-sm text-slate-400 max-w-sm leading-relaxed">
              Free Hosting Hub delivers dependable, ad-free cloud web hosting with PHP 8.3, 400 MySQL databases, Free SSL certificates, and Cloudflare edge compatibility.
            </p>
          </div>

          {/* Hosting */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-widest text-white mb-4">Hosting</h3>
            <ul className="space-y-2.5 text-sm text-slate-400">
              <li><Link href="/free-hosting/" className="hover:text-white transition">Free Web Hosting</Link></li>
              <li><Link href="/premium-hosting/" className="hover:text-white transition">Premium Cloud</Link></li>
              <li><Link href="/domain-checker/" className="hover:text-white transition">Domain Checker</Link></li>
            </ul>
          </div>

          {/* Resources & Company */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-widest text-white mb-4">Resources</h3>
            <ul className="space-y-2.5 text-sm text-slate-400">
              <li><Link href="/blogs/" className="hover:text-white transition">Blogs</Link></li>
              <li><Link href="/about/" className="hover:text-white transition">About Us</Link></li>
              <li><Link href="/contact/" className="hover:text-white transition">Contact Support</Link></li>
              <li><Link href="/login/" className="hover:text-white transition">Member Login</Link></li>
            </ul>
          </div>

          {/* Legal */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-widest text-white mb-4">Legal &amp; Trust</h3>
            <ul className="space-y-2.5 text-sm text-slate-400">
              <li><Link href="/terms/" className="hover:text-white transition">Terms of Service</Link></li>
              <li><Link href="/privacy/" className="hover:text-white transition">Privacy Policy</Link></li>
              <li><Link href="/abuse/" className="hover:text-white transition">Acceptable Use</Link></li>
              <li><Link href="/abuse/" className="hover:text-white transition">Report Abuse</Link></li>
            </ul>
          </div>
        </div>

        {/* Bottom Legal Line */}
        <div className="mt-10 pt-6 border-t border-slate-900 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <p>&copy; {new Date().getFullYear()} {store.settings.brandName}. All rights reserved.</p>
          <p className="text-slate-400">{store.settings.tagline}</p>
        </div>
      </div>
    </footer>
  );
}
