'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle2,
  Cloud,
  Gauge,
  Globe,
  Lock,
  Rocket,
  Server,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';

type ShowcaseSceneId = 'wordpress' | 'security' | 'speed';

const SCENES: {
  id: ShowcaseSceneId;
  tabLabel: string;
  badge: string;
  title: string;
  desc: string;
  bullets: string[];
  ctaHref: string;
  ctaLabel: string;
}[] = [
  {
    id: 'wordpress',
    tabLabel: '1-Click WordPress Setup',
    badge: 'Automated Installer',
    title: 'Launch WordPress & 400+ CMS Apps in Seconds',
    desc: 'Skip manual FTP zip uploads and MySQL command lines. Softaculous automatically configures your database, PHP 8.3 extensions, and admin dashboard in one smooth pipeline.',
    bullets: [
      'Auto-provisions MySQL 8 database & wp-config.php',
      'Built-in OPcache & LiteSpeed page cache ready',
      'Zero banner ads or third-party scripts injected',
    ],
    ctaHref: '/free-hosting/',
    ctaLabel: 'Launch Free Hosting',
  },
  {
    id: 'security',
    tabLabel: 'AutoSSL & Cloudflare Shield',
    badge: 'Zero-Trust Edge Security',
    title: 'Always-On HTTPS Encryption & DDoS Protection',
    desc: 'Your website stays protected from edge to origin with automated Let’s Encrypt SSL certificates, Cloudflare Full (Strict) TLS 1.3, and isolated CageFS containers.',
    bullets: [
      'Free wildcard & custom domain SSL certificates',
      'Automated ACME renewal before expiry',
      'Cloudflare Anycast DNS routing in 300+ cities',
    ],
    ctaHref: '/domain-checker/',
    ctaLabel: 'Check Your Domain SSL',
  },
  {
    id: 'speed',
    tabLabel: 'NVMe SSD & PHP 8.3 Engine',
    badge: 'Sub-200ms Response',
    title: 'Engineered for Blazing TTFB & Stable Uptime',
    desc: 'Modern PHP 8.3 JIT runtime paired with SSD storage arrays and smart HTTP/3 caching delivers smooth load times even during viral traffic spikes.',
    bullets: [
      'Switch cleanly between PHP 7.4, 8.1, 8.2 & 8.3',
      'Up to 10x faster TTFB than legacy free web hosts',
      'Seamless 1-click scale to Unlimited NVMe plans',
    ],
    ctaHref: '/premium-hosting/',
    ctaLabel: 'Compare Speed Tiers',
  },
];

export function HostingerGraphicShowcase() {
  const [activeScene, setActiveScene] = useState<ShowcaseSceneId>('wordpress');
  const [wpStep, setWpStep] = useState(0);

  // Subtle interactive stage progression when viewing WordPress scene
  useEffect(() => {
    if (activeScene !== 'wordpress') return;
    const timer = setInterval(() => {
      setWpStep((prev) => (prev + 1) % 4);
    }, 1800);
    return () => clearInterval(timer);
  }, [activeScene]);

  const current = SCENES.find((s) => s.id === activeScene) || SCENES[0];

  return (
    <section className="py-20 bg-slate-950 text-white relative overflow-hidden border-y border-slate-800/90">
      {/* Ambient Animated Background Glows */}
      <div className="absolute -top-32 -left-24 w-96 h-96 rounded-full bg-indigo-600/20 blur-3xl pointer-events-none animate-blob" />
      <div className="absolute -bottom-32 -right-24 w-96 h-96 rounded-full bg-cyan-500/15 blur-3xl pointer-events-none animate-blob" />

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        {/* Header & Interactive Mode Switcher */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/15 border border-indigo-400/25 text-indigo-300 text-xs font-bold">
              <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
              Next-Gen Visual Infrastructure
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight">
              Built Like a Paid Enterprise Stack —{' '}
              <span className="bg-gradient-to-r from-cyan-400 to-indigo-400 bg-clip-text text-transparent">
                Free to Start
              </span>
            </h2>
          </div>

          {/* Interactive Tabs */}
          <div className="inline-flex flex-wrap gap-1.5 p-1.5 rounded-2xl bg-slate-900/90 border border-slate-800 self-start">
            {SCENES.map((scene) => {
              const active = activeScene === scene.id;
              return (
                <button
                  key={scene.id}
                  type="button"
                  onClick={() => setActiveScene(scene.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
                    active
                      ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/30'
                      : 'text-slate-400 hover:text-white hover:bg-slate-800/70'
                  }`}
                >
                  {scene.tabLabel}
                </button>
              );
            })}
          </div>
        </div>

        {/* Interactive Split Showcase */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center rounded-3xl border border-slate-800/90 bg-slate-900/60 backdrop-blur-xl p-6 sm:p-8 lg:p-10 shadow-2xl">
          {/* Left Narrative */}
          <div className="lg:col-span-5 space-y-5">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-500/10 border border-cyan-500/25 text-cyan-300 text-[11px] font-bold uppercase tracking-wider">
              {current.badge}
            </span>
            <h3 className="text-2xl sm:text-3xl font-extrabold text-white leading-tight">
              {current.title}
            </h3>
            <p className="text-sm text-slate-300 leading-relaxed">{current.desc}</p>

            <ul className="space-y-2.5 pt-1">
              {current.bullets.map((bullet) => (
                <li key={bullet} className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-200">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{bullet}</span>
                </li>
              ))}
            </ul>

            <div className="pt-2">
              <Link
                href={current.ctaHref}
                className="group inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold shadow-lg shadow-indigo-600/25 transition-all"
              >
                {current.ctaLabel}
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </Link>
            </div>
          </div>

          {/* Right Animated Vector Graphic Stage */}
          <div className="lg:col-span-7">
            {activeScene === 'wordpress' && (
              <div className="relative rounded-2xl border border-slate-800 bg-slate-950/90 p-5 sm:p-6 overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3.5 mb-5">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                    <span className="text-xs font-mono text-slate-300">softaculous-deployer.service</span>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 text-[11px] font-semibold">
                    PHP 8.3 &bull; FastCGI
                  </span>
                </div>

                {/* Animated WordPress Pipeline */}
                <div className="grid sm:grid-cols-12 gap-5 items-center">
                  <div className="sm:col-span-5 flex flex-col items-center justify-center p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
                    <div className="relative w-28 h-28 flex items-center justify-center">
                      <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                        <circle
                          cx="50"
                          cy="50"
                          r="40"
                          fill="none"
                          stroke="#1e293b"
                          strokeWidth="8"
                        />
                        <circle
                          cx="50"
                          cy="50"
                          r="40"
                          fill="none"
                          stroke="#6366f1"
                          strokeWidth="8"
                          strokeLinecap="round"
                          strokeDasharray="251.2"
                          strokeDashoffset={251.2 - ((wpStep + 1) / 4) * 251.2}
                          className="transition-all duration-700 ease-out"
                        />
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center">
                        <span className="text-xl font-black text-white font-mono">
                          {(wpStep + 1) * 25}%
                        </span>
                        <span className="text-[10px] text-emerald-400 font-semibold">
                          {wpStep === 3 ? 'Live!' : 'Deploying'}
                        </span>
                      </div>
                    </div>
                    <p className="mt-3 text-xs font-semibold text-slate-300">Auto-Installer Progress</p>
                  </div>

                  <div className="sm:col-span-7 space-y-2.5">
                    {[
                      { label: 'Allocating MySQL 8 Database', sub: 'sql108.freehostinghub.com' },
                      { label: 'Installing WordPress Core', sub: 'WP 6.7 LTS + Security Salts' },
                      { label: 'Applying Free Let’s Encrypt SSL', sub: 'https://myblog.freehostinghub.org' },
                      { label: 'Ready — Admin Dashboard Live', sub: 'Zero ads & OPcache enabled' },
                    ].map((stage, i) => {
                      const done = i <= wpStep;
                      const active = i === wpStep;
                      return (
                        <div
                          key={stage.label}
                          className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 transition-all duration-300 ${
                            active
                              ? 'bg-indigo-600/15 border-indigo-500/60 scale-[1.01]'
                              : done
                              ? 'bg-emerald-500/10 border-emerald-500/30'
                              : 'bg-slate-900/50 border-slate-800/80 opacity-55'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white truncate">{stage.label}</p>
                            <p className="text-[10px] font-mono text-slate-400 truncate">{stage.sub}</p>
                          </div>
                          {done ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          ) : (
                            <Rocket className="w-4 h-4 text-slate-600 shrink-0" />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {activeScene === 'security' && (
              <div className="relative rounded-2xl border border-slate-800 bg-slate-950/90 p-5 sm:p-7 overflow-hidden">
                {/* Animated Shield + Encrypted Beam Flow */}
                <div className="flex flex-col items-center text-center space-y-6">
                  <div className="relative flex items-center justify-center w-28 h-28">
                    <span className="absolute inset-0 rounded-full border border-emerald-400/40 animate-sonar-wave" />
                    <span
                      className="absolute inset-0 rounded-full border border-cyan-400/30 animate-sonar-wave"
                      style={{ animationDelay: '1.1s' }}
                    />
                    <div className="relative w-20 h-20 rounded-2xl bg-gradient-to-br from-emerald-500/20 to-indigo-500/20 border border-emerald-400/40 flex items-center justify-center shadow-lg shadow-emerald-500/10">
                      <ShieldCheck className="w-10 h-10 text-emerald-400" />
                    </div>
                  </div>

                  {/* Animated 3-Node Horizontal Beam */}
                  <div className="w-full grid grid-cols-3 items-center gap-2">
                    <div className="rounded-xl bg-slate-900 border border-slate-800 p-3 text-center">
                      <Globe className="w-5 h-5 text-cyan-400 mx-auto mb-1" />
                      <p className="text-[11px] font-bold text-white">Visitor Browser</p>
                      <p className="text-[10px] text-slate-400 font-mono">HTTPS :443</p>
                    </div>

                    <div className="relative px-2 flex flex-col items-center">
                      <div className="w-full h-1 rounded-full bg-slate-800 overflow-hidden relative">
                        <div className="absolute top-0 left-0 h-full w-1/4 rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400 animate-beam-travel" />
                      </div>
                      <span className="mt-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 text-[10px] font-bold">
                        <Lock className="w-3 h-3" />
                        TLS 1.3 Strict
                      </span>
                    </div>

                    <div className="rounded-xl bg-slate-900 border border-slate-800 p-3 text-center">
                      <Cloud className="w-5 h-5 text-indigo-400 mx-auto mb-1" />
                      <p className="text-[11px] font-bold text-white">Origin Cluster</p>
                      <p className="text-[10px] text-slate-400 font-mono">CageFS + WAF</p>
                    </div>
                  </div>

                  <div className="w-full rounded-xl bg-slate-900/90 border border-slate-800 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-400">SSL Issuer: Let&apos;s Encrypt Authority R10</span>
                    <span className="text-emerald-400 font-bold">Auto-Renewal Verified</span>
                  </div>
                </div>
              </div>
            )}

            {activeScene === 'speed' && (
              <div className="relative rounded-2xl border border-slate-800 bg-slate-950/90 p-5 sm:p-6 space-y-5 overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3.5">
                  <div className="flex items-center gap-2">
                    <Gauge className="w-4 h-4 text-cyan-400" />
                    <span className="text-xs font-bold text-white">Global TTFB Benchmark (Lower is Faster)</span>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 text-[11px] font-bold">
                    <Zap className="w-3 h-3" />
                    Up to 10x Faster
                  </span>
                </div>

                {/* Animated Speed Comparison Bars */}
                <div className="space-y-4">
                  {[
                    {
                      name: 'Free Hosting Hub (SSD + PHP 8.3 + Cloudflare)',
                      ms: '180 ms',
                      pct: '18%',
                      barClass: 'from-emerald-400 via-cyan-400 to-indigo-500',
                      highlight: true,
                    },
                    {
                      name: 'Standard Paid Shared Hosting',
                      ms: '640 ms',
                      pct: '46%',
                      barClass: 'from-slate-500 to-slate-400',
                      highlight: false,
                    },
                    {
                      name: 'Typical Legacy Free Hosting Providers',
                      ms: '2,350 ms',
                      pct: '92%',
                      barClass: 'from-rose-500 to-amber-500',
                      highlight: false,
                    },
                  ].map((item) => (
                    <div key={item.name} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className={item.highlight ? 'font-bold text-white' : 'text-slate-400'}>
                          {item.name}
                        </span>
                        <span
                          className={`font-mono font-bold ${
                            item.highlight ? 'text-emerald-400' : 'text-slate-300'
                          }`}
                        >
                          {item.ms}
                        </span>
                      </div>
                      <div className="h-3 rounded-full bg-slate-900 border border-slate-800 overflow-hidden p-0.5">
                        <div
                          className={`h-full rounded-full bg-gradient-to-r ${item.barClass} transition-all duration-1000`}
                          style={{ width: item.pct }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-2.5 pt-2">
                  {[
                    { icon: Server, title: 'PHP 8.3 JIT', sub: 'Pre-enabled' },
                    { icon: Zap, title: 'HTTP/3 Edge', sub: '0-RTT TLS' },
                    { icon: ShieldCheck, title: '99.98% SLA', sub: 'Auto Failover' },
                  ].map((badge) => (
                    <div
                      key={badge.title}
                      className="rounded-xl bg-slate-900 border border-slate-800 p-3 text-center space-y-1"
                    >
                      <badge.icon className="w-4 h-4 text-indigo-400 mx-auto" />
                      <p className="text-xs font-bold text-white">{badge.title}</p>
                      <p className="text-[10px] text-slate-400">{badge.sub}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
