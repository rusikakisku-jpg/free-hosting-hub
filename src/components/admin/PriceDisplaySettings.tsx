'use client';

import React, { useEffect, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';

/**
 * Admin → Payments → "Prices on the website": show plan prices in INR and USD (both), INR only or USD only,
 * and which currency is shown first. Uses GET/POST /api/admin/price-display.
 * The INR and USD prices themselves are set per plan in "Paid plans & prices" below.
 */
type Mode = 'both' | 'INR' | 'USD';

export default function PriceDisplaySettings() {
  const [mode, setMode] = useState<Mode>('both');
  const [primary, setPrimary] = useState<'INR' | 'USD'>('INR');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void fetch('/api/admin/price-display', { credentials: 'include', cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (d?.ok && d.display) {
          setMode(d.display.mode);
          setPrimary(d.display.primary === 'USD' ? 'USD' : 'INR');
        }
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, []);

  const save = async () => {
    setSaving(true);
    setMsg(null);
    const d = await fetch('/api/admin/price-display', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode, primary }),
    })
      .then((r) => r.json())
      .catch(() => ({ ok: false, error: 'Network error. Please try again.' }));
    setSaving(false);
    setMsg({ ok: Boolean(d.ok), text: d.ok ? d.message || 'Saved.' : d.error || 'Could not save.' });
  };

  const opt = (value: Mode, title: string, sub: string) => (
    <button
      key={value}
      type="button"
      onClick={() => setMode(value)}
      aria-pressed={mode === value}
      className={`text-left rounded-xl border p-3 transition ${mode === value ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 ring-2 ring-indigo-500/20' : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'}`}
    >
      <span className="flex items-center gap-2 font-bold text-sm">
        {mode === value && <Check className="w-4 h-4 text-indigo-600" />} {title}
      </span>
      <span className="block text-xs text-slate-500 mt-0.5">{sub}</span>
    </button>
  );

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-sm" aria-label="Prices on the website">
      <h2 className="font-extrabold mb-1">Prices on the website</h2>
      <p className="text-xs text-slate-500 mb-4">
        Which currency visitors see on the Home page, Pricing page, Dashboard → Plans and Create Website. The INR and USD price of each plan is set below in
        “Paid plans &amp; prices”. At checkout, the currency of the chosen payment method is charged (INR for Cashfree, Razorpay and UPI; USD for PayPal).
      </p>
      {loading ? (
        <p className="text-sm text-slate-500 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading…
        </p>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {opt('both', 'INR and USD', 'Both prices, visitors can switch')}
            {opt('INR', 'INR only', 'Only ₹ prices')}
            {opt('USD', 'USD only', 'Only $ prices')}
          </div>
          {mode === 'both' && (
            <label className="flex flex-wrap items-center gap-3 text-sm">
              <span className="font-semibold">Show first:</span>
              <select
                value={primary}
                onChange={(e) => setPrimary(e.target.value === 'USD' ? 'USD' : 'INR')}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="INR">₹ INR</option>
                <option value="USD">$ USD</option>
              </select>
            </label>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold disabled:opacity-50"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />} Save price display
            </button>
            {msg && <span className={`text-sm font-semibold ${msg.ok ? 'text-emerald-600' : 'text-rose-600'}`}>{msg.text}</span>}
          </div>
        </div>
      )}
    </section>
  );
}
