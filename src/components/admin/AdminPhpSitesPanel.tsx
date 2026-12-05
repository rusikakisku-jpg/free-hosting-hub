'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Code2, Copy, ExternalLink, Loader2, Plug, RefreshCw, Search } from 'lucide-react';

export { Code2 as AdminPhpSitesIcon };

interface AdminPhpSite {
  id: string;
  email: string;
  host: string;
  url: string;
  status: string;
  statusReason: string;
  server: string;
  wpInstalled: boolean;
  createdAt: string;
  username?: string;
  plan?: string;
}

interface PhpNode {
  id: string;
  name: string;
  apiUrl: string;
  connected: boolean;
}

/**
 * Admin view of PHP & WordPress hosting: connect servers (Node API) and manage PHP sites.
 */
export default function AdminPhpSitesPanel({ onNotify }: { onNotify?: (msg: string) => void }) {
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [nodes, setNodes] = useState<PhpNode[]>([]);
  const [sites, setSites] = useState<AdminPhpSite[]>([]);
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [install, setInstall] = useState<{ node: string; cmd: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/php', { credentials: 'same-origin', cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; configured?: boolean; nodes?: PhpNode[]; sites?: AdminPhpSite[]; error?: string };
      if (data.ok) {
        setConfigured(Boolean(data.configured));
        setNodes(data.nodes || []);
        setSites(data.sites || []);
        setError('');
      } else setError(data.error || 'Could not load PHP websites.');
    } catch {
      setError('Could not load PHP websites.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const post = async <T,>(path: string, body: unknown): Promise<T> => {
    const res = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return (await res.json().catch(() => ({}))) as T;
  };

  const connect = async (node: PhpNode) => {
    const suggested = node.apiUrl || `https://${node.name}.fhhubs.com:8443/_fhh/api`;
    const apiUrl = window.prompt(`Node API URL for ${node.name}:`, suggested);
    if (!apiUrl) return;
    if (node.connected && !window.confirm('This creates a NEW secret. The server must be updated with the new install command. Continue?')) return;
    setBusyId(node.id);
    const data = await post<{ ok?: boolean; error?: string; secret?: string }>('/api/admin/php/node-api', { id: node.id, apiUrl: apiUrl.trim() });
    setBusyId(null);
    if (data.ok && data.secret) {
      const origin = window.location.origin.replace('//setup.', '//');
      setInstall({
        node: node.name,
        cmd: `curl -fsSL ${origin}/agent/node-api-install.sh -o /root/fhh-node-api-install.sh && bash /root/fhh-node-api-install.sh --secret ${data.secret}`,
      });
      void load();
    } else setError(data.error || 'Could not connect server.');
  };

  const test = async (node: PhpNode) => {
    setBusyId(node.id);
    const data = await post<{ ok?: boolean; error?: string; hostname?: string; version?: string }>('/api/admin/php/node-test', { id: node.id });
    setBusyId(null);
    if (data.ok) onNotify?.(`${node.name}: connected ✓ (${data.hostname}, API v${data.version})`);
    else setError(`${node.name}: ${data.error || 'connection failed'}`);
  };

  const act = async (site: AdminPhpSite, action: 'suspend' | 'unsuspend' | 'delete') => {
    let reason = '';
    if (action === 'suspend') {
      const input = window.prompt(`Suspend ${site.host}? Reason (shown to the user):`, 'Abuse / Terms of Service violation');
      if (input === null) return;
      reason = input;
    }
    if (action === 'delete' && !window.confirm(`Permanently delete ${site.host} with all files and databases?`)) return;
    setBusyId(site.id);
    const data = await post<{ ok?: boolean; error?: string }>('/api/admin/php/action', { siteId: site.id, action, reason });
    setBusyId(null);
    if (data.ok) {
      onNotify?.(`${site.host}: ${action} done.`);
      void load();
    } else setError(data.error || 'Action failed.');
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? sites.filter((s) => s.host.includes(q) || s.email.toLowerCase().includes(q) || (s.username || '').toLowerCase().includes(q)) : sites;
  }, [sites, query]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold">PHP & WordPress</h2>
          <p className="text-sm text-slate-500">{sites.length} PHP websites · {nodes.filter((n) => n.connected).length} connected servers</p>
        </div>
        <div className="flex gap-2">
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
            <Search className="w-4 h-4 text-slate-400" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search site, email or username" className="bg-transparent text-sm outline-none" />
          </div>
          <button type="button" onClick={() => void load()} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      {configured === false && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-300">
          PHP hosting is OFF for users. Add <b>CF_DNS_API_TOKEN</b> (secret) and <b>CF_DNS_ZONE_ID</b> for the user-sites zone in Cloudflare, and set that
          zone&apos;s SSL/TLS mode to <b>Full</b>.
        </div>
      )}
      {error && <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">{error}</div>}

      {install && (
        <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/5 p-5 space-y-3">
          <p className="font-bold text-sm">Run this on {install.node} as root (installs/updates the Node API with the new secret):</p>
          <pre className="text-[11px] font-mono whitespace-pre-wrap break-all bg-slate-950 text-emerald-300 rounded-xl p-3">{install.cmd}</pre>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                try {
                  void navigator.clipboard.writeText(install.cmd);
                } catch {
                  // ignore
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold"
            >
              <Copy className="w-3.5 h-3.5" /> Copy command
            </button>
            <button type="button" onClick={() => setInstall(null)} className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold">
              I saved it — hide
            </button>
          </div>
          <p className="text-xs text-amber-700 dark:text-amber-300">⚠️ The secret is shown only once and controls PHP sites on this server. Keep it private.</p>
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <p className="font-bold text-sm flex items-center gap-2">
          <Plug className="w-4 h-4 text-indigo-500" /> Servers for PHP hosting
        </p>
        {nodes.length === 0 && <p className="text-sm text-slate-500">Add a server in the Servers tab first.</p>}
        {nodes.map((n) => (
          <div key={n.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800 pt-3">
            <div>
              <p className="font-semibold text-sm">{n.name}</p>
              <p className="text-xs text-slate-500 font-mono break-all">{n.apiUrl || 'not connected'}</p>
            </div>
            <div className="flex gap-2">
              <span className={`text-xs font-bold px-2 py-1 rounded-full ${n.connected ? 'bg-emerald-500/15 text-emerald-600' : 'bg-slate-500/15 text-slate-500'}`}>
                {n.connected ? 'Connected' : 'Not connected'}
              </span>
              {n.connected && (
                <button type="button" disabled={busyId === n.id} onClick={() => void test(n)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold">
                  Test
                </button>
              )}
              <button type="button" disabled={busyId === n.id} onClick={() => void connect(n)} className="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold">
                {n.connected ? 'New secret' : 'Connect'}
              </button>
            </div>
          </div>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-slate-500 py-10 justify-center">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading…
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-900 text-left text-xs text-slate-500">
              <tr>
                <th className="p-3">Website</th>
                <th className="p-3">Owner</th>
                <th className="p-3">Server</th>
                <th className="p-3">Status</th>
                <th className="p-3">Created</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => (
                <tr key={s.id} className="border-t border-slate-100 dark:border-slate-800 align-top">
                  <td className="p-3">
                    <a href={s.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-indigo-600 inline-flex items-center gap-1 break-all">
                      {s.host} <ExternalLink className="w-3 h-3" />
                    </a>
                    {s.wpInstalled && <div className="text-xs text-slate-500">WordPress</div>}
                  </td>
                  <td className="p-3 text-xs break-all">
                    {s.email}
                    {s.username && <div className="font-mono text-slate-500">{s.username}</div>}
                    {s.plan && s.plan !== 'free' && <div className="text-amber-600 font-bold">{s.plan}</div>}
                  </td>
                  <td className="p-3 text-xs">{s.server}</td>
                  <td className="p-3 text-xs">
                    <span className={s.status === 'active' ? 'text-emerald-600 font-bold' : 'text-rose-600 font-bold'}>{s.status}</span>
                    {s.statusReason && <div className="text-slate-500">{s.statusReason}</div>}
                  </td>
                  <td className="p-3 text-xs whitespace-nowrap">{String(s.createdAt || '').slice(0, 10)}</td>
                  <td className="p-3 text-right whitespace-nowrap space-x-2">
                    {busyId === s.id ? (
                      <Loader2 className="w-4 h-4 animate-spin inline" />
                    ) : (
                      <>
                        {s.status === 'suspended' ? (
                          <button type="button" onClick={() => void act(s, 'unsuspend')} className="text-xs font-bold text-emerald-600">
                            Unsuspend
                          </button>
                        ) : (
                          <button type="button" onClick={() => void act(s, 'suspend')} className="text-xs font-bold text-amber-600">
                            Suspend
                          </button>
                        )}
                        <button type="button" onClick={() => void act(s, 'delete')} className="text-xs font-bold text-rose-600">
                          Delete
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-sm text-slate-500">
                    No PHP websites yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
