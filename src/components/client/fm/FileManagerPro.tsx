'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowUp,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  ExternalLink,
  File as FileIcon,
  FileArchive,
  FileCode2,
  FileImage,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Home,
  Info,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  MoreVertical,
  PackageOpen,
  RefreshCw,
  Save,
  Scissors,
  Search,
  Shield,
  Square,
  TextCursorInput,
  Trash2,
  Upload,
  WrapText,
  X,
} from 'lucide-react';
import { getJsonFast } from '@/lib/fastData';
import { goToDashboardSection } from '@/lib/dashboardNav';
import FileManagerPanel from '@/components/client/FileManagerPanel';
import CodeEditor, { type CodeEditorHandle } from '@/components/client/fm/CodeEditor';

/**
 * File Manager Pro: a full web file manager for PHP websites (public_html on the hosting server).
 *  - Upload files and whole folders (drag & drop too) in 4 MB pieces, up to 512 MB per file, with progress.
 *  - Code editor with syntax colours, image preview, downloads with progress (folders as ZIP).
 *  - Multi-select, copy / cut / paste, duplicate, move by dragging onto a folder, rename, delete.
 *  - Compress to ZIP, extract ZIP / TAR / TAR.GZ, permissions (chmod), properties with folder size, search.
 *  - Right-click menu, keyboard shortcuts, list and grid views, sorting, hidden files toggle.
 * Backend: /api/php/fm/* (File Manager Pro API) plus the existing /api/php/files/* for edit, new folder and rename.
 * Static websites (old cloud storage sites) keep the classic File Manager.
 */

type EntryType = 'dir' | 'file' | 'link';

interface Entry {
  name: string;
  type: EntryType;
  size: number;
  mtime: number;
  perm?: string;
  path?: string; // search results only
}

interface SiteOption {
  id: string;
  host: string;
  url: string;
}

interface Transfer {
  id: string;
  name: string;
  kind: 'upload' | 'download';
  total: number;
  done: number;
  status: 'queued' | 'running' | 'done' | 'error' | 'skipped' | 'cancelled';
  error?: string;
}

type SortKey = 'name' | 'size' | 'mtime' | 'perm';

const CHUNK = 4 * 1024 * 1024;
const UPLOAD_MAX = 512 * 1024 * 1024;
const EDIT_MAX = 2 * 1024 * 1024;
const DOWNLOAD_MAX = 512 * 1024 * 1024;
const TEXT_EXT = new Set([
  'html', 'htm', 'css', 'scss', 'less', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'json', 'map', 'webmanifest', 'txt', 'md', 'markdown', 'xml', 'svg', 'rss',
  'php', 'phtml', 'inc', 'tpl', 'twig', 'ini', 'htaccess', 'htpasswd', 'csv', 'yml', 'yaml', 'log', 'sql', 'conf', 'env', 'py', 'sh', 'example', 'lock', 'gitignore', 'user',
]);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'bmp', 'avif']);
const ARCHIVE_RE = /\.(zip|tar|tar\.gz|tgz|tar\.bz2|tbz2|tar\.xz|txz)$/i;
const CODE_EXT = new Set(['php', 'phtml', 'inc', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'css', 'scss', 'less', 'html', 'htm', 'json', 'xml', 'sql', 'py', 'sh', 'twig', 'tpl']);

const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const parentOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);

function extOf(name: string) {
  const n = name.toLowerCase();
  if (n.startsWith('.') && !n.slice(1).includes('.')) return n.slice(1);
  const i = n.lastIndexOf('.');
  return i >= 0 ? n.slice(i + 1) : '';
}

function isEditable(e: Entry) {
  return e.type === 'file' && e.size <= EDIT_MAX && (TEXT_EXT.has(extOf(e.name)) || !e.name.includes('.'));
}

const isImage = (e: Entry) => e.type === 'file' && IMAGE_EXT.has(extOf(e.name));
const isArchive = (e: Entry) => e.type === 'file' && ARCHIVE_RE.test(e.name);

function formatSize(bytes: number) {
  if (!Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDate(sec: number) {
  if (!sec) return '—';
  return new Date(sec * 1000).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function validName(name: string) {
  return Boolean(name) && name !== '.' && name !== '..' && !name.includes('/') && !name.includes('\\') && new TextEncoder().encode(name).length <= 255;
}

function randomToken() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

function permString(perm: string | undefined, type: EntryType) {
  if (!perm) return '';
  const bits = perm.split('').map((d) => Number(d));
  const tri = (n: number) => `${n & 4 ? 'r' : '-'}${n & 2 ? 'w' : '-'}${n & 1 ? 'x' : '-'}`;
  return `${type === 'dir' ? 'd' : type === 'link' ? 'l' : '-'}${bits.map(tri).join('')}`;
}

function EntryIcon({ e, className = 'w-5 h-5' }: { e: Entry; className?: string }) {
  if (e.type === 'dir') return <Folder className={`${className} text-amber-500 fill-amber-400/30`} />;
  if (e.type === 'link') return <Link2 className={`${className} text-slate-400`} />;
  const ext = extOf(e.name);
  if (IMAGE_EXT.has(ext)) return <FileImage className={`${className} text-pink-500`} />;
  if (ARCHIVE_RE.test(e.name)) return <FileArchive className={`${className} text-violet-500`} />;
  if (CODE_EXT.has(ext)) return <FileCode2 className={`${className} text-sky-500`} />;
  if (TEXT_EXT.has(ext)) return <FileText className={`${className} text-slate-500`} />;
  return <FileIcon className={`${className} text-slate-400`} />;
}

async function jsonOf<T>(res: Response | null): Promise<T & { ok?: boolean; error?: string }> {
  return ((await res?.json().catch(() => null)) || { ok: false, error: 'Network error. Please try again.' }) as T & { ok?: boolean; error?: string };
}

const apiGet = <T,>(path: string, params: Record<string, string>) =>
  fetch(`/api/php/fm/${path}?${new URLSearchParams(params).toString()}`, { credentials: 'include', cache: 'no-store' })
    .catch(() => null)
    .then((r) => jsonOf<T>(r));

const apiPost = <T,>(url: string, body: unknown) =>
  fetch(url, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    .catch(() => null)
    .then((r) => jsonOf<T>(r));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function bytesToBase64(bytes: Uint8Array) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
  return btoa(bin);
}

interface DropItem {
  file: File;
  rel: string; // relative path inside the current folder, e.g. "images/logo.png"
}

/** Reads dropped files and folders (Chrome, Edge, Firefox, Safari). */
async function readDropped(dt: DataTransfer): Promise<DropItem[]> {
  const out: DropItem[] = [];
  const items = Array.from(dt.items || []);
  const entries = items.map((i) => (i.kind === 'file' && 'webkitGetAsEntry' in i ? i.webkitGetAsEntry() : null));
  if (!entries.some(Boolean)) return Array.from(dt.files || []).map((f) => ({ file: f, rel: f.name }));
  const walk = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
      out.push({ file, rel: prefix + entry.name });
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      let batch: FileSystemEntry[] = [];
      do {
        batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        for (const child of batch) await walk(child, `${prefix}${entry.name}/`);
      } while (batch.length > 0);
    }
  };
  for (const e of entries) if (e) await walk(e, '');
  return out;
}

export default function FileManagerPro() {
  const [sites, setSites] = useState<SiteOption[]>([]);
  const [hasStatic, setHasStatic] = useState(false);
  const [classic, setClassic] = useState(false);
  const [sitesLoading, setSitesLoading] = useState(true);
  const [siteId, setSiteId] = useState('');
  const [path, setPath] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<{ mode: 'copy' | 'cut'; siteId: string; paths: string[] } | null>(null);
  const [view, setView] = useState<'list' | 'grid'>('list');
  const [showHidden, setShowHidden] = useState(true);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'name', dir: 1 });
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState<{ q: string; results: Entry[]; truncated: boolean; loading: boolean } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; target: Entry | null; sheet?: boolean } | null>(null);
  const [newMenu, setNewMenu] = useState<{ x: number; y: number } | null>(null);
  const [uploadMenu, setUploadMenu] = useState<{ x: number; y: number } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [dropFolder, setDropFolder] = useState<string | null>(null);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [transfersOpen, setTransfersOpen] = useState(true);
  const [dialog, setDialog] = useState<
    | null
    | { kind: 'prompt'; title: string; label: string; value: string; confirm: string; onSubmit: (v: string) => void }
    | { kind: 'confirm'; title: string; text: string; confirm: string; danger?: boolean; onSubmit: () => void }
    | { kind: 'perm'; targets: Entry[]; value: string }
    | { kind: 'props'; e: Entry; full: string; folder?: { bytes: number; files: number; folders: number; complete: boolean } | 'loading' }
    | { kind: 'conflict'; name: string; resolve: (v: 'replace' | 'skip' | 'replace-all' | 'skip-all') => void }
  >(null);
  const [editor, setEditor] = useState<{ path: string; original: string; current: string; saving: boolean } | null>(null);
  const [wrap, setWrap] = useState(false);
  const [dark, setDark] = useState(false);
  const [preview, setPreview] = useState<{ path: string; url: string } | null>(null);
  const editorRef = useRef<CodeEditorHandle | null>(null);
  const uploadInput = useRef<HTMLInputElement | null>(null);
  const folderInput = useRef<HTMLInputElement | null>(null);
  const cancelRef = useRef<Set<string>>(new Set());
  const listRef = useRef<HTMLDivElement | null>(null);

  const site = useMemo(() => sites.find((s) => s.id === siteId) || null, [sites, siteId]);

  // ---------- websites ----------
  useEffect(() => {
    void (async () => {
      const get = (u: string) => getJsonFast<{ sites?: { id: string; host: string; url: string; status: string }[] }>(u, { share: true }).fresh.catch(() => ({ sites: [] }));
      const [p, s] = await Promise.all([get('/api/php'), get('/api/sites')]);
      const list = (p.sites || []).filter((x) => x.status === 'active').map((x) => ({ id: x.id, host: x.host, url: x.url }));
      setSites(list);
      const staticCount = (s.sites || []).filter((x) => x.status === 'active').length;
      setHasStatic(staticCount > 0);
      const wanted = new URLSearchParams(window.location.search).get('site');
      const pick = list.find((x) => x.host === wanted) || list[0];
      setSiteId(pick?.id || '');
      if (!pick && staticCount > 0) setClassic(true);
      setSitesLoading(false);
    })();
  }, []);

  useEffect(() => {
    const el = document.documentElement;
    const read = () => setDark(el.classList.contains('dark'));
    read();
    const obs = new MutationObserver(read);
    obs.observe(el, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.type === 'ok' ? 3500 : 8000);
    return () => clearTimeout(t);
  }, [toast]);

  // Finished transfers: the panel closes by itself (stays open when something failed).
  useEffect(() => {
    if (transfers.length === 0 || transfers.some((t) => t.status === 'running' || t.status === 'queued')) return;
    if (transfers.some((t) => t.status === 'error')) {
      setTransfersOpen(true);
      return;
    }
    const t = setTimeout(() => setTransfers([]), 3500);
    return () => clearTimeout(t);
  }, [transfers]);

  const ok = (text: string) => setToast({ type: 'ok', text });
  const err = (text: string) => setToast({ type: 'err', text });

  // ---------- listing ----------
  const load = useCallback(
    async (quiet = false) => {
      if (!siteId) return;
      if (!quiet) setLoading(true);
      const data = await apiGet<{ entries?: Entry[]; truncated?: boolean }>('list', { siteId, path });
      if (data.ok) {
        setEntries(data.entries || []);
        setTruncated(Boolean(data.truncated));
      } else {
        setEntries([]);
        err(data.error || 'Could not open this folder.');
      }
      setLoading(false);
    },
    [siteId, path],
  );

  useEffect(() => {
    setSelected(new Set());
    setAnchor(null);
    setFilter('');
    void load();
  }, [load]);

  const go = (p: string) => {
    setSearch(null);
    setPath(p);
  };

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const list = entries.filter((e) => (showHidden || !e.name.startsWith('.')) && (!f || e.name.toLowerCase().includes(f)));
    const k = sort.key;
    return list.sort((a, b) => {
      if (a.type === 'dir' && b.type !== 'dir') return -1;
      if (b.type === 'dir' && a.type !== 'dir') return 1;
      let r = 0;
      if (k === 'name') r = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      else if (k === 'size') r = a.size - b.size;
      else if (k === 'mtime') r = a.mtime - b.mtime;
      else r = String(a.perm).localeCompare(String(b.perm));
      return r * sort.dir || a.name.localeCompare(b.name);
    });
  }, [entries, showHidden, filter, sort]);

  const rows: Entry[] = search ? search.results : shown;
  const fullOf = (e: Entry) => (e.path !== undefined ? e.path : joinPath(path, e.name));
  const selectedEntries = rows.filter((e) => selected.has(fullOf(e)));
  const totalSize = shown.reduce((s, e) => s + (e.type === 'file' ? e.size : 0), 0);

  // ---------- selection ----------
  const clickRow = (e: Entry, ev: React.MouseEvent) => {
    const key = fullOf(e);
    if (ev.shiftKey && anchor) {
      const keys = rows.map(fullOf);
      const a = keys.indexOf(anchor);
      const b = keys.indexOf(key);
      if (a >= 0 && b >= 0) {
        const [s, t] = a < b ? [a, b] : [b, a];
        setSelected(new Set(keys.slice(s, t + 1)));
        return;
      }
    }
    if (ev.ctrlKey || ev.metaKey) {
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    } else setSelected(new Set([key]));
    setAnchor(key);
  };

  const toggle = (e: Entry) => {
    const key = fullOf(e);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setAnchor(key);
  };

  const allSelected = rows.length > 0 && rows.every((e) => selected.has(fullOf(e)));
  const selectAll = () => setSelected(allSelected ? new Set() : new Set(rows.map(fullOf)));

  // ---------- transfers ----------
  const patchTransfer = (id: string, p: Partial<Transfer>) => setTransfers((prev) => prev.map((t) => (t.id === id ? { ...t, ...p } : t)));

  const askConflict = (name: string) =>
    new Promise<'replace' | 'skip' | 'replace-all' | 'skip-all'>((resolve) => setDialog({ kind: 'conflict', name, resolve }));

  const ensureFolder = async (rel: string) => {
    // Creates rel (and its parents) below the site root; "already exists" is fine.
    const parts = rel.split('/').filter(Boolean);
    for (let i = 1; i <= parts.length; i += 1) {
      const p = parts.slice(0, i).join('/');
      const r = await apiPost('/api/php/files/mkdir', { siteId, path: p });
      if (!r.ok && !/exist/i.test(r.error || '')) throw new Error(r.error || `Could not create folder ${p}`);
    }
  };

  const uploadItems = async (items: DropItem[], targetDir = path) => {
    if (!siteId || items.length === 0) return;
    const list = items.map((it) => ({ ...it, id: randomToken() }));
    setTransfers((prev) => [
      ...prev.filter((t) => t.status === 'running' || t.status === 'queued'),
      ...list.map((it) => ({ id: it.id, name: it.rel, kind: 'upload' as const, total: it.file.size, done: 0, status: 'queued' as const })),
    ]);
    setTransfersOpen(true);
    let policy: 'ask' | 'replace' | 'skip' = 'ask';
    const existing = new Set(targetDir === path ? entries.map((e) => e.name) : []);
    const made = new Set<string>();
    let okCount = 0;
    for (const it of list) {
      if (cancelRef.current.has(it.id)) {
        patchTransfer(it.id, { status: 'cancelled' });
        continue;
      }
      const target = joinPath(targetDir, it.rel);
      if (it.file.size > UPLOAD_MAX) {
        patchTransfer(it.id, { status: 'error', error: 'Larger than 512 MB. Use FTP for this file.' });
        continue;
      }
      if (!it.rel.split('/').every(validName)) {
        patchTransfer(it.id, { status: 'error', error: 'Invalid file name.' });
        continue;
      }
      patchTransfer(it.id, { status: 'running' });
      try {
        const dir = parentOf(target);
        if (dir && dir !== targetDir && !made.has(dir)) {
          await ensureFolder(dir);
          made.add(dir);
        }
        let overwrite = false;
        const topLevel = !it.rel.includes('/');
        if (topLevel && existing.has(it.rel)) {
          let choice: 'replace' | 'skip' = policy === 'ask' ? 'skip' : policy;
          if (policy === 'ask') {
            const c = await askConflict(it.rel);
            if (c === 'replace-all') policy = 'replace';
            if (c === 'skip-all') policy = 'skip';
            choice = c.startsWith('replace') ? 'replace' : 'skip';
          }
          if (choice === 'skip') {
            patchTransfer(it.id, { status: 'skipped' });
            continue;
          }
          overwrite = true;
        } else if (!topLevel) overwrite = true; // files inside uploaded folders replace older copies
        const token = randomToken();
        const total = it.file.size;
        let offset = 0;
        do {
          if (cancelRef.current.has(it.id)) throw new Error('cancelled');
          const piece = new Uint8Array(await it.file.slice(offset, offset + CHUNK).arrayBuffer());
          const final = offset + piece.length >= total;
          const qs = new URLSearchParams({
            siteId,
            path: target,
            token,
            offset: String(offset),
            total: String(total),
            final: final ? '1' : '0',
            overwrite: overwrite ? '1' : '0',
          });
          let res: { ok?: boolean; error?: string } = {};
          for (let attempt = 0; attempt < 4; attempt += 1) {
            const r = await fetch(`/api/php/fm/upload?${qs.toString()}`, { method: 'PUT', credentials: 'include', body: new Blob([piece as BlobPart]) }).catch(() => null);
            res = await jsonOf(r);
            if (res.ok || (r && r.status < 500 && r.status !== 429)) break;
            await sleep(1500 * (attempt + 1));
          }
          if (!res.ok) throw new Error(res.error || 'Upload failed.');
          offset += piece.length;
          patchTransfer(it.id, { done: offset });
        } while (offset < total);
        patchTransfer(it.id, { status: 'done', done: total });
        okCount += 1;
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Upload failed.';
        patchTransfer(it.id, msg === 'cancelled' ? { status: 'cancelled' } : { status: 'error', error: msg });
        if (/quota|storage is full/i.test(msg)) {
          err('Your storage is full. Delete some files and try again.');
          list.forEach((x) => cancelRef.current.add(x.id));
        }
      }
    }
    if (okCount > 0) ok(`${okCount} file${okCount > 1 ? 's' : ''} uploaded.`);
    void load(true);
  };

  const fetchFile = async (full: string, size: number, onProgress?: (n: number) => void, cancelId?: string): Promise<Blob | null> => {
    const parts: BlobPart[] = [];
    let offset = 0;
    for (;;) {
      if (cancelId && cancelRef.current.has(cancelId)) throw new Error('cancelled');
      let r: Response | null = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        r = await fetch(`/api/php/fm/download?${new URLSearchParams({ siteId, path: full, offset: String(offset) })}`, { credentials: 'include', cache: 'no-store' }).catch(() => null);
        if (r && (r.ok || r.status < 500)) break;
        await sleep(1500 * (attempt + 1));
      }
      if (!r || !r.ok) {
        const data = await jsonOf(r);
        throw new Error(data.error || 'Download failed.');
      }
      const buf = await r.arrayBuffer();
      parts.push(buf);
      offset += buf.byteLength;
      onProgress?.(offset);
      if (r.headers.get('x-fm-eof') === '1' || buf.byteLength === 0 || offset >= Math.max(size, Number(r.headers.get('x-fm-size') || 0))) break;
    }
    return new Blob(parts);
  };

  const saveBlob = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const downloadOne = async (full: string, size: number, name = baseName(full)) => {
    if (size > DOWNLOAD_MAX) return err('This file is larger than 512 MB. Download it with FTP.');
    const id = randomToken();
    setTransfers((prev) => [...prev.filter((t) => t.status === 'running' || t.status === 'queued'), { id, name, kind: 'download', total: size, done: 0, status: 'running' }]);
    setTransfersOpen(true);
    try {
      const blob = await fetchFile(full, size, (n) => patchTransfer(id, { done: n }), id);
      if (blob) saveBlob(blob, name);
      patchTransfer(id, { status: 'done', done: size });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Download failed.';
      patchTransfer(id, msg === 'cancelled' ? { status: 'cancelled' } : { status: 'error', error: msg });
    }
  };

  const download = async (targets: Entry[]) => {
    if (targets.length === 0) return;
    if (targets.length === 1 && targets[0].type === 'file') return downloadOne(fullOf(targets[0]), targets[0].size);
    // Folders or several files: packed as a temporary ZIP, downloaded, then removed.
    const dir = parentOf(fullOf(targets[0]));
    const zipName = `${targets.length === 1 ? targets[0].name : 'download'}-${Date.now().toString(36)}.zip`;
    const zipPath = joinPath(dir, zipName);
    setBusy('Preparing ZIP…');
    const r = await apiPost<{ size?: number }>('/api/php/fm/compress', { siteId, paths: targets.map(fullOf), dest: zipPath });
    setBusy('');
    if (!r.ok) return err(r.error || 'Could not prepare the download.');
    await downloadOne(zipPath, Number(r.size || 0), `${targets.length === 1 ? targets[0].name : site?.host || 'files'}.zip`);
    await apiPost('/api/php/fm/delete', { siteId, paths: [zipPath] });
    void load(true);
  };

  // ---------- operations ----------
  const run = async (label: string, fn: () => Promise<{ ok?: boolean; error?: string; done?: string[]; errors?: string[] }>, success: (r: { done?: string[] }) => string) => {
    setBusy(label);
    const r = await fn();
    setBusy('');
    if (!r.ok) err(r.error || 'Something went wrong.');
    else if (r.errors && r.errors.length) err(r.errors.slice(0, 3).join(' · ') + (r.errors.length > 3 ? ` (+${r.errors.length - 3} more)` : ''));
    else ok(success(r));
    setSelected(new Set());
    if (search) setSearch(null);
    void load(true);
    return r;
  };

  const newFolder = () =>
    setDialog({
      kind: 'prompt',
      title: 'New folder',
      label: 'Folder name',
      value: '',
      confirm: 'Create folder',
      onSubmit: (name) => {
        if (!validName(name)) return err('Invalid folder name.');
        void run('Creating folder…', () => apiPost('/api/php/files/mkdir', { siteId, path: joinPath(path, name) }), () => `Folder ${name} created.`);
      },
    });

  const newFile = () =>
    setDialog({
      kind: 'prompt',
      title: 'New file',
      label: 'File name (for example: contact.php)',
      value: '',
      confirm: 'Create file',
      onSubmit: (name) => {
        if (!validName(name)) return err('Invalid file name.');
        void (async () => {
          const r = await run('Creating file…', () => apiPost('/api/php/fm/new-file', { siteId, path: joinPath(path, name) }), () => `${name} created.`);
          if (r.ok && (TEXT_EXT.has(extOf(name)) || !name.includes('.'))) setEditor({ path: joinPath(path, name), original: '', current: '', saving: false });
        })();
      },
    });

  const rename = (e: Entry) =>
    setDialog({
      kind: 'prompt',
      title: `Rename ${e.type === 'dir' ? 'folder' : 'file'}`,
      label: 'New name',
      value: e.name,
      confirm: 'Rename',
      onSubmit: (name) => {
        if (!validName(name)) return err('Invalid name.');
        if (name === e.name) return;
        const from = fullOf(e);
        void run('Renaming…', () => apiPost('/api/php/files/rename', { siteId, from, to: joinPath(parentOf(from), name) }), () => `Renamed to ${name}.`);
      },
    });

  const remove = (targets: Entry[]) => {
    if (targets.length === 0) return;
    const one = targets.length === 1 ? targets[0] : null;
    setDialog({
      kind: 'confirm',
      title: one ? `Delete ${one.name}?` : `Delete ${targets.length} items?`,
      text:
        one?.type === 'dir'
          ? 'The folder and everything inside it will be deleted permanently. This cannot be undone.'
          : 'Deleted files cannot be recovered (unless you have a backup).',
      confirm: 'Delete',
      danger: true,
      onSubmit: () =>
        void run('Deleting…', () => apiPost('/api/php/fm/delete', { siteId, paths: targets.map(fullOf) }), (r) => `${(r.done || []).length} item${(r.done || []).length === 1 ? '' : 's'} deleted.`),
    });
  };

  const copyToClip = (mode: 'copy' | 'cut', targets: Entry[]) => {
    if (!targets.length) return;
    setClipboard({ mode, siteId, paths: targets.map(fullOf) });
    ok(`${targets.length} item${targets.length > 1 ? 's' : ''} ${mode === 'copy' ? 'copied' : 'cut'}. Open a folder and press Paste.`);
  };

  const paste = async (dest = path) => {
    if (!clipboard || clipboard.siteId !== siteId) return;
    const { mode, paths } = clipboard;
    const r = await run(
      mode === 'copy' ? 'Copying…' : 'Moving…',
      () => apiPost(`/api/php/fm/${mode === 'copy' ? 'copy' : 'move'}`, { siteId, paths, dest }),
      (x) => `${(x.done || []).length} item${(x.done || []).length === 1 ? '' : 's'} ${mode === 'copy' ? 'pasted' : 'moved'}.`,
    );
    if (r.ok && mode === 'cut') setClipboard(null);
  };

  const duplicate = (targets: Entry[]) =>
    void run('Duplicating…', () => apiPost('/api/php/fm/copy', { siteId, paths: targets.map(fullOf), dest: parentOf(fullOf(targets[0])) }), () => 'Copy created.');

  const moveTo = (paths: string[], dest: string) => {
    const valid = paths.filter((p) => p !== dest && !dest.startsWith(`${p}/`) && parentOf(p) !== dest);
    if (!valid.length) return;
    void run('Moving…', () => apiPost('/api/php/fm/move', { siteId, paths: valid, dest }), (x) => `${(x.done || []).length} item(s) moved to ${dest || 'public_html'}.`);
  };

  const compress = (targets: Entry[]) => {
    if (!targets.length) return;
    const base = targets.length === 1 ? targets[0].name.replace(/\.[^.]+$/, '') || targets[0].name : 'archive';
    setDialog({
      kind: 'prompt',
      title: 'Compress to ZIP',
      label: 'Archive name',
      value: `${base}.zip`,
      confirm: 'Compress',
      onSubmit: (name) => {
        const n = /\.zip$/i.test(name) ? name : `${name}.zip`;
        if (!validName(n)) return err('Invalid archive name.');
        void run('Compressing… (big folders can take a minute)', () => apiPost('/api/php/fm/compress', { siteId, paths: targets.map(fullOf), dest: joinPath(parentOf(fullOf(targets[0])), n) }), () => `${n} created.`);
      },
    });
  };

  const extract = (e: Entry, toFolder: boolean) => {
    const full = fullOf(e);
    const dir = parentOf(full);
    const folder = e.name.replace(ARCHIVE_RE, '') || 'extracted';
    const doIt = (dest: string) =>
      void (async () => {
        setBusy('Extracting… (big archives can take a minute)');
        const r = await apiPost<{ files?: number; folders?: number; skipped?: number }>('/api/php/fm/extract', { siteId, path: full, dest });
        setBusy('');
        if (!r.ok) err(r.error || 'Could not extract.');
        else ok(`Extracted ${r.files || 0} file${r.files === 1 ? '' : 's'}${r.skipped ? ` (${r.skipped} unsafe or link entries skipped)` : ''}.`);
        void load(true);
      })();
    if (!toFolder) {
      setDialog({
        kind: 'confirm',
        title: `Extract ${e.name} here?`,
        text: 'Files from the archive are written into this folder. Files with the same name are replaced.',
        confirm: 'Extract here',
        onSubmit: () => doIt(dir),
      });
      return;
    }
    setDialog({
      kind: 'prompt',
      title: 'Extract to folder',
      label: 'Folder name (created if missing)',
      value: folder,
      confirm: 'Extract',
      onSubmit: (name) => {
        if (!validName(name)) return err('Invalid folder name.');
        doIt(joinPath(dir, name));
      },
    });
  };

  const openPerm = (targets: Entry[]) => {
    const t = targets.filter((x) => x.type !== 'link');
    if (!t.length) return;
    setDialog({ kind: 'perm', targets: t.map((x) => ({ ...x, path: fullOf(x) })), value: t[0].perm || (t[0].type === 'dir' ? '755' : '644') });
  };

  const openProps = async (e: Entry) => {
    const full = fullOf(e);
    setDialog({ kind: 'props', e, full, folder: e.type === 'dir' ? 'loading' : undefined });
    if (e.type === 'dir') {
      const r = await apiGet<{ bytes: number; files: number; folders: number; complete: boolean }>('size', { siteId, path: full });
      setDialog((d) => (d && d.kind === 'props' && d.full === full ? { ...d, folder: r.ok ? r : { bytes: NaN, files: 0, folders: 0, complete: false } } : d));
    }
  };

  const publicUrl = (full: string) => (site ? `${site.url.replace(/\/+$/, '')}/${full.split('/').map(encodeURIComponent).join('/')}` : '');

  const copyLink = async (e: Entry) => {
    const link = publicUrl(fullOf(e));
    try {
      await navigator.clipboard.writeText(link);
      ok('Link copied.');
    } catch {
      setDialog({ kind: 'prompt', title: 'Public link', label: 'Copy this link', value: link, confirm: 'Done', onSubmit: () => undefined });
    }
  };

  const openEntry = async (e: Entry) => {
    const full = fullOf(e);
    if (e.type === 'dir') return go(full);
    if (e.type === 'link') return err('Links cannot be opened here.');
    if (isImage(e)) {
      setBusy(`Opening ${e.name}…`);
      try {
        const blob = await fetchFile(full, e.size);
        if (blob) {
          const type = extOf(e.name) === 'svg' ? 'image/svg+xml' : `image/${extOf(e.name) === 'jpg' ? 'jpeg' : extOf(e.name)}`;
          setPreview({ path: full, url: URL.createObjectURL(new Blob([blob], { type })) });
        }
      } catch (x) {
        err(x instanceof Error ? x.message : 'Could not open the image.');
      }
      setBusy('');
      return;
    }
    if (isEditable(e)) {
      setBusy(`Opening ${e.name}…`);
      try {
        const blob = await fetchFile(full, e.size);
        const text = blob ? await blob.text() : '';
        setEditor({ path: full, original: text, current: text, saving: false });
      } catch (x) {
        err(x instanceof Error ? x.message : 'Could not open the file.');
      }
      setBusy('');
      return;
    }
    if (isArchive(e)) return extract(e, true);
    if (e.type === 'file' && TEXT_EXT.has(extOf(e.name))) return err('This file is larger than 2 MB. Download it to edit on your computer.');
    return downloadOne(full, e.size);
  };

  const saveEditor = async () => {
    if (!editor) return;
    const content = editorRef.current?.getValue() ?? editor.current;
    const bytes = new TextEncoder().encode(content);
    if (bytes.length > 10 * 1024 * 1024) return err('The file is too large to save here (max 10 MB).');
    setEditor((e) => (e ? { ...e, saving: true } : e));
    const r = await apiPost('/api/php/files/write', { siteId, path: editor.path, content: bytesToBase64(bytes) });
    setEditor((e) => (e ? { ...e, saving: false, ...(r.ok ? { original: content, current: content } : {}) } : e));
    if (!r.ok) err(r.error || 'Could not save the file.');
    else {
      ok(`${baseName(editor.path)} saved.`);
      void load(true);
    }
  };

  const closeEditor = () => {
    if (editor && editor.current !== editor.original) {
      setDialog({ kind: 'confirm', title: 'Close without saving?', text: 'Your changes to this file will be lost.', confirm: 'Close', danger: true, onSubmit: () => setEditor(null) });
      return;
    }
    setEditor(null);
  };

  const runSearch = async (q: string) => {
    const term = q.trim();
    if (!term) return setSearch(null);
    setSearch({ q: term, results: [], truncated: false, loading: true });
    setSelected(new Set());
    const r = await apiGet<{ results?: Entry[]; truncated?: boolean }>('search', { siteId, path, q: term });
    if (!r.ok) {
      setSearch(null);
      return err(r.error || 'Search failed.');
    }
    setSearch({ q: term, results: r.results || [], truncated: Boolean(r.truncated), loading: false });
  };

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (classic || editor || dialog || preview) return;
      const t = ev.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (!listRef.current) return;
      const mod = ev.ctrlKey || ev.metaKey;
      const sel = rows.filter((e) => selected.has(fullOf(e)));
      if (mod && ev.key.toLowerCase() === 'a') {
        ev.preventDefault();
        setSelected(new Set(rows.map(fullOf)));
      } else if (mod && ev.key.toLowerCase() === 'c' && sel.length) copyToClip('copy', sel);
      else if (mod && ev.key.toLowerCase() === 'x' && sel.length) copyToClip('cut', sel);
      else if (mod && ev.key.toLowerCase() === 'v' && clipboard) void paste();
      else if (ev.key === 'Delete' && sel.length) remove(sel);
      else if (ev.key === 'F2' && sel.length === 1) {
        ev.preventDefault();
        rename(sel[0]);
      } else if (ev.key === 'Enter' && sel.length === 1) void openEntry(sel[0]);
      else if (ev.key === 'Backspace' && path && !search) go(parentOf(path));
      else if (ev.key === 'Escape') {
        setSelected(new Set());
        setMenu(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    const close = () => {
      setMenu(null);
      setNewMenu(null);
      setUploadMenu(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('resize', close);
    };
  }, []);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview.url);
  }, [preview]);

  const openMenu = (ev: React.MouseEvent, e: Entry | null) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (e && !selected.has(fullOf(e))) {
      setSelected(new Set([fullOf(e)]));
      setAnchor(fullOf(e));
    }
    setMenu({ x: Math.max(8, Math.min(ev.clientX, window.innerWidth - 248)), y: ev.clientY, target: e, sheet: window.innerWidth < 768 });
  };

  // ---------- drag & drop ----------
  const onDropFiles = async (ev: React.DragEvent, targetDir = path) => {
    ev.preventDefault();
    ev.stopPropagation();
    setDragOver(false);
    setDropFolder(null);
    const internal = ev.dataTransfer.getData('application/x-fhh-paths');
    if (internal) {
      try {
        moveTo(JSON.parse(internal) as string[], targetDir);
      } catch {
        /* ignore */
      }
      return;
    }
    const items = await readDropped(ev.dataTransfer).catch(() => [] as DropItem[]);
    void uploadItems(items, targetDir);
  };

  const onDragStartRow = (ev: React.DragEvent, e: Entry) => {
    const key = fullOf(e);
    const paths = selected.has(key) ? Array.from(selected) : [key];
    if (!selected.has(key)) setSelected(new Set([key]));
    ev.dataTransfer.setData('application/x-fhh-paths', JSON.stringify(paths));
    ev.dataTransfer.effectAllowed = 'move';
  };

  // ---------- render helpers ----------
  const btn =
    'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap transition';
  const primary = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold disabled:opacity-50 whitespace-nowrap shadow-sm shadow-indigo-600/20 transition';
  const crumbs = path ? path.split('/') : [];
  const hasSel = selectedEntries.length > 0;
  const one = selectedEntries.length === 1 ? selectedEntries[0] : null;
  const canPaste = Boolean(clipboard && clipboard.siteId === siteId && !search);
  const activeTransfers = transfers.filter((t) => t.status === 'running' || t.status === 'queued').length;

  const menuItems = (target: Entry | null) => {
    const sel = target ? (selected.has(fullOf(target)) ? selectedEntries : [target]) : [];
    const single = sel.length === 1 ? sel[0] : null;
    type Item = { label: string; icon: React.ReactNode; onClick: () => void; danger?: boolean; hide?: boolean; divider?: boolean; hint?: string };
    const items: Item[] = target
      ? [
          { label: single?.type === 'dir' ? 'Open' : single && isEditable(single) ? 'Edit' : single && isImage(single) ? 'View' : 'Open', icon: single && isEditable(single) ? <Edit3 className="w-4 h-4" /> : <FolderOpen className="w-4 h-4" />, onClick: () => single && void openEntry(single), hide: !single, hint: 'Enter' },
          { label: 'Open in browser', icon: <ExternalLink className="w-4 h-4" />, onClick: () => single && window.open(publicUrl(fullOf(single)), '_blank', 'noopener'), hide: !single || single.type === 'link' },
          { label: sel.length > 1 || single?.type === 'dir' ? 'Download as ZIP' : 'Download', icon: <Download className="w-4 h-4" />, onClick: () => void download(sel), divider: true },
          { label: 'Rename', icon: <TextCursorInput className="w-4 h-4" />, onClick: () => single && rename(single), hide: !single, hint: 'F2' },
          { label: 'Copy', icon: <Copy className="w-4 h-4" />, onClick: () => copyToClip('copy', sel), hint: 'Ctrl+C' },
          { label: 'Cut', icon: <Scissors className="w-4 h-4" />, onClick: () => copyToClip('cut', sel), hint: 'Ctrl+X' },
          { label: 'Paste into folder', icon: <ClipboardPaste className="w-4 h-4" />, onClick: () => single && void paste(fullOf(single)), hide: !(single?.type === 'dir' && canPaste) },
          { label: 'Duplicate', icon: <Copy className="w-4 h-4" />, onClick: () => duplicate(sel) },
          { label: 'Compress to ZIP', icon: <Archive className="w-4 h-4" />, onClick: () => compress(sel), divider: true },
          { label: 'Extract here', icon: <PackageOpen className="w-4 h-4" />, onClick: () => single && extract(single, false), hide: !(single && isArchive(single)) },
          { label: 'Extract to folder…', icon: <PackageOpen className="w-4 h-4" />, onClick: () => single && extract(single, true), hide: !(single && isArchive(single)) },
          { label: 'Permissions', icon: <Shield className="w-4 h-4" />, onClick: () => openPerm(sel), hide: sel.every((x) => x.type === 'link') },
          { label: 'Copy link', icon: <Link2 className="w-4 h-4" />, onClick: () => single && void copyLink(single), hide: !single },
          { label: 'Properties', icon: <Info className="w-4 h-4" />, onClick: () => single && void openProps(single), hide: !single, divider: true },
          { label: sel.length > 1 ? `Delete ${sel.length} items` : 'Delete', icon: <Trash2 className="w-4 h-4" />, onClick: () => remove(sel), danger: true, hint: 'Del' },
        ]
      : [
          { label: 'Upload files', icon: <Upload className="w-4 h-4" />, onClick: () => uploadInput.current?.click() },
          { label: 'Upload folder', icon: <FolderUp className="w-4 h-4" />, onClick: () => folderInput.current?.click(), divider: true },
          { label: 'New file', icon: <FilePlus className="w-4 h-4" />, onClick: newFile },
          { label: 'New folder', icon: <FolderPlus className="w-4 h-4" />, onClick: newFolder, divider: true },
          { label: 'Paste', icon: <ClipboardPaste className="w-4 h-4" />, onClick: () => void paste(), hide: !canPaste, hint: 'Ctrl+V' },
          { label: 'Select all', icon: <CheckSquare className="w-4 h-4" />, onClick: () => setSelected(new Set(rows.map(fullOf))), hint: 'Ctrl+A' },
          { label: 'Refresh', icon: <RefreshCw className="w-4 h-4" />, onClick: () => void load() },
        ];
    return items.filter((i) => !i.hide);
  };

  const sortHeader = (key: SortKey, label: string, className = '') => (
    <button
      type="button"
      onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 }))}
      className={`inline-flex items-center gap-1 font-bold uppercase tracking-wide text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 ${className}`}
    >
      {label}
      {sort.key === key && <ChevronDown className={`w-3 h-3 transition ${sort.dir === -1 ? 'rotate-180' : ''}`} />}
    </button>
  );

  // ---------- render ----------
  if (classic) {
    return (
      <div className="space-y-4">
        {sites.length > 0 && (
          <button type="button" onClick={() => setClassic(false)} className={btn}>
            <ArrowUp className="w-3.5 h-3.5 -rotate-90" /> Back to File Manager Pro
          </button>
        )}
        <FileManagerPanel />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end gap-3">
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-extrabold tracking-tight">File Manager</h1>
          <p className="text-sm text-slate-500">Upload, edit and organise the files of your website, right in your browser.</p>
        </div>
        {hasStatic && (
          <button type="button" onClick={() => setClassic(true)} className="text-xs font-bold text-indigo-600 hover:underline self-start sm:self-auto">
            Static website files →
          </button>
        )}
      </div>

      {sitesLoading ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading your websites…
        </div>
      ) : sites.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-3">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-indigo-50 dark:bg-indigo-500/10 flex items-center justify-center">
            <Folder className="w-7 h-7 text-indigo-500" />
          </div>
          <p className="font-bold">No active websites yet</p>
          <p className="text-sm text-slate-500">Create a website first, then manage its files here.</p>
          <button type="button" onClick={() => goToDashboardSection('domains')} className={`${primary} mx-auto`}>
            <FilePlus className="w-4 h-4" /> Create Website
          </button>
        </div>
      ) : (
        <div
          className={`relative flex flex-col lg:h-[calc(100dvh-13.5rem)] lg:min-h-[520px] rounded-2xl border bg-white dark:bg-slate-900 shadow-sm overflow-hidden transition ${dragOver ? 'border-indigo-500 ring-4 ring-indigo-500/15' : 'border-slate-200 dark:border-slate-800'}`}
          onDragOver={(ev) => {
            ev.preventDefault();
            if (!search) setDragOver(true);
          }}
          onDragLeave={(ev) => {
            if (!(ev.currentTarget as HTMLElement).contains(ev.relatedTarget as Node)) setDragOver(false);
          }}
          onDrop={(ev) => (search ? undefined : void onDropFiles(ev))}
        >
          {/* Top bar: website + search */}
          <div className="px-3 sm:px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-col xl:flex-row xl:items-center gap-2 bg-slate-50/70 dark:bg-slate-950/40">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <select
                value={siteId}
                onChange={(e) => {
                  setSiteId(e.target.value);
                  setPath('');
                  setSearch(null);
                  setClipboard((c) => (c && c.siteId === e.target.value ? c : null));
                }}
                aria-label="Website"
                className="min-w-0 flex-1 xl:flex-none xl:w-72 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-bold"
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.host}
                  </option>
                ))}
              </select>
              {site && (
                <a href={site.url} target="_blank" rel="noopener noreferrer" className={btn} title="Open website">
                  <ExternalLink className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Visit</span>
                </a>
              )}
            </div>
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const q = String(new FormData(e.currentTarget).get('q') || '');
                void runSearch(q);
              }}
            >
              <div className="relative flex-1 xl:w-72">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  name="q"
                  placeholder={`Search in ${path ? baseName(path) : 'public_html'}…`}
                  aria-label="Search files"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-sm"
                  maxLength={100}
                />
              </div>
              <button type="submit" className={btn}>
                Search
              </button>
            </form>
          </div>

          {/* Toolbar */}
          <div className="px-3 sm:px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-1.5">
            <div className="relative">
              <button
                type="button"
                className={primary}
                onClick={(e) => {
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  setUploadMenu((v) => (v ? null : { x: r.left, y: r.bottom + 6 }));
                  setNewMenu(null);
                }}
                disabled={Boolean(search)}
              >
                <Upload className="w-3.5 h-3.5" /> Upload <ChevronDown className="w-3 h-3" />
              </button>
            </div>
            <div className="relative">
              <button
                type="button"
                className={btn}
                onClick={(e) => {
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  setNewMenu((v) => (v ? null : { x: r.left, y: r.bottom + 6 }));
                  setUploadMenu(null);
                }}
                disabled={Boolean(search)}
              >
                <FilePlus className="w-3.5 h-3.5" /> New <ChevronDown className="w-3 h-3" />
              </button>
            </div>
            <span className="hidden md:block w-px h-6 bg-slate-200 dark:bg-slate-700 mx-1 shrink-0" />
            {canPaste && (
              <button type="button" className={`${btn} md:hidden border-indigo-300 text-indigo-700 dark:text-indigo-300`} onClick={() => void paste()} title="Paste">
                <ClipboardPaste className="w-3.5 h-3.5" /> Paste ({clipboard?.paths.length})
              </button>
            )}
            <div className="hidden md:contents">
            <button type="button" className={btn} disabled={!hasSel} onClick={() => void download(selectedEntries)} title="Download">
              <Download className="w-3.5 h-3.5" /> <span className="hidden xl:inline">Download</span>
            </button>
            <button type="button" className={btn} disabled={!hasSel} onClick={() => copyToClip('copy', selectedEntries)} title="Copy (Ctrl+C)">
              <Copy className="w-3.5 h-3.5" /> <span className="hidden 2xl:inline">Copy</span>
            </button>
            <button type="button" className={btn} disabled={!hasSel} onClick={() => copyToClip('cut', selectedEntries)} title="Cut (Ctrl+X)">
              <Scissors className="w-3.5 h-3.5" /> <span className="hidden 2xl:inline">Cut</span>
            </button>
            <button type="button" className={`${btn} ${canPaste ? 'border-indigo-300 text-indigo-700 dark:text-indigo-300' : ''}`} disabled={!canPaste} onClick={() => void paste()} title="Paste (Ctrl+V)">
              <ClipboardPaste className="w-3.5 h-3.5" /> <span className="hidden xl:inline">Paste{clipboard && canPaste ? ` (${clipboard.paths.length})` : ''}</span>
            </button>
            <button type="button" className={`${btn} !hidden xl:!inline-flex`} disabled={!one} onClick={() => one && rename(one)} title="Rename (F2)">
              <TextCursorInput className="w-3.5 h-3.5" /> <span className="hidden 2xl:inline">Rename</span>
            </button>
            <button type="button" className={`${btn} !hidden xl:!inline-flex`} disabled={!hasSel} onClick={() => compress(selectedEntries)} title="Compress to ZIP">
              <Archive className="w-3.5 h-3.5" /> <span className="hidden 2xl:inline">Compress</span>
            </button>
            <button type="button" className={`${btn} !hidden xl:!inline-flex`} disabled={!(one && isArchive(one))} onClick={() => one && extract(one, true)} title="Extract">
              <PackageOpen className="w-3.5 h-3.5" /> <span className="hidden 2xl:inline">Extract</span>
            </button>
            <button type="button" className={btn} disabled={!hasSel} onClick={() => openPerm(selectedEntries)} title="Permissions">
              <Shield className="w-3.5 h-3.5" /> <span className="hidden 2xl:inline">Permissions</span>
            </button>
            <button type="button" className={`${btn} hover:!bg-rose-50 dark:hover:!bg-rose-500/10 hover:text-rose-600`} disabled={!hasSel} onClick={() => remove(selectedEntries)} title="Delete (Del)">
              <Trash2 className="w-3.5 h-3.5" /> <span className="hidden xl:inline">Delete</span>
            </button>
            </div>
            <span className="flex-1" />
            <button type="button" className={`${btn} !hidden sm:!inline-flex`} onClick={() => setShowHidden((v) => !v)} title={showHidden ? 'Hide hidden files' : 'Show hidden files'} aria-pressed={showHidden}>
              {showHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            </button>
            <button type="button" className={btn} onClick={() => setView((v) => (v === 'list' ? 'grid' : 'list'))} title={view === 'list' ? 'Grid view' : 'List view'}>
              {view === 'list' ? <LayoutGrid className="w-3.5 h-3.5" /> : <List className="w-3.5 h-3.5" />}
            </button>
            <button type="button" className={btn} onClick={() => void load()} title="Refresh">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
          {uploadMenu && (
            <div style={{ left: uploadMenu.x, top: uploadMenu.y }} className="fixed z-[75] w-52 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-1" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => { setUploadMenu(null); uploadInput.current?.click(); }}>
                <Upload className="w-4 h-4" /> Upload files
              </button>
              <button type="button" className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => { setUploadMenu(null); folderInput.current?.click(); }}>
                <FolderUp className="w-4 h-4" /> Upload folder
              </button>
              <p className="px-3 pt-1 pb-2 text-[11px] text-slate-500">Or drag & drop files here. Max 512 MB per file.</p>
            </div>
          )}
          {newMenu && (
            <div style={{ left: newMenu.x, top: newMenu.y }} className="fixed z-[75] w-44 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-1" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => { setNewMenu(null); newFile(); }}>
                <FilePlus className="w-4 h-4" /> New file
              </button>
              <button type="button" className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => { setNewMenu(null); newFolder(); }}>
                <FolderPlus className="w-4 h-4" /> New folder
              </button>
            </div>
          )}
          <input
            ref={uploadInput}
            type="file"
            multiple
            className="hidden"
            aria-label="Upload files"
            onChange={(e) => {
              const files = Array.from(e.target.files || []);
              e.target.value = '';
              void uploadItems(files.map((f) => ({ file: f, rel: f.name })));
            }}
          />
          <input
            ref={(el) => {
              folderInput.current = el;
              if (el) el.setAttribute('webkitdirectory', '');
            }}
            type="file"
            multiple
            className="hidden"
            aria-label="Upload folder"
            onChange={(e) => {
              const files = Array.from(e.target.files || []);
              e.target.value = '';
              void uploadItems(files.map((f) => ({ file: f, rel: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name })));
            }}
          />

          {/* Breadcrumb */}
          <div className="px-3 sm:px-4 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
            <button type="button" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30" disabled={!path || Boolean(search)} onClick={() => go(parentOf(path))} aria-label="Up one folder" title="Up one folder (Backspace)">
              <ArrowUp className="w-4 h-4" />
            </button>
            <nav aria-label="Folder" className="flex-1 min-w-0 flex items-center gap-0.5 text-sm overflow-hidden whitespace-nowrap">
              <button
                type="button"
                onClick={() => go('')}
                onDragOver={(ev) => {
                  ev.preventDefault();
                  setDropFolder('');
                }}
                onDrop={(ev) => void onDropFiles(ev, '')}
                aria-label="public_html"
                title="public_html"
                className={`shrink-0 inline-flex items-center gap-1.5 px-2 py-1 rounded-lg font-bold hover:bg-slate-100 dark:hover:bg-slate-800 ${dropFolder === '' ? 'bg-indigo-100 dark:bg-indigo-500/20' : ''}`}
              >
                <Home className="w-4 h-4 text-indigo-500 shrink-0" /> <span className={crumbs.length ? 'hidden sm:inline' : ''}>public_html</span>
              </button>
              {crumbs.length > 2 && (
                <span className="md:hidden inline-flex items-center shrink-0">
                  <ChevronRight className="w-4 h-4 text-slate-300" />
                  <button type="button" onClick={() => go(crumbs.slice(0, crumbs.length - 2).join('/'))} className="px-1.5 py-1 rounded-lg font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" title={crumbs.slice(0, crumbs.length - 2).join('/')}>
                    …
                  </button>
                </span>
              )}
              {crumbs.map((c, i) => {
                const p = crumbs.slice(0, i + 1).join('/');
                return (
                  <span key={p} className={`${crumbs.length > 2 && i < crumbs.length - 2 ? 'hidden md:inline-flex' : 'inline-flex'} items-center min-w-0 ${i === crumbs.length - 1 ? 'shrink' : 'shrink-[2]'}`}>
                    <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
                    <button
                      type="button"
                      onClick={() => go(p)}
                      onDragOver={(ev) => {
                        ev.preventDefault();
                        setDropFolder(p);
                      }}
                      onDrop={(ev) => void onDropFiles(ev, p)}
                      title={c}
                      className={`min-w-0 max-w-[14rem] truncate px-2 py-1 rounded-lg font-bold hover:bg-slate-100 dark:hover:bg-slate-800 ${i === crumbs.length - 1 ? 'text-slate-900 dark:text-white' : 'text-slate-500'} ${dropFolder === p ? 'bg-indigo-100 dark:bg-indigo-500/20' : ''}`}
                    >
                      {c}
                    </button>
                  </span>
                );
              })}
            </nav>
            {!search && (
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter…"
                aria-label="Filter this folder"
                className="hidden sm:block w-28 lg:w-36 shrink-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-2.5 py-1 text-xs"
              />
            )}
          </div>

          {search && (
            <div className="px-3 sm:px-4 py-2 border-b border-indigo-100 dark:border-indigo-500/20 bg-indigo-50/70 dark:bg-indigo-500/10 flex items-center gap-2 text-sm">
              <Search className="w-4 h-4 text-indigo-500" />
              <span className="flex-1 min-w-0 truncate">
                {search.loading ? 'Searching…' : `${search.results.length}${search.truncated ? '+' : ''} result${search.results.length === 1 ? '' : 's'} for “${search.q}” in ${path || 'public_html'}`}
              </span>
              <button
                type="button"
                className="text-xs font-bold text-indigo-600 hover:underline"
                onClick={() => {
                  setSearch(null);
                  const box = document.querySelector<HTMLInputElement>('input[aria-label="Search files"]');
                  if (box) box.value = '';
                }}
              >
                Clear search
              </button>
            </div>
          )}

          {/* Files */}
          <div
            ref={listRef}
            className={`relative min-h-[300px] lg:min-h-0 lg:flex-1 overflow-x-hidden lg:overflow-y-auto ${hasSel ? 'pb-20 md:pb-0' : ''}`}
            onContextMenu={(ev) => openMenu(ev, null)}
            onClick={(ev) => {
              if (ev.target === ev.currentTarget) setSelected(new Set());
            }}
          >
            {(loading && entries.length === 0) || search?.loading ? (
              <div className="p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading…
              </div>
            ) : rows.length === 0 ? (
              <div className="p-12 text-center space-y-3" onClick={() => setSelected(new Set())}>
                <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
                  {search ? <Search className="w-7 h-7 text-slate-400" /> : <FolderOpen className="w-7 h-7 text-slate-400" />}
                </div>
                <p className="font-bold">{search ? 'Nothing found' : filter ? 'No matching files' : 'This folder is empty'}</p>
                {!search && !filter && <p className="text-sm text-slate-500">Drag files here, or use Upload.</p>}
              </div>
            ) : view === 'list' ? (
              <table className="w-full table-fixed text-sm">
                <thead className="sticky top-0 z-10 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-100 dark:border-slate-800">
                  <tr className="text-left">
                    <th className="w-10 pl-3 sm:pl-4 py-2">
                      <button type="button" onClick={selectAll} aria-label={allSelected ? 'Select none' : 'Select all'} className="text-slate-400 hover:text-indigo-600">
                        {allSelected ? <CheckSquare className="w-4 h-4 text-indigo-600" /> : <Square className="w-4 h-4" />}
                      </button>
                    </th>
                    <th className="py-2">{sortHeader('name', 'Name')}</th>
                    <th className="py-2 w-24 text-right pr-4 hidden sm:table-cell">{sortHeader('size', 'Size', 'justify-end')}</th>
                    <th className="py-2 w-48 hidden md:table-cell">{sortHeader('mtime', 'Modified')}</th>
                    <th className="py-2 w-40 hidden xl:table-cell">{sortHeader('perm', 'Permissions')}</th>
                    <th className="py-2 w-12" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((e) => {
                    const key = fullOf(e);
                    const sel = selected.has(key);
                    const cut = clipboard?.mode === 'cut' && clipboard.siteId === siteId && clipboard.paths.includes(key);
                    return (
                      <tr
                        key={key}
                        draggable={!search}
                        onDragStart={(ev) => onDragStartRow(ev, e)}
                        onDragOver={(ev) => {
                          if (e.type === 'dir') {
                            ev.preventDefault();
                            ev.stopPropagation();
                            setDropFolder(key);
                          }
                        }}
                        onDragLeave={() => setDropFolder((d) => (d === key ? null : d))}
                        onDrop={(ev) => (e.type === 'dir' ? void onDropFiles(ev, key) : undefined)}
                        onClick={(ev) => clickRow(e, ev)}
                        onDoubleClick={() => void openEntry(e)}
                        onContextMenu={(ev) => openMenu(ev, e)}
                        className={`group border-b border-slate-50 dark:border-slate-800/60 cursor-default select-none transition ${
                          dropFolder === key ? 'bg-indigo-100 dark:bg-indigo-500/20' : sel ? 'bg-indigo-50 dark:bg-indigo-500/10' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        } ${cut ? 'opacity-50' : ''}`}
                      >
                        <td className="pl-3 sm:pl-4 py-2">
                          <button
                            type="button"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              toggle(e);
                            }}
                            aria-label={`Select ${e.name}`}
                            className="text-slate-300 group-hover:text-slate-400"
                          >
                            {sel ? <CheckSquare className="w-4 h-4 text-indigo-600" /> : <Square className="w-4 h-4" />}
                          </button>
                        </td>
                        <td className="py-2 pr-2 max-w-0 w-full">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <EntryIcon e={e} />
                            <div className="flex-1 min-w-0">
                              <button
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  void openEntry(e);
                                }}
                                className={`inline-block max-w-full align-middle truncate text-left hover:underline ${e.type === 'dir' ? 'font-bold' : 'font-medium'}`}
                                title={e.name}
                              >
                                {e.name}
                              </button>
                              {e.path !== undefined && <p className="text-[11px] text-slate-400 truncate">/{parentOf(e.path) || ''}</p>}
                              <p className="sm:hidden text-[11px] text-slate-400">{e.type === 'file' ? formatSize(e.size) : e.type === 'dir' ? 'Folder' : 'Link'} · {formatDate(e.mtime)}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-2 pr-4 text-right text-slate-500 tabular-nums hidden sm:table-cell whitespace-nowrap">{e.type === 'file' ? formatSize(e.size) : '—'}</td>
                        <td className="py-2 text-slate-500 hidden md:table-cell whitespace-nowrap">{formatDate(e.mtime)}</td>
                        <td className="py-2 hidden xl:table-cell">
                          <button
                            type="button"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              openPerm([e]);
                            }}
                            className="font-mono text-xs text-slate-500 hover:text-indigo-600 whitespace-nowrap"
                            title={permString(e.perm, e.type)}
                            disabled={e.type === 'link'}
                          >
                            {e.perm || '—'} <span className="text-slate-300 dark:text-slate-600">{permString(e.perm, e.type)}</span>
                          </button>
                        </td>
                        <td className="py-2 pr-2 text-right">
                          <button type="button" onClick={(ev) => openMenu(ev, e)} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label={`Actions for ${e.name}`}>
                            <MoreVertical className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <div className="p-3 sm:p-4 grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 gap-2">
                {rows.map((e) => {
                  const key = fullOf(e);
                  const sel = selected.has(key);
                  return (
                    <div
                      key={key}
                      role="button"
                      tabIndex={0}
                      draggable={!search}
                      onDragStart={(ev) => onDragStartRow(ev, e)}
                      onDragOver={(ev) => {
                        if (e.type === 'dir') {
                          ev.preventDefault();
                          ev.stopPropagation();
                          setDropFolder(key);
                        }
                      }}
                      onDragLeave={() => setDropFolder((d) => (d === key ? null : d))}
                      onDrop={(ev) => (e.type === 'dir' ? void onDropFiles(ev, key) : undefined)}
                      onClick={(ev) => clickRow(e, ev)}
                      onDoubleClick={() => void openEntry(e)}
                      onContextMenu={(ev) => openMenu(ev, e)}
                      className={`relative rounded-xl border p-3 flex flex-col items-center text-center gap-2 select-none cursor-default transition ${
                        dropFolder === key
                          ? 'border-indigo-400 bg-indigo-100 dark:bg-indigo-500/20'
                          : sel
                            ? 'border-indigo-300 bg-indigo-50 dark:bg-indigo-500/10 dark:border-indigo-500/40'
                            : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <EntryIcon e={e} className="w-10 h-10" />
                      <p className="w-full text-xs font-semibold break-all line-clamp-2" title={e.name}>
                        {e.name}
                      </p>
                      <p className="text-[10px] text-slate-400">{e.type === 'file' ? formatSize(e.size) : e.type === 'dir' ? 'Folder' : 'Link'}</p>
                    </div>
                  );
                })}
              </div>
            )}
            {busy && (
              <div className="absolute inset-0 z-20 bg-white/60 dark:bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center">
                <div className="rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-lg px-4 py-3 flex items-center gap-2 text-sm font-semibold">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-500" /> {busy}
                </div>
              </div>
            )}
            {dragOver && !search && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-indigo-500/5">
                <div className="rounded-2xl border-2 border-dashed border-indigo-400 bg-white/90 dark:bg-slate-900/90 px-6 py-4 text-sm font-bold text-indigo-600 flex items-center gap-2">
                  <Upload className="w-5 h-5" /> Drop to upload into {dropFolder !== null ? dropFolder || 'public_html' : path || 'public_html'}
                </div>
              </div>
            )}
          </div>

          {/* Status bar */}
          <div className="px-3 sm:px-4 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
            <span>
              {rows.length} item{rows.length === 1 ? '' : 's'}
              {!search && ` · ${formatSize(totalSize)}`}
              {truncated && !search && ' · showing first 5,000'}
            </span>
            {hasSel && (
              <span className="font-semibold text-indigo-600">
                {selectedEntries.length} selected
                {selectedEntries.some((e) => e.type === 'file') && ` · ${formatSize(selectedEntries.reduce((s, e) => s + (e.type === 'file' ? e.size : 0), 0))}`}
              </span>
            )}
            <span className="flex-1" />
            <span className="hidden md:inline">Right-click for more · Double-click to open · Drag onto a folder to move</span>
          </div>
        </div>
      )}

      {/* Context menu */}
      {menu?.sheet && <div className="fixed inset-0 z-[79] bg-slate-950/40" aria-hidden="true" />}
      {menu && (
        <div
          className={
            menu.sheet
              ? 'fixed z-[80] inset-x-0 bottom-0 max-h-[75vh] overflow-y-auto rounded-t-2xl border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] text-[15px]'
              : 'fixed z-[80] w-60 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-1 text-sm'
          }
          style={menu.sheet ? undefined : (() => {
            // Keeps the whole menu on screen (opens upwards near the bottom edge).
            const items = menuItems(menu.target);
            const est = items.length * 38 + items.filter((i) => i.divider).length * 9 + 16;
            return { left: menu.x, top: Math.max(8, Math.min(menu.y, window.innerHeight - est - 8)), maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' as const };
          })()}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          role="menu"
        >
          {menu.sheet && (
            <div className="px-3 pt-1 pb-2 flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 mb-1">
              <span className="mx-auto absolute left-1/2 -translate-x-1/2 top-1.5 w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-700" />
              <p className="flex-1 min-w-0 truncate font-bold text-sm pt-2">
                {menu.target ? (selectedEntries.length > 1 && selected.has(fullOf(menu.target)) ? `${selectedEntries.length} items selected` : menu.target.name) : path ? baseName(path) : 'public_html'}
              </p>
              <button type="button" onClick={() => setMenu(null)} className="p-1.5 mt-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Close menu">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {menuItems(menu.target).map((it) => (
            <React.Fragment key={it.label}>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  it.onClick();
                }}
                className={`w-full flex items-center gap-2.5 px-3 ${menu.sheet ? 'py-3' : 'py-2'} rounded-lg text-left ${it.danger ? 'text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10' : 'hover:bg-slate-100 dark:hover:bg-slate-800'}`}
              >
                {it.icon}
                <span className="flex-1">{it.label}</span>
                {it.hint && !menu.sheet && <span className="text-[10px] text-slate-400">{it.hint}</span>}
              </button>
              {it.divider && <div className="my-1 h-px bg-slate-100 dark:bg-slate-800" />}
            </React.Fragment>
          ))}
        </div>
      )}

      {/* Phones: actions for the selected items */}
      {hasSel && !classic && !editor && !menu && !dialog && !preview && (
        <div className="md:hidden fixed z-[65] inset-x-0 bottom-0 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur shadow-[0_-8px_24px_rgba(15,23,42,0.08)] pb-[env(safe-area-inset-bottom)]">
          <div className="px-3 pt-2 flex items-center gap-2 text-xs">
            <span className="font-bold text-indigo-600">{selectedEntries.length} selected</span>
            <span className="flex-1" />
            <button type="button" className="font-bold text-slate-500" onClick={() => setSelected(new Set())}>
              Clear
            </button>
          </div>
          <div className="grid grid-cols-5 gap-1 px-2 py-1.5">
            {[
              { label: 'Download', icon: <Download className="w-5 h-5" />, onClick: () => void download(selectedEntries) },
              { label: 'Copy', icon: <Copy className="w-5 h-5" />, onClick: () => copyToClip('copy', selectedEntries) },
              { label: 'Move', icon: <Scissors className="w-5 h-5" />, onClick: () => copyToClip('cut', selectedEntries) },
              { label: 'Delete', icon: <Trash2 className="w-5 h-5" />, onClick: () => remove(selectedEntries), danger: true },
              {
                label: 'More',
                icon: <MoreVertical className="w-5 h-5" />,
                onClick: () => setMenu({ x: 0, y: 0, target: selectedEntries[0], sheet: true }),
              },
            ].map((a) => (
              <button
                key={a.label}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  a.onClick();
                }}
                className={`flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[11px] font-semibold active:bg-slate-100 dark:active:bg-slate-800 ${a.danger ? 'text-rose-600' : 'text-slate-700 dark:text-slate-200'}`}
              >
                {a.icon}
                {a.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Transfers */}
      {transfers.length > 0 && (
        <div className={`fixed z-[60] ${hasSel ? 'bottom-28 md:bottom-4' : 'bottom-4'} right-4 left-4 sm:left-auto sm:w-96 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden`}>
          <div className="px-4 py-2.5 flex items-center gap-2 border-b border-slate-100 dark:border-slate-800">
            {activeTransfers > 0 ? <Loader2 className="w-4 h-4 animate-spin text-indigo-500" /> : <CheckSquare className="w-4 h-4 text-emerald-500" />}
            <button type="button" className="flex-1 text-left text-sm font-bold" onClick={() => setTransfersOpen((v) => !v)}>
              {activeTransfers > 0 ? `Transferring ${activeTransfers} file${activeTransfers > 1 ? 's' : ''}…` : 'Transfers finished'}
            </button>
            <button type="button" onClick={() => setTransfersOpen((v) => !v)} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Toggle transfers">
              <ChevronDown className={`w-4 h-4 transition ${transfersOpen ? '' : 'rotate-180'}`} />
            </button>
            {activeTransfers === 0 && (
              <button type="button" onClick={() => setTransfers([])} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Close transfers">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          {transfersOpen && (
            <ul className="max-h-64 overflow-auto divide-y divide-slate-50 dark:divide-slate-800">
              {transfers.map((t) => {
                const pct = t.total ? Math.min(100, Math.round((t.done / t.total) * 100)) : t.status === 'done' ? 100 : 0;
                return (
                  <li key={t.id} className="px-4 py-2.5">
                    <div className="flex items-center gap-2 text-xs">
                      {t.kind === 'upload' ? <Upload className="w-3.5 h-3.5 text-slate-400 shrink-0" /> : <Download className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                      <span className="flex-1 min-w-0 truncate font-semibold" title={t.name}>
                        {t.name}
                      </span>
                      <span
                        className={`shrink-0 ${t.status === 'error' ? 'text-rose-600' : t.status === 'done' ? 'text-emerald-600' : 'text-slate-400'}`}
                      >
                        {t.status === 'running' ? `${pct}%` : t.status === 'queued' ? 'Waiting' : t.status === 'done' ? 'Done' : t.status === 'skipped' ? 'Skipped' : t.status === 'cancelled' ? 'Cancelled' : 'Failed'}
                      </span>
                      {(t.status === 'running' || t.status === 'queued') && (
                        <button type="button" onClick={() => cancelRef.current.add(t.id)} className="text-slate-400 hover:text-rose-600" aria-label={`Cancel ${t.name}`}>
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    {(t.status === 'running' || t.status === 'queued') && (
                      <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500 transition-all" style={{ width: `${pct}%` }} />
                      </div>
                    )}
                    {t.status === 'error' && t.error && <p className="mt-1 text-[11px] text-rose-600">{t.error}</p>}
                    {t.status === 'running' && <p className="mt-1 text-[10px] text-slate-400">{formatSize(t.done)} of {formatSize(t.total)}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div
          role="status"
          className={`fixed z-[90] top-4 left-1/2 -translate-x-1/2 max-w-[92vw] sm:max-w-lg rounded-xl border shadow-lg px-4 py-3 text-sm flex items-start gap-2 ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:border-emerald-800 dark:text-emerald-200'
              : 'border-rose-200 bg-rose-50 text-rose-800 dark:bg-rose-950 dark:border-rose-800 dark:text-rose-200'
          }`}
        >
          <span className="flex-1 break-words">{toast.text}</span>
          <button type="button" onClick={() => setToast(null)} aria-label="Dismiss">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Dialogs */}
      {dialog && <FmDialog dialog={dialog} close={() => setDialog(null)} siteId={siteId} onPermDone={(r) => {
        if (!r.ok) err(r.error || 'Could not change permissions.');
        else if (r.errors?.length) err(r.errors.slice(0, 3).join(' · '));
        else ok('Permissions updated.');
        void load(true);
      }} publicUrl={publicUrl} />}

      {/* Image preview */}
      {preview && (
        <div className="fixed inset-0 z-[70] bg-slate-950/80 flex flex-col" role="dialog" aria-modal="true" aria-label={`Preview ${baseName(preview.path)}`} onClick={() => setPreview(null)}>
          <div className="px-4 py-3 flex items-center gap-2 text-white" onClick={(e) => e.stopPropagation()}>
            <FileImage className="w-4 h-4 shrink-0" />
            <p className="flex-1 min-w-0 truncate font-bold text-sm">{preview.path}</p>
            <a href={preview.url} download={baseName(preview.path)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold">
              <Download className="w-3.5 h-3.5" /> Download
            </a>
            <button type="button" onClick={() => setPreview(null)} className="p-2 rounded-xl hover:bg-white/10" aria-label="Close preview">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="flex-1 min-h-0 flex items-center justify-center p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview.url} alt={baseName(preview.path)} className="max-w-full max-h-full object-contain rounded-lg shadow-2xl bg-[conic-gradient(#e2e8f0_25%,#fff_0_50%,#e2e8f0_0_75%,#fff_0)] bg-[length:20px_20px]" onClick={(e) => e.stopPropagation()} />
          </div>
        </div>
      )}

      {/* Code editor */}
      {editor && (
        <div className="fixed inset-0 z-[70] bg-slate-950/70 flex items-center justify-center p-0 sm:p-3" role="dialog" aria-modal="true" aria-label={`Edit ${editor.path}`}>
          <div className="w-full max-w-6xl h-full sm:h-[92vh] flex flex-col sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-2xl">
            <div className="px-3 sm:px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-indigo-500 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="font-bold text-sm truncate">
                  {baseName(editor.path)}
                  {editor.current !== editor.original && <span className="ml-2 text-[11px] font-semibold text-amber-600">● Unsaved</span>}
                </p>
                <p className="text-[11px] text-slate-400 truncate">/{editor.path}</p>
              </div>
              <button type="button" onClick={() => setWrap((w) => !w)} className={`${btn} ${wrap ? 'border-indigo-300 text-indigo-600' : ''}`} title="Wrap long lines" aria-pressed={wrap}>
                <WrapText className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Wrap</span>
              </button>
              <a href={publicUrl(editor.path)} target="_blank" rel="noopener noreferrer" className={btn} title="Open in browser">
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <button type="button" onClick={() => void saveEditor()} disabled={editor.saving || editor.current === editor.original} className={primary} title="Save (Ctrl+S)">
                {editor.saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save
              </button>
              <button type="button" aria-label="Close editor" onClick={closeEditor} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0">
              <CodeEditor
                key={`${editor.path}|${dark}|${wrap}`}
                fileName={baseName(editor.path)}
                initial={editor.current}
                dark={dark}
                wrap={wrap}
                handleRef={editorRef}
                onChange={(v) => setEditor((e) => (e ? { ...e, current: v } : e))}
                onSave={() => void saveEditor()}
              />
            </div>
            <div className="px-4 py-1.5 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-400 flex gap-4">
              <span>Ctrl+S save</span>
              <span>Ctrl+F find</span>
              <span>Ctrl+Z undo</span>
              <span className="hidden sm:inline">Tab indent</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

type DialogState =
  | { kind: 'prompt'; title: string; label: string; value: string; confirm: string; onSubmit: (v: string) => void }
  | { kind: 'confirm'; title: string; text: string; confirm: string; danger?: boolean; onSubmit: () => void }
  | { kind: 'perm'; targets: Entry[]; value: string }
  | { kind: 'props'; e: Entry; full: string; folder?: { bytes: number; files: number; folders: number; complete: boolean } | 'loading' }
  | { kind: 'conflict'; name: string; resolve: (v: 'replace' | 'skip' | 'replace-all' | 'skip-all') => void };

function FmDialog({
  dialog,
  close,
  siteId,
  onPermDone,
  publicUrl,
}: {
  dialog: DialogState;
  close: () => void;
  siteId: string;
  onPermDone: (r: { ok?: boolean; error?: string; errors?: string[] }) => void;
  publicUrl: (p: string) => string;
}) {
  const [value, setValue] = useState(dialog.kind === 'prompt' || dialog.kind === 'perm' ? dialog.value : '');
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    if (dialog.kind === 'prompt') {
      const dot = el.value.lastIndexOf('.');
      el.setSelectionRange(0, dot > 0 ? dot : el.value.length);
    }
  }, [dialog]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (dialog.kind === 'conflict') dialog.resolve('skip');
        close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog, close]);

  const shell = (title: string, body: React.ReactNode, footer: React.ReactNode, icon?: React.ReactNode) => (
    <div className="fixed inset-0 z-[85] bg-slate-950/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl">
        <div className="px-5 pt-5 pb-3 flex items-start gap-3">
          {icon}
          <h2 className="flex-1 text-base font-extrabold break-words">{title}</h2>
          <button type="button" onClick={() => {
            if (dialog.kind === 'conflict') dialog.resolve('skip');
            close();
          }} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-5 pb-4 text-sm">{body}</div>
        <div className="px-5 py-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap justify-end gap-2">{footer}</div>
      </div>
    </div>
  );
  const cancelBtn = (
    <button type="button" onClick={close} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold hover:bg-slate-50 dark:hover:bg-slate-800">
      Cancel
    </button>
  );
  const mainBtn = (label: string, onClick: () => void, danger = false, disabled = false) => (
    <button type="button" onClick={onClick} disabled={disabled} className={`px-4 py-2 rounded-xl text-white text-sm font-bold disabled:opacity-50 ${danger ? 'bg-rose-600 hover:bg-rose-500' : 'bg-indigo-600 hover:bg-indigo-500'}`}>
      {label}
    </button>
  );

  if (dialog.kind === 'prompt') {
    const submit = () => {
      const v = value.trim();
      if (!v) return;
      close();
      dialog.onSubmit(v);
    };
    return shell(
      dialog.title,
      <label className="block space-y-1.5">
        <span className="text-xs font-bold text-slate-500">{dialog.label}</span>
        <input
          ref={input}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
          }}
          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          maxLength={255}
          spellCheck={false}
        />
      </label>,
      <>
        {cancelBtn}
        {mainBtn(dialog.confirm, submit, false, !value.trim())}
      </>,
    );
  }

  if (dialog.kind === 'confirm') {
    return shell(
      dialog.title,
      <p className="text-slate-600 dark:text-slate-300">{dialog.text}</p>,
      <>
        {cancelBtn}
        {mainBtn(dialog.confirm, () => {
          close();
          dialog.onSubmit();
        }, dialog.danger)}
      </>,
      dialog.danger ? <Trash2 className="w-5 h-5 text-rose-500 mt-0.5" /> : undefined,
    );
  }

  if (dialog.kind === 'conflict') {
    const pick = (v: 'replace' | 'skip' | 'replace-all' | 'skip-all') => {
      close();
      dialog.resolve(v);
    };
    return shell(
      'File already exists',
      <p className="text-slate-600 dark:text-slate-300">
        <b className="break-all">{dialog.name}</b> already exists in this folder. Replace it with the new file?
      </p>,
      <>
        <button type="button" onClick={() => pick('skip-all')} className="px-3 py-2 rounded-xl text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
          Skip all
        </button>
        <button type="button" onClick={() => pick('replace-all')} className="px-3 py-2 rounded-xl text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
          Replace all
        </button>
        <button type="button" onClick={() => pick('skip')} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold">
          Skip
        </button>
        {mainBtn('Replace', () => pick('replace'))}
      </>,
    );
  }

  if (dialog.kind === 'perm') {
    const valid = /^[0-7]{3}$/.test(value);
    const digits = valid ? value.split('').map(Number) : [0, 0, 0];
    const flip = (who: number, bit: number) => {
      const d = [...digits];
      d[who] ^= bit;
      setValue(d.join(''));
    };
    const save = async () => {
      setSaving(true);
      const r = await fetch('/api/php/fm/chmod', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ siteId, paths: dialog.targets.map((t) => t.path || t.name), mode: value }),
      })
        .then((x) => x.json())
        .catch(() => ({ ok: false, error: 'Network error. Please try again.' }));
      setSaving(false);
      close();
      onPermDone(r);
    };
    const who = ['Owner', 'Group', 'Public'];
    return shell(
      dialog.targets.length === 1 ? `Permissions: ${dialog.targets[0].name}` : `Permissions: ${dialog.targets.length} items`,
      <div className="space-y-4">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-slate-500">
              <th className="text-left font-bold py-1" />
              <th className="font-bold">Read</th>
              <th className="font-bold">Write</th>
              <th className="font-bold">Execute</th>
            </tr>
          </thead>
          <tbody>
            {who.map((w, i) => (
              <tr key={w} className="border-t border-slate-100 dark:border-slate-800">
                <td className="py-2 font-semibold">{w}</td>
                {[4, 2, 1].map((bit) => (
                  <td key={bit} className="text-center">
                    <input type="checkbox" checked={Boolean(digits[i] & bit)} onChange={() => flip(i, bit)} aria-label={`${w} ${bit === 4 ? 'read' : bit === 2 ? 'write' : 'execute'}`} className="w-4 h-4 accent-indigo-600" />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <label className="flex items-center gap-3">
          <span className="text-xs font-bold text-slate-500">Numeric value</span>
          <input
            ref={input}
            value={value}
            onChange={(e) => setValue(e.target.value.replace(/[^0-7]/g, '').slice(0, 3))}
            className="w-20 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono text-sm"
            inputMode="numeric"
          />
          <span className="font-mono text-xs text-slate-400">{valid ? permString(value, dialog.targets[0].type) : ''}</span>
        </label>
        <p className="text-xs text-slate-500">Recommended: files <b>644</b>, folders <b>755</b>. Avoid 777, it lets anyone change the file.</p>
        {value.endsWith('7') && <p className="text-xs font-semibold text-amber-600">Warning: public write access is unsafe.</p>}
      </div>,
      <>
        {cancelBtn}
        {mainBtn(saving ? 'Saving…' : 'Apply', () => void save(), false, !valid || saving)}
      </>,
      <Shield className="w-5 h-5 text-indigo-500 mt-0.5" />,
    );
  }

  // Properties
  const e = dialog.e;
  const row = (k: string, v: React.ReactNode) => (
    <div className="flex gap-3 py-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
      <span className="w-28 shrink-0 text-xs font-bold text-slate-500">{k}</span>
      <span className="flex-1 min-w-0 break-all">{v}</span>
    </div>
  );
  const f = dialog.folder;
  return shell(
    e.name,
    <div>
      {row('Type', e.type === 'dir' ? 'Folder' : e.type === 'link' ? 'Symbolic link' : `${extOf(e.name).toUpperCase() || 'File'} file`)}
      {row('Location', `/${dialog.full.includes('/') ? dialog.full.slice(0, dialog.full.lastIndexOf('/')) : ''}`)}
      {row(
        'Size',
        e.type === 'dir'
          ? f === 'loading'
            ? <span className="inline-flex items-center gap-1.5 text-slate-500"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Calculating…</span>
            : f
              ? `${formatSize(f.bytes)} · ${f.files} files · ${f.folders} folders${f.complete ? '' : ' (partial)'}`
              : '—'
          : `${formatSize(e.size)} (${e.size.toLocaleString()} bytes)`,
      )}
      {row('Modified', formatDate(e.mtime))}
      {row('Permissions', <span className="font-mono">{e.perm || '—'} {permString(e.perm, e.type)}</span>)}
      {e.type !== 'link' && row('Public link', <a href={publicUrl(dialog.full)} target="_blank" rel="noopener noreferrer" className="text-indigo-600 hover:underline">{publicUrl(dialog.full)}</a>)}
    </div>,
    mainBtn('Close', close),
    <Info className="w-5 h-5 text-indigo-500 mt-0.5" />,
  );
}
