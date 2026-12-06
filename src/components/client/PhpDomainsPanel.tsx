'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock, Copy, Info, Link2, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';

interface Domain {
  hostname: string;
  status: string;
  cnameName: string;
  cnameTarget: string;
  ownershipTxtName: string;
  ownershipTxtValue: string;
  sslStatus: string;
  errors: string[];
}

const btn = 'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 disabled:opacity-50';

function CopyText({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label="Copy"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        });
      }}
      className="p-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
    >
      {done ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5 text-slate-400" />}
    </button>
  );
}

/** Connect the customer's own domain (www.mybrand.com) to a PHP website. */
export default function PhpDomainsPanel({ siteId, siteHost }: { siteId: string; siteHost: string }) {
  const [domains, setDomains] = useState<Domain[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [max, setMax] = useState(2);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/php/domains/list?siteId=${encodeURIComponent(siteId)}`, { credentials: 'include', cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) {
        setDomains(j.domains || []);
        setEnabled(Boolean(j.enabled));
        setMax(j.maxPerSite || 2);
      }
    } finally {
      setLoading(false);
    }
  }, [siteId]);

  useEffect(() => {
    void load();
  }, [load]);

  const post = async (path: string, body: object, key: string) => {
    setBusy(key);
    setMsg(null);
    try {
      const r = await fetch(path, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'Something went wrong.');
      if (j.domain?.status === 'active') setMsg({ ok: true, text: `${j.domain.hostname} is connected and secured with SSL.` });
      else if (j.message) setMsg({ ok: true, text: j.message });
      await load();
      return true;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Something went wrong.' });
      return false;
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 sm:p-5 space-y-3">
      <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
        <Link2 className="w-3.5 h-3.5" /> Your own domain
      </p>
      {loading ? (
        <p className="text-sm text-slate-500 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading…
        </p>
      ) : !enabled ? (
        <p className="text-sm text-slate-500 flex items-start gap-2">
          <Info className="w-4 h-4 shrink-0 mt-0.5" /> Connecting your own domain is coming soon.
        </p>
      ) : (
        <>
          {domains.length < max && (
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                value={input}
                onChange={(e) => setInput(e.target.value.toLowerCase().trim())}
                placeholder="www.yourdomain.com"
                aria-label="Your domain"
                className="flex-1 min-w-0 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
              <button
                type="button"
                disabled={busy !== '' || input.length < 4}
                onClick={() => void post('/api/php/domains/add', { siteId, domain: input }, 'add').then((ok) => ok && setInput(''))}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold disabled:opacity-50"
              >
                {busy === 'add' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Connect
              </button>
            </div>
          )}
          {domains.length === 0 && <p className="text-xs text-slate-500">Use a domain you own (bought from GoDaddy, Hostinger, Namecheap…). Up to {max} domains per website.</p>}
          {msg && <p className={`text-sm ${msg.ok ? 'text-emerald-600' : 'text-rose-600'}`}>{msg.text}</p>}
          {domains.map((d) => {
            const records = [
              { type: 'CNAME', name: d.cnameName, value: d.cnameTarget },
              ...(d.ownershipTxtName ? [{ type: 'TXT', name: d.ownershipTxtName, value: d.ownershipTxtValue }] : []),
            ];
            return (
              <div key={d.hostname} className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {d.status === 'active' ? (
                    <a href={`https://${d.hostname}/`} target="_blank" rel="noopener noreferrer" className="font-bold text-sm break-all text-indigo-600 dark:text-indigo-400 hover:underline">
                      {d.hostname}
                    </a>
                  ) : (
                    <span className="font-bold text-sm break-all">{d.hostname}</span>
                  )}
                  <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full ${d.status === 'active' ? 'bg-emerald-500/15 text-emerald-600' : 'bg-amber-500/15 text-amber-600'}`}>
                    {d.status === 'active' ? <CheckCircle2 className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                    {d.status === 'active' ? 'Connected · SSL active' : 'Waiting for DNS'}
                  </span>
                </div>
                {d.status !== 'active' && (
                  <>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Add {records.length > 1 ? 'these records' : 'this record'} at your domain provider (DNS settings). It can take from a few minutes up to a few hours. We check automatically every hour.
                    </p>
                    <div className="space-y-2">
                      {records.map((r) => (
                        <div key={`${r.type}-${r.name}`} className="rounded-xl border border-slate-200 dark:border-slate-700 p-2.5 grid grid-cols-1 sm:grid-cols-[70px_1fr_1fr] gap-2 text-xs">
                          <div>
                            <p className="text-slate-400">Type</p>
                            <p className="font-bold">{r.type}</p>
                          </div>
                          <div className="min-w-0">
                            <p className="text-slate-400">Name / Host</p>
                            <p className="font-mono break-all flex items-center gap-1">
                              {r.name} <CopyText value={r.name} />
                            </p>
                          </div>
                          <div className="min-w-0">
                            <p className="text-slate-400">Value / Points to</p>
                            <p className="font-mono break-all flex items-center gap-1">
                              {r.value} <CopyText value={r.value} />
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      For a root domain (yourdomain.com without www) use a provider that supports CNAME flattening / ALIAS, or connect www.yourdomain.com and forward the root domain to it.
                    </p>
                    {d.errors.length > 0 && <p className="text-[11px] text-amber-600">{d.errors[0]}</p>}
                  </>
                )}
                <div className="flex gap-2">
                  {d.status !== 'active' && (
                    <button type="button" disabled={busy !== ''} onClick={() => void post('/api/php/domains/check', { hostname: d.hostname }, `c:${d.hostname}`)} className={btn}>
                      {busy === `c:${d.hostname}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Check now
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy !== ''}
                    onClick={() => {
                      if (window.confirm(`Disconnect ${d.hostname} from ${siteHost}?`)) void post('/api/php/domains/remove', { hostname: d.hostname }, `r:${d.hostname}`);
                    }}
                    className={`${btn} text-rose-600`}
                  >
                    {busy === `r:${d.hostname}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />} Disconnect
                  </button>
                </div>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}
