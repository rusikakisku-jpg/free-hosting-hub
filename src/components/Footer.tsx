'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Check, Copy, Globe, Server, ShieldCheck } from 'lucide-react';
import { Logo } from './Logo';
import { siteConfig } from '@/config/site';

export function Footer() {
  const [copiedNs, setCopiedNs] = useState<string | null>(null);

  const copyNs = (ns: string) => {
    navigator.clipboard?.writeText(ns);
    setCopiedNs(ns);
    setTimeout(() => setCopiedNs(null), 1800);
  };

  return (
    <footer className="bg-slate-950 text-slate-300 border-t border-slate-800/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-10">
          {/* Brand Column */}
          <div className="lg:col-span-2 space-y-4">
            <Link href="/" className="inline-block">
              <span className="inline-flex items-center gap-2.5">
                <Logo />
              </span>
            </Link>
            <p className="text-sm text-slate-400 max-w-sm leading-relaxed">
              Free Hosting Hub empowers developers, students, creators, and small businesses with fast, reliable, ad-free web hosting powered by PHP 8.3, MySQL, Free SSL, and Cloudflare-ready DNS.
            </p>

            {/* Nameserver Quick Copy */}
            <div className="pt-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-cyan-400" />
                Official Nameservers
              </p>
              <div className="flex flex-wrap gap-2">
                {siteConfig.nameservers.map((ns) => (
                  <button
                    key={ns}
                    type="button"
                    onClick={() => copyNs(ns)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-indigo-500/60 text-xs font-mono text-slate-200 transition"
                    title="Click to copy nameserver"
                  >
                    <span>{ns}</span>
                    {copiedNs === ns ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                    )}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Hosting Links */}
          <div>
            <h3 className="text-sm font-semibold text-white mb-4">Hosting</h3>
            <ul className="space-y-2.5 text-sm">
              <li><Link href="/free-hosting/" className="hover:text-white transition">Free Web Hosting</Link></li>
              <li><Link href="/premium-hosting/" className="hover:text-white transition">Premium Cloud Plans</Link></li>
              <li><Link href="/features/" className="hover:text-white transition">Platform Features</Link></li>
              <li><Link href="/ssl-certificates/" className="hover:text-white transition">Free SSL Certificates</Link></li>
              <li><Link href="/domain-checker/" className="hover:text-white transition">Subdomain Checker</Link></li>
            </ul>
          </div>

          {/* Client & Support */}
          <div>
            <h3 className="text-sm font-semibold text-white mb-4">Platform &amp; Support</h3>
            <ul className="space-y-2.5 text-sm">
              <li><Link href="/client-area/" className="hover:text-white transition">Client Area</Link></li>
              <li><Link href="/register/" className="hover:text-white transition">Create Free Account</Link></li>
              <li><Link href="/login/" className="hover:text-white transition">Account Login</Link></li>
              <li><Link href="/knowledge-base/" className="hover:text-white transition">Knowledge Base</Link></li>
              <li><Link href="/status/" className="hover:text-white transition">Server Status</Link></li>
              <li><Link href="/contact/" className="hover:text-white transition">Contact Support</Link></li>
            </ul>
          </div>

          {/* Company & Legal */}
          <div>
            <h3 className="text-sm font-semibold text-white mb-4">Company &amp; Legal</h3>
            <ul className="space-y-2.5 text-sm">
              <li><Link href="/about/" className="hover:text-white transition">About Us</Link></li>
              <li><Link href="/terms/" className="hover:text-white transition">Terms of Service</Link></li>
              <li><Link href="/privacy/" className="hover:text-white transition">Privacy Policy</Link></li>
              <li><Link href="/abuse/" className="hover:text-white transition">Report Abuse / AUP</Link></li>
            </ul>

            <div className="mt-6 p-3 rounded-xl bg-slate-900/90 border border-slate-800 text-xs text-slate-400 space-y-1.5">
              <div className="flex items-center gap-1.5 text-emerald-400 font-semibold">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                All Systems Operational
              </div>
              <p>99.9% Network Uptime &bull; Cloudflare Edge Ready</p>
            </div>
          </div>
        </div>

        <div className="mt-12 pt-8 border-t border-slate-800/80 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <p>&copy; {new Date().getFullYear()} {siteConfig.name}. All rights reserved.</p>
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5 text-slate-400">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              No Forced Ads Guarantee
            </span>
            <span className="inline-flex items-center gap-1.5 text-slate-400">
              <Globe className="w-4 h-4 text-cyan-400" />
              Global Edge Compatible
            </span>
          </div>
        </div>
      </div>
    </footer>
  );
}
