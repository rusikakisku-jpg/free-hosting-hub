'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getJsonFast, useSlowFlag } from '@/lib/fastData';
import {
  CheckCircle2,
  ExternalLink,
  FileCode2,
  FolderUp,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';

export { FileCode2 as StaticSitesIcon };

interface DomainVerification {
  cnameTarget?: string;
  hostnameStatus?: string;
  sslStatus?: string;
  ownershipTxtName?: string;
  ownershipTxtValue?: string;
  sslTxtName?: string;
  sslTxtValue?: string;
  errors?: string[];
}

interface StaticDomain {
  hostname: string;
  siteId: string;
  status: 'pending' | 'active' | string;
  verification: DomainVerification;
}

interface StaticSite {
  id: string;
  host: string;
  url: string;
  status: 'active' | 'suspended' | string;
  statusReason: string;
  bytesUsed: number;
  filesCount: number;
  createdAt: string;
  domains: StaticDomain[];
}

interface SitesResponse {
  ok?: boolean;
  enabled?: boolean;
  customDomainsEnabled?: boolean;
  cnameTarget?: string;
  domains?: string[];
  limits?: { maxSites: number; maxBytes: number; maxFileBytes: number; maxFilesPerSite: number; maxCustomDomains: number };
  usedBytes?: number;
  sites?: StaticSite[];
  error?: string;
}

interface SiteFile {
  path: string;
  size: number;
  uploadedAt: string;
}

interface UploadItem {
  path: string;
  data: Blob;
}

function formatBytes(n: number): string {
  if (!n) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  return (await res.json().catch(() => ({}))) as T;
}

/** Files we never upload (system junk). */
function isJunkPath(path: string): boolean {
  return path
    .split('/')
    .some((seg) => seg === '__MACOSX' || seg === 'Thumbs.db' || seg === 'desktop.ini' || (seg.startsWith('.') && seg !== '.well-known'));
}

/** If every file sits inside the same top folder (e.g. "dist/"), drop that folder so index.html lands at the root. */
function stripCommonRoot(items: UploadItem[]): UploadItem[] {
  if (items.length === 0) return items;
  const first = items[0].path.split('/')[0];
  const allShare = items.every((it) => it.path.includes('/') && it.path.split('/')[0] === first);
  return allShare ? items.map((it) => ({ ...it, path: it.path.slice(first.length + 1) })) : items;
}

async function inflateRaw(data: Uint8Array, expectedSize: number): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  void writer.write(data as unknown as BufferSource).catch(() => undefined);
  void writer.close().catch(() => undefined);
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > expectedSize + 1024) {
      await reader.cancel();
      throw new Error('ZIP file looks corrupted.');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/** Minimal ZIP reader (stored + deflate). Runs in the browser, so big ZIPs never hit server limits. */
async function readZip(file: File, maxFileBytes: number): Promise<UploadItem[]> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i -= 1) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('This is not a valid ZIP file.');
  const count = dv.getUint16(eocd + 10, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new Error('This ZIP format (ZIP64) is not supported.');
  const decoder = new TextDecoder();
  const items: UploadItem[] = [];
  let p = cdOffset;
  for (let n = 0; n < count; n += 1) {
    if (p + 46 > buf.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP file is corrupted.');
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOffset = dv.getUint32(p + 42, true);
    const name = decoder.decode(buf.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/');
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/') || isJunkPath(name)) continue;
    if (flags & 1) throw new Error('Password-protected ZIP files are not supported.');
    if (size > maxFileBytes) throw new Error(`"${name}" is larger than the per-file limit (${formatBytes(maxFileBytes)}).`);
    if (localOffset + 30 > buf.length || dv.getUint32(localOffset, true) !== 0x04034b50) throw new Error('ZIP file is corrupted.');
    const start = localOffset + 30 + dv.getUint16(localOffset + 26, true) + dv.getUint16(localOffset + 28, true);
    const raw = buf.subarray(start, start + compSize);
    if (raw.length !== compSize) throw new Error('ZIP file is corrupted.');
    let data: Uint8Array;
    if (method === 0) data = raw;
    else if (method === 8) data = await inflateRaw(raw, size);
    else throw new Error(`"${name}" uses an unsupported compression method.`);
    items.push({ path: name, data: new Blob([data as unknown as BlobPart]) });
  }
  return stripCommonRoot(items);
}

/**
 * Static website hosting (HTML/CSS/JS). Files are stored on Cloudflare R2 and served at
 * <name>.<hosting domain> or the user's own connected domain.
 * compact: hide the page header, storage card and create form (creation happens in Websites & Domains).
 */
export default function StaticSitesPanel({ compact = false }: { compact?: boolean } = {}) {
  const [loading, setLoading] = useState(true);
  const slowLoading = useSlowFlag(loading);
  const [info, setInfo] = useState<SitesResponse>({});
  const [subdomain, setSubdomain] = useState('');
  const [extension, setExtension] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [openSite, setOpenSite] = useState<string | null>(null);
  const [openView, setOpenView] = useState<'files' | 'domains'>('files');
  const [files, setFiles] = useState<SiteFile[]>([]);
  const [filesCursor, setFilesCursor] = useState('');
  const [filesLoading, setFilesLoading] = useState(false);
  const [targetFolder, setTargetFolder] = useState('');
  const [replaceAll, setReplaceAll] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const [domainInput, setDomainInput] = useState('');
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async (share = false) => {
    const apply = (data: SitesResponse) => {
      setInfo(data);
      if (data.domains && data.domains.length > 0) {
        setExtension((prev) => (prev && data.domains!.includes(prev) ? prev : data.domains![0]));
      }
    };
    try {
      // Last answer first (instant), then the fresh one; the first load shares a request already in progress.
      const { cached, fresh } = getJsonFast<SitesResponse>('/api/sites', { share });
      if (cached) {
        apply(cached);
        setLoading(false);
      }
      apply((await fresh) || {});
    } catch {
      setInfo({ ok: false, error: 'Could not load your websites.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const loadFiles = useCallback(async (siteId: string, cursor = '') => {
    setFilesLoading(true);
    try {
      const res = await fetch(`/api/sites/files?siteId=${encodeURIComponent(siteId)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, {
        credentials: 'include',
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; files?: SiteFile[]; cursor?: string; error?: string };
      if (data.ok) {
        setFiles((prev) => (cursor ? [...prev, ...(data.files || [])] : data.files || []));
        setFilesCursor(data.cursor || '');
      } else {
        setMessage({ type: 'err', text: data.error || 'Could not load files.' });
      }
    } finally {
      setFilesLoading(false);
    }
  }, []);

  const openPanel = (siteId: string, view: 'files' | 'domains') => {
    if (openSite === siteId && openView === view) {
      setOpenSite(null);
      return;
    }
    setOpenSite(siteId);
    setOpenView(view);
    setUploadErrors([]);
    setProgress(null);
    if (view === 'files') {
      setFiles([]);
      void loadFiles(siteId);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setBusy(true);
    const data = await postJson<{ ok?: boolean; message?: string; error?: string }>('/api/sites/create', {
      subdomain: subdomain.trim().toLowerCase(),
      extension,
    });
    setBusy(false);
    if (data.ok) {
      setMessage({ type: 'ok', text: data.message || 'Website created!' });
      setSubdomain('');
    } else {
      setMessage({ type: 'err', text: data.error || 'Website could not be created.' });
    }
    void load();
  };

  const handleDeleteSite = async (site: StaticSite) => {
    if (!window.confirm(`Delete ${site.host} and ALL its files? This cannot be undone.`)) return;
    setBusy(true);
    const data = await postJson<{ ok?: boolean; message?: string; error?: string }>('/api/sites/delete', { siteId: site.id });
    setBusy(false);
    setMessage(data.ok ? { type: 'ok', text: data.message || 'Website deleted.' } : { type: 'err', text: data.error || 'Delete failed.' });
    if (openSite === site.id) setOpenSite(null);
    void load();
  };

  const uploadItems = async (siteId: string, rawItems: UploadItem[]) => {
    const folder = targetFolder.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const items = rawItems
      .filter((it) => it.path && !isJunkPath(it.path))
      .map((it) => ({ ...it, path: folder ? `${folder}/${it.path}` : it.path }));
    if (items.length === 0) {
      setMessage({ type: 'err', text: 'No files to upload.' });
      return;
    }
    setMessage(null);
    setUploadErrors([]);
    setBusy(true);
    if (replaceAll) {
      const cleared = await postJson<{ ok?: boolean; error?: string }>('/api/sites/clear', { siteId });
      if (!cleared.ok) {
        setBusy(false);
        setMessage({ type: 'err', text: cleared.error || 'Could not remove old files.' });
        return;
      }
    }
    const errors: string[] = [];
    let done = 0;
    let stop = false;
    setProgress({ done: 0, total: items.length });
    let index = 0;
    const worker = async () => {
      while (!stop && index < items.length) {
        const item = items[index];
        index += 1;
        try {
          const res = await fetch(`/api/sites/upload?siteId=${encodeURIComponent(siteId)}&path=${encodeURIComponent(item.path)}`, {
            method: 'PUT',
            credentials: 'include',
            body: item.data,
          });
          const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; quotaExceeded?: boolean };
          if (!data.ok) {
            errors.push(data.error || `${item.path}: upload failed`);
            if (data.quotaExceeded || res.status === 429 || res.status === 401) stop = true;
          }
        } catch {
          errors.push(`${item.path}: network error`);
        }
        done += 1;
        setProgress({ done, total: items.length });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setBusy(false);
    setUploadErrors(errors.slice(0, 20));
    const uploaded = done - errors.length;
    setMessage(
      errors.length === 0
        ? { type: 'ok', text: `${uploaded} file(s) uploaded. Your website is updated!` }
        : { type: 'err', text: `${uploaded} uploaded, ${errors.length} failed${stop ? ' (stopped)' : ''}.` },
    );
    void load();
    void loadFiles(siteId);
  };

  const onPickFiles = (siteId: string, list: FileList | null, fromFolder: boolean) => {
    if (!list || list.length === 0) return;
    let items: UploadItem[] = Array.from(list).map((f) => {
      const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      return { path: fromFolder && rel ? rel.split('/').slice(1).join('/') : f.name, data: f };
    });
    if (fromFolder) items = items.filter((it) => it.path);
    void uploadItems(siteId, items);
  };

  const onPickZip = async (siteId: string, list: FileList | null) => {
    const file = list && list[0];
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) {
      setMessage({ type: 'err', text: 'ZIP file is too large (max 50 MB).' });
      return;
    }
    try {
      setBusy(true);
      const items = await readZip(file, info.limits?.maxFileBytes || 10 * 1024 * 1024);
      setBusy(false);
      await uploadItems(siteId, items);
    } catch (err) {
      setBusy(false);
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Could not read the ZIP file.' });
    }
  };

  const handleDeleteFile = async (siteId: string, path: string) => {
    if (!window.confirm(`Delete ${path}?`)) return;
    const data = await postJson<{ ok?: boolean; error?: string }>('/api/sites/delete-file', { siteId, path });
    if (!data.ok) setMessage({ type: 'err', text: data.error || 'Delete failed.' });
    void load();
    void loadFiles(siteId);
  };

  const handleAddDomain = async (siteId: string) => {
    setMessage(null);
    setBusy(true);
    const data = await postJson<{ ok?: boolean; error?: string }>('/api/sites/domain/add', { siteId, domain: domainInput.trim() });
    setBusy(false);
    if (data.ok) {
      setDomainInput('');
      setMessage({ type: 'ok', text: 'Domain added. Now add the DNS records shown below at your domain provider.' });
    } else {
      setMessage({ type: 'err', text: data.error || 'Could not add the domain.' });
    }
    void load();
  };

  const handleDomainAction = async (hostname: string, action: 'check' | 'remove') => {
    if (action === 'remove' && !window.confirm(`Disconnect ${hostname}?`)) return;
    setBusy(true);
    const data = await postJson<{ ok?: boolean; error?: string; domain?: StaticDomain }>(`/api/sites/domain/${action}`, { hostname });
    setBusy(false);
    if (!data.ok) setMessage({ type: 'err', text: data.error || 'Request failed.' });
    else if (action === 'check') {
      setMessage(
        data.domain?.status === 'active'
          ? { type: 'ok', text: `${hostname} is connected and secured with SSL!` }
          : { type: 'err', text: `${hostname} is not ready yet. DNS changes can take up to 24 hours.` },
      );
    }
    void load();
  };

  if (loading) {
    // Spinner only when loading is slow (slow network); otherwise the list simply appears.
    if (!slowLoading) return null;
    return (
      <div className="flex items-center gap-2 text-sm text-slate-500 py-10 justify-center">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading your websites…
      </div>
    );
  }

  const sites = info.sites || [];
  const limits = info.limits;
  const usedPct = limits && limits.maxBytes ? Math.min(100, Math.round(((info.usedBytes || 0) / limits.maxBytes) * 100)) : 0;
  const folderProps = { webkitdirectory: '', directory: '' } as Record<string, string>;

  return (
    <div className="space-y-6">
      {!compact && (
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">Static Websites</h1>
          <p className="text-sm text-slate-500">
            Host HTML, CSS, JavaScript and images for free. PHP and MySQL are not supported on this plan.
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
      )}

      {info.enabled === false && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-300">
          Static website hosting is being set up and will be available soon.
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

      {!compact && info.enabled && limits && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
          <div className="flex justify-between text-sm font-bold">
            <span>Storage used</span>
            <span>
              {formatBytes(info.usedBytes || 0)} / {formatBytes(limits.maxBytes)}
            </span>
          </div>
          <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div className={`h-full ${usedPct > 90 ? 'bg-rose-500' : 'bg-indigo-500'}`} style={{ width: `${usedPct}%` }} />
          </div>
          <p className="text-xs text-slate-500">
            Websites: {sites.length}/{limits.maxSites} · Max file size {formatBytes(limits.maxFileBytes)}
          </p>
        </div>
      )}

      {!compact && info.enabled && limits && sites.length < limits.maxSites && (
        <form
          onSubmit={handleCreate}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
        >
          <p className="font-bold text-sm">Create a new website</p>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="flex flex-1 items-center rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
              <input
                value={subdomain}
                onChange={(e) => setSubdomain(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                placeholder="mywebsite"
                maxLength={32}
                className="flex-1 min-w-0 px-3 py-2.5 bg-transparent text-sm outline-none"
                required
              />
              <select
                value={extension}
                onChange={(e) => setExtension(e.target.value)}
                className="shrink-0 px-2 py-2.5 bg-slate-100 dark:bg-slate-800 text-sm outline-none"
              >
                {(info.domains || []).map((d) => (
                  <option key={d} value={d}>
                    .{d}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={busy || subdomain.length < 3}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Create Website
            </button>
          </div>
        </form>
      )}

      {sites.map((site) => (
        <div key={site.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="min-w-0">
              <a
                href={site.url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1 break-all"
              >
                {site.host} <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              </a>
              <p className="text-xs text-slate-500">
                {site.filesCount} files · {formatBytes(site.bytesUsed)}
                {site.status !== 'active' && (
                  <span className="ml-2 text-rose-600 font-bold">
                    Suspended{site.statusReason ? `: ${site.statusReason}` : ''}
                  </span>
                )}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => openPanel(site.id, 'files')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
              >
                <Upload className="w-3.5 h-3.5" /> Files
              </button>
              {info.customDomainsEnabled && (
                <button
                  type="button"
                  onClick={() => openPanel(site.id, 'domains')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
                >
                  <Globe className="w-3.5 h-3.5" /> Custom Domain
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleDeleteSite(site)}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-500/40 text-rose-600 text-xs font-bold"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
            </div>
          </div>

          {openSite === site.id && openView === 'files' && (
            <div className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-4">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-4 space-y-3 text-sm">
                <p className="text-xs text-slate-500">
                  Your home page must be named <b>index.html</b>. Upload single files, a whole folder, or a ZIP of your website.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    value={targetFolder}
                    onChange={(e) => setTargetFolder(e.target.value)}
                    placeholder="Upload into folder (optional, e.g. images)"
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
                  />
                  <label className="inline-flex items-center gap-2 text-xs font-semibold">
                    <input type="checkbox" checked={replaceAll} onChange={(e) => setReplaceAll(e.target.checked)} />
                    Delete all old files first
                  </label>
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={filesInput}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      onPickFiles(site.id, e.target.files, false);
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={folderInput}
                    type="file"
                    multiple
                    className="hidden"
                    {...folderProps}
                    onChange={(e) => {
                      onPickFiles(site.id, e.target.files, true);
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={zipInput}
                    type="file"
                    accept=".zip,application/zip"
                    className="hidden"
                    onChange={(e) => {
                      void onPickZip(site.id, e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    disabled={busy || site.status !== 'active'}
                    onClick={() => filesInput.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5" /> Upload Files
                  </button>
                  <button
                    type="button"
                    disabled={busy || site.status !== 'active'}
                    onClick={() => folderInput.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold disabled:opacity-50"
                  >
                    <FolderUp className="w-3.5 h-3.5" /> Upload Folder
                  </button>
                  <button
                    type="button"
                    disabled={busy || site.status !== 'active'}
                    onClick={() => zipInput.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold disabled:opacity-50"
                  >
                    <FileCode2 className="w-3.5 h-3.5" /> Upload ZIP
                  </button>
                </div>
                {progress && (
                  <div className="space-y-1">
                    <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                      <div
                        className="h-full bg-emerald-500"
                        style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }}
                      />
                    </div>
                    <p className="text-xs text-slate-500">
                      {progress.done}/{progress.total} files
                    </p>
                  </div>
                )}
                {uploadErrors.length > 0 && (
                  <ul className="text-xs text-rose-600 list-disc pl-5 space-y-0.5">
                    {uploadErrors.map((e, i) => (
                      <li key={i}>{e}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-500">
                      <th className="py-2 pr-3">File</th>
                      <th className="py-2 pr-3">Size</th>
                      <th className="py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {files.map((f) => (
                      <tr key={f.path} className="border-t border-slate-100 dark:border-slate-800">
                        <td className="py-2 pr-3 font-mono text-xs break-all">
                          <a
                            href={`${site.url}${f.path.split('/').map(encodeURIComponent).join('/')}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hover:underline"
                          >
                            {f.path}
                          </a>
                        </td>
                        <td className="py-2 pr-3 text-xs whitespace-nowrap">{formatBytes(f.size)}</td>
                        <td className="py-2 text-right">
                          <button
                            type="button"
                            onClick={() => void handleDeleteFile(site.id, f.path)}
                            className="text-rose-600"
                            aria-label={`Delete ${f.path}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {filesLoading && (
                  <p className="text-xs text-slate-500 py-2 flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" /> Loading files…
                  </p>
                )}
                {!filesLoading && files.length === 0 && <p className="text-xs text-slate-500 py-2">No files yet.</p>}
                {filesCursor && !filesLoading && (
                  <button type="button" onClick={() => void loadFiles(site.id, filesCursor)} className="text-xs font-bold text-indigo-600 mt-2">
                    Load more
                  </button>
                )}
              </div>
            </div>
          )}

          {openSite === site.id && openView === 'domains' && (
            <div className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-4 text-sm">
              <p className="text-xs text-slate-500">
                Connect a domain you already own (for example <b>www.mybrand.com</b>). Most providers do not allow a CNAME on the bare
                domain (mybrand.com), so use <b>www</b> unless your provider supports CNAME flattening / ALIAS records.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  value={domainInput}
                  onChange={(e) => setDomainInput(e.target.value)}
                  placeholder="www.mybrand.com"
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
                />
                <button
                  type="button"
                  disabled={busy || domainInput.trim().length < 4}
                  onClick={() => void handleAddDomain(site.id)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" /> Connect Domain
                </button>
              </div>

              {site.domains.map((d) => {
                const v = d.verification || {};
                const records = [
                  { type: 'CNAME', name: d.hostname, value: v.cnameTarget || info.cnameTarget || '' },
                  ...(v.ownershipTxtName ? [{ type: 'TXT', name: v.ownershipTxtName, value: v.ownershipTxtValue || '' }] : []),
                  ...(v.sslTxtName ? [{ type: 'TXT', name: v.sslTxtName, value: v.sslTxtValue || '' }] : []),
                ];
                return (
                  <div key={d.hostname} className="rounded-xl border border-slate-200 dark:border-slate-700 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold break-all">{d.hostname}</span>
                      <span
                        className={`text-xs font-bold px-2 py-1 rounded-full ${
                          d.status === 'active' ? 'bg-emerald-500/15 text-emerald-600' : 'bg-amber-500/15 text-amber-600'
                        }`}
                      >
                        {d.status === 'active' ? 'Connected' : 'Waiting for DNS'}
                      </span>
                    </div>
                    {d.status !== 'active' && (
                      <>
                        <p className="text-xs text-slate-500">Add these records at your domain provider (GoDaddy, Hostinger, etc.):</p>
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="text-left text-slate-500">
                                <th className="py-1 pr-3">Type</th>
                                <th className="py-1 pr-3">Name / Host</th>
                                <th className="py-1">Value / Points to</th>
                              </tr>
                            </thead>
                            <tbody>
                              {records.map((r) => (
                                <tr key={`${r.type}-${r.name}`} className="border-t border-slate-100 dark:border-slate-800">
                                  <td className="py-1 pr-3 font-bold">{r.type}</td>
                                  <td className="py-1 pr-3 font-mono break-all">{r.name}</td>
                                  <td className="py-1 font-mono break-all">{r.value}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {v.errors && v.errors.length > 0 && <p className="text-xs text-rose-600">{v.errors.join(' · ')}</p>}
                      </>
                    )}
                    <div className="flex gap-2">
                      {d.status !== 'active' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDomainAction(d.hostname, 'check')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
                        >
                          <RefreshCw className="w-3.5 h-3.5" /> Check Now
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDomainAction(d.hostname, 'remove')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-500/40 text-rose-600 text-xs font-bold"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Disconnect
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ))}

      {info.enabled && sites.length === 0 && (
        <p className="text-sm text-slate-500 text-center py-6">{compact ? 'You have no static websites yet. Click Create Website to make one.' : 'You have no websites yet. Create your first one above!'}</p>
      )}
    </div>
  );
}
