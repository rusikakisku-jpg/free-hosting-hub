'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, CreditCard, Globe, IndianRupee, Loader2, Plug, QrCode, Receipt, RefreshCw, Save, ShieldCheck, XCircle } from 'lucide-react';
import PriceDisplaySettings from '@/components/admin/PriceDisplaySettings';

export { CreditCard as AdminPaymentsIcon, Receipt as AdminOrdersIcon };

/**
 * Admin → Payments: gateways (Cashfree for India, PayPal for international), paid plans and prices,
 * orders and subscriptions. Secrets are write-only: the server only shows a masked hint.
 * API: /api/admin/billing* (setup host + admin session).
 */

type Prices = { 1: number; 12: number };
interface PlanCfg {
  enabled: boolean;
  name: string;
  sites: number;
  diskMb: number;
  databases: number;
  inr: Prices;
  usd: Prices;
}
interface Settings {
  enabled: boolean;
  graceDays: number;
  plans: Record<string, PlanCfg>;
  gateways: {
    cashfree: { enabled: boolean; mode: string; appId: string; secret: string };
    paypal: { enabled: boolean; mode: string; clientId: string; secret: string };
    razorpay: { enabled: boolean; keyId: string; secret: string; webhookSecret: string };
    upi: { enabled: boolean; vpa: string; payeeName: string; note: string };
  };
}
type GatewayId = 'cashfree' | 'paypal' | 'razorpay' | 'upi';
type Readiness = Record<GatewayId, { ready: boolean; reason: string }>;
interface Order {
  id: string;
  email: string;
  kind: string;
  plan: string;
  months: number;
  gateway: string;
  currency: string;
  amount: string;
  host: string;
  status: string;
  error: string;
  createdAt: string;
  paymentRef?: string;
}
interface Sub {
  id: string;
  email: string;
  plan: string;
  sitesAllowed: number;
  used: number;
  expiresAt: string;
  status: string;
}

const statusTone: Record<string, string> = {
  fulfilled: 'bg-emerald-500/15 text-emerald-600',
  active: 'bg-emerald-500/15 text-emerald-600',
  created: 'bg-slate-500/15 text-slate-500',
  paid: 'bg-sky-500/15 text-sky-600',
  needs_attention: 'bg-amber-500/15 text-amber-600',
  awaiting_approval: 'bg-violet-500/15 text-violet-600',
  failed: 'bg-rose-500/15 text-rose-600',
  expired: 'bg-slate-500/15 text-slate-500',
  suspended: 'bg-rose-500/15 text-rose-600',
};

function fmtDate(v: string) {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  return ((await res?.json().catch(() => null)) || { ok: false, error: 'Network error.' }) as { ok?: boolean; error?: string; message?: string };
}

/**
 * section="methods" (Payment Methods): payments switch, gateways and plan prices.
 * section="orders" (Orders & Subscriptions): orders and paid plans of users.
 */
export default function AdminPaymentsPanel({ onNotify, section = 'methods' }: { onNotify?: (msg: string) => void; section?: 'methods' | 'orders' }) {
  const isMethods = section === 'methods';
  const [settings, setSettings] = useState<Settings | null>(null);
  const [secrets, setSecrets] = useState({ cashfree: '', paypal: '', razorpay: '', razorpayWebhook: '' });
  const [clear, setClear] = useState({ cashfree: false, paypal: false, razorpay: false, razorpayWebhook: false });
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [rzWebhookUrl, setRzWebhookUrl] = useState('');
  const [orders, setOrders] = useState<Order[]>([]);
  const [subs, setSubs] = useState<Sub[]>([]);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/billing', { credentials: 'include', cache: 'no-store' }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      settings?: Settings;
      orders?: Order[];
      subscriptions?: Sub[];
      webhookUrl?: string;
      readiness?: Readiness;
      razorpayWebhookUrl?: string;
    } | null;
    if (!data?.ok || !data.settings) return setError(data?.error || 'Could not load payment settings.');
    setError('');
    // Fill in payment methods the server did not send (e.g. an older version) so the page never breaks.
    setSettings({
      ...data.settings,
      gateways: {
        cashfree: { enabled: false, mode: 'sandbox', appId: '', secret: '', ...((data.settings.gateways?.cashfree || {}) as Partial<Settings['gateways']['cashfree']>) },
        paypal: { enabled: false, mode: 'sandbox', clientId: '', secret: '', ...((data.settings.gateways?.paypal || {}) as Partial<Settings['gateways']['paypal']>) },
        razorpay: { enabled: false, keyId: '', secret: '', webhookSecret: '', ...((data.settings.gateways?.razorpay || {}) as Partial<Settings['gateways']['razorpay']>) },
        upi: { enabled: false, vpa: '', payeeName: '', note: '', ...((data.settings.gateways?.upi || {}) as Partial<Settings['gateways']['upi']>) },
      },
    });
    setOrders(data.orders || []);
    setSubs(data.subscriptions || []);
    setWebhookUrl(data.webhookUrl || '');
    setReadiness(data.readiness || null);
    setRzWebhookUrl(data.razorpayWebhookUrl || '');
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const say = (ok: boolean, text: string) => {
    setMsg({ ok, text });
    if (ok) onNotify?.(text);
  };

  const save = async () => {
    if (!settings) return;
    setBusy('save');
    const data = await postJson('/api/admin/billing/settings', {
      enabled: settings.enabled,
      graceDays: settings.graceDays,
      plans: settings.plans,
      gateways: {
        cashfree: { enabled: settings.gateways.cashfree.enabled, mode: settings.gateways.cashfree.mode, appId: settings.gateways.cashfree.appId, secret: secrets.cashfree, clearSecret: clear.cashfree },
        paypal: { enabled: settings.gateways.paypal.enabled, mode: settings.gateways.paypal.mode, clientId: settings.gateways.paypal.clientId, secret: secrets.paypal, clearSecret: clear.paypal },
        razorpay: {
          enabled: settings.gateways.razorpay.enabled,
          keyId: settings.gateways.razorpay.keyId,
          secret: secrets.razorpay,
          clearSecret: clear.razorpay,
          webhookSecret: secrets.razorpayWebhook,
          clearWebhookSecret: clear.razorpayWebhook,
        },
        upi: { ...settings.gateways.upi },
      },
    });
    setBusy('');
    if (data.ok) {
      setSecrets({ cashfree: '', paypal: '', razorpay: '', razorpayWebhook: '' });
      setClear({ cashfree: false, paypal: false, razorpay: false, razorpayWebhook: false });
      say(true, 'Payment settings saved.');
      void load();
    } else say(false, data.error || 'Could not save.');
  };

  const test = async (gateway: 'cashfree' | 'paypal' | 'razorpay') => {
    setBusy(`test:${gateway}`);
    const data = await postJson('/api/admin/billing/test', { gateway });
    setBusy('');
    say(Boolean(data.ok), data.ok ? data.message || 'Connection works.' : data.error || 'Test failed.');
  };

  const orderAction = async (orderId: string, action: 'recheck' | 'retry' | 'approve' | 'reject') => {
    if (action === 'approve' && !window.confirm('Approve only after you see this exact amount and UPI reference number (UTR) in your bank / UPI app. Create the website now?')) return;
    if (action === 'reject' && !window.confirm('Reject this UPI payment (money not received)?')) return;
    setBusy(`order:${orderId}`);
    const data = await postJson('/api/admin/billing/order', { orderId, action });
    setBusy('');
    say(
      Boolean(data.ok),
      data.ok
        ? action === 'retry' || action === 'approve'
          ? 'Website created.'
          : action === 'reject'
            ? 'Payment rejected.'
            : 'Order re-checked with the gateway.'
        : data.error || 'Action failed.',
    );
    void load();
  };

  const subAction = async (subscriptionId: string, action: 'extend' | 'suspend' | 'unsuspend') => {
    let days = 0;
    if (action === 'extend') {
      const v = window.prompt('Extend by how many days?', '30');
      days = Number(v);
      if (!days) return;
    } else if (!window.confirm(`${action === 'suspend' ? 'Suspend' : 'Unsuspend'} this plan and its websites?`)) return;
    setBusy(`sub:${subscriptionId}`);
    const data = await postJson('/api/admin/billing/subscription', { subscriptionId, action, days });
    setBusy('');
    say(Boolean(data.ok), data.ok ? 'Plan updated.' : data.error || 'Action failed.');
    void load();
  };

  const card = 'rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 shadow-sm';
  const input = 'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm';
  const label = 'block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1';

  if (error) return <div className={`${card} text-sm text-rose-600`}>{error}</div>;
  if (!settings) {
    return (
      <div className={`${card} text-sm text-slate-500 flex items-center gap-2`}>
        <Loader2 className="w-4 h-4 animate-spin" /> Loading payments…
      </div>
    );
  }

  const badge = (id: GatewayId) => {
    const r = readiness?.[id];
    if (!r) return null;
    return (
      <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${r.ready ? 'bg-emerald-500/15 text-emerald-600' : 'bg-amber-500/15 text-amber-600'}`}>
        {r.ready ? 'Ready ✓' : r.reason}
      </span>
    );
  };
  const readyCount = readiness ? Object.values(readiness).filter((r) => r.ready).length : 0;

  const setGw = <K extends GatewayId>(id: K, patch: Partial<Settings['gateways'][K]>) =>
    setSettings({ ...settings, gateways: { ...settings.gateways, [id]: { ...settings.gateways[id], ...patch } } });
  const setPlan = (id: string, patch: Partial<PlanCfg>) => setSettings({ ...settings, plans: { ...settings.plans, [id]: { ...settings.plans[id], ...patch } } });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold flex items-center gap-2">
            {isMethods ? <CreditCard className="w-6 h-6 text-indigo-500" /> : <Receipt className="w-6 h-6 text-indigo-500" />}
            {isMethods ? 'Payment Methods' : 'Orders & Subscriptions'}
          </h1>
          <p className="text-sm text-slate-500">
            {isMethods ? 'Accept payments with Cashfree, Razorpay, direct UPI and PayPal, and set the prices of paid plans.' : 'Payments made by users and their paid plans.'}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void load()} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
          {isMethods && (
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy === 'save'}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold disabled:opacity-60"
          >
            {busy === 'save' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save settings
          </button>
          )}
        </div>
      </div>

      {msg && (
        <p role="alert" className={`rounded-xl border p-3 text-sm flex items-center gap-2 ${msg.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'}`}>
          {msg.ok ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />} {msg.text}
        </p>
      )}

      {isMethods && (
      <>
      {readiness && (
        <div
          role="status"
          className={`rounded-2xl border p-4 text-sm flex items-start gap-2 ${
            settings.enabled && readyCount > 0
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300'
          }`}
        >
          {settings.enabled && readyCount > 0 ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" /> : <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />}
          <span>
            {!settings.enabled
              ? 'Users see “Coming soon”: turn on “Accept online payments” and click Save settings.'
              : readyCount === 0
                ? 'Users still see “Coming soon”: no payment method is ready. Switch one on, fill in all its keys (see the badges) and click Save settings.'
                : `Users can buy paid plans with ${readyCount} payment method${readyCount > 1 ? 's' : ''}.`}
            {' '}Changes apply after you click Save settings.
          </span>
        </div>
      )}
      <section className={card} aria-label="General">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 justify-between">
          <label className="flex items-center gap-3">
            <input type="checkbox" className="w-5 h-5" checked={settings.enabled} onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })} />
            <span>
              <span className="block font-bold">Accept online payments</span>
              <span className="block text-xs text-slate-500">When off, paid plans show “Coming soon” to users.</span>
            </span>
          </label>
          <label className="block sm:w-56">
            <span className={label}>Grace days after a plan expires</span>
            <input type="number" min={0} max={60} className={input} value={settings.graceDays} onChange={(e) => setSettings({ ...settings, graceDays: Number(e.target.value) })} />
          </label>
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <section className={card} aria-label="Cashfree">
          <div className="flex items-center justify-between gap-2 mb-1">
            <h2 className="font-extrabold flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-500" /> Cashfree <span className="text-xs font-semibold text-slate-500">India · INR</span> {badge('cashfree')}
            </h2>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={settings.gateways.cashfree.enabled} onChange={(e) => setGw('cashfree', { enabled: e.target.checked })} /> Enabled
            </label>
          </div>
          <p className="text-xs text-slate-500 mb-4">UPI, cards, net banking and wallets. International cards work if enabled in your Cashfree account.</p>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block">
              <span className={label}>Mode</span>
              <select className={input} value={settings.gateways.cashfree.mode} onChange={(e) => setGw('cashfree', { mode: e.target.value })}>
                <option value="sandbox">Sandbox (test)</option>
                <option value="production">Production (live)</option>
              </select>
            </label>
            <label className="block">
              <span className={label}>App ID (x-client-id)</span>
              <input className={input} value={settings.gateways.cashfree.appId} onChange={(e) => setGw('cashfree', { appId: e.target.value.trim() })} autoComplete="off" />
            </label>
            <label className="block sm:col-span-2">
              <span className={label}>Secret key {settings.gateways.cashfree.secret && <span className="text-emerald-600">(saved {settings.gateways.cashfree.secret})</span>}</span>
              <input
                type="password"
                className={input}
                value={secrets.cashfree}
                onChange={(e) => setSecrets({ ...secrets, cashfree: e.target.value })}
                placeholder={settings.gateways.cashfree.secret ? 'Leave empty to keep the saved key' : 'Paste the secret key'}
                autoComplete="new-password"
              />
            </label>
          </div>
          {settings.gateways.cashfree.secret && (
            <label className="mt-2 flex items-center gap-2 text-xs text-slate-500">
              <input type="checkbox" checked={clear.cashfree} onChange={(e) => setClear({ ...clear, cashfree: e.target.checked })} /> Remove the saved secret key
            </label>
          )}
          <div className="mt-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1.5">
            <p className="font-bold">Webhook URL (add in Cashfree → Developers → Webhooks, “Payment success”):</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 break-all">{webhookUrl}</code>
              <button type="button" aria-label="Copy webhook URL" onClick={() => void navigator.clipboard?.writeText(webhookUrl)} className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800">
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-slate-500">Also whitelist freehostinghub.com for checkout in Cashfree.</p>
          </div>
          <button type="button" onClick={() => void test('cashfree')} disabled={busy === 'test:cashfree'} className="mt-4 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold disabled:opacity-60">
            {busy === 'test:cashfree' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plug className="w-3.5 h-3.5" />} Test saved keys
          </button>
        </section>

        <section className={card} aria-label="PayPal">
          <div className="flex items-center justify-between gap-2 mb-1">
            <h2 className="font-extrabold flex items-center gap-2">
              <Globe className="w-5 h-5 text-sky-500" /> PayPal <span className="text-xs font-semibold text-slate-500">International · USD</span> {badge('paypal')}
            </h2>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={settings.gateways.paypal.enabled} onChange={(e) => setGw('paypal', { enabled: e.target.checked })} /> Enabled
            </label>
          </div>
          <p className="text-xs text-slate-500 mb-4">PayPal balance and international cards through PayPal checkout.</p>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block">
              <span className={label}>Mode</span>
              <select className={input} value={settings.gateways.paypal.mode} onChange={(e) => setGw('paypal', { mode: e.target.value })}>
                <option value="sandbox">Sandbox (test)</option>
                <option value="live">Live</option>
              </select>
            </label>
            <label className="block">
              <span className={label}>Client ID</span>
              <input className={input} value={settings.gateways.paypal.clientId} onChange={(e) => setGw('paypal', { clientId: e.target.value.trim() })} autoComplete="off" />
            </label>
            <label className="block sm:col-span-2">
              <span className={label}>Secret {settings.gateways.paypal.secret && <span className="text-emerald-600">(saved {settings.gateways.paypal.secret})</span>}</span>
              <input
                type="password"
                className={input}
                value={secrets.paypal}
                onChange={(e) => setSecrets({ ...secrets, paypal: e.target.value })}
                placeholder={settings.gateways.paypal.secret ? 'Leave empty to keep the saved secret' : 'Paste the secret'}
                autoComplete="new-password"
              />
            </label>
          </div>
          {settings.gateways.paypal.secret && (
            <label className="mt-2 flex items-center gap-2 text-xs text-slate-500">
              <input type="checkbox" checked={clear.paypal} onChange={(e) => setClear({ ...clear, paypal: e.target.checked })} /> Remove the saved secret
            </label>
          )}
          <button type="button" onClick={() => void test('paypal')} disabled={busy === 'test:paypal'} className="mt-4 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold disabled:opacity-60">
            {busy === 'test:paypal' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plug className="w-3.5 h-3.5" />} Test saved keys
          </button>
        </section>

        <section className={card} aria-label="Razorpay">
          <div className="flex items-center justify-between gap-2 mb-1">
            <h2 className="font-extrabold flex flex-wrap items-center gap-2">
              <IndianRupee className="w-5 h-5 text-blue-500" /> Razorpay <span className="text-xs font-semibold text-slate-500">India · INR</span> {badge('razorpay')}
            </h2>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={settings.gateways.razorpay.enabled} onChange={(e) => setGw('razorpay', { enabled: e.target.checked })} /> Enabled
            </label>
          </div>
          <p className="text-xs text-slate-500 mb-4">UPI, cards, net banking and wallets. Test keys start with rzp_test_, live keys with rzp_live_.</p>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block sm:col-span-2">
              <span className={label}>Key ID</span>
              <input className={input} value={settings.gateways.razorpay.keyId} onChange={(e) => setGw('razorpay', { keyId: e.target.value.trim() })} placeholder="rzp_test_…" autoComplete="off" />
            </label>
            <label className="block">
              <span className={label}>Key secret {settings.gateways.razorpay.secret && <span className="text-emerald-600">(saved {settings.gateways.razorpay.secret})</span>}</span>
              <input
                type="password"
                className={input}
                value={secrets.razorpay}
                onChange={(e) => setSecrets({ ...secrets, razorpay: e.target.value })}
                placeholder={settings.gateways.razorpay.secret ? 'Leave empty to keep' : 'Paste the key secret'}
                autoComplete="new-password"
              />
            </label>
            <label className="block">
              <span className={label}>Webhook secret {settings.gateways.razorpay.webhookSecret && <span className="text-emerald-600">(saved {settings.gateways.razorpay.webhookSecret})</span>}</span>
              <input
                type="password"
                className={input}
                value={secrets.razorpayWebhook}
                onChange={(e) => setSecrets({ ...secrets, razorpayWebhook: e.target.value })}
                placeholder={settings.gateways.razorpay.webhookSecret ? 'Leave empty to keep' : 'Your own strong secret'}
                autoComplete="new-password"
              />
            </label>
          </div>
          {(settings.gateways.razorpay.secret || settings.gateways.razorpay.webhookSecret) && (
            <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-500">
              {settings.gateways.razorpay.secret && (
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={clear.razorpay} onChange={(e) => setClear({ ...clear, razorpay: e.target.checked })} /> Remove saved key secret
                </label>
              )}
              {settings.gateways.razorpay.webhookSecret && (
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={clear.razorpayWebhook} onChange={(e) => setClear({ ...clear, razorpayWebhook: e.target.checked })} /> Remove saved webhook secret
                </label>
              )}
            </div>
          )}
          <div className="mt-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1.5">
            <p className="font-bold">Webhook URL (Razorpay → Settings → Webhooks, events “payment.captured” and “order.paid”, same webhook secret as above):</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 break-all">{rzWebhookUrl}</code>
              <button type="button" aria-label="Copy Razorpay webhook URL" onClick={() => void navigator.clipboard?.writeText(rzWebhookUrl)} className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800">
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-slate-500">Turn on automatic capture in Razorpay (payments are also captured by the server if needed).</p>
          </div>
          <button type="button" onClick={() => void test('razorpay')} disabled={busy === 'test:razorpay'} className="mt-4 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold disabled:opacity-60">
            {busy === 'test:razorpay' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plug className="w-3.5 h-3.5" />} Test saved keys
          </button>
        </section>

        <section className={card} aria-label="UPI">
          <div className="flex items-center justify-between gap-2 mb-1">
            <h2 className="font-extrabold flex flex-wrap items-center gap-2">
              <QrCode className="w-5 h-5 text-violet-500" /> UPI (direct) <span className="text-xs font-semibold text-slate-500">India · INR</span> {badge('upi')}
            </h2>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={settings.gateways.upi.enabled} onChange={(e) => setGw('upi', { enabled: e.target.checked })} /> Enabled
            </label>
          </div>
          <p className="text-xs text-slate-500 mb-4">
            Users scan a UPI QR (or open their UPI app) to pay your UPI ID and enter the 12-digit UPI reference number. The website is created only after you
            approve the payment in Orders &amp; Subscriptions. No gateway fee.
          </p>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block">
              <span className={label}>Your UPI ID</span>
              <input className={input} value={settings.gateways.upi.vpa} onChange={(e) => setGw('upi', { vpa: e.target.value.trim() })} placeholder="yourname@okaxis" autoComplete="off" />
            </label>
            <label className="block">
              <span className={label}>Payee name (as in your bank)</span>
              <input className={input} value={settings.gateways.upi.payeeName} onChange={(e) => setGw('upi', { payeeName: e.target.value })} maxLength={60} />
            </label>
            <label className="block sm:col-span-2">
              <span className={label}>Note for users (optional)</span>
              <input className={input} value={settings.gateways.upi.note} onChange={(e) => setGw('upi', { note: e.target.value })} maxLength={200} placeholder="Payments are confirmed within 2 hours (10 am – 10 pm)." />
            </label>
          </div>
        </section>
      </div>

      <PriceDisplaySettings />

      <section className={card} aria-label="Plans and prices">
        <h2 className="font-extrabold mb-1">Paid plans &amp; prices</h2>
        <p className="text-xs text-slate-500 mb-4">“Websites per purchase” = how many websites one payment allows (1 = one website per plan). Storage and databases are per website.</p>
        <p className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-xl px-3 py-2 mb-4">
          These names, limits and prices are shown everywhere: Home page, Pricing page, Dashboard → Plans and Create Website. Untick “Available” to hide a plan everywhere. When payments are off, paid plans show “Coming soon”.
        </p>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {Object.entries(settings.plans).map(([id, p]) => (
            <div key={id} className="rounded-xl border border-slate-200 dark:border-slate-700 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <input className={`${input} font-bold max-w-[180px]`} value={p.name} aria-label={`${id} name`} onChange={(e) => setPlan(id, { name: e.target.value })} />
                <label className="flex items-center gap-2 text-sm font-semibold">
                  <input type="checkbox" checked={p.enabled} onChange={(e) => setPlan(id, { enabled: e.target.checked })} /> Available
                </label>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <label className="block">
                  <span className={label}>Websites per purchase</span>
                  <input type="number" min={1} max={100} className={input} value={p.sites} onChange={(e) => setPlan(id, { sites: Number(e.target.value) })} />
                </label>
                <label className="block">
                  <span className={label}>Storage / website (GB)</span>
                  <input type="number" min={1} max={200} className={input} value={Math.round(p.diskMb / 1024)} onChange={(e) => setPlan(id, { diskMb: Number(e.target.value) * 1024 })} />
                </label>
                <label className="block">
                  <span className={label}>Databases / website</span>
                  <input type="number" min={1} max={100} className={input} value={p.databases} onChange={(e) => setPlan(id, { databases: Number(e.target.value) })} />
                </label>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {([
                  ['₹ / 1 month', 'inr', 1],
                  ['₹ / 12 months', 'inr', 12],
                  ['$ / 1 month', 'usd', 1],
                  ['$ / 12 months', 'usd', 12],
                ] as const).map(([lab, cur, m]) => (
                  <label key={lab} className="block">
                    <span className={label}>{lab}</span>
                    <input
                      type="number"
                      min={0}
                      step={cur === 'usd' ? 0.01 : 1}
                      className={input}
                      value={p[cur][m]}
                      onChange={(e) => setPlan(id, { [cur]: { ...p[cur], [m]: Number(e.target.value) } } as Partial<PlanCfg>)}
                    />
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      </>
      )}

      {!isMethods && (
      <>
      <section className={card} aria-label="Orders">
        <h2 className="font-extrabold mb-3">Orders</h2>
        {orders.length === 0 ? (
          <p className="text-sm text-slate-500">No orders yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-100 dark:border-slate-800">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">User</th>
                  <th className="py-2 pr-3">Plan</th>
                  <th className="py-2 pr-3">Amount</th>
                  <th className="py-2 pr-3">Website</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id} className="border-b border-slate-50 dark:border-slate-800/60 align-top">
                    <td className="py-2 pr-3 whitespace-nowrap">{fmtDate(o.createdAt)}</td>
                    <td className="py-2 pr-3 break-all">{o.email}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {o.plan} · {o.months}m{o.kind === 'renew' ? ' · renew' : ''}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {o.currency === 'INR' ? '₹' : '$'}
                      {o.amount} <span className="text-slate-400">{o.gateway}</span>
                    </td>
                    <td className="py-2 pr-3 break-all">{o.host || '—'}</td>
                    <td className="py-2 pr-3">
                      <span className={`px-2 py-0.5 rounded-full font-bold ${statusTone[o.status] || 'bg-slate-500/15 text-slate-500'}`}>{o.status.replace('_', ' ')}</span>
                      {o.error && <p className="text-rose-600 mt-1">{o.error}</p>}
                      {o.paymentRef?.startsWith('UTR:') && <p className="text-slate-500 mt-1">UTR {o.paymentRef.slice(4)}</p>}
                    </td>
                    <td className="py-2 whitespace-nowrap">
                      {o.status === 'created' && (
                        <button type="button" disabled={busy === `order:${o.id}`} onClick={() => void orderAction(o.id, 'recheck')} className="font-bold text-indigo-600">
                          Re-check
                        </button>
                      )}
                      {o.status === 'awaiting_approval' && (
                        <span className="space-x-3">
                          <button type="button" disabled={busy === `order:${o.id}`} onClick={() => void orderAction(o.id, 'approve')} className="font-bold text-emerald-600">
                            Approve
                          </button>
                          <button type="button" disabled={busy === `order:${o.id}`} onClick={() => void orderAction(o.id, 'reject')} className="font-bold text-rose-600">
                            Reject
                          </button>
                        </span>
                      )}
                      {o.status === 'needs_attention' && (
                        <button type="button" disabled={busy === `order:${o.id}`} onClick={() => void orderAction(o.id, 'retry')} className="font-bold text-amber-600">
                          Retry website
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={card} aria-label="Subscriptions">
        <h2 className="font-extrabold mb-3">Subscriptions</h2>
        {subs.length === 0 ? (
          <p className="text-sm text-slate-500">No paid plans yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-100 dark:border-slate-800">
                  <th className="py-2 pr-3">User</th>
                  <th className="py-2 pr-3">Plan</th>
                  <th className="py-2 pr-3">Websites</th>
                  <th className="py-2 pr-3">Expires</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {subs.map((s) => (
                  <tr key={s.id} className="border-b border-slate-50 dark:border-slate-800/60">
                    <td className="py-2 pr-3 break-all">{s.email}</td>
                    <td className="py-2 pr-3">{s.plan}</td>
                    <td className="py-2 pr-3">
                      {s.used}/{s.sitesAllowed}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">{fmtDate(s.expiresAt)}</td>
                    <td className="py-2 pr-3">
                      <span className={`px-2 py-0.5 rounded-full font-bold ${statusTone[s.status] || 'bg-slate-500/15 text-slate-500'}`}>{s.status}</span>
                    </td>
                    <td className="py-2 whitespace-nowrap space-x-3">
                      <button type="button" disabled={busy === `sub:${s.id}`} onClick={() => void subAction(s.id, 'extend')} className="font-bold text-indigo-600">
                        Extend
                      </button>
                      <button
                        type="button"
                        disabled={busy === `sub:${s.id}`}
                        onClick={() => void subAction(s.id, s.status === 'suspended' ? 'unsuspend' : 'suspend')}
                        className={`font-bold ${s.status === 'suspended' ? 'text-emerald-600' : 'text-rose-600'}`}
                      >
                        {s.status === 'suspended' ? 'Unsuspend' : 'Suspend'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      </>
      )}
    </div>
  );
}
