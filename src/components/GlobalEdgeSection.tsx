'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Cloud, Globe, Lock, Server, ShieldCheck, Zap } from 'lucide-react';

const edgeNodes = [
  {
    id: 'us',
    name: 'North America (US-East)',
    city: 'Ashburn, Virginia',
    latency: '24 ms',
    uptime: '99.98%',
    stack: 'Apache + PHP 8.3 OPcache + SSD Array',
  },
  {
    id: 'eu',
    name: 'Europe (EU-West)',
    city: 'Frankfurt, Germany',
    latency: '29 ms',
    uptime: '99.97%',
    stack: 'NVMe Edge Cache + MariaDB 10.6 Cluster',
  },
  {
    id: 'sg',
    name: 'Asia Pacific (SG-01)',
    city: 'Singapore',
    latency: '41 ms',
    uptime: '99.95%',
    stack: 'Anycast DNS + Automated ACME SSL',
  },
];

export function GlobalEdgeSection() {
  const [selectedNode, setSelectedNode] = useState(edgeNodes[0]);

  return (
    <section className="py-20 bg-slate-950 text-white relative overflow-hidden border-y border-slate-800">
      <div className="absolute -top-32 left-1/4 w-96 h-96 rounded-full bg-indigo-600/15 blur-3xl pointer-events-none" />
      <div className="absolute -bottom-32 right-1/4 w-96 h-96 rounded-full bg-cyan-500/15 blur-3xl pointer-events-none" />

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          {/* Left Narrative & Node Selector */}
          <div className="lg:col-span-6 space-y-6">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-cyan-500/15 border border-cyan-400/30 text-cyan-300 text-xs font-bold">
              <Globe className="w-3.5 h-3.5" />
              Global Cloud Architecture
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight">
              Built to Pair Effortlessly With{' '}
              <span className="bg-gradient-to-r from-cyan-400 to-indigo-400 bg-clip-text text-transparent">
                Cloudflare Edge &amp; Anycast DNS
              </span>
            </h2>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              Every Free Hosting Hub account connects cleanly with Cloudflare CDN, DDoS protection, and Full (Strict) TLS encryption — giving your free site enterprise-grade global speed.
            </p>

            {/* Interactive Cluster Switcher */}
            <div className="space-y-2.5">
              {edgeNodes.map((node) => {
                const active = selectedNode.id === node.id;
                return (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => setSelectedNode(node)}
                    className={`w-full text-left rounded-2xl border p-4 transition flex items-center justify-between gap-4 ${
                      active
                        ? 'bg-slate-900 border-indigo-500 shadow-lg shadow-indigo-500/10'
                        : 'bg-slate-900/50 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`w-2.5 h-2.5 rounded-full ${
                          active ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'
                        }`}
                      />
                      <div>
                        <p className="text-sm font-bold text-white">{node.name}</p>
                        <p className="text-xs text-slate-400">{node.city}</p>
                      </div>
                    </div>
                    <div className="text-right font-mono text-xs">
                      <p className="text-emerald-400 font-bold">{node.latency}</p>
                      <p className="text-slate-400">{node.uptime}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Traffic Flow Diagram */}
          <div className="lg:col-span-6">
            <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-6 sm:p-8 space-y-6 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-800 pb-4">
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Selected Origin Cluster</p>
                  <p className="text-base font-bold text-white">{selectedNode.name}</p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-400 text-xs font-bold">
                  Operational
                </span>
              </div>

              {/* 3-Layer Edge Flow */}
              <div className="space-y-3">
                {[
                  {
                    icon: Globe,
                    title: '1. Global Visitors & Anycast DNS',
                    subtitle: 'Instant DNS resolution via ns1 & ns2.freehostinghub.com',
                    accent: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/20',
                  },
                  {
                    icon: Cloud,
                    title: '2. Cloudflare Edge Proxy & TLS 1.3',
                    subtitle: 'DDoS mitigation, edge caching & HTTPS certificate validation',
                    accent: 'text-indigo-400 bg-indigo-500/10 border-indigo-500/20',
                  },
                  {
                    icon: Server,
                    title: '3. Free Hosting Hub SSD Origin',
                    subtitle: selectedNode.stack,
                    accent: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
                  },
                ].map((layer) => (
                  <div
                    key={layer.title}
                    className="rounded-2xl bg-slate-950/80 border border-slate-800 p-4 flex items-start gap-3.5"
                  >
                    <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${layer.accent}`}>
                      <layer.icon className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-white">{layer.title}</p>
                      <p className="text-xs text-slate-400 mt-0.5">{layer.subtitle}</p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
                <div className="flex items-center gap-4">
                  <span className="inline-flex items-center gap-1">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    CageFS Isolated
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Lock className="w-4 h-4 text-cyan-400" />
                    Free AutoSSL
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Zap className="w-4 h-4 text-amber-400" />
                    PHP 8.3
                  </span>
                </div>

                <Link
                  href="/status/"
                  className="inline-flex items-center gap-1 font-semibold text-cyan-400 hover:underline"
                >
                  Live Status
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
