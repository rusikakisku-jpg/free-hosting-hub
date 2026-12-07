'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  Rocket,
  Server,
  XCircle,
} from 'lucide-react';
import { goToDashboardSection } from '@/lib/dashboardNav';
import { getJsonFast } from '@/lib/fastData';
import { WEBSITE_PLANS, WebsitePlan } from '@/config/websitePlans';
import { freePlanFeatures, paidPlanFeatures, priceInAll, usePublicPlans } from '@/lib/publicPlans';

/** Plan prices and features from the admin console, the same as the public website. false = the earlier fixed list. */
const USE_LIVE_PLANS = true;
import { PAYMENTS_ENABLED } from '@/config/features';
import TurnstileWidget from '@/components/TurnstileWidget';
import qrcode from 'qrcode-generator';

/** Paid plans and payment methods, as set in the admin console (GET /api/billing/config). */
interface BillingConfig {
  ok?: boolean;
  enabled?: boolean;
  gateways?: { id: string; title?: string; label: string; region: string; currency: 'INR' | 'USD'; mode: string }[];
  plans?: { id: string; name: string; sites: number; diskMb: number; databases: number; prices: { INR: Record<string, number>; USD: Record<string, number> } }[];
  subscriptions?: { id: string; plan: string; planName: string; sitesAllowed: number; used: number; diskMb: number; expiresAt: string; status: string }[];
  turnstileSiteKey?: string;
}

interface PlanOption {
  id: string;
  kind: 'free' | 'slot' | 'paid';
  name: string;
  price: string;
  period: string;
  tagline: string;
  features: string[];
  canPick: boolean;
  badge: string;
  diskMb: number;
  subscriptionId?: string;
}

const money = (currency: string, value: number) => (currency === 'INR' ? `₹${Math.round(value)}` : `$${Number(value).toFixed(2)}`);
const shortDate = (v: string) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

interface RazorpayResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

declare global {
  interface Window {
    Cashfree?: (opts: { mode: string }) => { checkout: (opts: { paymentSessionId: string; redirectTarget: string }) => Promise<unknown> };
    Razorpay?: new (opts: Record<string, unknown>) => { open: () => void; on: (event: string, fn: (r: unknown) => void) => void };
  }
}

function loadScriptOnce(src: string, ready: () => boolean): Promise<void> {
  if (typeof window !== 'undefined' && ready()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = src;
    tag.async = true;
    tag.onload = () => resolve();
    tag.onerror = () => reject(new Error('Could not load the payment page. Please try again.'));
    document.head.appendChild(tag);
  });
}

/** UPI QR as an image (made in the browser; nothing is sent anywhere). */
function upiQrDataUrl(uri: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(uri);
  qr.make();
  return qr.createDataURL(6, 2);
}

function loadCashfreeSdk(): Promise<void> {
  if (typeof window !== 'undefined' && window.Cashfree) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
    tag.async = true;
    tag.onload = () => resolve();
    tag.onerror = () => reject(new Error('Could not load the payment page. Please try again.'));
    document.head.appendChild(tag);
  });
}

// Earlier the wizard showed a "limit reached" screen before the address step. Now the user always chooses the
// address first; on the plan step the Free plan is disabled once its limit is used. Kept switched off.
const SHOW_LIMIT_SCREEN_FIRST = false;

/**
 * Create Website wizard: 1. choose the address (live availability check) → 2. choose a plan → 3. review & create.
 * Every new website is created on the hosting server (HTML and PHP both work there) via /api/php/create.
 */

interface PhpInfo {
  ok?: boolean;
  enabled?: boolean;
  domains?: string[];
  limits?: { maxSites: number };
  sites?: { status: string; plan?: string }[];
}

interface Created {
  host: string;
  url: string;
  ftpHost: string;
  ftpUser: string;
  ftpPassword: string;
}

const STEPS = ['Address', 'Plan', 'Create'];

function CopyRow({ label, value, secret = false }: { label: string; value: string; secret?: boolean }) {
  const [shown, setShown] = useState(!secret);
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-left min-w-0">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label}</p>
      <div className="flex items-center gap-1.5">
        <code className="flex-1 min-w-0 text-sm font-bold break-all">{shown ? value : '•'.repeat(12)}</code>
        {secret && (
          <button type="button" onClick={() => setShown((v) => !v)} aria-label={shown ? `Hide ${label}` : `Show ${label}`} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            {shown ? <EyeOff className="w-4 h-4 text-slate-400" /> : <Eye className="w-4 h-4 text-slate-400" />}
          </button>
        )}
        <button
          type="button"
          aria-label={`Copy ${label}`}
          onClick={() => {
            void navigator.clipboard?.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          {copied ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4 text-slate-400" />}
        </button>
      </div>
    </div>
  );
}

export default function CreateWebsiteWizard({ onCreated }: { onCreated?: () => void }) {
  const publicPlans = usePublicPlans();
  const [info, setInfo] = useState<PhpInfo | null>(null);
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [extension, setExtension] = useState('');
  const [check, setCheck] = useState<{ state: 'idle' | 'checking' | 'ok' | 'bad'; text: string }>({ state: 'idle', text: '' });
  // No plan is selected by default: the user chooses one for each new website.
  const [plan, setPlan] = useState<string | null>(null);

  // "Create website with this plan" on the Plans page opens the wizard with ?plan=<id>.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('plan');
    if (wanted && /^[a-z0-9-]{2,20}$/.test(wanted)) setPlan(wanted);
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<Created | null>(null);
  const checkSeq = useRef(0);
  const [billing, setBilling] = useState<BillingConfig | null>(null);
  const [months, setMonths] = useState<1 | 12>(1);
  const [gateway, setGateway] = useState('');
  const [phone, setPhone] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [createCaptchaReset, setCreateCaptchaReset] = useState(0);
  const [renewId, setRenewId] = useState('');
  const [returnInfo, setReturnInfo] = useState<{ state: 'checking' | 'pending' | 'failed' | 'cancelled' | 'attention' | 'renewed' | 'awaiting'; text: string } | null>(null);
  const [upiPay, setUpiPay] = useState<{ orderId: string; vpa: string; payeeName: string; note: string; amount: string; reference: string; uri: string } | null>(null);
  const [utr, setUtr] = useState('');

  const loadBilling = async () => {
    const res = await fetch('/api/billing/config', { credentials: 'include', cache: 'no-store' }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as BillingConfig | null;
    setBilling(data && data.ok ? data : { ok: false });
    if (data?.gateways?.length) setGateway((prev) => prev || data.gateways![0].id);
  };

  useEffect(() => {
    void loadBilling();
  }, []);

  // Back from the payment page (?payment=return&order=…) or a renewal link from Hosting Accounts (?renew=…).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const renew = params.get('renew');
    if (renew) setRenewId(renew);
    const orderId = params.get('order');
    if (params.get('payment') !== 'return' || !orderId) return;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    if (params.get('cancelled')) {
      setReturnInfo({ state: 'cancelled', text: 'The payment was cancelled. You were not charged.' });
      return;
    }
    setReturnInfo({ state: 'checking', text: 'Confirming your payment…' });
    let tries = 0;
    const poll = async () => {
      tries += 1;
      const res = await fetch('/api/billing/verify', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orderId }),
      }).catch(() => null);
      const data = (await res?.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        pending?: boolean;
        ftpPassword?: string;
        order?: { status: string; kind: string; error?: string };
        site?: { host: string; url: string; ftpHost: string; ftpUser: string } | null;
      } | null;
      const status = data?.order?.status;
      if (status === 'fulfilled' && data?.order?.kind === 'renew') {
        setReturnInfo({ state: 'renewed', text: 'Payment received. Your plan is renewed and its websites are active.' });
        void loadBilling();
        return;
      }
      if (status === 'fulfilled' && data?.site) {
        setReturnInfo(null);
        setCreated({ host: data.site.host, url: data.site.url, ftpHost: data.site.ftpHost, ftpUser: data.site.ftpUser, ftpPassword: data.ftpPassword || '' });
        onCreated?.();
        void loadInfo(false);
        void loadBilling();
        return;
      }
      if (status === 'awaiting_approval') {
        setReturnInfo({ state: 'awaiting', text: 'Your UPI payment was submitted. We will confirm it shortly and your website will be created automatically.' });
        return;
      }
      if (status === 'needs_attention') {
        setReturnInfo({ state: 'attention', text: 'Payment received. Your plan is active, but the website could not be created yet. Our team has been notified; you can also try again with another name using your plan.' });
        void loadBilling();
        return;
      }
      if (status === 'failed' || status === 'expired') {
        setReturnInfo({ state: 'failed', text: data?.order?.error || 'The payment was not completed. You were not charged.' });
        return;
      }
      if (tries < 8) {
        setReturnInfo({ state: 'checking', text: 'Confirming your payment…' });
        setTimeout(() => void poll(), 2500);
      } else {
        setReturnInfo({ state: 'pending', text: 'We are still waiting for the payment confirmation. If money was taken, your website will be created automatically in a few minutes.' });
      }
    };
    void poll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadInfo = async (share = true) => {
    const { cached, fresh } = getJsonFast<PhpInfo>('/api/php', { share });
    if (cached) setInfo(cached);
    const data = await fresh.catch(() => ({ ok: false }) as PhpInfo);
    setInfo(data || { ok: false });
    if (data?.domains?.length) setExtension((prev) => prev || data.domains![0]);
  };

  useEffect(() => {
    void loadInfo(true);
  }, []);

  // Live availability check (debounced).
  useEffect(() => {
    if (!name) {
      setCheck({ state: 'idle', text: '' });
      return undefined;
    }
    if (name.length < 3) {
      setCheck({ state: 'bad', text: 'Use at least 3 characters.' });
      return undefined;
    }
    const seq = ++checkSeq.current;
    setCheck({ state: 'checking', text: 'Checking…' });
    const timer = setTimeout(async () => {
      const res = await fetch(`/api/php/check?subdomain=${encodeURIComponent(name)}&extension=${encodeURIComponent(extension)}`, {
        credentials: 'include',
        cache: 'no-store',
      }).catch(() => null);
      const data = (await res?.json().catch(() => null)) as { ok?: boolean; available?: boolean; reason?: string; error?: string } | null;
      if (seq !== checkSeq.current) return;
      if (data?.ok) setCheck({ state: data.available ? 'ok' : 'bad', text: data.reason || '' });
      else setCheck({ state: 'bad', text: data?.error || 'Could not check this name. Please try again.' });
    }, 450);
    return () => clearTimeout(timer);
  }, [name, extension]);

  const create = async () => {
    setBusy(true);
    setError('');
    const slotId = plan && plan.startsWith('slot:') ? plan.slice(5) : '';
    const res = await fetch(slotId ? '/api/billing/use-slot' : '/api/php/create', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(slotId ? { subscriptionId: slotId, subdomain: name, extension } : { subdomain: name, extension, plan: 'free', turnstileToken }),
    }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      ftpPassword?: string;
      site?: { host: string; url: string; ftpHost: string; ftpUser: string };
    } | null;
    setBusy(false);
    if (data?.ok && data.site) {
      setCreated({ host: data.site.host, url: data.site.url, ftpHost: data.site.ftpHost, ftpUser: data.site.ftpUser, ftpPassword: data.ftpPassword || '' });
      onCreated?.();
      void loadInfo(false);
      void loadBilling();
    } else {
      setError(data?.error || 'Could not create the website. Please try again.');
      // A captcha token works once: get a fresh one for the next try.
      setTurnstileToken('');
      setCreateCaptchaReset((n) => n + 1);
    }
  };

  const submitUtr = async () => {
    if (!upiPay) return;
    setBusy(true);
    setError('');
    const res = await fetch('/api/billing/upi-submit', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orderId: upiPay.orderId, utr }),
    }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    setBusy(false);
    if (data?.ok) {
      setUpiPay(null);
      setReturnInfo({ state: 'awaiting', text: 'Thank you! We will confirm your UPI payment shortly and your website will be created automatically. You can follow it in Hosting Accounts.' });
    } else setError(data?.error || 'Could not submit the payment. Please check the number and try again.');
  };

  // Paid plan or renewal: start the payment with the chosen gateway (the price is decided by the server).
  const pay = async (planId: string, renewSubscriptionId = '') => {
    setBusy(true);
    setError('');
    const res = await fetch('/api/billing/checkout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(
        renewSubscriptionId
          ? { renewSubscriptionId, months, gateway, phone, turnstileToken }
          : { plan: planId, months, gateway, phone, turnstileToken, subdomain: name, extension },
      ),
    }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      orderId?: string;
      gateway?: string;
      paymentSessionId?: string;
      mode?: string;
      approveUrl?: string;
      keyId?: string;
      razorpayOrderId?: string;
      amount?: number;
      currency?: string;
      name?: string;
      description?: string;
      prefill?: { email?: string; contact?: string };
      upi?: { vpa: string; payeeName: string; note: string; amount: string; reference: string; uri: string };
    } | null;
    if (!data?.ok) {
      setBusy(false);
      setError(data?.error || 'Could not start the payment. Please try again.');
      return;
    }
    try {
      if (data.gateway === 'cashfree' && data.paymentSessionId) {
        await loadCashfreeSdk();
        // (Cashfree redirects back to /dashboard/domains/?payment=return&order=…)
        const cashfree = window.Cashfree?.({ mode: data.mode === 'production' ? 'production' : 'sandbox' });
        if (!cashfree) throw new Error('Could not open the payment page.');
        await cashfree.checkout({ paymentSessionId: data.paymentSessionId, redirectTarget: '_self' });
        return;
      }
      if (data.gateway === 'upi' && data.upi && data.orderId) {
        setBusy(false);
        setUtr('');
        setUpiPay({ orderId: data.orderId, ...data.upi });
        return;
      }
      if (data.gateway === 'razorpay' && data.keyId && data.razorpayOrderId && data.orderId) {
        await loadScriptOnce('https://checkout.razorpay.com/v1/checkout.js', () => Boolean(window.Razorpay));
        if (!window.Razorpay) throw new Error('Could not open the payment page.');
        const orderId = data.orderId;
        const rzp = new window.Razorpay({
          key: data.keyId,
          amount: data.amount,
          currency: data.currency || 'INR',
          order_id: data.razorpayOrderId,
          name: data.name || 'Free Hosting Hub',
          description: data.description || '',
          prefill: data.prefill || {},
          theme: { color: '#4f46e5' },
          handler: async (r: RazorpayResponse) => {
            // The server checks the signature and asks Razorpay before anything is created.
            await fetch('/api/billing/verify', {
              method: 'POST',
              credentials: 'include',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ orderId, razorpay: { paymentId: r.razorpay_payment_id, signature: r.razorpay_signature } }),
            }).catch(() => null);
            window.location.href = `/dashboard/domains/?payment=return&order=${encodeURIComponent(orderId)}`;
          },
          modal: {
            ondismiss: () => {
              setBusy(false);
              setError('The payment window was closed. You were not charged.');
            },
          },
        });
        rzp.open();
        return;
      }
      if (data.gateway === 'paypal' && data.approveUrl) {
        window.location.href = data.approveUrl;
        return;
      }
      throw new Error('Could not open the payment page.');
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : 'Could not open the payment page.');
    }
  };

  const card = 'rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm';

  if (!info) return null;

  const used = (info.sites || []).filter((s) => s.status !== 'failed' && (s.plan || 'free') === 'free').length;
  const max = info.limits?.maxSites ?? 1;

  if (created) {
    return (
      <section className={`${card} relative overflow-hidden p-6 sm:p-10 text-center`} aria-label="Website created">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(600px_240px_at_50%_-10%,rgba(16,185,129,0.16),transparent)]" aria-hidden="true" />
        <div className="relative max-w-2xl mx-auto space-y-5">
          <span className="mx-auto w-16 h-16 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-500 text-white flex items-center justify-center shadow-lg shadow-emerald-500/30">
            <Rocket className="w-8 h-8" />
          </span>
          <div>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">Your website is live!</h2>
            <a href={created.url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400 font-bold break-all">
              {created.host} <ExternalLink className="w-4 h-4 shrink-0" />
            </a>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 space-y-3">
            <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center justify-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5" /> Hosting &amp; FTP login (also in Hosting Accounts)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <CopyRow label="Host" value={created.ftpHost} />
              <CopyRow label="Username (hosting & FTP)" value={created.ftpUser} />
              <CopyRow label="Password" value={created.ftpPassword} secret />
            </div>
            <p className="text-xs text-slate-500">
              The same username and password work for your hosting account and FTP. We also sent your account details to your email (without the password).
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 justify-center">
            <button
              type="button"
              onClick={() => goToDashboardSection('file-manager', `?site=${encodeURIComponent(created.host)}`)}
              className="inline-flex items-center justify-center gap-1.5 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold shadow-lg shadow-indigo-600/20"
            >
              <FolderOpen className="w-4 h-4" /> Upload files
            </button>
            <a href={created.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center justify-center gap-1.5 px-5 py-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold">
              <ExternalLink className="w-4 h-4" /> Open website
            </a>
            <button type="button" onClick={() => goToDashboardSection('hosting')} className="inline-flex items-center justify-center gap-1.5 px-5 py-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold">
              <Server className="w-4 h-4" /> Hosting Accounts
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (!info.ok || info.enabled === false) {
    return (
      <section className={`${card} p-6 text-sm text-amber-700 dark:text-amber-300`}>
        {info.ok ? 'Website hosting is being set up and will be available soon.' : 'Could not load your account. Please refresh the page.'}
      </section>
    );
  }

  if (upiPay) {
    return (
      <section className={`${card} p-5 sm:p-8`} aria-label="Pay with UPI">
        <div className="grid md:grid-cols-[260px_1fr] gap-6 items-start">
          <div className="text-center space-y-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={upiQrDataUrl(upiPay.uri)} alt={`UPI QR code to pay ₹${upiPay.amount} to ${upiPay.vpa}`} className="mx-auto w-56 h-56 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white p-2" />
            <p className="text-xs text-slate-500">Scan with any UPI app</p>
            <a href={upiPay.uri} className="md:hidden inline-flex items-center justify-center gap-1.5 w-full px-4 py-3 rounded-xl bg-indigo-600 text-white text-sm font-bold">
              Open UPI app to pay ₹{upiPay.amount}
            </a>
          </div>
          <div className="space-y-4">
            <div>
              <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-indigo-600 dark:text-indigo-400">Pay with UPI</p>
              <h2 className="text-2xl font-extrabold tracking-tight mt-1">Pay ₹{upiPay.amount}</h2>
              <p className="text-sm text-slate-500 mt-1">Pay the exact amount, then enter the 12-digit UPI reference number (UTR) shown in your UPI app.</p>
            </div>
            <div className="grid sm:grid-cols-2 gap-2">
              <CopyRow label="UPI ID" value={upiPay.vpa} />
              <CopyRow label="Name" value={upiPay.payeeName} />
              <CopyRow label="Amount (₹)" value={upiPay.amount} />
              <CopyRow label="Reference" value={upiPay.reference} />
            </div>
            {upiPay.note && <p className="text-xs text-slate-500">{upiPay.note}</p>}
            <label className="block">
              <span className="block text-sm font-bold mb-1">UPI reference number (UTR)</span>
              <input
                value={utr}
                onChange={(e) => setUtr(e.target.value.replace(/\D/g, '').slice(0, 12))}
                inputMode="numeric"
                placeholder="12-digit number"
                aria-label="UPI reference number"
                className="w-full rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm font-semibold tracking-wider outline-none focus:border-indigo-500"
              />
            </label>
            {error && (
              <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 p-3 text-sm">
                {error}
              </p>
            )}
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                disabled={busy || utr.length !== 12}
                onClick={() => void submitUtr()}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white text-sm font-extrabold disabled:opacity-60"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} I have paid — submit
              </button>
              <button type="button" disabled={busy} onClick={() => setUpiPay(null)} className="px-5 py-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold">
                Cancel
              </button>
            </div>
            <p className="text-xs text-slate-500 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" /> Your website is created after the payment is confirmed. Never share your UPI PIN with anyone.
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (returnInfo) {
    const tone =
      returnInfo.state === 'renewed' || returnInfo.state === 'awaiting'
        ? 'text-emerald-600'
        : returnInfo.state === 'failed' || returnInfo.state === 'cancelled'
          ? 'text-rose-600'
          : returnInfo.state === 'attention'
            ? 'text-amber-600'
            : 'text-indigo-600';
    return (
      <section className={`${card} p-6 sm:p-10 text-center space-y-4`} aria-label="Payment status" role="status">
        <span className={`mx-auto w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center ${tone}`}>
          {returnInfo.state === 'checking' || returnInfo.state === 'pending' ? (
            <Loader2 className="w-7 h-7 animate-spin" />
          ) : returnInfo.state === 'renewed' || returnInfo.state === 'awaiting' ? (
            <CheckCircle2 className="w-7 h-7" />
          ) : (
            <XCircle className="w-7 h-7" />
          )}
        </span>
        <p className="text-lg font-extrabold">
          {returnInfo.state === 'awaiting'
            ? 'Payment submitted'
            : returnInfo.state === 'checking' || returnInfo.state === 'pending'
            ? 'Confirming your payment'
            : returnInfo.state === 'renewed'
              ? 'Plan renewed'
              : returnInfo.state === 'attention'
                ? 'Payment received'
                : 'Payment not completed'}
        </p>
        <p className="text-sm text-slate-500 max-w-md mx-auto">{returnInfo.text}</p>
        {returnInfo.state !== 'checking' && (
          <div className="flex flex-col sm:flex-row gap-2 justify-center">
            <button type="button" onClick={() => setReturnInfo(null)} className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold">
              {returnInfo.state === 'failed' || returnInfo.state === 'cancelled' ? 'Try again' : 'Create another website'}
            </button>
            <button type="button" onClick={() => goToDashboardSection('hosting')} className="px-5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold">
              Hosting Accounts
            </button>
          </div>
        )}
      </section>
    );
  }

  const gateways = billing?.gateways || [];
  const currentGateway = gateways.find((g) => g.id === gateway) || gateways[0];
  const currency = currentGateway?.currency || 'INR';
  const planPrice = (planId: string, m: 1 | 12) => {
    const bp = billing?.plans?.find((x) => x.id === planId);
    return bp ? Number(bp.prices[currency]?.[String(m)] || 0) : 0;
  };
  const paymentBlock = (planId: string, renewSubscriptionId = '') => {
    const price = planPrice(planId, months);
    const phoneOk = currentGateway?.id !== 'cashfree' || /^(\+?91)?[6-9]\d{9}$/.test(phone.replace(/[\s-]/g, ''));
    const needCaptcha = Boolean(billing?.turnstileSiteKey);
    return (
      <div className="space-y-4">
        <div>
          <p className="text-sm font-bold mb-2">Billing period</p>
          <div role="radiogroup" aria-label="Billing period" className="grid grid-cols-2 gap-2">
            {([1, 12] as const).map((m) => {
              const p = planPrice(planId, m);
              const monthly = planPrice(planId, 1);
              const save = m === 12 && monthly > 0 && p > 0 ? Math.round(100 - (p / (monthly * 12)) * 100) : 0;
              return (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={months === m}
                  onClick={() => setMonths(m)}
                  className={`rounded-xl border-2 p-3 text-left transition ${months === m ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/30' : 'border-slate-200 dark:border-slate-700'}`}
                >
                  <span className="block text-sm font-extrabold">{m === 1 ? '1 month' : '12 months'}</span>
                  <span className="block text-xs text-slate-500">
                    {money(currency, p)}
                    {save > 0 ? ` · save ${save}%` : ''}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <p className="text-sm font-bold mb-2">Payment method</p>
          <div role="radiogroup" aria-label="Payment method" className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {gateways.map((g) => (
              <button
                key={g.id}
                type="button"
                role="radio"
                aria-checked={currentGateway?.id === g.id}
                onClick={() => setGateway(g.id)}
                className={`rounded-xl border-2 p-3 text-left transition ${currentGateway?.id === g.id ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/30' : 'border-slate-200 dark:border-slate-700'}`}
              >
                <span className="block text-sm font-extrabold">
                  {g.region === 'India' ? '🇮🇳 India' : '🌍 International'}
                  {g.title ? ` · ${g.title}` : ''}
                </span>
                <span className="block text-xs text-slate-500">
                  {g.label} · {g.currency}
                </span>
              </button>
            ))}
          </div>
        </div>
        {currentGateway?.id === 'cashfree' && (
          <label className="block">
            <span className="block text-sm font-bold mb-1">Mobile number (for the payment receipt)</span>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value.replace(/[^\d+\s-]/g, '').slice(0, 16))}
              inputMode="tel"
              placeholder="98765 43210"
              aria-label="Mobile number"
              className="w-full rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm font-semibold outline-none focus:border-indigo-500"
            />
          </label>
        )}
        {needCaptcha && <TurnstileWidget siteKey={billing!.turnstileSiteKey!} onToken={setTurnstileToken} />}
        <p className="text-xs text-slate-500 flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5" /> Secure payment. We never see or store your card or UPI details.
        </p>
        <button
          type="button"
          disabled={busy || !currentGateway || !(price > 0) || !phoneOk || (needCaptcha && !turnstileToken)}
          onClick={() => void pay(planId, renewSubscriptionId)}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-sm font-extrabold shadow-lg shadow-emerald-600/25 disabled:opacity-60"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
          {busy ? 'Opening secure payment…' : currentGateway?.id === 'upi' ? `Pay ${money(currency, price)} by UPI` : `Pay ${money(currency, price)}`}
        </button>
      </div>
    );
  };

  // Renewal of a paid plan (link from Hosting Accounts).
  const renewSub = renewId ? billing?.subscriptions?.find((x) => x.id === renewId) : undefined;
  if (renewId && billing) {
    return (
      <section className={`${card} p-5 sm:p-8 space-y-5`} aria-label="Renew plan">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-indigo-600 dark:text-indigo-400">Renew plan</p>
          <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight mt-1">{renewSub ? `Renew your ${renewSub.planName} plan` : 'Plan not found'}</h2>
          {renewSub && (
            <p className="text-sm text-slate-500 mt-1">
              {renewSub.used} of {renewSub.sitesAllowed} websites · {Date.parse(renewSub.expiresAt) > Date.now() ? 'expires' : 'expired'} {shortDate(renewSub.expiresAt)}
            </p>
          )}
        </div>
        {error && (
          <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 p-3 text-sm">
            {error}
          </p>
        )}
        {renewSub && billing.enabled ? (
          paymentBlock(renewSub.plan, renewSub.id)
        ) : (
          <p className="text-sm text-slate-500">{renewSub ? 'Online payments are not available right now. Please try again later.' : 'This plan does not exist in your account.'}</p>
        )}
      </section>
    );
  }

  if (SHOW_LIMIT_SCREEN_FIRST && used >= max) {
    return (
      <section className={`${card} p-6 sm:p-8 text-center space-y-3`} aria-label="Website limit reached">
        <span className="mx-auto w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-600 flex items-center justify-center">
          <Crown className="w-6 h-6" />
        </span>
        <h2 className="text-xl font-extrabold">You are using your free website{max > 1 ? 's' : ''}</h2>
        <p className="text-sm text-slate-500 max-w-md mx-auto">
          The free plan includes {max} website{max > 1 ? 's' : ''}. Paid plans with more websites are coming soon. You can delete a website in Hosting
          Accounts to create a new one.
        </p>
        <button type="button" onClick={() => goToDashboardSection('hosting')} className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold">
          <Server className="w-4 h-4" /> Go to Hosting Accounts
        </button>
      </section>
    );
  }

  const host = `${name || 'yourname'}.${extension}`;
  const freeUsed = used >= max;
  const paymentsOn = Boolean(billing?.enabled) || PAYMENTS_ENABLED;
  const freeDef = WEBSITE_PLANS.find((p) => p.id === 'free')!;
  const options: PlanOption[] = [
    {
      id: 'free',
      kind: 'free',
      name: freeDef.name,
      price: freeDef.price,
      period: freeDef.period,
      tagline: freeDef.tagline,
      features: USE_LIVE_PLANS ? freePlanFeatures(publicPlans.free) : freeDef.features,
      canPick: freeDef.available && !freeUsed,
      badge: freeUsed ? 'Free limit used' : '',
      diskMb: 5120,
    },
    ...(billing?.subscriptions || [])
      .filter((x) => x.status === 'active' && x.used < x.sitesAllowed && Date.parse(x.expiresAt) > Date.now())
      .map((x) => ({
        id: `slot:${x.id}`,
        kind: 'slot' as const,
        name: `Your ${x.planName} plan`,
        price: 'Included',
        period: `${x.used} of ${x.sitesAllowed} used`,
        tagline: `Already paid · renews ${shortDate(x.expiresAt)}`,
        features: [`${Math.round(x.diskMb / 1024)} GB storage`, 'PHP 8.4 + MySQL', 'Free SSL (HTTPS)', 'No extra payment'],
        canPick: true,
        badge: '',
        diskMb: x.diskMb,
        subscriptionId: x.id,
      })),
    ...(billing?.enabled && billing.plans?.length
      ? billing.plans.map((bp) => ({
          id: bp.id,
          kind: 'paid' as const,
          name: bp.name,
          price: money(currency, Number(bp.prices[currency]?.['1'] || 0)),
          period: 'per month',
          tagline: `${money(currency, Number(bp.prices[currency]?.['12'] || 0))} for 12 months`,
          features: USE_LIVE_PLANS
            ? paidPlanFeatures({ id: bp.id, name: bp.name, sites: bp.sites, diskMb: bp.diskMb, databases: bp.databases, prices: { INR: { 1: 0, 12: 0 }, USD: { 1: 0, 12: 0 } } })
            : [
                `${bp.sites} website${bp.sites > 1 ? 's' : ''} per purchase`,
                `${Math.round(bp.diskMb / 1024)} GB storage per website`,
                `${bp.databases} MySQL databases`,
                'Free SSL (HTTPS)',
                'File Manager & FTP',
              ],
          canPick: true,
          badge: '',
          diskMb: bp.diskMb,
        }))
      : USE_LIVE_PLANS
        ? publicPlans.plans.map((lp) => ({
            id: lp.id,
            kind: 'paid' as const,
            name: lp.name,
            price: priceInAll(publicPlans.display, { INR: lp.prices.INR[1], USD: lp.prices.USD[1] }),
            period: 'per month',
            tagline: `or ${priceInAll(publicPlans.display, { INR: lp.prices.INR[12], USD: lp.prices.USD[12] })} for 12 months`,
            features: paidPlanFeatures(lp),
            canPick: false,
            badge: 'Coming soon',
            diskMb: 0,
          }))
        : WEBSITE_PLANS.filter((p) => p.id !== 'free').map((p) => ({
          id: p.id,
          kind: 'paid' as const,
          name: p.name,
          price: p.price,
          period: p.period,
          tagline: p.tagline,
          features: p.features,
          canPick: false,
          badge: 'Coming soon',
          diskMb: 0,
        }))),
  ];
  const chosenPlan = options.find((o) => o.id === plan && o.canPick) || null;
  const chosen = chosenPlan || options[0];

  return (
    <section className={`${card} overflow-hidden`} aria-label="Create a website">
      {/* Stepper */}
      <div className="px-5 sm:px-8 pt-6 sm:pt-7 pb-5 border-b border-slate-100 dark:border-slate-800 bg-gradient-to-r from-indigo-50/80 via-white to-cyan-50/60 dark:from-indigo-950/30 dark:via-slate-900 dark:to-cyan-950/20">
        <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-indigo-600 dark:text-indigo-400">Create Website</p>
        <ol className="mt-4 flex items-center gap-2 sm:gap-3">
          {STEPS.map((label, i) => {
            const done = i < step;
            const current = i === step;
            return (
              <li key={label} className="flex items-center gap-2 sm:gap-3 flex-1 last:flex-none">
                <span
                  className={`w-9 h-9 rounded-full flex items-center justify-center text-sm font-extrabold shrink-0 transition ${
                    done ? 'bg-emerald-500 text-white' : current ? 'bg-indigo-600 text-white ring-4 ring-indigo-500/20' : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                  }`}
                  aria-current={current ? 'step' : undefined}
                >
                  {done ? <Check className="w-4 h-4" /> : i + 1}
                </span>
                <span className={`text-sm font-bold hidden sm:block ${current ? '' : 'text-slate-500'}`}>{label}</span>
                {i < STEPS.length - 1 && <span className={`h-0.5 flex-1 rounded-full ${done ? 'bg-emerald-500' : 'bg-slate-200 dark:bg-slate-800'}`} />}
              </li>
            );
          })}
        </ol>
      </div>

      <div className="p-5 sm:p-8">
        {step === 0 && (
          <div className="space-y-5 max-w-2xl">
            <div>
              <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">Choose your website address</h2>
              <p className="text-sm text-slate-500 mt-1">Pick a name for your free subdomain. You can upload HTML or PHP files once it is ready.</p>
            </div>
            <div
              className={`flex items-center rounded-2xl border-2 bg-white dark:bg-slate-950 overflow-hidden transition ${
                check.state === 'ok' ? 'border-emerald-500' : check.state === 'bad' ? 'border-rose-400' : 'border-slate-200 dark:border-slate-700 focus-within:border-indigo-500'
              }`}
            >
              <span className="pl-4 text-slate-400 hidden sm:inline">
                <Globe className="w-5 h-5" />
              </span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32))}
                placeholder="yourname"
                aria-label="Website name"
                autoFocus
                className="flex-1 min-w-0 px-3 sm:px-3 py-3.5 bg-transparent text-base font-semibold outline-none"
              />
              {(info.domains || []).length > 1 ? (
                <select
                  value={extension}
                  onChange={(e) => setExtension(e.target.value)}
                  aria-label="Domain"
                  className="shrink-0 px-3 py-3.5 bg-slate-100 dark:bg-slate-800 text-sm font-bold outline-none"
                >
                  {(info.domains || []).map((d) => (
                    <option key={d} value={d}>
                      .{d}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="shrink-0 px-3 sm:px-4 py-3.5 bg-slate-100 dark:bg-slate-800 text-sm font-bold text-slate-600 dark:text-slate-300">.{extension}</span>
              )}
            </div>
            <p
              role="status"
              className={`min-h-[20px] text-sm font-semibold flex items-center gap-1.5 ${
                check.state === 'ok' ? 'text-emerald-600' : check.state === 'bad' ? 'text-rose-600' : 'text-slate-500'
              }`}
            >
              {check.state === 'checking' && <Loader2 className="w-4 h-4 animate-spin" />}
              {check.state === 'ok' && <CheckCircle2 className="w-4 h-4" />}
              {check.state === 'bad' && <XCircle className="w-4 h-4" />}
              {check.text || '3–32 characters: letters, numbers and hyphens.'}
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={check.state !== 'ok'}
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1.5 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold shadow-lg shadow-indigo-600/20 disabled:opacity-50 disabled:shadow-none"
              >
                Continue <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-5">
            <div>
              <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">Choose your plan</h2>
              <p className="text-sm text-slate-500 mt-1">
                {freeUsed
                  ? `You have used your free website${max > 1 ? 's' : ''}. ${paymentsOn ? 'Choose a paid plan to create another website.' : 'Paid plans are coming soon; delete a website in Hosting Accounts to create a new free one.'}`
                  : 'Choose a plan for this website. Paid plans add more storage and features.'}
              </p>
            </div>
            <div role="radiogroup" aria-label="Plan" className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {options.map((p) => {
                const { canPick, badge } = p;
                const selected = chosenPlan?.id === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-disabled={!canPick}
                    disabled={!canPick}
                    onClick={() => canPick && setPlan(p.id)}
                    className={`relative text-left rounded-2xl border-2 p-5 transition flex flex-col gap-3 ${
                      selected
                        ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/30 shadow-lg shadow-indigo-500/10'
                        : canPick
                          ? 'border-slate-200 dark:border-slate-700 hover:border-indigo-300'
                          : 'border-slate-200 dark:border-slate-800 opacity-70 cursor-not-allowed'
                    }`}
                  >
                    {badge && (
                      <span className="absolute top-4 right-4 text-[10px] font-extrabold uppercase tracking-wider px-2 py-1 rounded-full bg-amber-500/15 text-amber-600">
                        {badge}
                      </span>
                    )}
                    {selected && (
                      <span className="absolute top-4 right-4 w-6 h-6 rounded-full bg-indigo-600 text-white flex items-center justify-center">
                        <Check className="w-3.5 h-3.5" />
                      </span>
                    )}
                    <span className="text-sm font-extrabold">{p.name}</span>
                    <span>
                      <span className="text-3xl font-extrabold tracking-tight">{p.price}</span>
                      <span className="text-xs text-slate-500 ml-1">{p.period}</span>
                    </span>
                    <span className="text-xs text-slate-500">{p.tagline}</span>
                    <ul className="space-y-1.5 pt-1">
                      {p.features.map((f) => (
                        <li key={f} className="flex items-center gap-2 text-sm">
                          <Check className={`w-4 h-4 shrink-0 ${canPick ? 'text-emerald-500' : 'text-slate-400'}`} /> {f}
                        </li>
                      ))}
                    </ul>
                  </button>
                );
              })}
            </div>
            <div className="flex justify-between gap-2">
              <button type="button" onClick={() => setStep(0)} className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold">
                <ArrowLeft className="w-4 h-4" /> Back
              </button>
              <button
                type="button"
                disabled={!chosenPlan}
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-1.5 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold shadow-lg shadow-indigo-600/20 disabled:opacity-50 disabled:shadow-none"
              >
                Continue <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5 max-w-2xl">
            <div>
              <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">{chosen.kind === 'paid' ? 'Review and pay' : 'Review and create'}</h2>
              <p className="text-sm text-slate-500 mt-1">
                {chosen.kind === 'paid' ? 'Your website is created right after the payment is confirmed.' : 'Your website will be ready in a few seconds.'}
              </p>
            </div>
            <dl className="rounded-2xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              {[
                { icon: Globe, label: 'Website address', value: `https://${host}` },
                { icon: Crown, label: 'Plan', value: chosen.kind === 'paid' ? chosen.name : `${chosen.name} · ${chosen.price} ${chosen.period}` },
                {
                  icon: HardDrive,
                  label: 'Storage',
                  value: `${Math.round((chosen.diskMb || 5120) / 1024)} GB for all your files (HTML, PHP, images, PDF, video…)`,
                },
                { icon: Server, label: 'Includes', value: 'PHP 8.4, MySQL, File Manager and FTP' },
                { icon: Lock, label: 'Security', value: 'Free SSL (HTTPS) included' },
              ].map((row) => (
                <div key={row.label} className="flex items-start gap-3 px-4 py-3.5 bg-white dark:bg-slate-900">
                  <row.icon className="w-4 h-4 mt-0.5 text-indigo-500 shrink-0" />
                  <dt className="text-sm text-slate-500 w-24 sm:w-40 shrink-0">{row.label}</dt>
                  <dd className="text-sm font-bold break-words [overflow-wrap:anywhere] min-w-0">{row.value}</dd>
                </div>
              ))}
            </dl>
            {error && (
              <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 p-3 text-sm flex items-start gap-2">
                <XCircle className="w-4 h-4 mt-0.5 shrink-0" /> {error}
              </p>
            )}
            {chosen.kind === 'paid' && chosenPlan && paymentBlock(chosen.id)}
            {chosen.kind === 'free' && billing?.turnstileSiteKey && (
              <TurnstileWidget siteKey={billing.turnstileSiteKey} onToken={setTurnstileToken} resetSignal={createCaptchaReset} />
            )}
            <div className="flex justify-between gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold disabled:opacity-50"
              >
                <ArrowLeft className="w-4 h-4" /> Back
              </button>
              {chosen.kind !== 'paid' && (
              <button
                type="button"
                disabled={busy || !chosenPlan || (chosen.kind === 'free' && Boolean(billing?.turnstileSiteKey) && !turnstileToken)}
                onClick={() => void create()}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white text-sm font-extrabold shadow-lg shadow-indigo-600/25 disabled:opacity-60"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Rocket className="w-4 h-4" />}
                {busy ? 'Creating your website…' : 'Create Website'}
              </button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
