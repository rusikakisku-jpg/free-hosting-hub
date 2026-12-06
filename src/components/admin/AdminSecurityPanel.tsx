'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Bot, CheckCircle2, ExternalLink, KeyRound, Loader2, Lock, Save, ShieldCheck, XCircle } from 'lucide-react';

export { ShieldCheck as AdminSecurityIcon };

interface Data {
  ok?: boolean;
  error?: string;
  message?: string;
  settings: { hsts: boolean; hstsMaxAge: number; blockAiOnSites: boolean; captchaLogin: boolean; captchaCreate: boolean };
  captcha: { enabled: boolean; siteKey: string; secretSource: 'worker' | 'admin' | 'none'; secretMasked: string; active: boolean; forms: string[] };
}

const AGES: [number, string][] = [
  [86400, '1 day (testing)'],
  [2592000, '30 days'],
  [15552000, '6 months'],
  [31536000, '1 year (recommended)'],
  [63072000, '2 years'],
];

function Toggle({ checked, onChange, label, desc }: { checked: boolean; onChange: (v: boolean) => void; label: string; desc: string }) {
  return (
    <label className="flex items-start justify-between gap-4 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 cursor-pointer">
      <span>
        <span className="block text-sm font-bold text-slate-900 dark:text-white">{label}</span>
        <span className="block text-xs text-slate-500 mt-0.5">{desc}</span>
      </span>
      <span className={`relative shrink-0 w-11 h-6 rounded-full transition ${checked ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'}`}>
        <input type="checkbox" className="sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition ${checked ? 'left-[22px]' : 'left-0.5'}`} />
      </span>
    </label>
  );
}

/** Admin → Security & Bots: captcha (Cloudflare Turnstile), HSTS and AI crawler blocking on hosted websites. */
export default function AdminSecurityPanel({ onNotify }: { onNotify?: (m: string) => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [draft, setDraft] = useState<Data['settings'] | null>(null);
  const [siteKey, setSiteKey] = useState('');
  const [secret, setSecret] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const apply = (j: Data) => {
    setData(j);
    setDraft(j.settings);
    setSiteKey(j.captcha.siteKey);
    setEnabled(j.captcha.enabled);
  };

  const load = useCallback(async () => {
    const r = await fetch('/api/admin/security', { credentials: 'include', cache: 'no-store' });
    const j = (await r.json().catch(() => ({}))) as Data;
    if (r.ok && j.ok) apply(j);
    else setMsg({ ok: false, text: j.error || 'Could not load security settings.' });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const post = async (path: string, body: object, key: string) => {
    setBusy(key);
    setMsg(null);
    try {
      const r = await fetch(path, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = (await r.json().catch(() => ({}))) as Data;
      if (!r.ok || !j.ok) throw new Error(j.error || 'Request failed.');
      if (j.settings) apply(j);
      setMsg({ ok: true, text: j.message || 'Saved.' });
      onNotify?.(j.message || 'Saved.');
      return true;
    } catch (e) {
      const text = e instanceof Error ? e.message : 'Request failed.';
      setMsg({ ok: false, text });
      onNotify?.(text);
      return false;
    } finally {
      setBusy('');
    }
  };

  if (!data || !draft) {
    return msg ? (
      <p className="text-sm text-rose-600">{msg.text}</p>
    ) : (
      <p className="text-sm text-slate-500 flex items-center gap-2 py-10 justify-center">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading…
      </p>
    );
  }
  const c = data.captcha;
  const status: [string, boolean, string][] = [
    ['Captcha', c.active, c.active ? `On: ${c.forms.join(', ')}` : 'Off: add the keys below and turn it on'],
    ['HSTS (always HTTPS)', data.settings.hsts, data.settings.hsts ? `On · ${AGES.find((a) => a[0] === data.settings.hstsMaxAge)?.[1] || ''}` : 'Off'],
    ['AI crawlers on user websites', data.settings.blockAiOnSites, data.settings.blockAiOnSites ? 'Blocked' : 'Allowed'],
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-500 text-white flex items-center justify-center shadow-lg shadow-emerald-600/20 shrink-0">
          <ShieldCheck className="w-5 h-5" />
        </span>
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">Security &amp; Bots</h1>
          <p className="text-sm text-slate-500 mt-1">Stop bots on sign-in, sign-up and website creation, force HTTPS, and keep AI crawlers off hosted websites.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {status.map(([label, on, sub]) => (
          <div key={label} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-start gap-3">
            {on ? <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" /> : <XCircle className="w-5 h-5 text-amber-500 shrink-0" />}
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 dark:text-white">{label}</p>
              <p className="text-xs text-slate-500 mt-0.5">{sub}</p>
            </div>
          </div>
        ))}
      </div>

      {msg && <p className={`text-sm ${msg.ok ? 'text-emerald-600' : 'text-rose-600'}`}>{msg.text}</p>}

      {/* Captcha */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <p className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
          <Bot className="w-4 h-4 text-indigo-500" /> Captcha (Cloudflare Turnstile, free)
        </p>
        <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-1 list-decimal pl-4">
          <li>
            Cloudflare dashboard →{' '}
            <a href="https://dash.cloudflare.com/?to=/:account/turnstile" target="_blank" rel="noopener noreferrer" className="text-indigo-600 font-bold inline-flex items-center gap-0.5">
              Turnstile <ExternalLink className="w-3 h-3" />
            </a>{' '}
            → Add widget. Hostname: <code>freehostinghub.com</code>, widget mode: <b>Managed</b>.
          </li>
          <li>Copy the Site Key and the Secret Key below, save, then press “Test secret key”.</li>
          <li>Turn the captcha on. Visitors usually do not need to click anything.</li>
        </ol>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="block">
            <span className="text-xs font-semibold text-slate-500">Site key (public)</span>
            <input value={siteKey} onChange={(e) => setSiteKey(e.target.value.trim())} placeholder="0x4AAAAAAA…" className="mt-1 w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono" />
          </label>
          <label className="block">
            <span className="text-xs font-semibold text-slate-500">
              Secret key {c.secretMasked ? `(saved: ${c.secretMasked}${c.secretSource === 'worker' ? ', Worker secret' : ''})` : '(not saved)'}
            </span>
            <input
              type="password"
              value={secret}
              onChange={(e) => setSecret(e.target.value.trim())}
              autoComplete="new-password"
              placeholder={c.secretMasked ? 'Leave empty to keep the saved key' : '0x4AAAAAAA…'}
              disabled={c.secretSource === 'worker'}
              className="mt-1 w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono disabled:opacity-60"
            />
          </label>
        </div>
        <p className="text-[11px] text-slate-500 flex items-start gap-1.5">
          <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" /> The secret is stored encrypted and is never shown again. Never send it in chat or email.
        </p>
        <Toggle checked={enabled} onChange={setEnabled} label="Captcha on" desc="Sign up, password reset, contact form, paid checkout and the places chosen below." />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Toggle checked={draft.captchaLogin} onChange={(v) => setDraft({ ...draft, captchaLogin: v })} label="Also on email sign-in" desc="Stops password-guessing bots." />
          <Toggle checked={draft.captchaCreate} onChange={(v) => setDraft({ ...draft, captchaCreate: v })} label="Also on free website creation" desc="Stops bots creating spam websites." />
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy !== ''}
            onClick={() => void post('/api/admin/security', { ...draft, captcha: { siteKey, enabled, ...(secret ? { secret } : {}) } }, 'captcha').then((ok) => ok && setSecret(''))}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-extrabold disabled:opacity-60"
          >
            {busy === 'captcha' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save captcha
          </button>
          <button
            type="button"
            disabled={busy !== '' || (!secret && !c.secretMasked)}
            onClick={() => void post('/api/admin/security/test', secret ? { secret } : {}, 'test')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold disabled:opacity-50"
          >
            {busy === 'test' ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />} Test secret key
          </button>
        </div>
        {enabled && !c.secretMasked && !secret && (
          <p className="text-xs text-amber-600 flex items-start gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" /> The captcha only works after a secret key is saved.
          </p>
        )}
      </section>

      {/* HSTS */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <p className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
          <Lock className="w-4 h-4 text-indigo-500" /> HSTS: always use HTTPS
        </p>
        <p className="text-xs text-slate-600 dark:text-slate-300">
          Browsers remember to open freehostinghub.com (and its subdomains) and every hosted website only over HTTPS, so nobody on public Wi-Fi can downgrade the connection.
        </p>
        <Toggle checked={draft.hsts} onChange={(v) => setDraft({ ...draft, hsts: v })} label="Send HSTS header" desc="All our domains and hosted websites already have SSL." />
        <label className="block max-w-xs">
          <span className="text-xs font-semibold text-slate-500">Remember for</span>
          <select value={draft.hstsMaxAge} onChange={(e) => setDraft({ ...draft, hstsMaxAge: Number(e.target.value) })} className="mt-1 w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm">
            {AGES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </section>

      {/* AI crawlers */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <p className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
          <Bot className="w-4 h-4 text-indigo-500" /> AI crawlers on hosted websites (*.sitelive365.com)
        </p>
        <p className="text-xs text-slate-600 dark:text-slate-300">
          GPTBot, ClaudeBot, CCBot, Bytespider, PerplexityBot, meta-externalagent and other AI scrapers get “403 Forbidden”. Google, Bing and normal visitors are not affected. (The main website already blocks them through Cloudflare.)
        </p>
        <Toggle checked={draft.blockAiOnSites} onChange={(v) => setDraft({ ...draft, blockAiOnSites: v })} label="Block AI crawlers on user websites" desc="Protects your users’ content from AI training and scraping." />
      </section>

      <button
        type="button"
        disabled={busy !== ''}
        onClick={() => void post('/api/admin/security', draft, 'all')}
        className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-extrabold shadow-lg shadow-indigo-600/20 disabled:opacity-60"
      >
        {busy === 'all' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save HSTS &amp; AI settings
      </button>
    </div>
  );
}
