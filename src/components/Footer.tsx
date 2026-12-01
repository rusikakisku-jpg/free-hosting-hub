'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Copy, Globe, Lock, Mail, Server, ShieldCheck, Zap } from 'lucide-react';
import { Logo } from './Logo';
import { siteConfig } from '@/config/site';

export function Footer() {
  const [copiedNs, setCopiedNs] = useState<string | null>(null);
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [subscribed, setSubscribed] = useState(false);

  const copyNs = (ns: string) => {
    navigator.clipboard?.writeText(ns);
    setCopiedNs(ns);
    setTimeout(() => setCopiedNs(null), 1800);
  };

  const handleSubscribe = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newsletterEmail.includes('@')) return;
    setSubscribed(true);
    setNewsletterEmail('');
  };

  return (
    <footer className="bg-slate-950 text-slate-300 border-t border-slate-800/90">
      {/* Top Trust & Newsletter Bar */}
      <div className="border-b border-slate-800/80 bg-slate-900/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-1.5">
            <h2 className="text-base sm:text-lg font-extrabold text-white">
              Stay Updated on Platform Upgrades &amp; Hosting Guides
            </h2>
            <p className="text-xs sm:text-sm text-slate-400">
              Receive occasional announcements on new PHP releases, SSL tools, and WordPress performance tips. No spam ever.
            </p>
          </div>

          {subscribed ? (
            <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs sm:text-sm font-semibold">
              <Check className="w-4 h-4" />
              Subscribed! Welcome to Free Hosting Hub updates.
            </div>
          ) : (
            <form onSubmit={handleSubscribe} className="flex flex-col sm:flex-row gap-2.5 w-full lg:w-auto">
              <div className="relative flex-1 sm:w-72">
                <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={newsletterEmail}
                  onChange={(e) => setNewsletterEmail(e.target.value)}
                  placeholder="Enter your email address"
                  aria-label="Email address for updates"
                  className="w-full rounded-xl bg-slate-950 border border-slate-800 pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition shrink-0"
              >
                Subscribe
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Main Footer Grid */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-10">
          {/* Brand Column */}
          <div className="sm:col-span-2 space-y-5">
            <Link href="/" className="inline-block">
              <Logo showBadge />
            </Link>
            <p className="text-sm text-slate-400 max-w-sm leading-relaxed">
              Free Hosting Hub delivers dependable, ad-free cloud web hosting with PHP 8.3, 400 MySQL databases, Free SSL certificates, and Cloudflare edge compatibility.
            </p>

            {/* Nameserver Quick Copy */}
            <div>
              <p className="text-[11px] font-bold uppercase tracking-widest text-slate-400 mb-2 flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-cyan-400" />
                Official Nameservers (Click to Copy)
              </p>
              <div className="flex flex-wrap gap-2">
                {siteConfig.nameservers.map((ns) => (
                  <button
                    key={ns}
                    type="button"
                    onClick={() => copyNs(ns)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-indigo-500/60 text-xs font-mono text-slate-200 transition"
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

          {/* Hosting */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-widest text-white mb-4">Hosting</h3>
            <ul className="space-y-2.5 text-sm text-slate-400">
              <li><Link href="/free-hosting/" className="hover:text-white transition">Free Web Hosting</Link></li>
              <li><Link href="/premium-hosting/" className="hover:text-white transition">Premium Cloud</Link></li>
              <li><Link href="/ssl-certificates/" className="hover:text-white transition">Free SSL Certificates</Link></li>
              <li><Link href="/domain-checker/" className="hover:text-white transition">Domain Checker</Link></li>
            </ul>
          </div>

          {/* Platform */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-widest text-white mb-4">Platform</h3>
            <ul className="space-y-2.5 text-sm text-slate-400">
              <li><Link href="/features/" className="hover:text-white transition">Features &amp; Stack</Link></li>
              <li><Link href="/client-area/" className="hover:text-white transition">Client Area</Link></li>
              <li><Link href="/knowledge-base/" className="hover:text-white transition">Knowledge Base</Link></li>
              <li><Link href="/status/" className="hover:text-white transition">Server Status</Link></li>
            </ul>
          </div>

          {/* Account & Support */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-widest text-white mb-4">Company</h3>
            <ul className="space-y-2.5 text-sm text-slate-400">
              <li><Link href="/about/" className="hover:text-white transition">About Us</Link></li>
              <li><Link href="/contact/" className="hover:text-white transition">Contact Support</Link></li>
              <li><Link href="/register/" className="hover:text-white transition">Create Account</Link></li>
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

        {/* Guarantees Strip */}
        <div className="mt-12 pt-8 border-t border-slate-800/80 grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { icon: ShieldCheck, text: 'No Forced Ads Guarantee', color: 'text-emerald-400' },
            { icon: Lock, text: 'Free Let’s Encrypt & ZeroSSL', color: 'text-cyan-400' },
            { icon: Zap, text: '99.9% Clustered Uptime', color: 'text-amber-400' },
            { icon: Globe, text: 'Cloudflare Edge Compatible', color: 'text-indigo-400' },
          ].map((badge) => (
            <div
              key={badge.text}
              className="rounded-xl bg-slate-900/70 border border-slate-800/80 px-3.5 py-2.5 flex items-center gap-2.5 text-xs font-medium text-slate-300"
            >
              <badge.icon className={`w-4 h-4 shrink-0 ${badge.color}`} />
              <span>{badge.text}</span>
            </div>
          ))}
        </div>

        {/* Bottom Legal Line */}
        <div className="mt-8 pt-6 border-t border-slate-900 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <p>&copy; {new Date().getFullYear()} {siteConfig.name}. All rights reserved.</p>
          <Link
            href="/status/"
            className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-900 border border-slate-800 text-emerald-400 font-semibold hover:border-emerald-500/40 transition"
          >
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            All Nodes Operational &bull; 99.96%
          </Link>
        </div>
      </div>
    </footer>
  );
}
