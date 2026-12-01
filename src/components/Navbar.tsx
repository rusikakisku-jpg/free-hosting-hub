'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  ArrowRight,
  Blocks,
  BookOpen,
  ChevronDown,
  Cpu,
  Crown,
  Globe,
  HelpCircle,
  LayoutDashboard,
  Lock,
  Menu,
  Moon,
  Server,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { Logo } from './Logo';
import { useTheme } from './ThemeProvider';

interface DropdownItem {
  label: string;
  desc: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
}

const hostingItems: DropdownItem[] = [
  {
    label: 'Free Web Hosting',
    desc: '5 GB SSD, Unlimited Bandwidth, PHP 8.3 & Zero Ads',
    href: '/free-hosting/',
    icon: Server,
    badge: '$0/mo',
  },
  {
    label: 'Premium Cloud Hosting',
    desc: 'Unlimited NVMe, cPanel, SSH & Daily Backups',
    href: '/premium-hosting/',
    icon: Crown,
    badge: 'Pro',
  },
  {
    label: 'Free SSL Certificates',
    desc: 'Let’s Encrypt & ZeroSSL HTTPS in one click',
    href: '/ssl-certificates/',
    icon: Lock,
  },
  {
    label: 'One-Click App Installer',
    desc: 'WordPress, WooCommerce, Laravel & 400+ scripts',
    href: '/features/#apps',
    icon: Blocks,
  },
];

const platformItems: DropdownItem[] = [
  {
    label: 'Platform Features',
    desc: 'Full PHP, MySQL 8, phpMyAdmin & Cloudflare stack',
    href: '/features/',
    icon: Cpu,
  },
  {
    label: 'Subdomain & Domain Checker',
    desc: 'Claim a free subdomain or connect custom domains',
    href: '/domain-checker/',
    icon: Globe,
  },
  {
    label: 'Client Area Portal',
    desc: 'Manage sites, FTP credentials, DNS & SSL',
    href: '/client-area/',
    icon: LayoutDashboard,
  },
  {
    label: 'System & Server Status',
    desc: 'Live node uptime across US, EU & Asia clusters',
    href: '/status/',
    icon: Activity,
  },
];

export function Navbar() {
  const pathname = usePathname();
  const { theme, toggleTheme, mounted } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<'hosting' | 'platform' | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const navRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 10);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
    setOpenMenu(null);
  }, [pathname]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const isActive = (href: string) => pathname === href || pathname === href.slice(0, -1);

  return (
    <header
      ref={navRef}
      className={`sticky top-0 z-50 transition-all duration-200 ${
        scrolled
          ? 'bg-white/95 dark:bg-slate-950/95 backdrop-blur-xl border-b border-slate-200/90 dark:border-slate-800/90 shadow-sm'
          : 'bg-white/85 dark:bg-slate-950/85 backdrop-blur-lg border-b border-slate-200/50 dark:border-slate-800/50'
      }`}
    >
      {/* Top Utility Bar */}
      <div className="bg-slate-950 text-slate-300 border-b border-slate-800/80 text-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-9 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 truncate">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="truncate">
              <strong className="text-white font-semibold">Free Forever Hosting:</strong> 5 GB SSD, PHP 8.3, MySQL &amp; Free SSL — Zero Forced Ads.
            </span>
          </div>

          <div className="hidden md:flex items-center gap-5 shrink-0">
            <Link href="/status/" className="inline-flex items-center gap-1.5 hover:text-white transition">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>All Systems Operational</span>
            </Link>
            <Link href="/knowledge-base/" className="inline-flex items-center gap-1 hover:text-white transition">
              <BookOpen className="w-3.5 h-3.5 text-slate-400" />
              Docs
            </Link>
            <Link href="/contact/" className="inline-flex items-center gap-1 hover:text-white transition">
              <HelpCircle className="w-3.5 h-3.5 text-slate-400" />
              Support
            </Link>
          </div>
        </div>
      </div>

      {/* Main Navigation Row */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-[68px]">
          <Link href="/" className="focus:outline-none shrink-0" aria-label="Free Hosting Hub Home">
            <Logo />
          </Link>

          {/* Desktop Mega Menu */}
          <nav className="hidden lg:flex items-center gap-1" aria-label="Main Navigation">
            {/* Hosting Dropdown */}
            <div
              className="relative"
              onMouseEnter={() => setOpenMenu('hosting')}
              onMouseLeave={() => setOpenMenu(null)}
            >
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === 'hosting' ? null : 'hosting'))}
                aria-expanded={openMenu === 'hosting'}
                className={`inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-sm font-semibold transition-colors ${
                  openMenu === 'hosting' || isActive('/free-hosting/') || isActive('/premium-hosting/')
                    ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50/80 dark:bg-indigo-950/60'
                    : 'text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-slate-800/60'
                }`}
              >
                Hosting
                <ChevronDown className={`w-4 h-4 transition-transform ${openMenu === 'hosting' ? 'rotate-180' : ''}`} />
              </button>

              {openMenu === 'hosting' && (
                <div className="absolute left-0 top-full pt-2 w-[420px]">
                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-3 space-y-1">
                    {hostingItems.map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        className="flex items-start gap-3.5 p-3 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/70 transition group"
                      >
                        <div className="w-9 h-9 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 group-hover:bg-indigo-600 group-hover:text-white transition">
                          <item.icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-slate-900 dark:text-white">{item.label}</span>
                            {item.badge && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                                {item.badge}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{item.desc}</p>
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Platform Dropdown */}
            <div
              className="relative"
              onMouseEnter={() => setOpenMenu('platform')}
              onMouseLeave={() => setOpenMenu(null)}
            >
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === 'platform' ? null : 'platform'))}
                aria-expanded={openMenu === 'platform'}
                className={`inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-sm font-semibold transition-colors ${
                  openMenu === 'platform' || isActive('/features/') || isActive('/domain-checker/')
                    ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50/80 dark:bg-indigo-950/60'
                    : 'text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-slate-800/60'
                }`}
              >
                Platform &amp; Tools
                <ChevronDown className={`w-4 h-4 transition-transform ${openMenu === 'platform' ? 'rotate-180' : ''}`} />
              </button>

              {openMenu === 'platform' && (
                <div className="absolute left-0 top-full pt-2 w-[420px]">
                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-3 space-y-1">
                    {platformItems.map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        className="flex items-start gap-3.5 p-3 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/70 transition group"
                      >
                        <div className="w-9 h-9 rounded-lg bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0 group-hover:bg-cyan-600 group-hover:text-white transition">
                          <item.icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <span className="text-sm font-bold text-slate-900 dark:text-white block">{item.label}</span>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{item.desc}</p>
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <Link
              href="/premium-hosting/"
              className={`px-3.5 py-2 rounded-xl text-sm font-semibold transition-colors ${
                isActive('/premium-hosting/')
                  ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50/80 dark:bg-indigo-950/60'
                  : 'text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-slate-800/60'
              }`}
            >
              Pricing
            </Link>

            <Link
              href="/knowledge-base/"
              className={`px-3.5 py-2 rounded-xl text-sm font-semibold transition-colors ${
                isActive('/knowledge-base/')
                  ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50/80 dark:bg-indigo-950/60'
                  : 'text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-slate-800/60'
              }`}
            >
              Knowledge Base
            </Link>

            <Link
              href="/about/"
              className={`px-3.5 py-2 rounded-xl text-sm font-semibold transition-colors ${
                isActive('/about/')
                  ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50/80 dark:bg-indigo-950/60'
                  : 'text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-slate-800/60'
              }`}
            >
              About
            </Link>
          </nav>

          {/* Right CTA Cluster */}
          <div className="hidden lg:flex items-center gap-2.5">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="p-2.5 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent hover:border-slate-200 dark:hover:border-slate-700 transition"
            >
              {mounted && theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <Link
              href="/login/"
              className="px-3.5 py-2 rounded-xl text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            >
              Login
            </Link>

            <Link
              href="/client-area/"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 transition"
            >
              <LayoutDashboard className="w-4 h-4 text-indigo-500" />
              Client Area
            </Link>

            <Link
              href="/register/"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-500 shadow-md shadow-indigo-600/25 transition"
            >
              Start Free
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          {/* Mobile Controls */}
          <div className="flex lg:hidden items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {mounted && theme === 'dark' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>
            <button
              type="button"
              onClick={() => setMobileOpen((o) => !o)}
              aria-label="Toggle mobile menu"
              aria-expanded={mobileOpen}
              className="p-2 rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Structured Mobile Drawer */}
      {mobileOpen && (
        <div className="lg:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-4 py-5 space-y-5 shadow-2xl max-h-[82vh] overflow-y-auto">
          <div>
            <p className="px-2 text-[11px] font-bold uppercase tracking-widest text-slate-400 mb-2">Hosting</p>
            <div className="space-y-1">
              {hostingItems.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900"
                >
                  <item.icon className="w-4 h-4 text-indigo-500 shrink-0" />
                  <span>{item.label}</span>
                  {item.badge && (
                    <span className="ml-auto px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                      {item.badge}
                    </span>
                  )}
                </Link>
              ))}
            </div>
          </div>

          <div>
            <p className="px-2 text-[11px] font-bold uppercase tracking-widest text-slate-400 mb-2">Platform &amp; Support</p>
            <div className="grid grid-cols-2 gap-1.5">
              {[...platformItems, { label: 'Knowledge Base', href: '/knowledge-base/', icon: BookOpen, desc: '' }, { label: 'Contact Us', href: '/contact/', icon: HelpCircle, desc: '' }].map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-800"
                >
                  <item.icon className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </Link>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-2.5">
            <Link
              href="/login/"
              className="flex items-center justify-center py-2.5 rounded-xl text-sm font-semibold border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200"
            >
              Client Login
            </Link>
            <Link
              href="/register/"
              className="flex items-center justify-center py-2.5 rounded-xl text-sm font-semibold bg-indigo-600 text-white"
            >
              Start Free
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
