'use client';

import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { Logo } from '@/components/Logo';

interface AdminLoginScreenProps {
  configured?: boolean;
  onUnlock: (info: { name: string; email: string }) => void;
}

export function AdminLoginScreen({
  configured = true,
  onUnlock,
}: AdminLoginScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      const response = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          password,
          remember,
        }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        admin?: { name?: string; email?: string };
      };

      if (!response.ok || !data.ok || !data.admin?.email) {
        setError(data.error || 'Authentication failed. Please check your credentials.');
        setSubmitting(false);
        return;
      }

      onUnlock({
        name: data.admin.name || 'Super Admin',
        email: data.admin.email,
      });
    } catch {
      setError('Unable to reach Cloudflare Edge auth endpoint. Please refresh and try again.');
      setSubmitting(false);
    }
  };

  return (
    <section className="fixed inset-0 z-50 bg-slate-950 text-slate-100 flex items-center justify-center p-4 overflow-y-auto">
      {/* Subtle atmospheric glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-40 -left-32 w-96 h-96 rounded-full bg-indigo-600/20 blur-3xl" />
        <div className="absolute -bottom-40 -right-32 w-96 h-96 rounded-full bg-cyan-500/15 blur-3xl" />
      </div>

      <div className="relative w-full max-w-4xl rounded-3xl border border-slate-800/90 bg-slate-900/90 backdrop-blur-2xl shadow-[0_30px_90px_-20px_rgba(0,0,0,0.8)] overflow-hidden grid md:grid-cols-12">
        {/* Left Enterprise Status Panel */}
        <div className="hidden md:flex md:col-span-5 flex-col justify-between p-8 bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950/70 border-r border-slate-800/80">
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <Logo />
            </div>

            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/15 border border-indigo-400/25 text-indigo-300 text-[11px] font-mono">
              <Lock className="w-3 h-3 text-emerald-400" />
              setup.freehostinghub.com
            </div>

            <div className="space-y-2">
              <h2 className="text-xl font-extrabold text-white tracking-tight">
                Operations &amp; Cloud Control Center
              </h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                Protected by Cloudflare Edge Secrets &amp; signed HttpOnly cookies. Manage accounts, DNS/SSL, TinyMCE blogs, and live site settings.
              </p>
            </div>

            <div className="space-y-2.5 pt-2">
              {[
                { icon: Server, label: '4 Edge Clusters Operational', color: 'text-emerald-400' },
                { icon: ShieldCheck, label: 'Cloudflare Secret Verification Active', color: 'text-indigo-400' },
                { icon: CheckCircle2, label: 'Signed HttpOnly Session Cookie', color: 'text-cyan-400' },
              ].map((item) => (
                <div
                  key={item.label}
                  className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-slate-950/60 border border-slate-800/80 text-xs text-slate-300"
                >
                  <item.icon className={`w-4 h-4 shrink-0 ${item.color}`} />
                  <span>{item.label}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-6 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400">
            <a
              href="https://freehostinghub.com/"
              className="inline-flex items-center gap-1.5 font-semibold text-indigo-400 hover:text-indigo-300 transition"
            >
              <Globe className="w-3.5 h-3.5" />
              Public Website
            </a>
            <span className="font-mono text-emerald-400">Edge Auth</span>
          </div>
        </div>

        {/* Right Sign-In Panel */}
        <div className="md:col-span-7 p-6 sm:p-8 lg:p-10 flex flex-col justify-center space-y-5">
          <div className="md:hidden flex items-center justify-between">
            <Logo />
            <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-400/25 text-[10px] font-mono text-indigo-300">
              Admin
            </span>
          </div>

          <div className="space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-widest text-indigo-400">
              Restricted Access
            </p>
            <h1 className="text-2xl font-extrabold text-white tracking-tight">
              Administrator Sign In
            </h1>
            <p className="text-xs text-slate-400">
              Sign in with your Cloudflare <code className="font-mono text-slate-300">ADMIN_EMAIL</code> and <code className="font-mono text-slate-300">ADMIN_PASSWORD</code> secret.
            </p>
          </div>

          {!configured && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 text-xs text-amber-200 flex items-start gap-2">
              <KeyRound className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                Set <code className="font-mono font-bold">ADMIN_EMAIL</code> and{' '}
                <code className="font-mono font-bold">ADMIN_PASSWORD</code> in Cloudflare Workers → Settings → Variables and Secrets to activate login.
              </span>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Admin Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@freehostinghub.com"
                  className="w-full rounded-xl border border-slate-700/80 bg-slate-950/90 pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter administrator secret password"
                  className="w-full rounded-xl border border-slate-700/80 bg-slate-950/90 pl-10 pr-10 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label="Toggle admin password visibility"
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 transition"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 text-xs">
              <label className="flex items-center gap-2 text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-950 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Keep console unlocked for 7 days</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-sm font-semibold shadow-lg shadow-indigo-600/30 transition"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Verifying with Cloudflare Edge...
                </>
              ) : (
                <>
                  Sign In to Admin Console
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          <div className="rounded-xl bg-slate-950/80 border border-slate-800/90 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              Verified at Edge via Cloudflare Variables &amp; Secrets
            </span>
            <a
              href="https://freehostinghub.com/"
              className="md:hidden font-semibold text-indigo-400 hover:underline"
            >
              Public Site &rarr;
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
