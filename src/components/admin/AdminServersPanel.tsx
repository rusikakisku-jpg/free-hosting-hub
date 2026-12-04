'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Cpu, HardDrive, Loader2, MemoryStick, Plus, RefreshCw, Server, Trash2 } from 'lucide-react';

export { Server as AdminServersIcon };

interface NodeMetrics {
  cpu?: number | null;
  mem?: number | null;
  memTotalMb?: number | null;
  swap?: number | null;
  disk?: number | null;
  diskTotalGb?: number | null;
  load1?: number | null;
  load5?: number | null;
  load15?: number | null;
  cores?: number | null;
  uptimeSec?: number | null;
  users?: number | null;
  sites?: number | null;
  services?: Record<string, string>;
  os?: string;
  kernel?: string;
  panel?: string;
  php?: string;
}

interface AdminNode {
  id: string;
  name: string;
  ip: string;
  planType: string;
  status: 'open' | 'draining' | 'maintenance' | string;
  capacity: number;
  lastSeenAt: string;
  online: boolean;
  health: 'healthy' | 'warning' | 'down' | 'new' | string;
  warnings: string[];
  metrics: NodeMetrics;
}

interface MetricPoint {
  ts: number;
  cpu: number | null;
  mem: number | null;
  disk: number | null;
}

const HEALTH_STYLE: Record<string, string> = {
  healthy: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
  warning: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
  down: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30',
  new: 'bg-slate-500/15 text-slate-500 border-slate-500/30',
};
const HEALTH_LABEL: Record<string, string> = { healthy: '🟢 Healthy', warning: '🟡 Warning', down: '🔴 Down', new: '⚪ Waiting for first report' };

function timeAgo(iso: string): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

function formatUptime(sec?: number | null): string {
  if (!sec) return '-';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

function Bar({ label, value, icon: Icon, detail }: { label: string; value?: number | null; icon: React.ComponentType<{ className?: string }>; detail?: string }) {
  const v = typeof value === 'number' ? value : null;
  const color = v == null ? 'bg-slate-300' : v >= 90 ? 'bg-rose-500' : v >= 75 ? 'bg-amber-500' : 'bg-indigo-500';
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-600 dark:text-slate-300">
          <Icon className="w-3.5 h-3.5" /> {label}
        </span>
        <span className="font-mono text-slate-500">
          {v == null ? '-' : `${v}%`}
          {detail ? ` · ${detail}` : ''}
        </span>
      </div>
      <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
        <div className={`h-full ${color} transition-all`} style={{ width: `${v ?? 0}%` }} />
      </div>
    </div>
  );
}

function Sparkline({ points, field, color, label }: { points: MetricPoint[]; field: 'cpu' | 'mem' | 'disk'; color: string; label: string }) {
  const values = points.map((p) => (typeof p[field] === 'number' ? (p[field] as number) : null));
  const valid = values.filter((v): v is number => v != null);
  const w = 300;
  const h = 60;
  let path = '';
  let penDown = false;
  values.forEach((v, i) => {
    if (v == null) {
      penDown = false;
      return;
    }
    const x = values.length > 1 ? (i / (values.length - 1)) * w : 0;
    const y = h - (v / 100) * h;
    path += `${penDown ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)} `;
    penDown = true;
  });
  const max = valid.length ? Math.max(...valid) : 0;
  const avg = valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : 0;
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
      <div className="flex justify-between text-xs mb-1">
        <span className="font-semibold text-slate-600 dark:text-slate-300">{label}</span>
        <span className="text-slate-500">
          avg {avg.toFixed(0)}% · max {max.toFixed(0)}%
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-14" preserveAspectRatio="none" role="img" aria-label={`${label} last 24 hours`}>
        <line x1="0" y1={h * 0.25} x2={w} y2={h * 0.25} stroke="currentColor" className="text-slate-200 dark:text-slate-800" strokeDasharray="3 3" />
        {path && <path d={path} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />}
      </svg>
    </div>
  );
}

function InstallBox({ nodeId, token, reportUrl, onClose }: { nodeId: string; token: string; reportUrl: string; onClose: () => void }) {
  const scriptUrl = reportUrl.replace(/\/api\/node\/report$/, '/agent/install.sh');
  const cmd = `curl -fsSL ${scriptUrl} -o /root/fhh-agent-install.sh && bash /root/fhh-agent-install.sh --node ${nodeId} --token ${token} --url ${reportUrl}`;
  return (
    <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/5 p-5 space-y-3">
      <p className="font-bold text-sm">Install the agent on this server (run as root over SSH):</p>
      <pre className="text-[11px] font-mono whitespace-pre-wrap break-all bg-slate-950 text-emerald-300 rounded-xl p-3">{cmd}</pre>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            try {
              void navigator.clipboard.writeText(cmd);
            } catch {
              // ignore
            }
          }}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold"
        >
          <Copy className="w-3.5 h-3.5" /> Copy command
        </button>
        <button type="button" onClick={onClose} className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold">
          I saved it — hide
        </button>
      </div>
      <p className="text-xs text-amber-700 dark:text-amber-300">
        ⚠️ The token is shown only once. It can only send health reports, but keep it private.
      </p>
    </div>
  );
}

/**
 * Admin view of hosting servers (nodes): live health from the agent, 24h history, status and alerts.
 */
export default function AdminServersPanel({ onNotify }: { onNotify?: (msg: string) => void }) {
  const [loading, setLoading] = useState(true);
  const [nodes, setNodes] = useState<AdminNode[]>([]);
  const [error, setError] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ name: '', ip: '', capacity: '300', planType: 'free' });
  const [install, setInstall] = useState<{ nodeId: string; token: string; reportUrl: string } | null>(null);
  const [history, setHistory] = useState<Record<string, MetricPoint[]>>({});
  const [openHistory, setOpenHistory] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/nodes', { credentials: 'same-origin', cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; nodes?: AdminNode[]; error?: string };
      if (data.ok) {
        setNodes(data.nodes || []);
        setError('');
      } else {
        setError(data.error || 'Could not load servers.');
      }
    } catch {
      setError('Could not load servers.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 60000);
    return () => window.clearInterval(timer);
  }, [load]);

  const post = async <T,>(path: string, body: unknown): Promise<T> => {
    const res = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return (await res.json().catch(() => ({}))) as T;
  };

  const loadHistory = async (id: string) => {
    if (openHistory === id) {
      setOpenHistory(null);
      return;
    }
    setOpenHistory(id);
    const res = await fetch(`/api/admin/nodes/metrics?id=${encodeURIComponent(id)}&hours=24`, { credentials: 'same-origin', cache: 'no-store' });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; points?: MetricPoint[] };
    setHistory((prev) => ({ ...prev, [id]: data.points || [] }));
  };

  const addNode = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('new');
    const data = await post<{ ok?: boolean; error?: string; node?: { id: string }; token?: string; reportUrl?: string }>('/api/admin/nodes/create', {
      name: form.name.trim(),
      ip: form.ip.trim(),
      capacity: Number(form.capacity),
      planType: form.planType,
    });
    setBusyId(null);
    if (data.ok && data.node && data.token && data.reportUrl) {
      setInstall({ nodeId: data.node.id, token: data.token, reportUrl: data.reportUrl });
      setShowAdd(false);
      setForm({ name: '', ip: '', capacity: '300', planType: 'free' });
      onNotify?.('Server added. Install the agent to start receiving health reports.');
      void load();
    } else {
      setError(data.error || 'Could not add server.');
    }
  };

  const update = async (node: AdminNode, patch: { status?: string; capacity?: number }) => {
    setBusyId(node.id);
    const data = await post<{ ok?: boolean; error?: string }>('/api/admin/nodes/update', { id: node.id, ...patch });
    setBusyId(null);
    if (data.ok) {
      onNotify?.(`${node.name} updated.`);
      void load();
    } else setError(data.error || 'Update failed.');
  };

  const rotate = async (node: AdminNode) => {
    if (!window.confirm(`Create a new token for ${node.name}? The old agent token stops working until you re-install the agent.`)) return;
    setBusyId(node.id);
    const data = await post<{ ok?: boolean; error?: string; token?: string }>('/api/admin/nodes/rotate-token', { id: node.id });
    setBusyId(null);
    if (data.ok && data.token) {
      setInstall({ nodeId: node.id, token: data.token, reportUrl: `${window.location.origin.replace('//setup.', '//')}/api/node/report` });
    } else setError(data.error || 'Could not rotate token.');
  };

  const remove = async (node: AdminNode) => {
    if (!window.confirm(`Remove ${node.name} from the console? (This does not touch the server itself.)`)) return;
    setBusyId(node.id);
    const data = await post<{ ok?: boolean; error?: string }>('/api/admin/nodes/delete', { id: node.id });
    setBusyId(null);
    if (data.ok) void load();
    else setError(data.error || 'Delete failed.');
  };

  const online = nodes.filter((n) => n.online).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold">Servers</h2>
          <p className="text-sm text-slate-500">
            {nodes.length} servers · {online} online · health updates every 2 minutes, alerts by email
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
          >
            <Plus className="w-3.5 h-3.5" /> Add server
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">{error}</div>
      )}

      {install && <InstallBox {...install} onClose={() => setInstall(null)} />}

      {showAdd && (
        <form onSubmit={addNode} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 grid grid-cols-1 sm:grid-cols-5 gap-3">
          <input
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="Name (node1)"
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
          />
          <input
            value={form.ip}
            onChange={(e) => setForm({ ...form, ip: e.target.value })}
            placeholder="IP address"
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
          />
          <input
            type="number"
            min={1}
            value={form.capacity}
            onChange={(e) => setForm({ ...form, capacity: e.target.value })}
            placeholder="Max users"
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
          />
          <select
            value={form.planType}
            onChange={(e) => setForm({ ...form, planType: e.target.value })}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
          >
            <option value="free">Free users</option>
            <option value="paid">Paid users</option>
          </select>
          <button type="submit" disabled={busyId === 'new'} className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold disabled:opacity-50">
            {busyId === 'new' ? 'Adding…' : 'Add'}
          </button>
        </form>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-slate-500 py-10 justify-center">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading servers…
        </div>
      ) : nodes.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center text-sm text-slate-500">
          No servers yet. Click <b>Add server</b> to connect your first hosting server.
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {nodes.map((n) => {
            const m = n.metrics || {};
            const users = typeof m.users === 'number' ? m.users : 0;
            return (
              <div key={n.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-extrabold text-lg flex items-center gap-2">
                      <Server className="w-4 h-4 text-indigo-500" /> {n.name}
                    </p>
                    <p className="text-xs text-slate-500 font-mono">
                      {n.ip || 'no IP'} · {n.planType} · last report {timeAgo(n.lastSeenAt)}
                    </p>
                  </div>
                  <span className={`text-xs font-bold px-2.5 py-1 rounded-full border ${HEALTH_STYLE[n.health] || HEALTH_STYLE.new}`}>
                    {HEALTH_LABEL[n.health] || n.health}
                  </span>
                </div>

                {n.warnings.length > 0 && (
                  <ul className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-800 dark:text-amber-300 space-y-1">
                    {n.warnings.map((w) => (
                      <li key={w}>⚠️ {w}</li>
                    ))}
                  </ul>
                )}

                <div className="space-y-3">
                  <Bar label="CPU" value={m.cpu} icon={Cpu} detail={m.cores ? `${m.cores} cores · load ${m.load1 ?? '-'}` : undefined} />
                  <Bar label="RAM" value={m.mem} icon={MemoryStick} detail={m.memTotalMb ? `${(m.memTotalMb / 1024).toFixed(1)} GB` : undefined} />
                  <Bar label="Disk" value={m.disk} icon={HardDrive} detail={m.diskTotalGb ? `${m.diskTotalGb} GB` : undefined} />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5">
                    <p className="text-slate-500">Users</p>
                    <p className="font-bold">
                      {users} / {n.capacity}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5">
                    <p className="text-slate-500">Sites</p>
                    <p className="font-bold">{m.sites ?? '-'}</p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5">
                    <p className="text-slate-500">Uptime</p>
                    <p className="font-bold">{formatUptime(m.uptimeSec)}</p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5">
                    <p className="text-slate-500">PHP / Swap</p>
                    <p className="font-bold">
                      {m.php || '-'} / {m.swap ?? '-'}%
                    </p>
                  </div>
                </div>

                {m.services && Object.keys(m.services).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(m.services).map(([name, state]) => (
                      <span
                        key={name}
                        className={`text-[11px] font-mono px-2 py-0.5 rounded-full border ${
                          state === 'active'
                            ? 'border-emerald-500/30 text-emerald-700 dark:text-emerald-400 bg-emerald-500/10'
                            : 'border-rose-500/30 text-rose-700 dark:text-rose-400 bg-rose-500/10'
                        }`}
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                )}

                {(m.os || m.panel) && (
                  <p className="text-[11px] text-slate-500">
                    {m.os} {m.kernel ? `· kernel ${m.kernel}` : ''} {m.panel ? `· ${m.panel}` : ''}
                  </p>
                )}

                {openHistory === n.id && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {history[n.id] && history[n.id].length > 1 ? (
                      <>
                        <Sparkline points={history[n.id]} field="cpu" color="#6366f1" label="CPU 24h" />
                        <Sparkline points={history[n.id]} field="mem" color="#06b6d4" label="RAM 24h" />
                        <Sparkline points={history[n.id]} field="disk" color="#f59e0b" label="Disk 24h" />
                      </>
                    ) : (
                      <p className="text-xs text-slate-500 sm:col-span-3">Not enough history yet. Check back after a few reports.</p>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <select
                    value={n.status}
                    disabled={busyId === n.id}
                    onChange={(e) => void update(n, { status: e.target.value })}
                    className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-xs font-semibold"
                    aria-label="Server status"
                  >
                    <option value="open">🟢 Open (accept new users)</option>
                    <option value="draining">🟡 Draining (no new users)</option>
                    <option value="maintenance">🔴 Maintenance</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const v = window.prompt(`Max users for ${n.name}:`, String(n.capacity));
                      if (v && Number(v) > 0) void update(n, { capacity: Number(v) });
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold"
                  >
                    Capacity
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadHistory(n.id)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold"
                  >
                    {openHistory === n.id ? 'Hide history' : '24h history'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void rotate(n)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold"
                  >
                    New token
                  </button>
                  <button
                    type="button"
                    onClick={() => void remove(n)}
                    className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/40 text-rose-600 text-xs font-bold"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remove
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
