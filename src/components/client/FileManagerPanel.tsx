'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronRight,
  Download,
  ExternalLink,
  File as FileIcon,
  FilePlus,
  Folder,
  FolderPlus,
  Home,
  Link2,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  TextCursorInput,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { goToDashboardSection } from '@/lib/dashboardNav';
import { getJsonFast, useSlowFlag } from '@/lib/fastData';

/**
 * File Manager: one place for the files of every website the user has.
 * Pick a website at the top; only that website's files are shown.
 *  - Static websites: files in cloud storage (/api/sites/*, /api/static-files/read).
 *  - PHP & WordPress websites: files in public_html on the hosting server (/api/php/files/*).
 */

type SiteKind = 'static' | 'php';

interface SiteOption {
  key: string;
  id: string;
  host: string;
  url: string;
  kind: SiteKind;
}

interface Entry {
  name: string;
  type: 'dir' | 'file' | 'link';
  size: number;
  mtime: number;
}

const MAX_FILE = 10 * 1024 * 1024;
const MAX_EDIT = 1024 * 1024;
const TEXT_EXT = new Set([
  'html', 'htm', 'css', 'js', 'mjs', 'json', 'txt', 'md', 'xml', 'svg', 'php', 'phtml', 'inc', 'ini', 'htaccess', 'csv', 'yml', 'yaml',
  'ts', 'tsx', 'jsx', 'map', 'webmanifest', 'log', 'sql', 'conf', 'env', 'py', 'sh', 'tpl', 'twig',
]);

function joinPath(dir: string, name: string) {
  return dir ? `${dir}/${name}` : name;
}

function extOf(name: string) {
  const n = name.toLowerCase();
  if (n === '.htaccess') return 'htaccess';
  const i = n.lastIndexOf('.');
  return i >= 0 ? n.slice(i + 1) : '';
}

function isEditable(e: Entry) {
  return e.type === 'file' && e.size <= MAX_EDIT && TEXT_EXT.has(extOf(e.name));
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function bytesToBase64(bytes: Uint8Array) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
  return btoa(bin);
}

function base64ToBytes(b64: string) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function jsonOf<T>(res: Response | null): Promise<T & { ok?: boolean; error?: string }> {
  return ((await res?.json().catch(() => null)) || { ok: false, error: 'Network error. Please try again.' }) as T & { ok?: boolean; error?: string };
}

function postJson(url: string, body: unknown) {
  return fetch(url, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
}

export default function FileManagerPanel() {
  const [sites, setSites] = useState<SiteOption[]>([]);
  const [sitesLoading, setSitesLoading] = useState(true);
  const slowSitesLoading = useSlowFlag(sitesLoading);
  const [siteKey, setSiteKey] = useState('');
  const [path, setPath] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [staticAll, setStaticAll] = useState<{ path: string; size: number; uploadedAt: string }[]>([]);
  const [virtualDirs, setVirtualDirs] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const slowLoading = useSlowFlag(loading);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [editor, setEditor] = useState<{ path: string; content: string; original: string } | null>(null);

  const site = useMemo(() => sites.find((s) => s.key === siteKey) || null, [sites, siteKey]);

  // Websites (static + PHP)
  useEffect(() => {
    void (async () => {
      const get = (u: string) => getJsonFast<{ sites?: unknown[] }>(u, { share: true }).fresh.catch(() => ({}));
      const [s, p] = (await Promise.all([get('/api/sites'), get('/api/php')])) as { sites?: { id: string; host: string; url: string; status: string }[] }[];
      const list: SiteOption[] = [
        ...((s.sites || []) as { id: string; host: string; url: string; status: string }[])
          .filter((x) => x.status === 'active')
          .map((x) => ({ key: `static:${x.id}`, id: x.id, host: x.host, url: x.url, kind: 'static' as SiteKind })),
        ...((p.sites || []) as { id: string; host: string; url: string; status: string }[])
          .filter((x) => x.status === 'active')
          .map((x) => ({ key: `php:${x.id}`, id: x.id, host: x.host, url: x.url, kind: 'php' as SiteKind })),
      ];
      setSites(list);
      const wanted = new URLSearchParams(window.location.search).get('site');
      setSiteKey((list.find((x) => x.host === wanted) || list[0])?.key || '');
      setSitesLoading(false);
    })();
  }, []);

  const load = useCallback(async () => {
    if (!site) return;
    setLoading(true);
    if (site.kind === 'php') {
      // Last listing of this folder first (instant), then the fresh one.
      const listing = getJsonFast<{ ok?: boolean; error?: string; entries?: Entry[] }>(
        `/api/php/files?siteId=${encodeURIComponent(site.id)}&path=${encodeURIComponent(path)}`,
      );
      if (listing.cached?.ok) {
        setEntries(listing.cached.entries || []);
        setLoading(false);
      }
      const data = (await listing.fresh.catch(() => null)) || { ok: false, error: 'Network error. Please try again.' };
      if (data.ok) setEntries(data.entries || []);
      else {
        setEntries([]);
        setMessage({ type: 'err', text: data.error || 'Could not open this folder.' });
      }
    } else {
      const all: { path: string; size: number; uploadedAt: string }[] = [];
      let cursor = '';
      for (let i = 0; i < 20; i += 1) {
        const data = await jsonOf<{ files?: { path: string; size: number; uploadedAt: string }[]; cursor?: string }>(
          await fetch(`/api/sites/files?siteId=${encodeURIComponent(site.id)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, {
            credentials: 'include',
            cache: 'no-store',
          }).catch(() => null),
        );
        if (!data.ok) {
          setMessage({ type: 'err', text: data.error || 'Could not load the files.' });
          break;
        }
        all.push(...(data.files || []));
        cursor = data.cursor || '';
        if (!cursor) break;
      }
      setStaticAll(all);
    }
    setLoading(false);
  }, [site, path]);

  useEffect(() => {
    void load();
  }, [load]);

  // Static websites store a flat file list; folders are derived from the file paths.
  const shownEntries: Entry[] = useMemo(() => {
    if (!site || site.kind === 'php') return entries;
    const prefix = path ? `${path}/` : '';
    const dirs = new Set<string>();
    const files: Entry[] = [];
    for (const f of staticAll) {
      if (!f.path.startsWith(prefix)) continue;
      const rest = f.path.slice(prefix.length);
      const slash = rest.indexOf('/');
      if (slash >= 0) dirs.add(rest.slice(0, slash));
      else files.push({ name: rest, type: 'file', size: f.size, mtime: f.uploadedAt ? Date.parse(f.uploadedAt) / 1000 : 0 });
    }
    for (const v of virtualDirs) {
      if (v.startsWith(prefix) && !v.slice(prefix.length).includes('/') && v.length > prefix.length) dirs.add(v.slice(prefix.length));
    }
    return [
      ...Array.from(dirs).sort((a, b) => a.localeCompare(b)).map((name) => ({ name, type: 'dir' as const, size: 0, mtime: 0 })),
      ...files.sort((a, b) => a.name.localeCompare(b.name)),
    ];
  }, [site, entries, staticAll, path, virtualDirs]);

  const chooseSite = (key: string) => {
    setSiteKey(key);
    setPath('');
    setEntries([]);
    setStaticAll([]);
    setVirtualDirs([]);
    setEditor(null);
    setMessage(null);
  };

  // ---------- file operations ----------
  const readFile = async (filePath: string): Promise<Uint8Array | null> => {
    if (!site) return null;
    if (site.kind === 'php') {
      const data = await jsonOf<{ content?: string }>(
        await fetch(`/api/php/files/read?siteId=${encodeURIComponent(site.id)}&path=${encodeURIComponent(filePath)}`, { credentials: 'include', cache: 'no-store' }).catch(() => null),
      );
      if (!data.ok) {
        setMessage({ type: 'err', text: data.error || 'Could not open the file.' });
        return null;
      }
      return base64ToBytes(data.content || '');
    }
    const res = await fetch(`/api/static-files/read?siteId=${encodeURIComponent(site.id)}&path=${encodeURIComponent(filePath)}`, {
      credentials: 'include',
      cache: 'no-store',
    }).catch(() => null);
    if (!res || !res.ok) {
      const data = await jsonOf(res);
      setMessage({ type: 'err', text: data.error || 'Could not open the file.' });
      return null;
    }
    return new Uint8Array(await res.arrayBuffer());
  };

  const writeFile = async (filePath: string, bytes: Uint8Array): Promise<boolean> => {
    if (!site) return false;
    if (bytes.length > MAX_FILE) {
      setMessage({ type: 'err', text: `${filePath} is larger than 10 MB. Use FTP for big files.` });
      return false;
    }
    let data: { ok?: boolean; error?: string };
    if (site.kind === 'php') {
      data = await jsonOf(await postJson('/api/php/files/write', { siteId: site.id, path: filePath, content: bytesToBase64(bytes) }));
    } else {
      data = await jsonOf(
        await fetch(`/api/sites/upload?siteId=${encodeURIComponent(site.id)}&path=${encodeURIComponent(filePath)}`, {
          method: 'PUT',
          credentials: 'include',
          body: new Blob([bytes as BlobPart]),
        }).catch(() => null),
      );
    }
    if (!data.ok) setMessage({ type: 'err', text: data.error || `Could not save ${filePath}.` });
    return Boolean(data.ok);
  };

  const upload = async (files: FileList | null) => {
    if (!site || !files || files.length === 0) return;
    setMessage(null);
    let done = 0;
    for (const f of Array.from(files)) {
      setBusy(`Uploading ${f.name}…`);
      if (await writeFile(joinPath(path, f.name), new Uint8Array(await f.arrayBuffer()))) done += 1;
      else break;
    }
    setBusy('');
    if (done > 0) setMessage({ type: 'ok', text: `${done} file${done > 1 ? 's' : ''} uploaded.` });
    void load();
  };

  const newFile = async () => {
    const name = window.prompt('New file name (for example: about.html)');
    if (!name) return;
    if (name.includes('/')) return setMessage({ type: 'err', text: 'The name cannot contain "/".' });
    if (shownEntries.some((e) => e.name === name)) return setMessage({ type: 'err', text: `${name} already exists.` });
    setBusy('Creating file…');
    const ok = await writeFile(joinPath(path, name), new Uint8Array());
    setBusy('');
    if (ok) {
      await load();
      if (TEXT_EXT.has(extOf(name))) setEditor({ path: joinPath(path, name), content: '', original: '' });
    }
  };

  const newFolder = async () => {
    if (!site) return;
    const name = window.prompt('New folder name');
    if (!name) return;
    if (name.includes('/') || name === '.' || name === '..') return setMessage({ type: 'err', text: 'Invalid folder name.' });
    const target = joinPath(path, name);
    if (site.kind === 'php') {
      setBusy('Creating folder…');
      const data = await jsonOf(await postJson('/api/php/files/mkdir', { siteId: site.id, path: target }));
      setBusy('');
      if (!data.ok) return setMessage({ type: 'err', text: data.error || 'Could not create the folder.' });
    } else {
      setVirtualDirs((prev) => [...prev, target]);
    }
    setPath(target);
    if (site.kind === 'static') setMessage({ type: 'ok', text: `Folder ${name} created. Upload a file into it to keep it.` });
  };

  const openEditor = async (e: Entry) => {
    const filePath = joinPath(path, e.name);
    setBusy(`Opening ${e.name}…`);
    const bytes = await readFile(filePath);
    setBusy('');
    if (!bytes) return;
    const text = new TextDecoder().decode(bytes);
    setEditor({ path: filePath, content: text, original: text });
  };

  const saveEditor = async () => {
    if (!editor) return;
    setBusy('Saving…');
    const ok = await writeFile(editor.path, new TextEncoder().encode(editor.content));
    setBusy('');
    if (ok) {
      setEditor({ ...editor, original: editor.content });
      setMessage({ type: 'ok', text: `${editor.path} saved.` });
      void load();
    }
  };

  const download = async (e: Entry) => {
    setBusy(`Downloading ${e.name}…`);
    const bytes = await readFile(joinPath(path, e.name));
    setBusy('');
    if (!bytes) return;
    const url = URL.createObjectURL(new Blob([bytes as BlobPart]));
    const a = document.createElement('a');
    a.href = url;
    a.download = e.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const rename = async (e: Entry) => {
    if (!site) return;
    const name = window.prompt(`New name for ${e.name}`, e.name);
    if (!name || name === e.name) return;
    if (name.includes('/')) return setMessage({ type: 'err', text: 'The name cannot contain "/".' });
    if (shownEntries.some((x) => x.name === name)) return setMessage({ type: 'err', text: `${name} already exists.` });
    const from = joinPath(path, e.name);
    const to = joinPath(path, name);
    setBusy('Renaming…');
    if (site.kind === 'php') {
      const data = await jsonOf(await postJson('/api/php/files/rename', { siteId: site.id, from, to }));
      if (!data.ok) setMessage({ type: 'err', text: data.error || 'Could not rename.' });
    } else {
      // Static storage has no rename: copy to the new name, then delete the old file.
      const bytes = await readFile(from);
      if (bytes && (await writeFile(to, bytes))) {
        const data = await jsonOf(await postJson('/api/sites/delete-file', { siteId: site.id, path: from }));
        if (!data.ok) setMessage({ type: 'err', text: data.error || 'Copied, but the old file could not be removed.' });
      }
    }
    setBusy('');
    void load();
  };

  const remove = async (e: Entry) => {
    if (!site) return;
    const isDir = e.type === 'dir';
    if (!window.confirm(isDir ? `Delete the folder ${e.name} and everything inside it?` : `Delete ${e.name}?`)) return;
    setBusy('Deleting…');
    const target = joinPath(path, e.name);
    const data =
      site.kind === 'php'
        ? await jsonOf(await postJson('/api/php/files/delete', { siteId: site.id, path: target }))
        : await jsonOf(await postJson('/api/sites/delete-file', { siteId: site.id, path: isDir ? `${target}/` : target }));
    setBusy('');
    if (!data.ok) setMessage({ type: 'err', text: data.error || 'Could not delete.' });
    else {
      setVirtualDirs((prev) => prev.filter((v) => v !== target && !v.startsWith(`${target}/`)));
      setMessage({ type: 'ok', text: `${e.name} deleted.` });
    }
    void load();
  };

  const crumbs = path ? path.split('/') : [];
  const btn = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold disabled:opacity-50';

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold">File Manager</h1>
        <p className="text-sm text-slate-500">Choose a website to see, upload and edit its files. Each website has its own files.</p>
      </div>

      {sitesLoading ? (
        !slowSitesLoading ? null : (
        <p className="text-sm text-slate-500 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading…
        </p>
        )
      ) : sites.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-3">
          <Folder className="w-10 h-10 mx-auto text-slate-300" />
          <p className="font-bold">No websites yet</p>
          <p className="text-sm text-slate-500">Create a website first, then manage its files here.</p>
          <button
            type="button"
            onClick={() => goToDashboardSection('domains')}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold"
          >
            <Plus className="w-4 h-4" /> Create Website
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-col md:flex-row md:items-center gap-3">
            <label className="flex-1 min-w-0">
              <span className="sr-only">Website</span>
              <select
                value={siteKey}
                onChange={(e) => chooseSite(e.target.value)}
                aria-label="Website"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-sm font-bold"
              >
                {sites.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.host} ({s.kind === 'php' ? 'PHP & WordPress' : 'Static'})
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <label className={`${btn} cursor-pointer bg-indigo-600 border-indigo-600 text-white hover:bg-indigo-500`}>
                <Upload className="w-3.5 h-3.5" /> Upload
                <input
                  type="file"
                  multiple
                  className="hidden"
                  aria-label="Upload files"
                  disabled={Boolean(busy)}
                  onChange={(e) => {
                    void upload(e.target.files);
                    e.target.value = '';
                  }}
                />
              </label>
              <button type="button" className={btn} onClick={() => void newFile()} disabled={Boolean(busy)}>
                <FilePlus className="w-3.5 h-3.5" /> New file
              </button>
              <button type="button" className={btn} onClick={() => void newFolder()} disabled={Boolean(busy)}>
                <FolderPlus className="w-3.5 h-3.5" /> New folder
              </button>
              <button type="button" className={btn} onClick={() => void load()} disabled={Boolean(busy)}>
                <RefreshCw className="w-3.5 h-3.5" /> Refresh
              </button>
              {site && (
                <a href={site.url} target="_blank" rel="noopener noreferrer" className={btn}>
                  <ExternalLink className="w-3.5 h-3.5" /> Open website
                </a>
              )}
            </div>
          </div>

          {site?.kind === 'php' && (
            <p className="text-xs text-slate-500">
              Showing <code>public_html</code> of {site.host}. Max 10 MB per file here; use FTP (Hosting Accounts → Login details) for bigger uploads.
            </p>
          )}
          {site?.kind === 'static' && <p className="text-xs text-slate-500">HTML, CSS, JS, images and other static files. Max 10 MB per file.</p>}

          {message && (
            <div
              role="alert"
              className={`rounded-xl border p-3 text-sm flex items-start gap-2 ${
                message.type === 'ok'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              <span className="flex-1">{message.text}</span>
              <button type="button" aria-label="Dismiss" onClick={() => setMessage(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {busy && (
            <p className="text-sm text-slate-500 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> {busy}
            </p>
          )}

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <nav aria-label="Folder" className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-1 text-sm">
              <button type="button" onClick={() => setPath('')} className="inline-flex items-center gap-1 font-bold text-indigo-600 hover:underline">
                <Home className="w-4 h-4" /> {site?.kind === 'php' ? 'public_html' : site?.host}
              </button>
              {crumbs.map((c, i) => (
                <React.Fragment key={`${c}-${i}`}>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                  <button type="button" onClick={() => setPath(crumbs.slice(0, i + 1).join('/'))} className="font-bold text-indigo-600 hover:underline break-all">
                    {c}
                  </button>
                </React.Fragment>
              ))}
            </nav>

            {loading ? (
              !slowLoading ? null : (
              <p className="p-6 text-sm text-slate-500 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading files…
              </p>
              )
            ) : shownEntries.length === 0 ? (
              <p className="p-8 text-sm text-slate-500 text-center">This folder is empty. Upload files or create a new file.</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {path && (
                  <li>
                    <button
                      type="button"
                      onClick={() => setPath(crumbs.slice(0, -1).join('/'))}
                      className="w-full text-left px-4 py-2.5 text-sm font-bold text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                    >
                      .. (up one folder)
                    </button>
                  </li>
                )}
                {shownEntries.map((e) => (
                  <li key={e.name} className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2">
                    <div className="flex-1 min-w-0 flex items-center gap-2">
                      {e.type === 'dir' ? (
                        <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                      ) : e.type === 'link' ? (
                        <Link2 className="w-4 h-4 text-slate-400 shrink-0" />
                      ) : (
                        <FileIcon className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      {e.type === 'dir' ? (
                        <button type="button" onClick={() => setPath(joinPath(path, e.name))} className="font-bold text-sm hover:underline break-all text-left">
                          {e.name}
                        </button>
                      ) : (
                        <span className="text-sm break-all">{e.name}</span>
                      )}
                      {e.type === 'file' && <span className="text-xs text-slate-400 shrink-0">{formatSize(e.size)}</span>}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {isEditable(e) && (
                        <button type="button" className={btn} onClick={() => void openEditor(e)} disabled={Boolean(busy)}>
                          <Pencil className="w-3.5 h-3.5" /> Edit
                        </button>
                      )}
                      {e.type === 'file' && (
                        <button type="button" className={btn} onClick={() => void download(e)} disabled={Boolean(busy)} aria-label={`Download ${e.name}`}>
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {(site?.kind === 'php' || e.type === 'file') && (
                        <button type="button" className={btn} onClick={() => void rename(e)} disabled={Boolean(busy)} aria-label={`Rename ${e.name}`}>
                          <TextCursorInput className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        className={`${btn} border-rose-300 text-rose-600`}
                        onClick={() => void remove(e)}
                        disabled={Boolean(busy)}
                        aria-label={`Delete ${e.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {editor && (
        <div className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-3" role="dialog" aria-modal="true" aria-label={`Edit ${editor.path}`}>
          <div className="w-full max-w-5xl h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
              <Pencil className="w-4 h-4 text-indigo-500 shrink-0" />
              <p className="flex-1 min-w-0 font-bold text-sm break-all">{editor.path}</p>
              <button
                type="button"
                onClick={() => void saveEditor()}
                disabled={Boolean(busy) || editor.content === editor.original}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" /> Save
              </button>
              <button
                type="button"
                aria-label="Close editor"
                onClick={() => {
                  if (editor.content !== editor.original && !window.confirm('Close without saving your changes?')) return;
                  setEditor(null);
                }}
                className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              value={editor.content}
              onChange={(e) => setEditor({ ...editor, content: e.target.value })}
              spellCheck={false}
              aria-label="File content"
              className="flex-1 w-full p-4 font-mono text-xs leading-relaxed bg-slate-50 dark:bg-slate-950 outline-none resize-none"
            />
          </div>
        </div>
      )}
    </div>
  );
}
