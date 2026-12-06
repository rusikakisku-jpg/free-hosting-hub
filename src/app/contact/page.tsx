'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Mail, MessageSquare, Send, ShieldAlert } from 'lucide-react';
import { siteConfig } from '@/config/site';
import { useSiteStore } from '@/lib/siteStore';
import TurnstileWidget from '@/components/TurnstileWidget';

export default function ContactPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [topic, setTopic] = useState('General Hosting Question');
  const [message, setMessage] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [formError, setFormError] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);
  const { store } = useSiteStore();
  const captchaSiteKey = store.settings.enableTurnstileCaptcha ? String(store.settings.turnstileSiteKey || '').trim() : '';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.includes('@') || message.trim().length < 10) return;
    setFormError('');
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          topic,
          message: message.trim(),
          turnstileToken,
        }),
      });
      if (captchaSiteKey) setTurnstileResetSignal((n) => n + 1);
      // Show real validation / captcha / rate-limit errors instead of a fake "sent" screen.
      if (res.status === 400 || res.status === 429) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setFormError(data.error || 'Could not send your message. Please try again.');
        return;
      }
      // Any other failure: say so instead of showing "Message Received".
      if (!res.ok) {
        setFormError(`Could not send your message right now. Please try again later or email ${siteConfig.email.support}.`);
        return;
      }
    } catch {
      setFormError(`Could not send your message (network error). Please try again or email ${siteConfig.email.support}.`);
      return;
    }
    setSubmitted(true);
  };

  return (
    <section className="bg-grid-pattern py-14 sm:py-20">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        {/* Left Info */}
        <div className="lg:col-span-5 space-y-6">
          <div className="space-y-3">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-xs font-bold">
              <MessageSquare className="w-3.5 h-3.5" />
              Support &amp; Inquiries
            </span>
            <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Get in Touch With Free Hosting Hub
            </h1>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
              Have a question about custom domains, Cloudflare DNS, premium upgrades, or account security? Reach out using the form or direct channels below.
            </p>
          </div>

          <div className="space-y-3">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-start gap-3">
              <Mail className="w-5 h-5 text-indigo-500 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Support Email</p>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">{siteConfig.email.support}</p>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Abuse &amp; DMCA Desk</p>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">{siteConfig.email.abuse}</p>
                <Link href="/abuse/" className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline">
                  View Acceptable Use Policy &rarr;
                </Link>
              </div>
            </div>
          </div>
        </div>

        {/* Right Form */}
        <div className="lg:col-span-7 rounded-3xl glass-card p-6 sm:p-8 shadow-xl">
          {submitted ? (
            <div className="text-center py-10 space-y-4">
              <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto" />
              <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white">Message Received!</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto">
                Thank you, <strong>{name}</strong>. Your inquiry regarding <strong>{topic}</strong> has been logged for{' '}
                <span className="font-mono">{email}</span>.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSubmitted(false);
                  setMessage('');
                }}
                className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition"
              >
                Send Another Message
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Your Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Subject / Department
                </label>
                <select
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option>General Hosting Question</option>
                  <option>Custom Domain &amp; Cloudflare Setup</option>
                  <option>Free SSL Certificate Help</option>
                  <option>Premium Cloud Upgrade Inquiry</option>
                  <option>Report Abuse / Security Issue</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Message
                </label>
                <textarea
                  rows={5}
                  required
                  minLength={10}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Describe your domain or question in detail..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {captchaSiteKey && (
                <TurnstileWidget siteKey={captchaSiteKey} onToken={setTurnstileToken} resetSignal={turnstileResetSignal} />
              )}

              {formError && (
                <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
                  {formError}
                </p>
              )}

              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm shadow-lg shadow-indigo-600/25 transition"
              >
                <Send className="w-4 h-4" />
                Submit Inquiry
              </button>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
