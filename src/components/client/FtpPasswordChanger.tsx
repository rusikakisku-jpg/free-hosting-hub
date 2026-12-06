'use client';

import React, { useMemo, useState } from 'react';
import { Check, CheckCircle2, Copy, Eye, EyeOff, KeyRound, Loader2, RefreshCw, ShieldCheck, X } from 'lucide-react';

const ALLOWED = /^[A-Za-z0-9!@#%^*_+=.-]*$/;
const WEAK = ['password', 'qwerty', '123456', 'abcdef', 'admin', 'welcome', 'letmein', 'iloveyou', 'freehosting', 'sitelive'];

/** Change the hosting (= FTP) password: one-click strong password or your own (rules checked live). */
export default function FtpPasswordChanger({
  siteId,
  siteHost,
  username,
  onChanged,
}: {
  siteId: string;
  siteHost: string;
  username: string;
  onChanged: (password: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'generate' | 'custom'>('generate');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const label = siteHost.split('.')[0].toLowerCase();
  const rules = useMemo(() => {
    const lower = pw.toLowerCase();
    return [
      { ok: pw.length >= 12 && pw.length <= 64, text: '12 to 64 characters' },
      { ok: /[a-z]/.test(pw) && /[A-Z]/.test(pw), text: 'Upper case and lower case letters' },
      { ok: /[0-9]/.test(pw), text: 'At least one number' },
      { ok: pw.length > 0 && ALLOWED.test(pw), text: 'Only letters, numbers and ! @ # % ^ * _ + = . -' },
      {
        ok: pw.length > 0 && !WEAK.some((w) => lower.includes(w)) && !/(.)\1{3,}/.test(pw) && !(label.length >= 4 && lower.includes(label)) && !lower.includes(username.toLowerCase().replace(/_[a-z0-9]+$/, '')),
        text: 'Not easy to guess (no website name, username or common words)',
      },
    ];
  }, [pw, label, username]);
  const strong = rules.every((r) => r.ok);
  const canSubmit = mode === 'generate' || (strong && pw === pw2);

  const submit = async () => {
    setError('');
    if (mode === 'generate' && !window.confirm(`Create a new random password for ${siteHost}? The old password stops working right away.`)) return;
    setBusy(true);
    try {
      const r = await fetch('/api/php/ftp-password', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(mode === 'custom' ? { siteId, mode, password: pw } : { siteId, mode }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'Could not change the password.');
      setDone(j.ftpPassword);
      onChanged(j.ftpPassword);
      setPw('');
      setPw2('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change the password.');
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          setDone(null);
          setError('');
        }}
        className="mt-3 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600"
      >
        <KeyRound className="w-3.5 h-3.5" /> Change password
      </button>
    );
  }

  return (
    <div className="mt-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-indigo-500" /> Change hosting &amp; FTP password
        </p>
        <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
          <X className="w-4 h-4" />
        </button>
      </div>

      {done ? (
        <div className="space-y-3">
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/20 p-3 text-sm text-emerald-800 dark:text-emerald-300 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>Password changed. The old password no longer works. Update it in your FTP app (for example FileZilla).</span>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">New password</p>
            <div className="mt-0.5 flex items-center gap-2">
              <code className="flex-1 min-w-0 text-sm font-mono font-bold break-all">{done}</code>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(done).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  });
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />} {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
          <button type="button" onClick={() => setOpen(false)} className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-bold">
            Done
          </button>
        </div>
      ) : (
        <>
          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 w-full sm:w-auto">
            {(
              [
                ['generate', 'Generate strong password'],
                ['custom', 'Choose my own'],
              ] as const
            ).map(([id, text]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setMode(id);
                  setError('');
                }}
                className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-xs font-bold ${mode === id ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'}`}
              >
                {text}
              </button>
            ))}
          </div>

          {mode === 'generate' ? (
            <p className="text-sm text-slate-600 dark:text-slate-300 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
              We create a new random 20-character password. This is the safest option.
            </p>
          ) : (
            <div className="space-y-3">
              <label className="block">
                <span className="text-xs font-semibold text-slate-500">New password</span>
                <div className="mt-1 flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus-within:ring-2 focus-within:ring-indigo-500/40">
                  <input
                    type={show ? 'text' : 'password'}
                    value={pw}
                    onChange={(e) => setPw(e.target.value)}
                    autoComplete="new-password"
                    maxLength={64}
                    aria-label="New password"
                    className="flex-1 min-w-0 px-3 py-2.5 bg-transparent text-sm font-mono outline-none"
                  />
                  <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} className="px-3 text-slate-400">
                    {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-slate-500">Type it again</span>
                <input
                  type={show ? 'text' : 'password'}
                  value={pw2}
                  onChange={(e) => setPw2(e.target.value)}
                  autoComplete="new-password"
                  maxLength={64}
                  aria-label="Confirm new password"
                  className="mt-1 w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
              </label>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                {rules.map((r) => (
                  <li key={r.text} className={`flex items-start gap-1.5 ${r.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'}`}>
                    {r.ok ? <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" /> : <X className="w-3.5 h-3.5 shrink-0 mt-0.5" />} {r.text}
                  </li>
                ))}
                <li className={`flex items-start gap-1.5 ${pw2 && pw === pw2 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'}`}>
                  {pw2 && pw === pw2 ? <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" /> : <X className="w-3.5 h-3.5 shrink-0 mt-0.5" />} Both passwords match
                </li>
              </ul>
            </div>
          )}

          <p className="text-[11px] text-slate-500">This changes the password of your hosting account and FTP login ({username}). We email you a security notice.</p>
          {error && <p className="text-sm text-rose-600">{error}</p>}
          <button
            type="button"
            disabled={busy || !canSubmit}
            onClick={() => void submit()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-extrabold disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : mode === 'generate' ? <RefreshCw className="w-4 h-4" /> : <KeyRound className="w-4 h-4" />}
            {mode === 'generate' ? 'Generate new password' : 'Save new password'}
          </button>
        </>
      )}
    </div>
  );
}
