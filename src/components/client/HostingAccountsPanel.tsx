'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Copy, Eye, EyeOff, ExternalLink, KeyRound, Loader2, Plus, RefreshCw, Server, XCircle } from 'lucide-react';

interface HostingAccount {
  id: string;
  label: string;
  domain: string;
  username: string;
  status: 'creating' | 'pending' | 'active' | 'suspended' | 'deleted' | 'failed';
  statusReason: string;
  createdAt: string;
  password?: string;
}

interface HostingListResponse {
  ok?: boolean;
  configured?: boolean;
  maxAccounts?: number;
  controlPanelHost?: string;
  extensions?: string[];
  accounts?: HostingAccount[];
  error?: string;
}

const STATUS_STYLES: Record<HostingAccount['status'], string> = {
  active: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
  pending: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
  creating: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
  suspended: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30',
  failed: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30',
  deleted: 'bg-slate-500/15 text-slate-500 border-slate-500/30',
};

const STATUS_LABELS: Record<HostingAccount['status'], string> = {
  active: 'Active',
  pending: 'Activating…',
  creating: 'Creating…',
  suspended: 'Suspended',
  failed: 'Failed',
  deleted: 'Deleted',
};

async function postJson<T>(url: string, body: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

/**
 * Real hosting accounts provisioned on MyOwnFreeHost (MOFH) through the Worker API.
 */
export default function HostingAccountsPanel() {
  const [loading, setLoading] = useState(true);
  const [info, setInfo] = useState<HostingListResponse>({});
  const [mode, setMode] = useState<'subdomain' | 'custom'>('subdomain');
  const [subdomain, setSubdomain] = useState('');
  const [extension, setExtension] = useState('');
  const [customDomain, setCustomDomain] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [availability, setAvailability] = useState<{ domain: string; available: boolean } | null>(null);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [newCredentials, setNewCredentials] = useState<HostingAccount | null>(null);
  const [passwordEdit, setPasswordEdit] = useState<{ id: string; value: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/client/hosting', { credentials: 'include', cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as HostingListResponse;
      setInfo(data);
      if (data.extensions && data.extensions.length > 0) {
        setExtension((prev) => (prev && data.extensions!.includes(prev) ? prev : data.extensions![0]));
      }
    } catch {
      setInfo({ ok: false, error: 'Could not load hosting accounts.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // While an account is activating, refresh its status every 20 seconds.
  useEffect(() => {
    const waiting = (info.accounts || []).some((a) => a.status === 'pending' || a.status === 'creating');
    if (!waiting) return;
    const timer = window.setInterval(() => void load(), 20000);
    return () => window.clearInterval(timer);
  }, [info.accounts, load]);

  const requestBody = () =>
    mode === 'subdomain'
      ? { mode, subdomain: subdomain.trim().toLowerCase(), extension }
      : { mode, domain: customDomain.trim().toLowerCase() };

  const handleCheck = async () => {
    setMessage(null);
    setAvailability(null);
    setBusy(true);
    const { data } = await postJson<{ ok?: boolean; domain?: string; available?: boolean; error?: string }>(
      '/api/client/hosting/check',
      requestBody()
    );
    setBusy(false);
    if (data.ok && data.domain) {
      setAvailability({ domain: data.domain, available: Boolean(data.available) });
    } else {
      setMessage({ type: 'err', text: data.error || 'Availability check failed.' });
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setBusy(true);
    const { data } = await postJson<{ ok?: boolean; message?: string; error?: string; account?: HostingAccount }>(
      '/api/client/hosting/create',
      requestBody()
    );
    setBusy(false);
    if (data.ok && data.account) {
      setNewCredentials(data.account);
      setMessage({ type: 'ok', text: data.message || 'Hosting account created!' });
      setSubdomain('');
      setCustomDomain('');
      setAvailability(null);
      void load();
    } else {
      setMessage({ type: 'err', text: data.error || 'Hosting account could not be created.' });
      void load();
    }
  };

  const handleReveal = async (id: string) => {
    if (revealed[id]) {
      setRevealed((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      return;
    }
    const { data } = await postJson<{ ok?: boolean; password?: string; error?: string }>('/api/client/hosting/password', {
      id,
      action: 'reveal',
    });
    if (data.ok && data.password) {
      setRevealed((prev) => ({ ...prev, [id]: data.password! }));
    } else {
      setMessage({ type: 'err', text: data.error || 'Could not load the password.' });
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordEdit) return;
    setBusy(true);
    const { data } = await postJson<{ ok?: boolean; message?: string; error?: string }>('/api/client/hosting/password', {
      id: passwordEdit.id,
      newPassword: passwordEdit.value,
    });
    setBusy(false);
    if (data.ok) {
      setMessage({ type: 'ok', text: data.message || 'Password updated.' });
      setRevealed((prev) => {
        const next = { ...prev };
        delete next[passwordEdit.id];
        return next;
      });
      setPasswordEdit(null);
    } else {
      setMessage({ type: 'err', text: data.error || 'Password change failed.' });
    }
  };

  const copy = (text: string) => {
    try {
      void navigator.clipboard.writeText(text);
    } catch {
      // Ignore
    }
  };

  const accounts = (info.accounts || []).filter((a) => a.status !== 'deleted');
  const activeCount = accounts.filter((a) => a.status !== 'failed').length;
  const maxAccounts = info.maxAccounts || 3;
  const panelUrl = info.controlPanelHost
    ? `https://${info.controlPanelHost.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`
    : '';

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-slate-500 py-10 justify-center">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading hosting accounts…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">Hosting Accounts</h1>
          <p className="text-sm text-slate-500">
            Create your free hosting account. You can have up to {maxAccounts} accounts ({activeCount}/{maxAccounts} used).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {info.configured === false && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-300">
          Hosting account creation is being set up and will be available soon.
        </div>
      )}

      {message && (
        <div
          role="alert"
          className={`rounded-2xl border p-4 text-sm flex items-start gap-2 ${
            message.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {message.type === 'ok' ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" /> : <XCircle className="w-4 h-4 mt-0.5 shrink-0" />}
          <span>{message.text}</span>
        </div>
      )}

      {newCredentials && (
        <div className="rounded-2xl border border-emerald-500/30 bg-white dark:bg-slate-900 p-5 space-y-2">
          <p className="font-bold text-sm">Your new hosting account details — save them now:</p>
          <p className="text-sm font-mono">Domain: {newCredentials.domain}</p>
          <p className="text-sm font-mono">Username: {newCredentials.username || '(shown after activation)'}</p>
          <p className="text-sm font-mono">Password: {newCredentials.password}</p>
          {panelUrl && (
            <p className="text-sm">
              Control panel:{' '}
              <a href={panelUrl} target="_blank" rel="noopener noreferrer" className="text-indigo-600 dark:text-indigo-400 font-semibold">
                {panelUrl}
              </a>
            </p>
          )}
          <button type="button" onClick={() => setNewCredentials(null)} className="text-xs font-bold text-slate-500 underline">
            I have saved these details
          </button>
        </div>
      )}

      {info.configured !== false && activeCount < maxAccounts && (
        <form
          onSubmit={handleCreate}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            {(['subdomain', 'custom'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMode(m);
                  setAvailability(null);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                  mode === m
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                    : 'border-slate-200 dark:border-slate-700 text-slate-500'
                }`}
              >
                {m === 'subdomain' ? 'Free Subdomain' : 'My Own Domain'}
              </button>
            ))}
          </div>

          {mode === 'subdomain' ? (
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                value={subdomain}
                onChange={(e) => {
                  setSubdomain(e.target.value.replace(/[^a-zA-Z0-9-]/g, ''));
                  setAvailability(null);
                }}
                placeholder="yoursite"
                maxLength={32}
                className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
              />
              <select
                value={extension}
                onChange={(e) => {
                  setExtension(e.target.value);
                  setAvailability(null);
                }}
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
              >
                {(info.extensions || []).map((ext) => (
                  <option key={ext} value={ext}>
                    .{ext}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-2">
              <input
                value={customDomain}
                onChange={(e) => {
                  setCustomDomain(e.target.value);
                  setAvailability(null);
                }}
                placeholder="mybrand.com"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
              />
              <p className="text-[11px] text-slate-500">
                After creating the account, point your domain&apos;s nameservers to the ones shown in your control panel.
              </p>
            </div>
          )}

          {availability && (
            <p className={`text-sm font-semibold ${availability.available ? 'text-emerald-600' : 'text-rose-600'}`}>
              {availability.domain} is {availability.available ? 'available ✓' : 'not available'}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCheck()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold disabled:opacity-60"
            >
              Check Availability
            </button>
            <button
              type="submit"
              disabled={busy || (availability !== null && !availability.available)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-60"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              Create Hosting Account
            </button>
          </div>
        </form>
      )}

      <div className="space-y-3">
        {accounts.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-sm text-slate-500">
            <Server className="w-6 h-6 mx-auto mb-2 opacity-60" />
            You don&apos;t have any hosting accounts yet.
          </div>
        ) : (
          accounts.map((acc) => (
            <div
              key={acc.id}
              className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold">{acc.domain}</p>
                  <p className="text-xs text-slate-500">Created {new Date(acc.createdAt).toLocaleDateString()}</p>
                </div>
                <span className={`px-2.5 py-1 rounded-full border text-[11px] font-bold ${STATUS_STYLES[acc.status] || STATUS_STYLES.pending}`}>
                  {STATUS_LABELS[acc.status] || acc.status}
                </span>
              </div>

              {(acc.status === 'failed' || acc.status === 'suspended') && acc.statusReason && (
                <p className="text-xs text-rose-600 dark:text-rose-400">Reason: {acc.statusReason}</p>
              )}

              {acc.status !== 'failed' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2">
                    <span className="font-mono truncate">{acc.username || 'Username pending…'}</span>
                    {acc.username && (
                      <button type="button" onClick={() => copy(acc.username)} aria-label="Copy username">
                        <Copy className="w-3.5 h-3.5 text-slate-500" />
                      </button>
                    )}
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2">
                    <span className="font-mono truncate">{revealed[acc.id] || '••••••••••'}</span>
                    <span className="flex items-center gap-2">
                      {revealed[acc.id] && (
                        <button type="button" onClick={() => copy(revealed[acc.id])} aria-label="Copy password">
                          <Copy className="w-3.5 h-3.5 text-slate-500" />
                        </button>
                      )}
                      <button type="button" onClick={() => void handleReveal(acc.id)} aria-label="Show password">
                        {revealed[acc.id] ? <EyeOff className="w-3.5 h-3.5 text-slate-500" /> : <Eye className="w-3.5 h-3.5 text-slate-500" />}
                      </button>
                    </span>
                  </div>
                </div>
              )}

              {acc.status === 'active' && (
                <div className="flex flex-wrap gap-2">
                  {panelUrl && (
                    <a
                      href={panelUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Open Control Panel
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setPasswordEdit({ id: acc.id, value: '' })}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
                  >
                    <KeyRound className="w-3.5 h-3.5" /> Change Password
                  </button>
                </div>
              )}

              {passwordEdit?.id === acc.id && (
                <form onSubmit={handleChangePassword} className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="password"
                    value={passwordEdit.value}
                    onChange={(e) => setPasswordEdit({ id: acc.id, value: e.target.value })}
                    placeholder="New password (8–32 characters)"
                    className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm"
                  />
                  <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold disabled:opacity-60">
                    Save
                  </button>
                  <button type="button" onClick={() => setPasswordEdit(null)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold">
                    Cancel
                  </button>
                </form>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
